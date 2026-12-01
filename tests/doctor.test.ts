import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { runCli } from "../src/cli.js";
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
