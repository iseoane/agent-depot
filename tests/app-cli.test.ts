import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, writeFile, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runCli } from "../src/cli.js";
import { createAppOperations } from "../src/app-flow.js";
import { recordingProgress } from "./progress-fixtures.js";

test("CLI schema, validation approval and listing use the shared core", async () => {
  const fixture = await mkdtemp(path.join(tmpdir(), "app-cli-"));
  const root = path.join(fixture, "workspace");
  await mkdir(root);
  try {
    const file = path.join(root, "example.json");
    await writeFile(file, JSON.stringify({
      name: "example",
      install: { argv: ["example", "install"] },
      update: { manual: "update" },
      uninstall: { manual: "remove" },
      version: {
        argv: ["example", "--version"],
        pattern: "(1.2.3)"
      },
      latest: {
        argv: ["example", "latest"],
        pattern: "(2.0.0)"
      },
      setup: { pi: { argv: ["example", "setup"] } }
    }));
    let calls = 0;
    const appOperations = createAppOperations({
      recipesDirectory: root,
      resolveExecutable: async () => "/usr/bin/example",
      runner: async () => {
        calls++;
        return {
          code: 0,
          signal: null,
          stdout: Buffer.from("1.2.3"),
          stderr: "",
          outputTooLarge: false
        };
      }
    });
    const lines: string[] = [];
    const deps = {
      appOperations,
      stdout: (line: string) => lines.push(line),
      stderr: (line: string) => lines.push(line)
    };
    assert.equal(await runCli(["app", "schema"], deps), 0);
    assert.equal(JSON.parse(lines.join("\n")).type, "object");
    lines.length = 0;
    assert.equal(await runCli(["app", "validate", file], deps), 0);
    assert.equal(calls, 0);
    assert.ok(lines.some(line => line.includes("latest")));
    assert.ok(lines.some(line => line.includes("setup.pi")));
    lines.length = 0;
    assert.equal(await runCli(["app", "validate", file, "--yes"], deps), 1);
    assert.equal(calls, 0);
    assert.equal(await runCli(["app", "approve", "example"], deps), 0);
    assert.equal(calls, 0);
    assert.equal((await appOperations.inspect((await appOperations.load())[0]!)).status, "needs approval");
    assert.equal(await runCli(["app", "approve", "example", "--yes"], deps), 0);
    assert.equal(calls, 1);
    assert.equal(await runCli(["app", "list"], deps), 0);
    assert.ok(lines.some(line => line === ["example", "installed", "1.2.3", "/usr/bin/example"].join("\t")));
    assert.ok(lines.includes("Manual (never executed): update"));
    assert.equal(await runCli(["app", "list", "--yes"], deps), 1);
  } finally {
    await rm(fixture, {
      recursive: true,
      force: true
    });
  }
});

test("validate reports invalid and other-platform files without running commands", async () => {
  const fixture = await mkdtemp(path.join(tmpdir(), "app-cli-"));
  const root = path.join(fixture, "workspace");
  await mkdir(root);
  try {
    const other = path.join(root, "other.json");
    const invalid = path.join(root, "invalid.json");
    await writeFile(other, JSON.stringify({
      name: "other",
      platform: "windows",
      install: { manual: "install" },
      update: { manual: "update" },
      uninstall: { manual: "remove" },
      version: {
        argv: ["other", "--version"],
        pattern: "(v1)"
      }
    }));
    await writeFile(invalid, "{broken");
    const appOperations = createAppOperations({
      recipesDirectory: root,
      platform: "linux",
      runner: async () => {
        assert.fail("must not run");
      }
    });
    const lines: string[] = [];
    assert.equal(await runCli(["app", "validate", other, invalid], {
      appOperations,
      stdout: line => lines.push(line)
    }), 1);
    assert.ok(lines.some(line => line.includes("not applicable here")));
    assert.ok(lines.some(line => line.includes("invalid")));
  } finally {
    await rm(fixture, {
      recursive: true,
      force: true
    });
  }
});

test("approval of an unknown name is a normal failure, and CLI rejects extra arguments", async () => {
  const fixture = await mkdtemp(path.join(tmpdir(), "app-cli-errors-"));
  const root = path.join(fixture, "workspace");
  await mkdir(root);
  try {
    const appOperations = createAppOperations({ recipesDirectory: root });
    const errors: string[] = [];
    const deps = {
      appOperations,
      stdout: () => {
      },
      stderr: (line: string) => errors.push(line)
    };
    assert.equal(await runCli(["app", "approve", "missing", "--yes"], deps), 1);
    assert.match(errors.pop()!, /^Error: No applicable recipe found$/u);
    for (const args of [
      ["schema", "extra"],
      ["schema", "--unknown"],
      ["list", "extra"],
      ["list", "--unknown"],
      ["approve"],
      ["approve", "one", "two"],
      ["approve", "one", "--unknown"],
      ["approve", "one", "--yes", "--yes"],
      ["validate"],
      ["validate", "one", "--unknown"],
    ]) {
      assert.equal(await runCli(["app", ...args], deps), 1);
      assert.match(errors.pop()!, /^Error: Usage:/u);
    }
  } finally {
    await rm(fixture, {
      recursive: true,
      force: true
    });
  }
});

test("list is empty for a missing directory and shows invalid recipes with reasons", async () => {
  const fixture = await mkdtemp(path.join(tmpdir(), "app-cli-list-"));
  const root = path.join(fixture, "workspace");
  await mkdir(root);
  try {
    const lines: string[] = [];
    assert.equal(await runCli(["app", "list"], {
      appOperations: createAppOperations({ recipesDirectory: path.join(root, "missing") }),
      stdout: line => lines.push(line),
    }), 0);
    assert.equal(lines.length, 0);
    await writeFile(path.join(root, "broken.json"), "{broken");
    await writeFile(path.join(root, "unsupported.json"), JSON.stringify({ extra: true }));
    assert.equal(await runCli(["app", "list"], {
      appOperations: createAppOperations({ recipesDirectory: root }),
      stdout: line => lines.push(line),
    }), 0);
    assert.equal(lines.length, 2);
    assert.ok(lines.every(line => line.split("\t")[1] === "invalid" && line.split("\t")[4]));
    assert.ok(lines.some(line => line.includes("recipe.extra: unsupported recipe field")));
  } finally {
    await rm(fixture, {
      recursive: true,
      force: true
    });
  }
});

test("CLI preview explicitly flags Windows executables on WSL", async () => {
  const fixture = await mkdtemp(path.join(tmpdir(), "app-cli-wsl-"));
  const root = path.join(fixture, "workspace");
  await mkdir(root);
  try {
    const file = path.join(root, "recipe.json");
    await writeFile(file, JSON.stringify({
      name: "example",
      install: { manual: "install" },
      update: { manual: "update" },
      uninstall: { manual: "remove" },
      version: {
        argv: ["example", "--version"],
        pattern: "(v1)"
      },
    }));
    const lines: string[] = [];
    assert.equal(await runCli(["app", "validate", file], {
      appOperations: createAppOperations({
        recipesDirectory: root,
        isWsl: true,
        resolveExecutable: async () => "/mnt/c/x",
        runner: async () => {
          assert.fail("must not run");
        },
      }),
      stdout: line => lines.push(line),
    }), 0);
    assert.ok(lines.includes("will not run (Windows executable on WSL)"));
  } finally {
    await rm(fixture, {
      recursive: true,
      force: true
    });
  }
});

test("CLI install previews before confirmation and manual completion checks without rerunning", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "app-cli-lifecycle-"));
  const directory = path.join(home, "apps");
  await mkdir(directory);
  try {
    await writeFile(path.join(directory, "example.json"), JSON.stringify({
      name: "example", install: { argv: ["example", "install"], manual: "install yourself" },
      update: { manual: "update" }, uninstall: { manual: "remove yourself" },
      version: { argv: ["example", "--version"], pattern: "(1\\.2\\.3)" },
    }));
    const calls: string[][] = [];
    let installed = true;
    const apps = createAppOperations({ recipesDirectory: directory, homeDirectory: home, isWsl: false,
      resolveExecutable: async () => "/usr/bin/example",
      runner: async (_command, args, options) => {
        calls.push([...args]);
        assert.equal(options?.cwd, home);
        if (args[0] === "install") throw Object.assign(new Error("cannot spawn"), { code: "ENOENT" });
        return { code: installed ? 0 : 1, signal: null, stdout: Buffer.from("1.2.3"),
          stderr: "", outputTooLarge: false };
      },
    });
    const lines: string[] = [];
    const deps = { appOperations: apps, stdout: (line: string) => lines.push(line),
      stderr: (line: string) => lines.push(line) };
    assert.equal(await runCli(["app", "install", "example", "--yes"], deps), 1);
    assert.deepEqual(calls, []);
    await apps.approve((await apps.load())[0]!);
    assert.equal(await runCli(["app", "install", "example"], deps), 1);
    assert.deepEqual(calls, []);
    assert.ok(lines.some(line => line.includes('["example","install"]') && line.includes("/usr/bin/example")));
    assert.ok(lines.some(line => line.includes(home) && line.includes(process.platform)));
    assert.equal(await runCli(["app", "install", "example", "--yes"], deps), 1);
    assert.ok(lines.some(line => line.includes("install yourself")));
    assert.ok(lines.some(line => line.includes("--manual-done")));
    assert.deepEqual(calls, [["install"]]);
    assert.equal(await runCli(["app", "install", "example", "--manual-done", "--yes"], deps), 0);
    assert.deepEqual(calls, [["install"], ["--version"]]);
    assert.equal((await apps.trackedApps()).length, 1);
    assert.equal(await runCli(["app", "uninstall", "example", "--yes"], deps), 1);
    assert.equal(await runCli(["app", "uninstall", "example", "--manual-done", "--yes"], deps), 1);
    assert.equal((await apps.trackedApps()).length, 1);
    installed = false;
    assert.equal(await runCli(["app", "uninstall", "example", "--manual-done", "--yes"], deps), 0);
    assert.deepEqual(await apps.trackedApps(), []);
    installed = true;
    await runCli(["app", "install", "example", "--manual-done", "--yes"], deps);
    const beforeForget = calls.length;
    assert.equal(await runCli(["app", "uninstall", "example", "--forget"], deps), 1);
    assert.equal((await apps.trackedApps()).length, 1);
    assert.equal(await runCli(["app", "uninstall", "example", "--forget", "--yes"], deps), 0);
    assert.equal(calls.length, beforeForget);
    assert.deepEqual(await apps.trackedApps(), []);
    for (const args of [
      ["install", "example", "--forget", "--yes"], ["install", "example", "--unknown"],
      ["install", "example", "--yes", "--yes"], ["uninstall", "example", "--forget", "--manual-done", "--yes"],
      ["install"], ["install", "example", "extra"],
    ]) assert.equal(await runCli(["app", ...args], deps), 1);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("CLI previews every then command, fails the step when one fails and never runs them for manual completion", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "app-cli-then-"));
  const directory = path.join(home, "apps");
  await mkdir(directory);
  try {
    await writeFile(path.join(directory, "example.json"), JSON.stringify({
      name: "example",
      install: { argv: ["example", "install"], manual: "install yourself", then: [{ argv: ["example", "configure"] }] },
      update: { argv: ["example", "update"] }, uninstall: { argv: ["example", "uninstall"] },
      version: { argv: ["example", "--version"], pattern: "(1\\.2\\.3)" },
    }));
    let installed = false;
    let failThen = false;
    const calls: string[][] = [];
    const apps = createAppOperations({ recipesDirectory: directory, homeDirectory: home, isWsl: false,
      resolveExecutable: async () => "/usr/bin/example",
      runner: async (_command, args) => {
        calls.push([...args]);
        if (args[0] === "configure" && failThen) {
          return { code: 2, signal: null, stdout: Buffer.from("configure failed"), stderr: "", outputTooLarge: false };
        }
        if (args[0] === "install") installed = true;
        if (args[0] === "uninstall") installed = false;
        if (args[0] === "--version") {
          return { code: installed ? 0 : 1, signal: null, stdout: Buffer.from(installed ? "1.2.3" : ""),
            stderr: "", outputTooLarge: false };
        }
        return { code: 0, signal: null, stdout: Buffer.from("done"), stderr: "", outputTooLarge: false };
      },
    });
    const lines: string[] = [];
    const deps = { appOperations: apps, stdout: (line: string) => lines.push(line),
      stderr: (line: string) => lines.push(line) };
    await apps.approve((await apps.load())[0]!);
    assert.equal(await runCli(["app", "install", "example"], deps), 1);
    assert.deepEqual(calls, []);
    assert.ok(lines.some(line => line.includes('install.then[1]: ["example","configure"]')
      && line.includes("/usr/bin/example")), lines.join("\n"));
    assert.equal(await runCli(["app", "install", "example", "--yes"], deps), 0);
    assert.deepEqual(calls, [["install"], ["configure"], ["--version"]]);
    assert.equal((await apps.trackedApps()).length, 1);
    calls.length = 0;
    assert.equal(await runCli(["app", "install", "example", "--manual-done", "--yes"], deps), 0);
    assert.deepEqual(calls, [["--version"]]);
    await apps.forgetApp("example", true);
    failThen = true;
    calls.length = 0;
    assert.equal(await runCli(["app", "install", "example", "--yes"], deps), 1);
    assert.deepEqual(calls, [["install"], ["configure"]]);
    assert.ok(lines.some(line => line.includes("install.then[1]") && line.includes("configure failed")),
      lines.join("\n"));
    assert.deepEqual(await apps.trackedApps(), []);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("forget tolerates corrupt records and argv-only recipes reject manual completion", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "app-cli-records-"));
  const directory = path.join(home, "apps");
  await mkdir(directory);
  const file = path.join(directory, "example.json");
  try {
    await writeFile(file, JSON.stringify({ name: "example",
      install: { argv: ["example", "install"] }, update: { manual: "update" }, uninstall: { manual: "remove" },
      version: { argv: ["example", "--version"], pattern: "(1\\.2\\.3)" } }));
    const apps = createAppOperations({ recipesDirectory: directory, homeDirectory: home,
      resolveExecutable: async () => "/usr/bin/example", runner: async () => ({
        code: 0, signal: null, stdout: Buffer.from("1.2.3"), stderr: "", outputTooLarge: false,
      }) });
    await apps.approve((await apps.load())[0]!);
    const lines: string[] = [];
    const deps = { appOperations: apps, stdout: (line: string) => lines.push(line), stderr: (line: string) => lines.push(line) };
    assert.equal(await runCli(["app", "install", "example", "--manual-done", "--yes"], deps), 1);
    assert.ok(lines.some(line => line.includes("No manual step declared")));
    assert.equal(await runCli(["app", "install", "example", "--yes"], deps), 0);
    await writeFile(path.join(home, "app-installations", "broken.json"), "{broken");
    // Even a corrupt selected record may be explicitly forgotten.
    await writeFile((await apps.previewForget("example")).file, "{broken");
    assert.equal(await runCli(["app", "uninstall", "example", "--forget"], deps), 1);
    assert.equal(await runCli(["app", "uninstall", "example", "--forget", "--yes"], deps), 0);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("manual rerun hints quote shell metacharacters in App names", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "app-cli-quote-"));
  const directory = path.join(home, "apps");
  await mkdir(directory);
  const name = "example $HOME 'quoted'";
  try {
    await writeFile(path.join(directory, "recipe.json"), JSON.stringify({ name,
      install: { manual: "install yourself" }, update: { manual: "update" }, uninstall: { manual: "remove" },
      version: { argv: ["example", "--version"], pattern: "(v1)" } }));
    const apps = createAppOperations({ recipesDirectory: directory });
    await apps.approve((await apps.load())[0]!);
    const lines: string[] = [];
    await runCli(["app", "install", name, "--yes"], { appOperations: apps, stdout: line => lines.push(line) });
    const quoted = process.platform === "win32" ? "'example $HOME ''quoted'''" : "'example $HOME '\\''quoted'\\'''";
    assert.ok(lines.some(line => line.includes(`app install ${quoted} --manual-done --yes`)));
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("Host CLI previews all selections, continues after failure and rejects undeclared Hosts", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "app-cli-hosts-"));
  const directory = path.join(home, "apps");
  await mkdir(directory);
  try {
    await writeFile(path.join(directory, "recipe.json"), JSON.stringify({ name: "example",
      install: { manual: "install" }, update: { manual: "update" }, uninstall: { manual: "remove" },
      version: { argv: ["example", "--version"], pattern: "(v1)" },
      setup: { pi: { argv: ["example", "pi"], manual: "manual pi" }, codex: { argv: ["example", "codex"] } },
      teardown: { pi: { manual: "undo pi" } },
    }));
    const calls: string[] = [];
    const apps = createAppOperations({ recipesDirectory: directory, homeDirectory: home,
      resolveExecutable: async () => "/usr/bin/example", runner: async (_command, args) => {
        calls.push(args[0]!);
        return { code: args[0] === "pi" ? 2 : 0, signal: null, stdout: Buffer.from("v1"), stderr: "bad", outputTooLarge: false };
      } });
    await apps.approve((await apps.load())[0]!);
    const lines: string[] = [];
    const deps = { appOperations: apps, stdout: (line: string) => lines.push(line), stderr: (line: string) => lines.push(line) };
    const selection = ["app", "setup", "example", "--host", "pi", "--host", "codex"];
    assert.equal(await runCli(selection, deps), 1);
    assert.deepEqual(calls, []);
    assert.equal(await runCli([...selection, "--yes"], deps), 1);
    assert.deepEqual(calls, ["pi", "codex"]);
    assert.ok(lines.includes("example (pi): failed"));
    assert.ok(lines.includes("example (codex): completed"));
    calls.length = 0;
    assert.equal(await runCli(["app", "setup", "example", "--host", "pi", "--host", "claude", "--yes"], deps), 1);
    assert.deepEqual(calls, []);
    assert.equal(await runCli(["app", "teardown", "example", "--host", "pi", "--yes"], deps), 1);
    assert.ok(lines.some(line => line.includes("--host pi --manual-done --yes")));
    assert.equal(await runCli(["app", "teardown", "example", "--host", "pi", "--manual-done", "--yes"], deps), 0);
    assert.deepEqual(calls, ["--version"]);
    assert.deepEqual(await apps.trackedApps(), []);
    for (const args of [["setup", "example"], ["setup", "example", "--host"],
      ["setup", "example", "--host", "bad"], ["setup", "example", "--host", "pi", "--host", "pi"],
      ["install", "example", "--host", "pi"], ["setup", "example", "--host", "pi", "--forget"]]) {
      assert.equal(await runCli(["app", ...args], deps), 1);
    }
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("validate and list report invalid owned-skill patterns without running commands", async t => {
  const home = await mkdtemp(path.join(tmpdir(), "app-cli-owned-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const file = path.join(home, "owner.json");
  const appOperations = createAppOperations({
    homeDirectory: home,
    recipesDirectory: home,
    runner: async () => { assert.fail("invalid recipes must not execute commands"); },
  });
  const lines: string[] = [];
  const dependencies = {
    appOperations,
    stdout: (line: string) => lines.push(line),
    stderr: (line: string) => lines.push(line),
  };
  for (const pattern of ["owned/path", "owned\\path", "owned\u0000name", "", "*"]) {
    await writeFile(file, JSON.stringify({
      name: "owner", install: { manual: "install" }, update: { manual: "update" },
      uninstall: { manual: "remove" }, version: { argv: ["owner"], pattern: "(.*)" }, skills: [pattern],
    }));
    lines.length = 0;
    assert.equal(await runCli(["app", "validate", file], dependencies), 1);
    assert.match(lines.join("\n"), /skills\[0\]/u);
    lines.length = 0;
    await runCli(["app", "list"], dependencies);
    assert.match(lines.join("\n"), /skills\[0\]/u);
    assert.ok(lines.join("\n").includes(file));
  }
});

test("App lifecycle steps show progress and stdout is unchanged", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "app-cli-progress-"));
  const directory = path.join(home, "apps");
  await mkdir(directory);
  try {
    await writeFile(path.join(directory, "example.json"), JSON.stringify({
      name: "example", install: { argv: ["example", "install"], manual: "install yourself" },
      update: { manual: "update" }, uninstall: { manual: "remove yourself" },
      version: { argv: ["example", "--version"], pattern: "(1\\.2\\.3)" },
    }));
    const apps = createAppOperations({ recipesDirectory: directory, homeDirectory: home, isWsl: false,
      resolveExecutable: async () => "/usr/bin/example",
      runner: async () => ({ code: 0, signal: null, stdout: Buffer.from("1.2.3"), stderr: "", outputTooLarge: false }) });
    await apps.approve((await apps.load())[0]!);
    const runWith = async (progress: ReturnType<typeof recordingProgress> | undefined, ...args: string[]) => {
      const lines: string[] = [];
      const code = await runCli(["app", ...args], { appOperations: apps, stdout: line => lines.push(line), stderr: line => lines.push(line), ...(progress === undefined ? {} : { progress }) });
      return { code, lines };
    };
    const progress = recordingProgress();
    const shown = await runWith(progress, "install", "example", "--yes");
    assert.deepEqual(progress.labels, ["Installing App example"]);
    assert.deepEqual(shown, await runWith(undefined, "install", "example", "--yes"));

    const done = recordingProgress();
    await runWith(done, "install", "example", "--manual-done", "--yes");
    await runWith(done, "list");
    assert.deepEqual(done.labels, ["Checking App example", "Checking App updates"]);
  } finally { await rm(home, { recursive: true, force: true }); }
});

test("CLI install names the recipe's Host setups, which it never runs", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "app-cli-setup-hint-"));
  const directory = path.join(home, "apps");
  await mkdir(directory);
  try {
    await writeFile(path.join(directory, "recipe.json"), JSON.stringify({ name: "example",
      install: { argv: ["example", "install"] }, update: { manual: "update" }, uninstall: { manual: "remove" },
      version: { argv: ["example", "--version"], pattern: "(v1)" },
      setup: { claude: { manual: "wire claude" }, pi: { argv: ["example", "pi"] } },
    }));
    const calls: string[] = [];
    const apps = createAppOperations({ recipesDirectory: directory, homeDirectory: home, isWsl: false,
      resolveExecutable: async () => "/usr/bin/example", runner: async (_command, args) => {
        calls.push(args[0]!);
        return { code: 0, signal: null, stdout: Buffer.from("v1"), stderr: "", outputTooLarge: false };
      } });
    await apps.approve((await apps.load())[0]!);
    const lines: string[] = [];
    const deps = { appOperations: apps, stdout: (line: string) => lines.push(line), stderr: (line: string) => lines.push(line) };
    assert.equal(await runCli(["app", "install", "example", "--yes"], deps), 0);
    assert.deepEqual(calls, ["install", "--version"]);
    assert.ok(lines.includes("Host setup is separate and not tracked; this recipe declares it for: pi, claude."));
    assert.ok(lines.includes("Run app setup 'example' --host <host> --yes for each Host you use."));
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("CLI manual install completion also names the declared Host setups", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "app-cli-setup-hint-manual-"));
  const directory = path.join(home, "apps");
  await mkdir(directory);
  try {
    await writeFile(path.join(directory, "recipe.json"), JSON.stringify({ name: "example",
      install: { manual: "install yourself" }, update: { manual: "update" }, uninstall: { manual: "remove" },
      version: { argv: ["example", "--version"], pattern: "(v1)" },
      setup: { opencode: { manual: "wire opencode" } },
    }));
    const calls: string[] = [];
    const apps = createAppOperations({ recipesDirectory: directory, homeDirectory: home, isWsl: false,
      resolveExecutable: async () => "/usr/bin/example", runner: async (_command, args) => {
        calls.push(args[0]!);
        return { code: 0, signal: null, stdout: Buffer.from("v1"), stderr: "", outputTooLarge: false };
      } });
    await apps.approve((await apps.load())[0]!);
    const lines: string[] = [];
    const deps = { appOperations: apps, stdout: (line: string) => lines.push(line), stderr: (line: string) => lines.push(line) };
    assert.equal(await runCli(["app", "install", "example", "--manual-done", "--yes"], deps), 0);
    assert.deepEqual(calls, ["--version"]);
    assert.ok(lines.includes("Host setup is separate and not tracked; this recipe declares it for: opencode."));
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
