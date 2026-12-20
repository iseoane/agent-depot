import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";

import { createAppOperations, type AppEnvironment } from "../src/app-flow.js";
import { createSourceOperations } from "../src/sources.js";
import { InstallationsView } from "../src/tui/installations-view.js";
import { renderExpanded } from "./render-expanded.js";
import { readPreview } from "./preview-footer.js";
import { waitForFrame, waitForSettled } from "./wait-for-frame.js";
import { deferCleanup } from "./test-cleanup.js";

async function fixture(t: TestContext, options: {
  readonly approved?: boolean;
  readonly installed?: boolean;
  readonly unknown?: boolean;
  readonly thenCommands?: readonly (readonly string[])[];
} = {}) {
  const home = await mkdtemp(path.join(tmpdir(), "tui-apps-"));
  const recipesDirectory = path.join(home, "state", "apps");
  await mkdir(recipesDirectory, { recursive: true });
  await writeFile(path.join(recipesDirectory, "demo.json"), JSON.stringify({
    name: "demo",
    install: {
      argv: ["demo", "install"],
      ...(options.thenCommands === undefined
        ? {}
        : { then: options.thenCommands.map(argv => ({ argv })) }),
    },
    update: { argv: ["demo", "update"] },
    uninstall: { argv: ["demo", "uninstall"] },
    version: { argv: ["demo", "version"], pattern: "(\\d+\\.\\d+\\.\\d+)" },
  }));
  let installed = options.installed ?? false;
  const commands: string[] = [];
  const appEnvironment: AppEnvironment = {
    homeDirectory: home,
    recipesDirectory,
    resolveExecutable: async () => options.unknown ? undefined : "/usr/bin/demo",
    runner: async (_exe, args) => {
      commands.push(args.join(" "));
      if (args[0] === "version") return installed
        ? { code: 0, signal: null, stdout: Buffer.from("1.2.3"), stderr: "", outputTooLarge: false }
        : { code: 1, signal: null, stdout: Buffer.from("not installed"), stderr: "", outputTooLarge: false };
      if (args[0] === "uninstall") installed = false;
      return { code: 0, signal: null, stdout: Buffer.from("done"), stderr: "", outputTooLarge: false };
    },
  };
  const apps = createAppOperations(appEnvironment);
  if (options.approved) {
    const [entry] = await apps.load();
    await apps.approve(entry!);
  }
  const view = await renderExpanded(
    <InstallationsView
      operations={createSourceOperations({ homeDirectory: home, statePath: path.join(home, "state", "sources.json") })}
      environment={{ homeDirectory: home, projectRoot: home, appEnvironment }}
      listHeight={20}
    />,
  );
  deferCleanup(t, async () => {
    try {
      await waitForSettled(view.lastFrame);
    } finally {
      view.unmount();
      await rm(home, { recursive: true, force: true });
    }
  });
  return { view, apps, commands };
}

test("Installations excludes unapproved recipes without running their commands", async t => {
  const { view, commands } = await fixture(t);
  const frame = await waitForFrame(view.lastFrame, candidate => candidate.includes("Managed (project)"));
  assert.doesNotMatch(frame, /Apps \(user-global\)|demo/);
  assert.deepEqual(commands, []);
});

test("approved externally installed Apps remain visible without an Agent Depot record", async t => {
  const { view, apps, commands } = await fixture(t, { approved: true, installed: true });
  const frame = await waitForFrame(view.lastFrame, candidate => candidate.includes("demo  1.2.3") && candidate.includes("Apps (user-global)"));
  assert.deepEqual(commands, ["version"]);
  assert.deepEqual(await apps.trackedApps(), []);
  assert.match(frame, /Apps \(user-global\) \(1\)/);
});

test("Installations does not treat an unknown App inspection as installed", async t => {
  const { view, commands } = await fixture(t, { approved: true, installed: true, unknown: true });
  const frame = await waitForFrame(view.lastFrame, candidate => candidate.includes("Managed (project)"));
  assert.doesNotMatch(frame, /Apps \(user-global\)|demo/);
  assert.deepEqual(commands, []);
});

/** Expands the App group and leaves the cursor on the `demo` row. */
async function selectApp(view: Awaited<ReturnType<typeof fixture>>["view"]) {
  for (let move = 0; move < 20; move += 1) {
    const frame = view.lastFrame() ?? "";
    const selected = frame.split("\n").find(line => line.startsWith("> ")) ?? "";
    if (selected.includes("Apps (user-global)")) {
      if (selected.includes("▸")) view.stdin.write("\r");
      await waitForFrame(view.lastFrame, candidate => candidate.includes("demo  1.2.3"));
      view.stdin.write("j");
      await waitForFrame(view.lastFrame, candidate => candidate.split("\n").some(line => line.startsWith("> ") && line.includes("demo")));
      return;
    }
    view.stdin.write("j");
    await waitForFrame(view.lastFrame, candidate => candidate !== frame);
  }
  assert.fail("App group was not reachable");
}

test("an App install confirmation lists every then command and runs them in order", async t => {
  const { view, apps, commands } = await fixture(t, {
    approved: true, installed: true, thenCommands: [["demo", "configure"], ["demo", "wire"]],
  });
  await waitForFrame(view.lastFrame, candidate => candidate.includes("demo  1.2.3"));
  await selectApp(view);
  view.stdin.write("i");
  const preview = await readPreview(view, /install demo\? y\/n/u);
  for (const line of ["install", "install.then[1]", "$ demo configure", "install.then[2]", "$ demo wire"]) {
    assert.ok(preview.includes(line), `${line} is missing from:\n${preview}`);
  }
  assert.ok(!commands.includes("install"), "showing the preview runs no step command");
  view.stdin.write("y");
  await waitForFrame(view.lastFrame, /demo: installed/u);
  await waitForSettled(view.lastFrame);
  // The reload clears the checked Apps, so the highlighted App is inspected once more after the
  // action's own version check. That inspection renders no Working line, so `waitForSettled` does not cover it.
  await waitForFrame(() => commands.slice(commands.indexOf("install")).join(" "), tailText => tailText.endsWith("version version"));
  const tail = commands.slice(commands.indexOf("install"));
  assert.deepEqual(tail, ["install", "configure", "wire", "version", "version"]);
  assert.equal((await apps.trackedApps())[0]?.installedVersion, "1.2.3");
});
