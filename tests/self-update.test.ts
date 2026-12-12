import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { runCli } from "../src/cli.js";
import { createPortableExecutableResolver } from "../src/executable-resolution.js";
import { runProcess } from "../src/process-runner.js";
import { createSelfUpdateOperations, type SelfUpdateOperations } from "../src/self-update.js";

interface Fixture {
  readonly root: string;
  readonly packageRoot: string;
  readonly projectRoot: string;
  readonly globalRoot: string;
  readonly npmPath: string;
  readonly calls: { readonly executable: string; readonly args: readonly string[]; readonly timeoutMs?: number }[];
  readonly fetchUrls: string[];
}

async function fixture(): Promise<Fixture> {
  const root = await mkdtemp(path.join(tmpdir(), "agent-depot-self-update-"));
  const packageRoot = path.join(root, "global", "node_modules", "@iseoane", "agent-depot");
  const projectRoot = path.join(root, "project");
  const globalRoot = path.join(root, "global", "node_modules");
  const npmPath = path.join(root, "lib", "node_modules", "npm", "bin", "npm-cli.js");
  await mkdir(packageRoot, { recursive: true });
  await mkdir(path.dirname(npmPath), { recursive: true });
  await writeFile(npmPath, "fixture executable");
  const calls: { executable: string; args: readonly string[]; timeoutMs?: number }[] = [];
  const fetchUrls: string[] = [];
  return { root, packageRoot, projectRoot, globalRoot, npmPath, calls, fetchUrls };
}

/** npm's global bin directory for a global root: `<prefix>` on Windows, `<prefix>/bin` elsewhere. */
function globalBinDir(globalRoot: string, platform: NodeJS.Platform): string {
  return platform === "win32" ? path.dirname(globalRoot) : path.join(path.dirname(path.dirname(globalRoot)), "bin");
}

interface InstallOutcome {
  readonly installedVersion?: string;
  readonly shims?: readonly string[];
  readonly timedOut?: boolean;
  readonly stagingDir?: string;
}

/** What a finished `npm install --global` leaves on disk. */
async function simulateInstall(setup: Fixture, requested: string, platform: NodeJS.Platform, outcome: InstallOutcome): Promise<void> {
  await writeFile(path.join(setup.packageRoot, "package.json"), JSON.stringify({ name: "@iseoane/agent-depot", version: outcome.installedVersion ?? requested }));
  const binDir = globalBinDir(setup.globalRoot, platform);
  await mkdir(binDir, { recursive: true });
  const defaultShims = platform === "win32" ? ["agent-depot", "agent-depot.cmd", "agent-depot.ps1"] : ["agent-depot"];
  for (const shim of outcome.shims ?? defaultShims) await writeFile(path.join(binDir, shim), "shim");
  if (outcome.stagingDir !== undefined) await mkdir(path.join(path.dirname(setup.packageRoot), outcome.stagingDir), { recursive: true });
}

function operations(
  setup: Fixture,
  options: { readonly packageRoot?: string; readonly packageVersion?: string; readonly latest?: string; readonly rootExitCode?: number; readonly installExitCode?: number; readonly executable?: string; readonly platform?: NodeJS.Platform } & InstallOutcome = {},
) {
  return createSelfUpdateOperations({
    packageName: "@iseoane/agent-depot",
    packageVersion: options.packageVersion ?? "0.5.1",
    packageRoot: options.packageRoot ?? setup.packageRoot,
    ...(options.platform === undefined ? {} : { platform: options.platform }),
    resolveExecutable: async () => ({ executable: options.executable ?? setup.npmPath, blocked: false }),
    run: async (executable, args, runOptions) => {
      setup.calls.push({ executable, args, ...(runOptions?.timeoutMs === undefined ? {} : { timeoutMs: runOptions.timeoutMs }) });
      if (args[0] === "root") {
        return { code: options.rootExitCode ?? 0, signal: null, stdout: Buffer.from(setup.globalRoot), stderr: "", outputTooLarge: false };
      }
      const timedOut = options.timedOut === true;
      const code = timedOut ? null : options.installExitCode ?? 0;
      await simulateInstall(setup, options.latest ?? "0.6.0", options.platform ?? process.platform, options);
      return { code, signal: timedOut ? "SIGTERM" : null, stdout: Buffer.alloc(0), stderr: "", outputTooLarge: false, ...(timedOut ? { timedOut } : {}) };
    },
    fetch: async (input) => {
      setup.fetchUrls.push(String(input));
      return new Response(JSON.stringify({ version: options.latest ?? "0.6.0" }), { status: 200 });
    },
  });
}

test("checks current status with the real npm CLI and a temporary global prefix without installing", async (t) => {
  const setup = await fixture();
  t.after(() => rm(setup.root, { recursive: true, force: true }));
  const prefix = path.join(setup.root, "npm-prefix");
  const previousPrefix = process.env.npm_config_prefix;
  process.env.npm_config_prefix = prefix;
  t.after(() => {
    if (previousPrefix === undefined) delete process.env.npm_config_prefix;
    else process.env.npm_config_prefix = previousPrefix;
  });

  const resolveExecutable = createPortableExecutableResolver();
  const npm = await resolveExecutable("npm");
  if (npm.blocked || npm.executable === undefined) {
    t.skip("npm is not available as a runnable executable");
    return;
  }
  const target = await realpath(npm.executable).catch(() => undefined);
  if (target === undefined || path.basename(target) !== "npm-cli.js" || path.basename(path.dirname(target)) !== "bin" || path.basename(path.dirname(path.dirname(target))) !== "npm") {
    t.skip("npm does not resolve to the verified npm CLI script on this platform");
    return;
  }

  const rootResult = await runProcess(npm.executable, ["root", "--global", "--silent", "--logs-max=0", "--no-update-notifier"], {
    captureStdout: true,
    maxOutputBytes: 4096,
    timeoutMs: 30_000,
  });
  assert.equal(rootResult.code, 0, rootResult.stderr);
  const globalRoot = rootResult.stdout.toString("utf8").trim();
  assert.ok(globalRoot.startsWith(`${setup.root}${path.sep}`));
  const packageRoot = path.join(globalRoot, "@iseoane", "agent-depot");
  await mkdir(packageRoot, { recursive: true });
  const before = await readdir(packageRoot);
  const fetchUrls: string[] = [];
  const selfUpdate = createSelfUpdateOperations({
    packageName: "@iseoane/agent-depot",
    packageVersion: "0.5.1",
    packageRoot,
    fetch: async (input) => {
      fetchUrls.push(String(input));
      return new Response(JSON.stringify({ version: "0.5.1" }), { status: 200 });
    },
  });

  assert.deepEqual(await selfUpdate.check(), { kind: "current", current: "0.5.1", latest: "0.5.1" });
  assert.deepEqual(fetchUrls, ["https://registry.npmjs.org/@iseoane%2Fagent-depot/latest"]);
  assert.deepEqual(await readdir(packageRoot), before);
});

test("checks npm global provenance before reading the registry and pins a confirmed update", async (t) => {
  const setup = await fixture();
  t.after(() => rm(setup.root, { recursive: true, force: true }));

  const selfUpdate = operations(setup);
  assert.deepEqual(await selfUpdate.check(), { kind: "available", current: "0.5.1", latest: "0.6.0" });
  assert.deepEqual(setup.fetchUrls, ["https://registry.npmjs.org/@iseoane%2Fagent-depot/latest"]);
  assert.deepEqual(setup.calls[0]?.args, ["root", "--global", "--silent", "--logs-max=0", "--no-update-notifier"]);

  await selfUpdate.apply("0.6.0");
  assert.deepEqual({ executable: setup.calls[2]?.executable, args: setup.calls[2]?.args }, {
    executable: setup.npmPath,
    args: [
      "install", "--global", "--no-audit", "--no-fund", "--no-update-notifier", "--logs-max=0", "--ignore-scripts", "--prefer-online",
      "--registry=https://registry.npmjs.org/", "@iseoane/agent-depot@0.6.0",
    ],
  });
});

test("refuses npm-path shims whose global package root is not this installation", async (t) => {
  const setup = await fixture();
  t.after(() => rm(setup.root, { recursive: true, force: true }));
  const selfUpdate = operations(setup, { packageRoot: setup.root });

  assert.deepEqual(await selfUpdate.check(), {
    kind: "unsupported",
    reason: "this CLI is not verified in npm's global package directory",
  });
  assert.deepEqual(setup.fetchUrls, []);
  await assert.rejects(selfUpdate.apply("0.6.0"), /not verified in npm's global package directory/u);
  assert.equal(setup.calls.length, 2);
  assert.ok(setup.calls.every(({ args }) => args[0] === "root"));
});

test("refuses npm-linked local Git checkouts even when npm reports the link as global", async (t) => {
  const setup = await fixture();
  t.after(() => rm(setup.root, { recursive: true, force: true }));
  await rm(setup.packageRoot, { recursive: true });
  await mkdir(setup.projectRoot);
  await symlink(setup.projectRoot, setup.packageRoot, process.platform === "win32" ? "junction" : "dir");

  assert.deepEqual(await operations(setup, { packageRoot: setup.projectRoot }).check(), {
    kind: "unsupported",
    reason: "this CLI is not verified in npm's global package directory",
  });
  assert.deepEqual(setup.calls.map(({ args }) => args[0]), ["root"]);
  assert.deepEqual(setup.fetchUrls, []);
});

const UNSUPPORTED = { kind: "unsupported", reason: "this CLI is not verified in npm's global package directory" } as const;

test("does not trust an arbitrary npm PATH shim without a sibling npm-cli.js as installation provenance", async (t) => {
  const setup = await fixture();
  t.after(() => rm(setup.root, { recursive: true, force: true }));
  const shim = path.join(setup.root, "elsewhere", "bin", "npm");
  await mkdir(path.dirname(shim), { recursive: true });
  await writeFile(shim, "arbitrary PATH shim");

  assert.deepEqual(await operations(setup, { executable: shim, platform: "linux" }).check(), {
    kind: "unsupported",
    reason: "this CLI is not verified in npm's global package directory",
  });
  assert.deepEqual(setup.calls, []);
  assert.deepEqual(setup.fetchUrls, []);
});

// mise replaces `<prefix>/bin/npm` with a script that runs `<prefix>/lib/node_modules/npm/bin/npm-cli.js`.
async function wrapperNpmFixture(setup: Fixture, name = "npm"): Promise<string> {
  const wrapper = path.join(setup.root, "bin", name);
  await mkdir(path.dirname(wrapper), { recursive: true });
  await writeFile(wrapper, "#!/usr/bin/env bash\nexec node npm-cli.js \"$@\"\n");
  return wrapper;
}

test("accepts a non-symlink npm wrapper with a sibling npm-cli.js and runs the wrapper", async (t) => {
  const setup = await fixture();
  t.after(() => rm(setup.root, { recursive: true, force: true }));
  const wrapper = await wrapperNpmFixture(setup);
  const selfUpdate = operations(setup, { executable: wrapper, platform: "linux" });

  assert.deepEqual(await selfUpdate.check(), { kind: "available", current: "0.5.1", latest: "0.6.0" });
  assert.deepEqual(setup.calls.map(({ executable, args }) => [executable, args[0]]), [[wrapper, "root"]]);
  await selfUpdate.apply("0.6.0");
  assert.deepEqual(setup.calls.map(({ executable, args }) => [executable, args[0]]), [[wrapper, "root"], [wrapper, "root"], [wrapper, "install"]]);
});

test("refuses npm wrappers whose sibling npm-cli.js has the wrong shape, non-npm names, and foreign package roots", async (t) => {
  const setup = await fixture();
  t.after(() => rm(setup.root, { recursive: true, force: true }));

  const yarn = await wrapperNpmFixture(setup, "yarn");
  assert.deepEqual(await operations(setup, { executable: yarn, platform: "linux" }).check(), UNSUPPORTED);
  assert.deepEqual(setup.calls, []);

  const wrapper = await wrapperNpmFixture(setup);
  assert.deepEqual(await operations(setup, { executable: wrapper, platform: "linux", packageRoot: setup.root }).check(), UNSUPPORTED);
  assert.deepEqual(setup.calls.map(({ args }) => args[0]), ["root"]);
  setup.calls.length = 0;

  if (process.platform !== "win32") {
    const evil = path.join(setup.root, "evil.js");
    await writeFile(evil, "not npm");
    await rm(setup.npmPath);
    await symlink(evil, setup.npmPath);
    assert.deepEqual(await operations(setup, { executable: wrapper, platform: "linux" }).check(), UNSUPPORTED);
    assert.deepEqual(setup.calls, []);
  }
  assert.deepEqual(setup.fetchUrls, []);
});

async function windowsNpmFixture(setup: Fixture, options: { readonly shim?: string; readonly withCli?: boolean } = {}): Promise<string> {
  const dir = path.join(setup.root, "nodejs");
  const shim = path.join(dir, options.shim ?? "npm.cmd");
  await mkdir(path.join(dir, "node_modules", "npm", "bin"), { recursive: true });
  await writeFile(shim, "@echo off");
  if (options.withCli !== false) await writeFile(path.join(dir, "node_modules", "npm", "bin", "npm-cli.js"), "fixture executable");
  return shim;
}

function windowsOperations(setup: Fixture, shim: string, packageRoot?: string) {
  return createSelfUpdateOperations({
    packageName: "@iseoane/agent-depot",
    packageVersion: "0.5.1",
    packageRoot: packageRoot ?? setup.packageRoot,
    platform: "win32",
    resolveExecutable: async () => ({ executable: shim, blocked: false }),
    run: async (executable, args) => {
      setup.calls.push({ executable, args });
      return { code: 0, signal: null, stdout: Buffer.from(setup.globalRoot), stderr: "", outputTooLarge: false };
    },
    fetch: async (input) => {
      setup.fetchUrls.push(String(input));
      return new Response(JSON.stringify({ version: "0.6.0" }), { status: 200 });
    },
  });
}


test("accepts a win32 npm.cmd shim with a sibling npm-cli.js (case-insensitive) and still checks the global root", async (t) => {
  const setup = await fixture();
  t.after(() => rm(setup.root, { recursive: true, force: true }));

  for (const name of ["npm.cmd", "NPM.CMD"]) {
    const shim = await windowsNpmFixture(setup, { shim: name });
    setup.calls.length = 0;
    assert.deepEqual(await windowsOperations(setup, shim).check(), { kind: "available", current: "0.5.1", latest: "0.6.0" });
    assert.deepEqual(setup.calls.map(({ executable, args }) => [executable, args[0]]), [[shim, "root"]]);
  }
});

test("refuses win32 npm.cmd shims without a sibling npm-cli.js, non-npm .cmd files, and foreign package roots", async (t) => {
  const setup = await fixture();
  t.after(() => rm(setup.root, { recursive: true, force: true }));

  const noCli = await windowsNpmFixture(setup, { withCli: false });
  assert.deepEqual(await windowsOperations(setup, noCli).check(), UNSUPPORTED);
  assert.deepEqual(setup.calls, []);

  const other = await windowsNpmFixture(setup, { shim: "yarn.cmd" });
  await writeFile(path.join(path.dirname(other), "node_modules", "npm", "bin", "npm-cli.js"), "fixture executable");
  assert.deepEqual(await windowsOperations(setup, other).check(), UNSUPPORTED);
  assert.deepEqual(setup.calls, []);

  const shim = path.join(setup.root, "nodejs", "npm.cmd");
  assert.deepEqual(await windowsOperations(setup, shim, setup.root).check(), UNSUPPORTED);
  assert.deepEqual(setup.calls.map(({ args }) => args[0]), ["root"]);
  assert.deepEqual(setup.fetchUrls, []);
});

test("treats current, prerelease, and older registry versions without downgrading", async (t) => {
  const setup = await fixture();
  t.after(() => rm(setup.root, { recursive: true, force: true }));

  assert.deepEqual(await operations(setup, { latest: "0.5.1+registry.1" }).check(), {
    kind: "current", current: "0.5.1", latest: "0.5.1+registry.1",
  });
  assert.deepEqual(await operations(setup, { packageVersion: "1.0.0-rc.1", latest: "1.0.0-rc.2" }).check(), {
    kind: "available", current: "1.0.0-rc.1", latest: "1.0.0-rc.2",
  });
  assert.deepEqual(await operations(setup, { packageVersion: "1.0.0", latest: "0.9.9" }).check(), {
    kind: "ahead", current: "1.0.0", latest: "0.9.9",
  });
});

test("rejects invalid registry versions and npm root failures before any install", async (t) => {
  const setup = await fixture();
  t.after(() => rm(setup.root, { recursive: true, force: true }));

  const invalid = operations(setup, { latest: "01.2.3" });
  await assert.rejects(invalid.check(), /Invalid semantic version/u);
  await assert.rejects(invalid.apply("01.2.3"), /Refusing invalid Agent Depot version/u);
  await assert.rejects(invalid.apply("0.5.0"), /Refusing to downgrade/u);
  assert.equal(setup.calls.length, 1);

  const failedRoot = operations(setup, { rootExitCode: 1 });
  assert.equal((await failedRoot.check()).kind, "unsupported");
  assert.ok(setup.calls.every(({ args }) => args[0] === "root"));
});

test("previews without applying until --yes and gives manual guidance when unsupported", async () => {
  const output: string[] = [];
  const errors: string[] = [];
  const calls: string[] = [];
  const available: SelfUpdateOperations = {
    async check() { return { kind: "available", current: "0.5.1", latest: "0.6.0" }; },
    async apply(version) { calls.push(version); },
  };
  const dependencies = { selfUpdateOperations: available, stdout: (line: string) => output.push(line), stderr: (line: string) => errors.push(line) };

  assert.equal(await runCli(["self", "update"], dependencies), 1);
  assert.match(output.join("\n"), /Preview: update Agent Depot from 0\.5\.1 to 0\.6\.0/u);
  assert.match(output.join("\n"), /--ignore-scripts.*--registry=https:\/\/registry\.npmjs\.org/u);
  assert.match(errors.join("\n"), /rerun with --yes/u);
  assert.equal(calls.length, 0);

  output.length = 0;
  errors.length = 0;
  assert.equal(await runCli(["self", "update", "--yes"], dependencies), 0);
  assert.deepEqual(calls, ["0.6.0"]);

  output.length = 0;
  const current: SelfUpdateOperations = {
    async check() { return { kind: "current", current: "0.6.0", latest: "0.6.0" }; },
    async apply(version) { calls.push(version); },
  };
  assert.equal(await runCli(["self", "update"], {
    selfUpdateOperations: current,
    stdout: (line: string) => output.push(line),
    stderr: (line: string) => errors.push(line),
  }), 0);
  assert.deepEqual(calls, ["0.6.0"]);
  assert.deepEqual(output, ["Agent Depot 0.6.0 is current"]);

  output.length = 0;
  const unsupported: SelfUpdateOperations = {
    async check() { return { kind: "unsupported", reason: "unknown manager" }; },
    async apply() { throw new Error("unsupported update must not run"); },
  };
  assert.equal(await runCli(["self", "update", "--yes"], {
    selfUpdateOperations: unsupported,
    stdout: (line: string) => output.push(line),
    stderr: (line: string) => errors.push(line),
  }), 0);
  assert.match(output.join("\n"), /package manager that installed it/u);
  assert.match(output.join("\n"), /pnpm add --global/u);

  output.length = 0;
  errors.length = 0;
  const failedUpdate: SelfUpdateOperations = {
    async check() { return { kind: "available", current: "0.5.1", latest: "0.6.0" }; },
    async apply() { throw new Error("npm global update exited with code 1"); },
  };
  assert.equal(await runCli(["self", "update", "--yes"], {
    selfUpdateOperations: failedUpdate,
    stdout: (line: string) => output.push(line),
    stderr: (line: string) => errors.push(line),
  }), 1);
  assert.equal(output.some((line) => line.startsWith("Updated Agent Depot")), false);
  assert.match(errors.join("\n"), /npm global update exited with code 1/u);
});

test("reports npm update failures instead of claiming success", async (t) => {
  const setup = await fixture();
  t.after(() => rm(setup.root, { recursive: true, force: true }));
  const selfUpdate = operations(setup, { installExitCode: 1 });
  assert.deepEqual(await selfUpdate.check(), { kind: "available", current: "0.5.1", latest: "0.6.0" });
  await assert.rejects(selfUpdate.apply("0.6.0"), /npm global update exited with code 1/u);
  assert.equal(setup.calls.at(-1)?.args[0], "install");
});

test("gives the npm install its own long timeout while keeping quick npm queries at 30 seconds", async (t) => {
  const setup = await fixture();
  t.after(() => rm(setup.root, { recursive: true, force: true }));
  await operations(setup).apply("0.6.0");

  const timeouts = setup.calls.map(({ args, timeoutMs }) => [args[0], timeoutMs]);
  assert.deepEqual(timeouts, [["root", 30_000], ["install", 600_000]]);
});

test("a timed-out install reports that the global install may be incomplete, the recovery command and leftover staging directories", async (t) => {
  const setup = await fixture();
  t.after(() => rm(setup.root, { recursive: true, force: true }));
  const selfUpdate = operations(setup, { timedOut: true, stagingDir: ".agent-depot-eGXOlK6N" });

  await assert.rejects(selfUpdate.apply("0.6.0"), (error: Error) => {
    assert.match(error.message, /npm global update timed out/u);
    assert.match(error.message, /global install may be incomplete/u);
    assert.ok(error.message.includes("npm install -g @iseoane/agent-depot@0.6.0"));
    assert.ok(error.message.includes(path.join(path.dirname(setup.packageRoot), ".agent-depot-eGXOlK6N")));
    return true;
  });
  assert.deepEqual(await readdir(path.dirname(setup.packageRoot)), [".agent-depot-eGXOlK6N", "agent-depot"]);
});

test("a failed install also names the recovery command", async (t) => {
  const setup = await fixture();
  t.after(() => rm(setup.root, { recursive: true, force: true }));

  await assert.rejects(operations(setup, { installExitCode: 1 }).apply("0.6.0"), (error: Error) => {
    assert.match(error.message, /npm global update exited with code 1/u);
    assert.ok(error.message.includes("npm install -g @iseoane/agent-depot@0.6.0"));
    return true;
  });
});

for (const platform of ["win32", "linux"] as const) {
  test(`${platform}: a successful install with the requested version and all bin shims passes`, async (t) => {
    const setup = await fixture();
    t.after(() => rm(setup.root, { recursive: true, force: true }));
    await operations(setup, { platform }).apply("0.6.0");
  });

  test(`${platform}: a successful install that left a missing bin shim is a failure`, async (t) => {
    const setup = await fixture();
    t.after(() => rm(setup.root, { recursive: true, force: true }));
    const missing = platform === "win32" ? ["agent-depot", "agent-depot.ps1"] : [];

    await assert.rejects(operations(setup, { platform, shims: missing }).apply("0.6.0"), (error: Error) => {
      assert.match(error.message, /global install may be incomplete/u);
      assert.match(error.message, platform === "win32" ? /agent-depot\.cmd/u : /agent-depot/u);
      assert.ok(error.message.includes("npm install -g @iseoane/agent-depot@0.6.0"));
      return true;
    });
  });
}

test("a successful install that left a different package version is a failure", async (t) => {
  const setup = await fixture();
  t.after(() => rm(setup.root, { recursive: true, force: true }));

  await assert.rejects(operations(setup, { installedVersion: "0.5.1" }).apply("0.6.0"), (error: Error) => {
    assert.match(error.message, /0\.5\.1/u);
    assert.match(error.message, /0\.6\.0/u);
    assert.match(error.message, /global install may be incomplete/u);
    return true;
  });
});

test("rejects unsupported self subcommands and update options", async () => {
  const errors: string[] = [];
  assert.equal(await runCli(["self", "update", "--force"], { stderr: (line) => errors.push(line) }), 1);
  assert.match(errors.join("\n"), /Usage: agent-depot self update/u);

  errors.length = 0;
  assert.equal(await runCli(["self", "check"], { stderr: (line) => errors.push(line) }), 1);
  assert.match(errors.join("\n"), /Usage: agent-depot self update/u);
});

const MISE_REASON = "this CLI was installed by mise, not in npm's global package directory";

async function miseInstall(dataDir: string, version = "0.6.20"): Promise<{ readonly versionRoot: string; readonly packageRoot: string }> {
  const versionRoot = path.join(dataDir, "installs", "npm-iseoane-agent-depot", version);
  const packageRoot = path.join(versionRoot, "node_modules", "@iseoane", "agent-depot");
  await mkdir(packageRoot, { recursive: true });
  return { versionRoot, packageRoot };
}

test("recognizes a mise npm-backend install, also through its latest symlink, and still refuses to update it", async (t) => {
  const setup = await fixture();
  t.after(() => rm(setup.root, { recursive: true, force: true }));
  const { versionRoot, packageRoot } = await miseInstall(path.join(setup.root, ".local", "share", "mise"));
  const latest = path.join(path.dirname(versionRoot), "latest");
  await symlink(versionRoot, latest, process.platform === "win32" ? "junction" : "dir");
  const viaLatest = path.join(latest, "node_modules", "@iseoane", "agent-depot");

  for (const root of [packageRoot, viaLatest]) {
    const selfUpdate = operations(setup, { packageRoot: root });
    assert.deepEqual(await selfUpdate.check(), { kind: "unsupported", reason: MISE_REASON, installer: "mise" });
    await assert.rejects(selfUpdate.apply("0.6.0"), /installed by mise/u);
  }
  assert.equal(setup.fetchUrls.length, 0);
});

test("recognizes a mise install under MISE_DATA_DIR and leaves unrelated installs as before", async (t) => {
  const setup = await fixture();
  t.after(() => rm(setup.root, { recursive: true, force: true }));
  const dataDir = path.join(setup.root, "custom-data");
  const { packageRoot } = await miseInstall(dataDir);

  const custom = createSelfUpdateOperations({
    packageName: "@iseoane/agent-depot",
    packageVersion: "0.5.1",
    packageRoot,
    env: { MISE_DATA_DIR: dataDir },
    resolveExecutable: async () => ({ executable: undefined, blocked: false }),
  });
  assert.deepEqual(await custom.check(), { kind: "unsupported", reason: MISE_REASON, installer: "mise" });

  const link = path.join(setup.root, "data-link");
  await symlink(dataDir, link, process.platform === "win32" ? "junction" : "dir");
  const linked = createSelfUpdateOperations({
    packageName: "@iseoane/agent-depot",
    packageVersion: "0.5.1",
    packageRoot,
    env: { MISE_DATA_DIR: link },
    resolveExecutable: async () => ({ executable: undefined, blocked: false }),
  });
  assert.deepEqual(await linked.check(), { kind: "unsupported", reason: MISE_REASON, installer: "mise" });

  const unset = createSelfUpdateOperations({
    packageName: "@iseoane/agent-depot",
    packageVersion: "0.5.1",
    packageRoot,
    env: {},
    resolveExecutable: async () => ({ executable: undefined, blocked: false }),
  });
  assert.deepEqual(await unset.check(), UNSUPPORTED);

  const other = path.join(setup.root, "tools", "installs", "npm-iseoane-agent-depot", "1", "node_modules", "@iseoane", "agent-depot");
  await mkdir(other, { recursive: true });
  assert.deepEqual(await operations(setup, { packageRoot: other }).check(), UNSUPPORTED);
  assert.deepEqual((await operations(setup).check()).kind, "available");
});

test("prints the mise update command for a mise install", async () => {
  const output: string[] = [];
  const mise: SelfUpdateOperations = {
    async check() { return { kind: "unsupported", reason: MISE_REASON, installer: "mise" }; },
    async apply() { throw new Error("unsupported update must not run"); },
  };
  assert.equal(await runCli(["self", "update", "--yes"], { selfUpdateOperations: mise, stdout: (line: string) => output.push(line), stderr: () => {} }), 0);
  assert.deepEqual(output, [
    `Self-update is unavailable: ${MISE_REASON}`,
    "Update it with mise:",
    "  mise use --global npm:@iseoane/agent-depot@latest",
    "If mise's minimum_release_age keeps an older version, set minimum_release_age = \"0s\" on this tool's entry in mise's config.",
  ]);
});
