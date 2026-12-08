import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { render } from "ink-testing-library";
import { createAppOperations, type AppEnvironment } from "../src/app-flow.js";
import { createSourceOperations } from "../src/sources.js";
import { UpdatesView } from "../src/tui/updates-view.js";
import { expandList } from "./expand-updates.js";
import { squash, waitForFrame } from "./wait-for-frame.js";
import { deferCleanup } from "./test-cleanup.js";
import { confirmAtEnd, panelRows, PREVIEW_SIZES, resizeTerminal } from "./preview-footer.js";

/** `now` drives the view's clock; while `versionGate.promise` is set, reading the App version waits for it. */
async function fixture(t: TestContext, manual: boolean | "spawn" = false, brokenSkills = false,
  extra: {
    readonly now?: () => number;
    readonly versionGate?: { promise?: Promise<void> };
    readonly thenCommands?: readonly (readonly string[])[];
  } = {}) {
  const home = await mkdtemp(path.join(tmpdir(), "updates-apps-"));
  const recipesDirectory = path.join(home, "state", "apps");
  await mkdir(recipesDirectory, { recursive: true });
  await writeFile(path.join(recipesDirectory, "demo.json"), JSON.stringify({
    name: "demo", install: { manual: "install demo" }, uninstall: { manual: "remove demo" },
    update: manual === true
      ? { manual: "upgrade demo yourself" }
      : {
          argv: ["demo", "update"],
          ...(manual === "spawn" ? { manual: "upgrade demo yourself" } : {}),
          ...(extra.thenCommands === undefined ? {} : { then: extra.thenCommands.map(argv => ({ argv })) }),
        },
    version: { argv: ["demo", "version"], pattern: "(\\S+)" }, latest: { npm: "demo" },
  }));
  let version = "1.0.0";
  let latestCalls = 0;
  const commands: string[] = [];
  const appEnvironment: AppEnvironment = { homeDirectory: home, recipesDirectory, platform: "linux", isWsl: false,
    resolveExecutable: async () => "/usr/bin/demo",
    fetch: async () => { latestCalls++; return new Response(JSON.stringify({ "dist-tags": { latest: "2.0.0" } })); },
    runner: async (_exe, args) => {
      commands.push(args.join(" "));
      if (args[0] === "update" && manual === "spawn") throw Object.assign(new Error("missing"), { code: "ENOENT" });
      if (args[0] === "update") version = "2.0.0";
      if (args[0] === "version" && extra.versionGate?.promise) await extra.versionGate.promise;
      return { code: 0, signal: null, stdout: Buffer.from(version), stderr: "", outputTooLarge: false };
    },
  };
  const apps = createAppOperations(appEnvironment);
  const [entry] = await apps.load();
  await apps.approve(entry!);
  if (brokenSkills) await writeFile(path.join(home, "state", "sources.json"), "{}");
  const view = render(<UpdatesView operations={createSourceOperations({ homeDirectory: home, statePath: path.join(home, "state", "sources.json") })}
    environment={{ homeDirectory: home, projectRoot: home, appEnvironment }} now={extra.now} />);
  deferCleanup(t, async () => { view.unmount(); view.cleanup(); await rm(home, { recursive: true, force: true }); });
  return { view, apps, commands, home, recipesDirectory, latestCalls: () => latestCalls, setVersion: (next: string) => { version = next; } };
}

test("App updates preview the loaded check and apply verified versions", async t => {
  const f = await fixture(t);
  await expandList(f.view.lastFrame, f.view.stdin, frame => frame.includes("demo") && frame.includes("1.0.0 -> 2.0.0"));
  f.view.stdin.write("a");
  await waitForFrame(f.view.lastFrame, frame => frame.includes("1 selected"));
  f.view.stdin.write("\r");
  await waitForFrame(f.view.lastFrame, frame => frame.includes("Apply 1 update? y/n"));
  assert.equal(f.latestCalls(), 1);
  assert.ok(!f.commands.includes("update"));
  f.view.stdin.write("y");
  await waitForFrame(f.view.lastFrame, frame => frame.includes("Update summary: 1 updated, 0 failed"));
  assert.equal((await f.apps.trackedApps())[0]?.installedVersion, "2.0.0");
});

test("an App update preview lists the step's then commands in order", async t => {
  const f = await fixture(t, false, false, { thenCommands: [["demo", "configure"], ["demo", "wire"]] });
  await expandList(f.view.lastFrame, f.view.stdin, frame => frame.includes("1.0.0 -> 2.0.0"));
  f.view.stdin.write("a");
  await waitForFrame(f.view.lastFrame, frame => frame.includes("1 selected"));
  f.view.stdin.write("\r");
  const frame = await waitForFrame(f.view.lastFrame, frame => frame.includes("Apply 1 update? y/n"));
  const commands = ["$ demo update", "$ demo configure", "$ demo wire"];
  for (const [index, command] of commands.entries()) {
    assert.ok(frame.includes(command), `${command} is missing from:\n${frame}`);
    if (index > 0) assert.ok(frame.indexOf(commands[index - 1]!) < frame.indexOf(command), frame);
  }
  assert.match(frame, /runs 3 commands/u);
  assert.ok(!f.commands.includes("update"));
});

test("checking a manual App update keeps the clock of the whole update", async t => {
  // The elapsed time only shows while animating, which the test environment turns off.
  const previous = process.env.AGENT_DEPOT_NO_ANIMATION;
  process.env.AGENT_DEPOT_NO_ANIMATION = "0";
  deferCleanup(t, () => {
    if (previous === undefined) delete process.env.AGENT_DEPOT_NO_ANIMATION;
    else process.env.AGENT_DEPOT_NO_ANIMATION = previous;
  });
  let clock = 1_000_000;
  const versionGate: { promise?: Promise<void> } = {};
  const f = await fixture(t, true, false, { now: () => clock, versionGate });
  await expandList(f.view.lastFrame, f.view.stdin, frame => frame.includes("1.0.0 -> 2.0.0"));
  f.view.stdin.write("a");
  await waitForFrame(f.view.lastFrame, frame => frame.includes("1 selected"));
  f.view.stdin.write("\r");
  await waitForFrame(f.view.lastFrame, frame => frame.includes("Apply 1 update? y/n"));
  f.view.stdin.write("y");
  await waitForFrame(f.view.lastFrame, frame => frame.includes("done, check now? y/n"));
  clock += 4500;
  let release!: () => void;
  versionGate.promise = new Promise<void>(resolve => { release = resolve; });
  f.setVersion("2.0.0");
  f.view.stdin.write("y");
  await waitForFrame(f.view.lastFrame, /Checking App version… 4s/);
  release();
  await waitForFrame(f.view.lastFrame, frame => frame.includes("Update summary: 1 updated, 0 failed"));
});

for (const version of ["v1.0.0+build", "1.5.0"]) {
  test(`manual App updates verify normalized version change: ${version}`, async t => {
    const f = await fixture(t, true);
    await expandList(f.view.lastFrame, f.view.stdin, frame => frame.includes("1.0.0 -> 2.0.0"));
    f.view.stdin.write("a");
    await waitForFrame(f.view.lastFrame, frame => frame.includes("1 selected"));
    f.view.stdin.write("\r");
    await waitForFrame(f.view.lastFrame, frame => frame.includes("Apply 1 update? y/n"));
    assert.equal(f.latestCalls(), 1);
    f.view.stdin.write("y");
    await waitForFrame(f.view.lastFrame, frame => frame.includes("upgrade demo yourself") && frame.includes("done, check now? y/n"));
    f.setVersion(version);
    f.view.stdin.write("y");
    const changed = version === "1.5.0";
    await waitForFrame(f.view.lastFrame, frame => frame.includes(changed
      ? "installed 1.0.0 -> 1.5.0 (latest 2.0.0)" : "version unchanged (1.0.0); expected 2.0.0"));
    assert.equal((await f.apps.trackedApps())[0]?.installedVersion, changed ? "1.5.0" : undefined);
    assert.ok(!f.commands.includes("update"));
  });
}

test("r rechecks installed Apps; an invalid recipe is excluded from Updates", async t => {
  const f = await fixture(t);
  await expandList(f.view.lastFrame, f.view.stdin, frame => frame.includes("1.0.0 -> 2.0.0"));
  f.setVersion("2.0.0");
  f.view.stdin.write("r");
  await waitForFrame(f.view.lastFrame, frame => frame.includes("1 up to date"));
  assert.equal(f.latestCalls(), 2);
  f.view.stdin.write("p");
  await waitForFrame(f.view.lastFrame, frame => frame.includes("No installations"));
  f.view.stdin.write("g");
  await waitForFrame(f.view.lastFrame, frame => frame.includes("1 up to date"));
  // Editing approved bytes invalidates approval without running another version command.
  const [entry] = await f.apps.load();
  await writeFile(entry!.file, "{}");
  const before = f.commands.length;
  f.view.stdin.write("r");
  const absent = await waitForFrame(f.view.lastFrame, frame => frame.includes("No installations"));
  assert.doesNotMatch(absent, /App: demo/);
  assert.equal(f.commands.length, before);
});

test("spawn failure guides manual completion and declining continues the batch", async t => {
  const f = await fixture(t, "spawn");
  await expandList(f.view.lastFrame, f.view.stdin, frame => frame.includes("1.0.0 -> 2.0.0"));
  f.view.stdin.write("a");
  await waitForFrame(f.view.lastFrame, /1 selected/);
  f.view.stdin.write("\r");
  await waitForFrame(f.view.lastFrame, /Apply 1 update/);
  f.view.stdin.write("y");
  await waitForFrame(f.view.lastFrame, /Manual step done, check now/);
  f.view.stdin.write("n");
  await waitForFrame(f.view.lastFrame, /Update summary: 0 updated, 1 failed/);
  assert.deepEqual(await f.apps.trackedApps(), []);
  assert.deepEqual(await readdir(path.join(f.home, "state", "app-pending-updates")), []);
});

test("Skill state failure does not hide App updates", async t => {
  const f = await fixture(t, false, true);
  const frame = await expandList(f.view.lastFrame, f.view.stdin, frame => frame.includes("Error (user-global)") && frame.includes("App: demo"));
  assert.match(frame, /1.0.0 -> 2.0.0/);
});

test("App directory failure has its own error without failing Skill scopes", async t => {
  const f = await fixture(t);
  await expandList(f.view.lastFrame, f.view.stdin, /App: demo/);
  await rm(f.recipesDirectory, { recursive: true });
  await writeFile(f.recipesDirectory, "not a directory");
  f.view.stdin.write("r");
  const frame = await waitForFrame(f.view.lastFrame, /Error \(Apps\)/);
  assert.ok(!frame.includes("Error (user-global)"));
});

test("recipe changes after preview refuse execution and preserve tracking", async t => {
  const f = await fixture(t);
  const [entry] = await f.apps.load();
  await f.apps.completeManual(await f.apps.planLifecycle(entry!, "install"), true);
  await expandList(f.view.lastFrame, f.view.stdin, /App: demo/);
  f.view.stdin.write("a");
  await waitForFrame(f.view.lastFrame, /1 selected/);
  f.view.stdin.write("\r");
  await waitForFrame(f.view.lastFrame, /Apply 1 update/);
  await writeFile(entry!.file, "{}");
  f.view.stdin.write("y");
  await waitForFrame(f.view.lastFrame, /Failed App: demo/);
  assert.ok(!f.commands.includes("update"));
  assert.equal((await f.apps.trackedApps())[0]?.installedVersion, "1.0.0");
});

test("spawn fallback explains why the manual step is needed", async t => {
  const f = await fixture(t, "spawn");
  await expandList(f.view.lastFrame, f.view.stdin, /App: demo/);
  f.view.stdin.write("a");
  await waitForFrame(f.view.lastFrame, /1 selected/);
  f.view.stdin.write("\r");
  await waitForFrame(f.view.lastFrame, /Apply 1 update/);
  f.view.stdin.write("y");
  await waitForFrame(f.view.lastFrame, frame => frame.includes("Manual step done") && frame.includes("missing"));
  f.view.stdin.write("n");
  await waitForFrame(f.view.lastFrame, frame => frame.includes("Cancelled App: demo") && frame.includes("missing"));
});

test("unmount cancels pending manual evidence instead of leaving the batch waiting", async t => {
  const f = await fixture(t, true);
  await expandList(f.view.lastFrame, f.view.stdin, /App: demo/);
  f.view.stdin.write("a");
  await waitForFrame(f.view.lastFrame, /1 selected/);
  f.view.stdin.write("\r");
  await waitForFrame(f.view.lastFrame, /Apply 1 update/);
  f.view.stdin.write("y");
  await waitForFrame(f.view.lastFrame, /Manual step done/);
  f.view.unmount();
  let pending = "waiting";
  const timer = setInterval(() => {
    void readdir(path.join(f.home, "state", "app-pending-updates")).then(files => { pending = files.join(","); });
  }, 10);
  try { await waitForFrame(() => pending, value => value === ""); }
  finally { clearInterval(timer); }
});

for (const size of PREVIEW_SIZES) {
  test(`a manual App update step names its check in the shared footer and waits for the end at ${size.columns}x${size.rows}`, async t => {
    const f = await fixture(t, "spawn");
    await expandList(f.view.lastFrame, f.view.stdin, frame => frame.includes("1.0.0 -> 2.0.0"));
    resizeTerminal(f.view, size);
    f.view.stdin.write("a");
    await waitForFrame(f.view.lastFrame, /1 selected/);
    f.view.stdin.write("\r");
    await confirmAtEnd(f.view, size.rows, /\[y\] Apply 1 update/, () => /Manual App update/.test(f.view.lastFrame() ?? ""));
    const before = f.commands.length;
    await confirmAtEnd(f.view, size.rows, /\[y\] Check now/, () => f.commands.length > before);
    await waitForFrame(f.view.lastFrame, frame => squash(frame).includes("Updatesummary:"));
  });
}

test("a manual App update shows its header with both versions and one block with the instruction", async t => {
  const f = await fixture(t, true);
  await expandList(f.view.lastFrame, f.view.stdin, frame => frame.includes("1.0.0 -> 2.0.0"));
  resizeTerminal(f.view, { columns: 220, rows: 80 });
  f.view.stdin.write("a");
  await waitForFrame(f.view.lastFrame, /1 selected/);
  f.view.stdin.write("\r");
  await waitForFrame(f.view.lastFrame, /Apply 1 update/);
  f.view.stdin.write("y");
  const rows = panelRows(await waitForFrame(f.view.lastFrame, /Manual step done, check now/));
  const start = rows.findIndex(row => row.startsWith(" App demo update"));
  assert.ok(start >= 0, rows.join("\n"));
  assert.deepEqual(rows.slice(start, start + 5), [
    " App demo update  1.0.0 → 2.0.0",
    " ",
    " └ update",
    "   Manual: upgrade demo yourself",
    `   in ${f.home} · on linux`,
  ].map(row => row.trimEnd()));
});
