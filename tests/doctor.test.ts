import assert from "node:assert/strict";
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { runCli, type CliDependencies } from "../src/cli.js";
import { applyDoctorFix, planDoctorFix, type PlannedRepair } from "../src/doctor-fix.js";
import { defaultGitSourceCachePath, sourceIdForUrl } from "../src/git-source.js";
import { directoryLink, skipWithoutFileSymlinks } from "./link-helpers.js";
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
    await body({ home, stateDirectory, cacheDirectory: defaultGitSourceCachePath(process.env, process.platform, home) });
  } finally {
    process.env.PATH = previousPath;
    restore();
    await rm(home, { recursive: true, force: true });
  }
}

async function doctor(home: string, args: string[], doctorOptions?: CliDependencies["doctorOptions"]): Promise<{ code: number; stdout: string[]; stderr: string[] }> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await runCli(["doctor", ...args], {
    homeDirectory: home,
    ...(doctorOptions === undefined ? {} : { doctorOptions }),
    stdout: (line) => stdout.push(line),
    stderr: (line) => stderr.push(line),
  });
  return { code, stdout, stderr };
}

test("doctor --json on a pristine home reports ok with no findings", async () => {
  await withSandbox(async ({ home }) => {
    const result = await doctor(home, ["--json"]);
    assert.equal(result.code, 0);
    assert.deepEqual(JSON.parse(result.stdout.join("\n")), { ok: true, findings: [] });
  });
});

interface JsonFinding { readonly area: string; readonly id: string; readonly severity: string; readonly message: string; readonly action: string }

async function findings(home: string, doctorOptions?: CliDependencies["doctorOptions"]): Promise<{ code: number; ok: boolean; findings: JsonFinding[] }> {
  const result = await doctor(home, ["--json"], doctorOptions);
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

test("a check that fails outside its own handling is reported and the other findings survive", async () => {
  await withSandbox(async ({ home, stateDirectory }) => {
    await mkdir(stateDirectory, { recursive: true });
    await writeFile(path.join(stateDirectory, "sources.json"), "{ not json");
    const recipesDirectory = path.join(home, "recipes-are-a-file");
    await writeFile(recipesDirectory, "");
    const report = await findings(home, { recipesDirectory });
    assert.equal(report.code, 1);
    assert.deepEqual(report.findings.map(({ id, severity }) => [id, severity]), [
      ["sources.invalid-state", "error"],
      ["apps.check-failed", "error"],
    ]);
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

test("a state read that throws keeps the lock warning next to the check failure", async () => {
  await withSandbox(async ({ home, stateDirectory }) => {
    await mkdir(path.join(stateDirectory, "sources.json"), { recursive: true });
    await mkdir(path.join(stateDirectory, "sources.json.lock"), { recursive: true });
    await mkdir(path.join(stateDirectory, "packages.json"), { recursive: true });
    await mkdir(path.join(stateDirectory, "packages.json.lock"), { recursive: true });
    const report = await findings(home);
    assert.deepEqual(report.findings.map(({ id }) => id), [
      "sources.stale-lock", "sources.check-failed", "packages.stale-lock", "packages.check-failed",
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
    await directoryLink(sandbox.home, cache);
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

test("doctor warns about a Source cache lock leftover", async () => {
  await withSandbox(async (sandbox) => {
    await mkdir(path.join(sandbox.cacheDirectory, "abc123.lock"), { recursive: true });
    const report = await findings(sandbox.home);
    assert.deepEqual(report.findings.map(({ id, severity }) => [id, severity]), [["cache.leftover", "warning"]]);
    assert.match(report.findings[0]!.message, /abc123\.lock/u);
  });
});

test("doctor warns about dangling Skill links in the global Skill directories", async () => {
  await withSandbox(async ({ home }) => {
    const shared = path.join(home, ".agents", "skills");
    const claude = path.join(home, ".claude", "skills");
    await mkdir(path.join(home, "dev", "live-skill"), { recursive: true });
    await mkdir(shared, { recursive: true });
    await mkdir(claude, { recursive: true });
    await directoryLink(path.join(home, "dev", "live-skill"), path.join(shared, "live"));
    await directoryLink(path.join(home, "dev", "gone-skill"), path.join(shared, "gone"));
    await directoryLink(path.join("..", "..", ".agents", "skills", "missing"), path.join(claude, "missing"));
    // The .claude directory marks Claude as in use, so its CLI must resolve for the report to hold only links.
    await executable(path.join(home, "bin", "claude"));
    process.env.PATH = path.join(home, "bin");
    const report = await findings(home);
    assert.equal(report.code, 0);
    assert.deepEqual(report.findings.map(({ id, severity }) => [id, severity]), [
      ["skills.broken-link", "warning"],
      ["skills.broken-link", "warning"],
    ]);
    assert.ok(report.findings[0]!.message.includes(JSON.stringify(path.join(shared, "gone"))));
    assert.ok(report.findings[1]!.message.includes(JSON.stringify(path.join(claude, "missing"))));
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

async function executable(file: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, "#!/bin/sh\n");
  await chmod(file, 0o755);
}

/** An npm global layout: <prefix>/lib/node_modules/@iseoane/agent-depot with a bin shim beside it. Tests using it pin `platform: "linux"`, because doctor looks for the cmd shim elsewhere on win32. */
async function npmGlobalInstall(home: string, withShim: boolean): Promise<{ packageRoot: string; scope: string }> {
  const prefix = path.join(home, "npm-global");
  const scope = path.join(prefix, "lib", "node_modules", "@iseoane");
  const packageRoot = path.join(scope, "agent-depot");
  await mkdir(packageRoot, { recursive: true });
  if (withShim) await executable(path.join(prefix, "bin", "agent-depot"));
  return { packageRoot, scope };
}

test("doctor errors when the npm global install has no bin shim and warns about staging leftovers", async () => {
  await withSandbox(async ({ home }) => {
    const { packageRoot, scope } = await npmGlobalInstall(home, false);
    await mkdir(path.join(scope, ".agent-depot-Xk2pQ9"), { recursive: true });
    const report = await findings(home, { packageRoot, platform: "linux" });
    assert.equal(report.code, 1);
    assert.deepEqual(report.findings.map(({ id, severity }) => [id, severity]), [
      ["install.missing-shim", "error"],
      ["install.staging-dir", "warning"],
    ]);
    assert.match(report.findings[0]!.action, /npm install --global @iseoane\/agent-depot@latest/u);
    assert.match(report.findings[1]!.message, /\.agent-depot-Xk2pQ9/u);
  });
});

test("doctor accepts a complete npm global install and ignores a non-global checkout", async () => {
  await withSandbox(async ({ home }) => {
    const { packageRoot } = await npmGlobalInstall(home, true);
    assert.deepEqual((await findings(home, { packageRoot, platform: "linux" })).findings, []);
    assert.deepEqual((await findings(home, { packageRoot: path.join(home, "checkout"), platform: "linux" })).findings, []);
  });
});

test("doctor looks for the Windows cmd shim next to node_modules on win32", async () => {
  await withSandbox(async ({ home }) => {
    const prefix = path.join(home, "npm-win");
    const packageRoot = path.join(prefix, "node_modules", "@iseoane", "agent-depot");
    await mkdir(packageRoot, { recursive: true });
    const options = {
      platform: "win32" as const,
      packageRoot,
      sourceStatePath: path.join(home, "state", "sources.json"),
      packageStateDirectory: path.join(home, "state"),
      sourceCachePath: path.join(home, "cache"),
    };
    assert.deepEqual((await findings(home, options)).findings.map(({ id }) => id), ["install.missing-shim"]);
    await writeFile(path.join(prefix, "agent-depot.cmd"), "@echo off\n");
    assert.deepEqual((await findings(home, options)).findings, []);
  });
});

test("doctor does not warn when PATH entries are the same file through a link", async (t) => {
  if (await skipWithoutFileSymlinks(t)) return;
  await withSandbox(async ({ home }) => {
    const first = path.join(home, "bin-a");
    const second = path.join(home, "bin-b");
    await executable(path.join(first, "agent-depot"));
    await mkdir(second, { recursive: true });
    await symlink(path.join(first, "agent-depot"), path.join(second, "agent-depot"));
    process.env.PATH = [first, second].join(path.delimiter);
    assert.deepEqual((await findings(home)).findings, []);
  });
});

test("doctor warns when different agent-depot executables are on PATH", async () => {
  await withSandbox(async ({ home }) => {
    const first = path.join(home, "bin-a");
    const second = path.join(home, "bin-b");
    await executable(path.join(first, "agent-depot"));
    await executable(path.join(second, "agent-depot"));
    process.env.PATH = [first, second].join(path.delimiter);
    const report = await findings(home);
    assert.deepEqual(report.findings.map(({ id, severity }) => [id, severity]), [["install.multiple-on-path", "warning"]]);
    assert.equal(report.code, 0);
    assert.ok(report.findings[0]!.message.includes(path.join(first, "agent-depot")));
    assert.ok(report.findings[0]!.message.includes(path.join(second, "agent-depot")));
  });
});

test("doctor treats a directory named like the executable on PATH as not an executable", async () => {
  await withSandbox(async ({ home }) => {
    const decoy = path.join(home, "bin-a");
    await mkdir(path.join(decoy, "agent-depot"), { recursive: true });
    await executable(path.join(home, "bin-b", "agent-depot"));
    process.env.PATH = [decoy, path.join(home, "bin-b")].join(path.delimiter);
    assert.deepEqual((await findings(home)).findings, []);
  });
});

test("doctor resolves .cmd and .exe suffixes on win32 and counts one executable per directory", async () => {
  await withSandbox(async ({ home }) => {
    const first = path.join(home, "bin-a");
    const second = path.join(home, "bin-b");
    await mkdir(first, { recursive: true });
    await mkdir(second, { recursive: true });
    await writeFile(path.join(first, "agent-depot.cmd"), "@echo off\n");
    await writeFile(path.join(first, "agent-depot.exe"), "");
    await writeFile(path.join(second, "agent-depot.exe"), "");
    const options = {
      platform: "win32" as const,
      packageRoot: path.join(home, "checkout"),
      environment: { PATH: [first, second].join(path.delimiter) },
      sourceStatePath: path.join(home, "state", "sources.json"),
      packageStateDirectory: path.join(home, "state"),
      sourceCachePath: path.join(home, "cache"),
    };
    const report = await findings(home, options);
    assert.deepEqual(report.findings.map(({ id }) => id), ["install.multiple-on-path"]);
    assert.ok(report.findings[0]!.message.includes(`${path.join(first, "agent-depot.cmd")}, ${path.join(second, "agent-depot.exe")}`));
  });
});

test("doctor warns about a missing Host CLI only for Hosts that are in use", async () => {
  await withSandbox(async ({ home, stateDirectory }) => {
    assert.deepEqual((await findings(home)).findings, []);

    await mkdir(path.join(home, ".claude"), { recursive: true });
    const claudeOnly = await findings(home);
    assert.deepEqual(claudeOnly.findings.map(({ id, severity, message }) => [id, severity, message.includes("claude")]), [["hosts.cli-missing", "warning", true]]);
    assert.equal(claudeOnly.code, 0);

    await executable(path.join(home, "bin", "claude"));
    process.env.PATH = path.join(home, "bin");
    assert.deepEqual((await findings(home)).findings, []);

    await mkdir(stateDirectory, { recursive: true });
    await mkdir(path.join(home, ".pi"), { recursive: true });
    assert.deepEqual((await findings(home)).findings.map(({ id, message }) => [id, message.includes("\"pi\"")]), [["hosts.cli-missing", true]]);
    await rm(path.join(home, ".pi"), { recursive: true });
    await writeFile(path.join(stateDirectory, "packages.json"), JSON.stringify({ version: 1, packages: [{
      selection: { host: "pi", root: "", source: { kind: "external", url: SOURCE_URL }, version: { policy: "latest" } },
      installId: "install-1",
      verifiedAt: "2026-01-01T00:00:00.000Z",
    }] }));
    const withPackage = await findings(home);
    assert.deepEqual(withPackage.findings.map(({ id, message }) => [id, message.includes("\"pi\"")]), [["hosts.cli-missing", true]]);
  });
});

/** Every entry below `root` with its type and contents, so any created, removed or changed path shows up. */
async function snapshot(root: string, relative = ""): Promise<string[]> {
  const entries: string[] = [];
  for (const name of (await readdir(path.join(root, relative))).sort()) {
    const entry = path.join(relative, name);
    const stat = await lstat(path.join(root, entry));
    if (stat.isSymbolicLink()) entries.push(`link ${entry} -> ${await readlink(path.join(root, entry))}`);
    else if (stat.isDirectory()) entries.push(`dir ${entry}`, ...await snapshot(root, entry));
    else entries.push(`file ${entry} ${stat.mode} ${(await readFile(path.join(root, entry))).toString("base64")}`);
  }
  return entries;
}

test("doctor writes nothing, on a pristine home or on one full of problems", async () => {
  await withSandbox(async (sandbox) => {
    const { home, stateDirectory } = sandbox;
    await mkdir(path.join(home, "empty-bin"), { recursive: true });
    const pristine = await snapshot(home);
    assert.equal((await doctor(home, ["--json"])).code, 0);
    assert.deepEqual(await snapshot(home), pristine);

    const cache = await registerSource(sandbox);
    await mkdir(cache, { recursive: true });
    await mkdir(path.join(sandbox.cacheDirectory, "stale.1.tmp"), { recursive: true });
    await mkdir(path.join(stateDirectory, "sources.json.lock"), { recursive: true });
    await writeFile(path.join(stateDirectory, "packages.json"), "{ not json");
    await mkdir(path.join(stateDirectory, "apps"), { recursive: true });
    await writeFile(path.join(stateDirectory, "apps", "bad.json"), "{}");
    await mkdir(path.join(home, ".claude", "skills"), { recursive: true });
    await directoryLink(path.join(home, "gone"), path.join(home, ".claude", "skills", "gone"));
    const { packageRoot } = await npmGlobalInstall(home, false);
    const populated = await snapshot(home);
    const result = await doctor(home, [], { packageRoot, platform: "linux" });
    assert.equal(result.code, 1);
    assert.deepEqual(await snapshot(home), populated);
  });
});

test("doctor prints findings grouped by area with their next action", async () => {
  await withSandbox(async ({ home, stateDirectory }) => {
    await mkdir(stateDirectory, { recursive: true });
    await writeFile(path.join(stateDirectory, "sources.json"), "{ not json");
    await mkdir(path.join(stateDirectory, "packages.json.lock"), { recursive: true });
    const result = await doctor(home, []);
    assert.equal(result.code, 1);
    assert.deepEqual(result.stderr, []);
    const lines = result.stdout.join("\n").split("\n");
    assert.equal(lines[0], "sources:");
    assert.match(lines[1]!, /^ {2}error sources\.invalid-state: /u);
    assert.match(lines[2]!, /^ {4}next: Repair or delete /u);
    assert.equal(lines[3], "packages:");
    assert.match(lines[4]!, /^ {2}warning packages\.stale-lock: /u);
    assert.equal((await doctor(home, ["--bogus"])).code, 1);
  });
});

interface FixFixture {
  readonly options: CliDependencies["doctorOptions"];
  /** Entries `doctor --fix` removes, relative to home, with the finding that names each. */
  readonly fixable: readonly { readonly id: string; readonly path: string }[];
}

/** A home with every fixable finding, plus problems and entries that must survive a repair. */
async function fixFixture(sandbox: Sandbox): Promise<FixFixture> {
  const { home, stateDirectory, cacheDirectory } = sandbox;
  const mirror = await registerSource(sandbox);
  await mkdir(mirror, { recursive: true });
  await mkdir(path.join(cacheDirectory, "stale.1.tmp"), { recursive: true });
  await mkdir(path.join(cacheDirectory, "abc.lock"), { recursive: true });
  await writeFile(path.join(cacheDirectory, "stale.1.tmp", "partial"), "x");
  await mkdir(path.join(stateDirectory, "sources.json.lock"), { recursive: true });
  await mkdir(path.join(stateDirectory, "packages.json.lock"), { recursive: true });
  const claudeSkills = path.join(home, ".claude", "skills");
  const sharedSkills = path.join(home, ".agents", "skills");
  await mkdir(path.join(claudeSkills, "real-skill"), { recursive: true });
  await writeFile(path.join(claudeSkills, "real-skill", "SKILL.md"), "keep");
  await mkdir(path.join(home, "dev", "live-skill"), { recursive: true });
  await mkdir(sharedSkills, { recursive: true });
  await directoryLink(path.join(home, "dev", "live-skill"), path.join(sharedSkills, "live"));
  await directoryLink(path.join(home, "dev", "gone"), path.join(claudeSkills, "gone"));
  await mkdir(path.join(home, "elsewhere"), { recursive: true });
  await directoryLink(path.join(home, "dev", "gone"), path.join(home, "elsewhere", "dangling"));
  const { packageRoot, scope } = await npmGlobalInstall(home, false);
  await mkdir(path.join(scope, ".agent-depot-Xk2pQ9"), { recursive: true });
  // Problems doctor reports but never repairs.
  await writeFile(path.join(stateDirectory, "packages.json"), "{ not json");
  await mkdir(path.join(stateDirectory, "apps"), { recursive: true });
  await writeFile(path.join(stateDirectory, "apps", "bad.json"), "{}");
  return {
    // `platform: "linux"` only selects the npm layout; state and cache are pinned to the sandbox because win32 keeps them under APPDATA.
    options: {
      packageRoot,
      platform: "linux",
      sourceStatePath: path.join(stateDirectory, "sources.json"),
      packageStateDirectory: stateDirectory,
      sourceCachePath: cacheDirectory,
    },
    fixable: [
      { id: "install.staging-dir", path: path.join(scope, ".agent-depot-Xk2pQ9") },
      { id: "sources.stale-lock", path: path.join(stateDirectory, "sources.json.lock") },
      { id: "packages.stale-lock", path: path.join(stateDirectory, "packages.json.lock") },
      { id: "cache.corrupt-mirror", path: mirror },
      { id: "cache.leftover", path: path.join(cacheDirectory, "stale.1.tmp") },
      { id: "cache.leftover", path: path.join(cacheDirectory, "abc.lock") },
      { id: "skills.broken-link", path: path.join(claudeSkills, "gone") },
    ],
  };
}

/** The snapshot lines that remain once the given absolute paths are removed. */
function without(lines: readonly string[], home: string, removed: readonly string[]): string[] {
  const relatives = removed.map((entry) => path.relative(home, entry));
  return lines.filter((line) => {
    // Paths may contain spaces (win32 keeps state under "Agent Depot"); a link or file line continues after its path with a space.
    const entry = line.slice(line.indexOf(" ") + 1);
    return !relatives.some((gone) => entry.startsWith(gone + " ") || entry === gone || entry.startsWith(gone + path.sep));
  });
}

test("doctor --fix previews exactly the fixable findings and changes nothing without --yes", async () => {
  await withSandbox(async (sandbox) => {
    const fixture = await fixFixture(sandbox);
    const before = await snapshot(sandbox.home);
    const result = await doctor(sandbox.home, ["--fix"], fixture.options);
    assert.equal(result.code, 0);
    assert.deepEqual(result.stderr, []);
    assert.deepEqual(result.stdout.filter((line) => line.startsWith("  remove ")).sort(),
      fixture.fixable.map(({ id, path: target }) => `  remove ${id} ${JSON.stringify(target)}`).sort());
    assert.ok(result.stdout.some((line) => /Nothing was changed/u.test(line) && /--yes/u.test(line)));
    assert.deepEqual(await snapshot(sandbox.home), before);
  });
});

test("doctor --fix --yes removes only the targeted paths and reports what remains", async () => {
  await withSandbox(async (sandbox) => {
    const fixture = await fixFixture(sandbox);
    const before = await snapshot(sandbox.home);
    const result = await doctor(sandbox.home, ["--fix", "--yes"], fixture.options);
    assert.deepEqual(await snapshot(sandbox.home), without(before, sandbox.home, fixture.fixable.map(({ path: target }) => target)));
    const output = result.stdout.join("\n");
    assert.ok(output.includes("no other agent-depot process is running"));
    for (const { id, path: target } of fixture.fixable) assert.ok(output.includes(`  removed ${id} ${JSON.stringify(target)}`), id);
    const remaining = output.slice(output.indexOf("Remaining"));
    for (const id of ["install.missing-shim", "packages.invalid-state", "apps.invalid-recipe", "hosts.cli-missing"]) assert.ok(remaining.includes(id), id);
    for (const id of ["stale-lock", "staging-dir", "cache.leftover", "corrupt-mirror", "broken-link"]) assert.ok(!remaining.includes(id), id);
    assert.equal(result.code, 1);
    const clean = await doctor(sandbox.home, ["--fix", "--yes"], fixture.options);
    assert.ok(clean.stdout.join("\n").includes("Nothing to fix automatically"));
  });
});

test("doctor --fix --yes on a healthy home changes nothing and exits 0", async () => {
  await withSandbox(async ({ home }) => {
    await mkdir(path.join(home, "empty-bin"), { recursive: true });
    const before = await snapshot(home);
    const result = await doctor(home, ["--fix", "--yes"]);
    assert.equal(result.code, 0);
    assert.deepEqual(await snapshot(home), before);
  });
});

test("doctor --fix --json reports the plan, then the repairs, without internal repair data", async () => {
  await withSandbox(async (sandbox) => {
    const fixture = await fixFixture(sandbox);
    const preview = JSON.parse((await doctor(sandbox.home, ["--fix", "--json"], fixture.options)).stdout.join("\n")) as {
      confirmed: boolean; warning: string; repairs: { id: string; path: string }[]; findings: JsonFinding[];
    };
    assert.equal(preview.confirmed, false);
    assert.match(preview.warning, /no other agent-depot process is running/u);
    assert.deepEqual(preview.repairs.map(({ id, path: target }) => [id, target]).sort(), fixture.fixable.map(({ id, path: target }) => [id, target]).sort());
    for (const entry of preview.findings) assert.deepEqual(Object.keys(entry), ["area", "id", "severity", "message", "action"]);
    const applied = JSON.parse((await doctor(sandbox.home, ["--fix", "--yes", "--json"], fixture.options)).stdout.join("\n")) as {
      confirmed: boolean; ok: boolean; warning: string; removed: { path: string }[]; findings: JsonFinding[];
    };
    assert.equal(applied.confirmed, true);
    assert.match(applied.warning, /no other agent-depot process is running/u);
    assert.equal(applied.ok, false);
    assert.deepEqual(applied.removed.map(({ path: target }) => target).sort(), fixture.fixable.map(({ path: target }) => target).sort());
    assert.deepEqual(applied.findings.map(({ id }) => id).sort(), ["apps.invalid-recipe", "hosts.cli-missing", "install.missing-shim", "packages.invalid-state"]);
  });
});

test("doctor --fix removes a link at a corrupt Source mirror without touching its target", async () => {
  await withSandbox(async (sandbox) => {
    const mirror = await registerSource(sandbox);
    const outside = path.join(sandbox.home, "outside");
    await mkdir(outside, { recursive: true });
    await writeFile(path.join(outside, "keep.txt"), "keep");
    await mkdir(sandbox.cacheDirectory, { recursive: true });
    await directoryLink(outside, mirror);
    await doctor(sandbox.home, ["--fix", "--yes"]);
    assert.equal(await lstat(mirror).then(() => true, () => false), false);
    assert.equal(await readFile(path.join(outside, "keep.txt"), "utf8"), "keep");
  });
});

test("doctor --fix usage: --yes needs --fix and flags are not repeated", async () => {
  await withSandbox(async ({ home }) => {
    for (const args of [["--yes"], ["--fix", "--fix"], ["--fix", "--yes", "--yes"], ["--fix", "--bogus"]]) {
      const result = await doctor(home, args);
      assert.equal(result.code, 1, args.join(" "));
      assert.match(result.stderr.join("\n"), /Usage: agent-depot doctor/u);
    }
  });
});

async function planFor(sandbox: Sandbox, fixture: FixFixture, id: string, target: string): Promise<{ repair: PlannedRepair; plan: Awaited<ReturnType<typeof planDoctorFix>> }> {
  const plan = await planDoctorFix({ homeDirectory: sandbox.home, environment: process.env, ...fixture.options });
  const repair = plan.repairs.find((candidate) => candidate.id === id && candidate.path === target);
  assert.ok(repair, `${id} ${target} is planned`);
  return { repair, plan };
}

test("a repair whose target changed type since the preview is refused and leaves the new entry alone", async () => {
  await withSandbox(async (sandbox) => {
    const fixture = await fixFixture(sandbox);
    const leftover = path.join(sandbox.cacheDirectory, "stale.1.tmp");
    const { plan } = await planFor(sandbox, fixture, "cache.leftover", leftover);
    const outside = path.join(sandbox.home, "outside");
    await mkdir(outside, { recursive: true });
    await writeFile(path.join(outside, "keep.txt"), "keep");
    await rm(leftover, { recursive: true });
    await directoryLink(outside, leftover);
    const result = await applyDoctorFix(plan);
    assert.deepEqual(result.refused.map(({ path: target }) => target), [leftover]);
    assert.match(result.refused[0]!.reason, /changed/u);
    assert.equal((await lstat(leftover)).isSymbolicLink(), true);
    assert.equal(await readFile(path.join(outside, "keep.txt"), "utf8"), "keep");
    assert.equal(result.removed.some(({ path: target }) => target === leftover), false);
    assert.equal(await lstat(path.join(sandbox.cacheDirectory, "abc.lock")).then(() => true, () => false), false);
  });
});

test("a dangling Skill link that resolves again before apply is refused", async () => {
  await withSandbox(async (sandbox) => {
    const fixture = await fixFixture(sandbox);
    const link = path.join(sandbox.home, ".claude", "skills", "gone");
    const { plan } = await planFor(sandbox, fixture, "skills.broken-link", link);
    await mkdir(path.join(sandbox.home, "dev", "gone"), { recursive: true });
    const result = await applyDoctorFix(plan);
    assert.deepEqual(result.refused.map(({ path: target }) => target), [link]);
    assert.equal((await lstat(link)).isSymbolicLink(), true);
  });
});

test("a repair that escapes its root, lexically or through a linked parent, is refused", async () => {
  await withSandbox(async (sandbox) => {
    const fixture = await fixFixture(sandbox);
    const { repair, plan } = await planFor(sandbox, fixture, "cache.leftover", path.join(sandbox.cacheDirectory, "stale.1.tmp"));
    const outside = path.join(sandbox.home, "outside");
    await mkdir(path.join(outside, "victim"), { recursive: true });
    const linked = path.join(sandbox.cacheDirectory, "linked");
    await directoryLink(outside, linked);
    // Every target is an existing directory of the planned kind, so only containment can refuse it.
    const asDirectory = (target: string): PlannedRepair => ({ ...repair, kind: "directory", path: target });
    const escaping = [
      asDirectory(path.join(sandbox.cacheDirectory, "..", "outside", "victim")),
      asDirectory(path.join(linked, "victim")),
      asDirectory(sandbox.cacheDirectory),
    ];
    const result = await applyDoctorFix({ ...plan, repairs: escaping });
    assert.equal(result.removed.length, 0);
    assert.equal(result.refused.length, 3);
    assert.match(result.refused[0]!.reason, /not inside/u);
    assert.match(result.refused[1]!.reason, /through a link/u);
    assert.match(result.refused[2]!.reason, /not inside/u);
    assert.equal((await lstat(path.join(outside, "victim"))).isDirectory(), true);
    assert.equal((await lstat(sandbox.cacheDirectory)).isDirectory(), true);
  });
});
