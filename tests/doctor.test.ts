import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { runCli } from "../src/cli.js";
import { sourceIdForUrl } from "../src/git-source.js";
import { isolateUserState } from "./state-home.js";

interface Sandbox {
  readonly home: string;
  readonly stateDirectory: string;
  readonly cacheDirectory: string;
}

/** A pristine home with state, cache and PATH pinned inside it, restored afterwards. */
async function withSandbox(body: (sandbox: Sandbox) => Promise<void>): Promise<void> {
  const home = await mkdtemp(path.join(tmpdir(), "agent-depot-doctor-"));
  const { stateDirectory, restore } = isolateUserState(home);
  const previousPath = process.env.PATH;
  process.env.PATH = path.join(home, "empty-bin");
  try {
    await body({ home, stateDirectory, cacheDirectory: path.join(home, ".cache", "agent-depot", "git-sources") });
  } finally {
    process.env.PATH = previousPath;
    restore();
    await rm(home, { recursive: true, force: true });
  }
}

async function doctor(home: string, ...args: string[]): Promise<{ code: number; stdout: string[]; stderr: string[] }> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await runCli(["doctor", ...args], { homeDirectory: home, stdout: (line) => stdout.push(line), stderr: (line) => stderr.push(line) });
  return { code, stdout, stderr };
}

test("doctor --json on a pristine home reports ok with no findings", async () => {
  await withSandbox(async ({ home }) => {
    const result = await doctor(home, "--json");
    assert.equal(result.code, 0);
    assert.deepEqual(JSON.parse(result.stdout.join("\n")), { ok: true, findings: [] });
  });
});

interface JsonFinding { readonly area: string; readonly id: string; readonly severity: string; readonly message: string; readonly action: string }

async function findings(home: string): Promise<{ code: number; ok: boolean; findings: JsonFinding[] }> {
  const result = await doctor(home, "--json");
  const report = JSON.parse(result.stdout.join("\n")) as { ok: boolean; findings: JsonFinding[] };
  return { code: result.code, ...report };
}

test("doctor reports malformed Source and Package state as errors and exits 1", async () => {
  await withSandbox(async ({ home, stateDirectory }) => {
    await mkdir(stateDirectory, { recursive: true });
    await writeFile(path.join(stateDirectory, "sources.json"), "{ not json");
    await writeFile(path.join(stateDirectory, "packages.json"), JSON.stringify({ version: 2, packages: [] }));
    const report = await findings(home);
    assert.equal(report.code, 1);
    assert.equal(report.ok, false);
    assert.deepEqual(report.findings.map(({ area, id, severity }) => [area, id, severity]), [
      ["sources", "sources.invalid-state", "error"],
      ["packages", "packages.invalid-state", "error"],
    ]);
    assert.match(report.findings[0]!.message, /malformed JSON/u);
    assert.notEqual(report.findings[0]!.action, "");
  });
});

test("doctor accepts valid state files without findings", async () => {
  await withSandbox(async ({ home, stateDirectory }) => {
    await mkdir(stateDirectory, { recursive: true });
    await writeFile(path.join(stateDirectory, "sources.json"), JSON.stringify({ version: 1, gitSources: [] }));
    await writeFile(path.join(stateDirectory, "packages.json"), JSON.stringify({ version: 1, packages: [] }));
    assert.deepEqual((await findings(home)).findings, []);
  });
});

test("a check that throws becomes its own finding and the other checks still run", async () => {
  await withSandbox(async ({ home, stateDirectory }) => {
    await mkdir(path.join(stateDirectory, "sources.json"), { recursive: true });
    await writeFile(path.join(stateDirectory, "packages.json"), "[]");
    const report = await findings(home);
    assert.deepEqual(report.findings.map(({ id }) => id), ["sources.check-failed", "packages.invalid-state"]);
    assert.equal(report.code, 1);
  });
});

test("a leftover state lock is only a warning, so the exit code stays 0", async () => {
  await withSandbox(async ({ home, stateDirectory }) => {
    await mkdir(path.join(stateDirectory, "sources.json.lock"), { recursive: true });
    await mkdir(path.join(stateDirectory, "packages.json.lock"), { recursive: true });
    const report = await findings(home);
    assert.equal(report.code, 0);
    assert.equal(report.ok, true);
    assert.deepEqual(report.findings.map(({ id, severity }) => [id, severity]), [
      ["sources.stale-lock", "warning"],
      ["packages.stale-lock", "warning"],
    ]);
  });
});

const SOURCE_URL = "https://github.com/example/skills.git";

async function registerSource(sandbox: Sandbox): Promise<string> {
  const id = sourceIdForUrl(SOURCE_URL);
  await mkdir(sandbox.stateDirectory, { recursive: true });
  await writeFile(path.join(sandbox.stateDirectory, "sources.json"), JSON.stringify({ version: 1, gitSources: [{ id, kind: "git", url: SOURCE_URL }] }));
  return path.join(sandbox.cacheDirectory, id.slice("git:".length));
}

test("doctor accepts a missing Source cache and a complete mirror", async () => {
  await withSandbox(async (sandbox) => {
    const cache = await registerSource(sandbox);
    assert.deepEqual((await findings(sandbox.home)).findings, []);
    await mkdir(path.join(cache, "objects"), { recursive: true });
    await mkdir(path.join(cache, "refs"), { recursive: true });
    await writeFile(path.join(cache, "HEAD"), "ref: refs/heads/main\n");
    assert.deepEqual((await findings(sandbox.home)).findings, []);
  });
});

test("doctor flags a Source cache that is not a Git mirror, or is a link", async () => {
  await withSandbox(async (sandbox) => {
    const cache = await registerSource(sandbox);
    await mkdir(cache, { recursive: true });
    const broken = await findings(sandbox.home);
    assert.deepEqual(broken.findings.map(({ id, severity }) => [id, severity]), [["cache.corrupt-mirror", "error"]]);
    assert.equal(broken.code, 1);
    assert.match(broken.findings[0]!.action, /agent-depot source refresh git:/u);

    await rm(cache, { recursive: true });
    await symlink(sandbox.home, cache);
    assert.deepEqual((await findings(sandbox.home)).findings.map(({ id }) => id), ["cache.corrupt-mirror"]);
  });
});

test("doctor warns about interrupted clone leftovers in the cache directory", async () => {
  await withSandbox(async (sandbox) => {
    await mkdir(path.join(sandbox.cacheDirectory, "abc123.4242.some-uuid.tmp"), { recursive: true });
    const report = await findings(sandbox.home);
    assert.deepEqual(report.findings.map(({ id, severity }) => [id, severity]), [["cache.leftover", "warning"]]);
    assert.equal(report.code, 0);
  });
});

test("doctor warns about dangling Skill links in the global Skill directories", async () => {
  await withSandbox(async ({ home }) => {
    const shared = path.join(home, ".agents", "skills");
    const claude = path.join(home, ".claude", "skills");
    await mkdir(path.join(home, "dev", "live-skill"), { recursive: true });
    await mkdir(shared, { recursive: true });
    await mkdir(claude, { recursive: true });
    await symlink(path.join(home, "dev", "live-skill"), path.join(shared, "live"));
    await symlink(path.join(home, "dev", "gone-skill"), path.join(shared, "gone"));
    await symlink(path.join("..", "..", ".agents", "skills", "missing"), path.join(claude, "missing"));
    const report = await findings(home);
    assert.equal(report.code, 0);
    assert.deepEqual(report.findings.map(({ id, severity }) => [id, severity]), [
      ["skills.broken-link", "warning"],
      ["skills.broken-link", "warning"],
    ]);
    assert.match(report.findings[0]!.message, new RegExp(path.join(shared, "gone").replaceAll(".", "\\.")));
    assert.match(report.findings[1]!.message, /\.claude\/skills\/missing/u);
    assert.match(report.findings[0]!.action, /^Remove the link /u);
  });
});

const RECIPE = {
  name: "example",
  install: { argv: ["npm", "install", "-g", "example"] },
  update: { manual: "update it" },
  uninstall: { manual: "remove it" },
  version: { argv: ["example", "--version"], pattern: "(\\d+\\.\\d+\\.\\d+)" },
};

test("doctor reports invalid and duplicate App recipes but not valid ones", async () => {
  await withSandbox(async ({ home, stateDirectory }) => {
    const apps = path.join(stateDirectory, "apps");
    await mkdir(apps, { recursive: true });
    await writeFile(path.join(apps, "good.json"), JSON.stringify({ ...RECIPE, name: "good" }));
    assert.deepEqual((await findings(home)).findings, []);

    await writeFile(path.join(apps, "bad.json"), JSON.stringify({ name: "bad" }));
    await writeFile(path.join(apps, "twin-a.json"), JSON.stringify(RECIPE));
    await writeFile(path.join(apps, "twin-b.json"), JSON.stringify(RECIPE));
    const report = await findings(home);
    assert.equal(report.code, 1);
    assert.deepEqual(report.findings.map(({ id, severity }) => [id, severity]), [
      ["apps.invalid-recipe", "error"],
      ["apps.invalid-recipe", "error"],
      ["apps.invalid-recipe", "error"],
    ]);
    assert.match(report.findings[0]!.message, /bad\.json/u);
    assert.match(report.findings[1]!.message, /Duplicate applicable App name: example/u);
    assert.match(report.findings[0]!.action, /agent-depot app validate /u);
  });
});
