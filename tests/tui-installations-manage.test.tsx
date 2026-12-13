import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";

import { render } from "ink-testing-library";
import { renderExpanded } from "./render-expanded.js";

import {
  AGENT_DEPOT_PACKAGE_VERSION,
  defaultProjectManifestPath,
  parseProjectManifest,
  ProjectManifestStore,
  type ProjectHost,
} from "../src/project-manifest.js";
import { skillTreeBaseline, type SkillTreeFile } from "../src/skill-discovery.js";
import { BUILT_IN_SOURCE, createSourceOperations, type SourceOperations } from "../src/sources.js";
import { prepareHostAddition } from "../src/tui/catalog-installs.js";
import type { TuiEnvironment } from "../src/tui/environment.js";
import { InstallationsView } from "../src/tui/installations-view.js";
import { animatedClock } from "./animated-clock.js";
import { fakePackageOperations } from "./fake-package-operations.js";
import { confirmAtEnd, PREVIEW_SIZES, resizeTerminal, readPreview } from "./preview-footer.js";
import { waitForFrame } from "./wait-for-frame.js";
import { directoryLink } from "./link-helpers.js";
import { deferCleanup } from "./test-cleanup.js";

const ESC = "\u001B";
const ENTER = "\r";

const SKILL_MD = "---\nname: demo\ndescription: Demo skill\n---\n\nBody\n";
const tree: readonly SkillTreeFile[] = [
  { path: "portable/demo/SKILL.md", content: Buffer.from(SKILL_MD), executable: false },
];

interface Fixture {
  readonly operations: SourceOperations;
  readonly environment: TuiEnvironment;
  readonly home: string;
  readonly manifestStore: ProjectManifestStore;
}

const canonical = (home: string) => path.join(home, ".agents", "skills", "demo");
const claude = (home: string) => path.join(home, ".claude", "skills", "demo");
const exists = (candidate: string) => lstat(candidate).then(() => true, () => false);

/** A user-global `demo` installation (files and record) under a temp home; the fake manifest store keeps cwd untouched. */
async function fixture(t: TestContext, hosts: readonly ProjectHost[], withApps = false): Promise<Fixture> {
  const home = await mkdtemp(path.join(tmpdir(), "agent-depot-tui-manage-home-"));
  const project = await mkdtemp(path.join(tmpdir(), "agent-depot-tui-manage-project-"));
  const state = await mkdtemp(path.join(tmpdir(), "agent-depot-tui-manage-state-"));
  deferCleanup(t, async () => {
    await Promise.all([home, project, state].map((directory) => rm(directory, { recursive: true, force: true })));
  });
  const operations = createSourceOperations({ statePath: path.join(state, "sources.json"), homeDirectory: home });
  await mkdir(canonical(home), { recursive: true });
  await writeFile(path.join(canonical(home), "SKILL.md"), SKILL_MD, "utf8");
  if (hosts.includes("claude")) {
    await mkdir(path.dirname(claude(home)), { recursive: true });
    await directoryLink(path.join("..", "..", ".agents", "skills", "demo"), claude(home));
  }
  await operations.addUserGlobalInstallation!(parseProjectManifest({
    version: 1,
    skills: [{
      source: { kind: "builtin", id: BUILT_IN_SOURCE.id },
      path: "portable/demo",
      version: { policy: "latest" },
      hosts,
      installation: {
        path: ".agents/skills/demo",
        adopted: false,
        resolvedVersion: { kind: "builtin-package", version: AGENT_DEPOT_PACKAGE_VERSION! },
        baseline: skillTreeBaseline(tree),
      },
    }],
  }).skills[0]!);
  const recipesDirectory = path.join(state, "apps");
  if (withApps) {
    await mkdir(recipesDirectory);
    await writeFile(path.join(recipesDirectory, "app.json"), JSON.stringify({
      name: "sample-app", install: { argv: ["sample-app", "install"] },
      update: { argv: ["sample-app", "update"] }, uninstall: { argv: ["sample-app", "uninstall"] },
      version: { argv: ["sample-app", "version"], pattern: "(.*)" },
    }));
  }
  const manifestStore = new ProjectManifestStore(defaultProjectManifestPath(project));
  return { operations, home, manifestStore, environment: { homeDirectory: home, projectRoot: project, projectManifestStore: manifestStore,
    appEnvironment: { recipesDirectory, resolveExecutable: async () => "/usr/bin/sample-app",
      runner: async () => { throw new Error("Skill actions must not run App commands"); } },
  } };
}

type View = ReturnType<typeof render>;
const hostsOf = async (operations: SourceOperations) => (await operations.listUserGlobalInstallations!())[0]?.hosts;
const selectedLine = (frame: string) => frame.split("\n").find((line) => line.startsWith("> ")) ?? "";

/** Presses j until the selected line matches, waiting for each move to render. */
async function moveDownTo(view: View, pattern: RegExp): Promise<void> {
  for (let moves = 0; moves < 20; moves += 1) {
    const frame = view.lastFrame() ?? "";
    if (pattern.test(selectedLine(frame))) return;
    view.stdin.write("j");
    await waitForFrame(view.lastFrame, (next) => next !== frame);
  }
  assert.fail("selection never reached the expected line");
}

/** Opens the Source group of the first scope and highlights the demo installation. */
async function revealSkill(view: View): Promise<void> {
  await waitForFrame(view.lastFrame, /builtin:agent-depot \(1\)/);
  await moveDownTo(view, /builtin:agent-depot/);
  view.stdin.write(ENTER);
  await waitForFrame(view.lastFrame, /portable\/demo/);
  await moveDownTo(view, /portable\/demo/);
}

function mount(f: Fixture, onCapturingChange?: (capturing: boolean) => void) {
  return renderExpanded(<InstallationsView operations={f.operations} environment={f.environment} onCapturingChange={onCapturingChange} />);
}

test("u previews a missing record without deletion warnings, cancels, then forgets it and reloads", async (t) => {
  const f = await fixture(t, ["pi"]);
  await rm(path.join(f.home, ".agents"), { recursive: true, force: true });
  await rm(path.join(f.home, ".claude"), { recursive: true, force: true });
  const view = await mount(f);
  await revealSkill(view);
  view.stdin.write("u");
  const preview = await waitForFrame(view.lastFrame, /Uninstall demo\? y\/n/);
  assert.match(preview, /forget missing installation record.*record only; no files removed/u);
  assert.doesNotMatch(preview, /WARNING: this Skill was adopted|WARNING: this Skill is locally modified/u);
  view.stdin.write("n");
  await waitForFrame(view.lastFrame, /Uninstall cancelled/);
  assert.equal((await f.operations.listUserGlobalInstallations!()).length, 1);
  assert.equal(await exists(canonical(f.home)), false);

  view.stdin.write("u");
  await readPreview(view, /Uninstall demo\? y\/n/);
  view.stdin.write("y");
  const done = await waitForFrame(view.lastFrame, /Forgot missing installation record for portable\/demo; no files were removed/);
  assert.match(done, /Managed \(user-global\) \(0\)/);
  assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
  assert.equal(await exists(canonical(f.home)), false);
  view.unmount();
});

test("full TUI host-checklist removal reports record-only recovery truthfully", async (t) => {
  const f = await fixture(t, ["pi"]);
  const selection = (await f.operations.listUserGlobalInstallations!())[0]!;
  await f.operations.updateUserGlobalInstallation!({ ...selection, hosts: ["pi", "claude"] });
  await rm(path.join(f.home, ".agents"), { recursive: true, force: true });
  const view = await mount(f);
  await revealSkill(view);
  view.stdin.write("u");
  await waitForFrame(view.lastFrame, /1 all hosts.*2 choose hosts/s);
  view.stdin.write("2");
  await waitForFrame(view.lastFrame, /\[ \] 1 pi.*\[ \] 2 claude/s);
  view.stdin.write("1");
  await waitForFrame(view.lastFrame, /\[x\] 1 pi/);
  view.stdin.write("2");
  await waitForFrame(view.lastFrame, /\[x\] 1 pi.*\[x\] 2 claude/s);
  view.stdin.write(ENTER);
  const preview = await waitForFrame(view.lastFrame, /forget missing installation record.*record only; no files removed/u);
  assert.doesNotMatch(preview, /WARNING: this Skill was adopted|WARNING: this Skill is locally modified/u);
  view.stdin.write("y");
  await waitForFrame(view.lastFrame, /Forgot missing installation record for portable\/demo; no files were removed/);
  assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
  view.unmount();
});

test("u on a single-host installation previews, confirms and removes it without leaving the view", async (t) => {
  const f = await fixture(t, ["pi"]);
  const view = await mount(f);
  await revealSkill(view);
  view.stdin.write("u");
  const preview = await readPreview(view, /Uninstall demo\? y\/n/);
  assert.match(preview, /removes the whole user-global installation, from hosts: pi/);
  view.stdin.write("y");
  const done = await waitForFrame(view.lastFrame, /Removed demo/);
  assert.match(done, /Managed \(user-global\) \(0\)/);
  assert.equal(await exists(canonical(f.home)), false);
  assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
  view.unmount();
});

test("the reload after an action says it is refreshing and keeps a single indicator", async (t) => {
  const f = await fixture(t, ["pi"]);
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let gateOpen = false;
  // Only the view's reload lists Packages, so holding that call holds the reload and nothing of the removal.
  const packages = fakePackageOperations({ list: async () => { if (gateOpen) await gate; return []; } });
  const view = await mount({ ...f, environment: { ...f.environment, packages } });
  deferCleanup(t, () => view.unmount());
  await revealSkill(view);
  view.stdin.write("u");
  await readPreview(view, /Uninstall demo\? y\/n/);
  gateOpen = true;
  view.stdin.write("y");
  const refreshing = await waitForFrame(view.lastFrame, /Refreshing installations…/);
  assert.equal(refreshing.match(/Refreshing installations…/g)?.length, 1);
  assert.doesNotMatch(refreshing, /Removing demo…/);
  release();
  await waitForFrame(view.lastFrame, /Removed demo/);
});

test("the refresh after an action keeps counting the action's elapsed time", async (t) => {
  const clock = animatedClock(t);
  const f = await fixture(t, ["pi"]);
  let releaseRemoval = () => {};
  const removalGate = new Promise<void>((resolve) => { releaseRemoval = resolve; });
  let releaseReload = () => {};
  const reloadGate = new Promise<void>((resolve) => { releaseReload = resolve; });
  let reloadHeld = false;
  // Holding the removal lets the action's clock run; holding the Package listing holds only the reload after it.
  const operations: SourceOperations = {
    ...f.operations,
    removeUserGlobalInstallations: async (selections) => {
      await removalGate;
      return f.operations.removeUserGlobalInstallations!(selections);
    },
  };
  const packages = fakePackageOperations({ list: async () => { if (reloadHeld) await reloadGate; return []; } });
  const view = await mount({ ...f, operations, environment: { ...f.environment, packages } });
  deferCleanup(t, () => view.unmount());
  await revealSkill(view);
  view.stdin.write("u");
  await readPreview(view, /Uninstall demo\? y\/n/);
  view.stdin.write("y");
  await waitForFrame(view.lastFrame, /Removing demo…/);
  clock.advance(4500);
  await waitForFrame(view.lastFrame, /Removing demo… (?:[4-9]|\d{2,})s/u);
  reloadHeld = true;
  releaseRemoval();
  const refreshing = await waitForFrame(view.lastFrame, /Refreshing installations…/);
  // The reload started after the clock moved, yet the count carries on from the action's start.
  assert.match(refreshing, /Refreshing installations… (?:[4-9]|\d{2,})s/u);
  releaseReload();
  await waitForFrame(view.lastFrame, /Removed demo/);
});

test("u on an installation with several hosts offers all hosts or a host checklist", async (t) => {
  const f = await fixture(t, ["pi", "claude"]);
  const view = await mount(f);
  await revealSkill(view);
  view.stdin.write("u");
  await waitForFrame(view.lastFrame, /1 all hosts.*2 choose hosts/s);
  view.stdin.write("2");
  await waitForFrame(view.lastFrame, /\[ \] 1 pi.*\[ \] 2 claude/s);
  view.stdin.write("2");
  await waitForFrame(view.lastFrame, /\[x\] 2 claude/);
  view.stdin.write(ENTER);
  const preview = await readPreview(view, /Remove hosts from demo\? y\/n/);
  assert.match(preview, /remove hosts claude from "portable\/demo"; remaining hosts: pi/);
  view.stdin.write("y");
  await waitForFrame(view.lastFrame, /Removed hosts claude/);
  assert.equal(await exists(claude(f.home)), false);
  assert.ok(await exists(canonical(f.home)));
  assert.deepEqual(await hostsOf(f.operations), ["pi"]);
  view.unmount();
});

test("u with all hosts chosen removes the whole installation", async (t) => {
  const f = await fixture(t, ["pi", "claude"]);
  const view = await mount(f);
  await revealSkill(view);
  view.stdin.write("u");
  await waitForFrame(view.lastFrame, /1 all hosts/);
  view.stdin.write("1");
  await readPreview(view, /Uninstall demo\? y\/n/);
  view.stdin.write("y");
  await waitForFrame(view.lastFrame, /Removed demo/);
  assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
  view.unmount();
});

test("the TUI host-add preview names the platform's Claude link type", async (t) => {
  const f = await fixture(t, ["pi"]);
  const skill = { sourceId: BUILT_IN_SOURCE.id, path: "portable/demo", name: "demo", description: "Demo skill" };
  const installed = { global: await f.operations.listUserGlobalInstallations!(), project: [], sources: [BUILT_IN_SOURCE], unmanagedNames: new Set<string>() };
  for (const [platform, wording] of [["win32", "directory junction"], ["linux", "directory symlink"]] as const) {
    const prepared = await prepareHostAddition(f.operations, { ...f.environment, installationOptions: { platform } }, skill, installed, ["claude"]);
    assert.ok(prepared.preview.some((line) => line.includes(`as a ${wording} to`)), prepared.preview.join("\n"));
  }
});

for (const trigger of ["h", "i"]) {
  test(`${trigger} adds only the missing hosts after two confirmations`, async (t) => {
    const f = await fixture(t, ["pi"]);
    const view = await mount(f);
    await revealSkill(view);
    view.stdin.write(trigger);
    const checklist = await waitForFrame(view.lastFrame, /\[ \] 1 claude/);
    assert.ok(!/\d pi/.test(checklist));
    view.stdin.write("1");
    await waitForFrame(view.lastFrame, /\[x\] 1 claude/);
    view.stdin.write(ENTER);
    const preview = await readPreview(view, /Add hosts to demo\? y\/n/);
    assert.match(preview, /add hosts claude to "portable\/demo"/);
    assert.equal(await exists(claude(f.home)), false);
    view.stdin.write("y");
    await waitForFrame(view.lastFrame, /needs separate confirmation/);
    assert.equal(await exists(claude(f.home)), false);
    view.stdin.write("y");
    const done = await waitForFrame(view.lastFrame, /Added hosts claude/);
    assert.match(done, /pi, claude/);
    assert.ok(await exists(claude(f.home)));
    assert.deepEqual(await hostsOf(f.operations), ["pi", "claude"]);
    view.unmount();
  });
}

test("h on an installation that already has every host says so", async (t) => {
  const f = await fixture(t, ["pi", "claude", "codex", "opencode"]);
  const view = await mount(f);
  await revealSkill(view);
  view.stdin.write("h");
  await waitForFrame(view.lastFrame, /already (has|exposed to) every host/i);
  view.unmount();
});

test("the manage flows capture keys and Esc cancels without changes", async (t) => {
  const f = await fixture(t, ["pi", "claude"]);
  const changes: boolean[] = [];
  const view = await mount(f, (value) => changes.push(value));
  await revealSkill(view);
  view.stdin.write("u");
  await waitForFrame(view.lastFrame, /1 all hosts/);
  assert.equal(changes.at(-1), true);
  view.stdin.write(ESC);
  await waitForFrame(view.lastFrame, /Uninstall cancelled/);
  assert.equal(changes.at(-1), false);
  view.stdin.write("h");
  await waitForFrame(view.lastFrame, /\[ \] 1 codex/);
  view.stdin.write(ESC);
  await waitForFrame(view.lastFrame, /cancelled/i);
  assert.deepEqual(await hostsOf(f.operations), ["pi", "claude"]);
  view.unmount();
});

test("u and h ignore group rows and project installations stay read-only", async (t) => {
  const f = await fixture(t, ["pi"]);
  await f.manifestStore.save(parseProjectManifest({
    version: 1,
    skills: [{
      source: { kind: "builtin", id: BUILT_IN_SOURCE.id },
      path: "portable/other",
      version: { policy: "latest" },
      hosts: ["pi"],
    }],
  }));
  const view = await mount(f);
  await waitForFrame(view.lastFrame, /Managed \(project\) \(1\)/);
  view.stdin.write("u");
  view.stdin.write("h");
  await moveDownTo(view, /Managed \(project\)/);
  view.stdin.write(ENTER);
  await moveDownTo(view, /builtin:agent-depot \(1\)$/);
  view.stdin.write(ENTER);
  await waitForFrame(view.lastFrame, /portable\/other/);
  await moveDownTo(view, /portable\/other/);
  view.stdin.write("u");
  await waitForFrame(view.lastFrame, /Project uninstall is not supported/);
  view.stdin.write("h");
  await waitForFrame(view.lastFrame, /Project installations are managed with the CLI/);
  assert.deepEqual(await hostsOf(f.operations), ["pi"]);
  view.unmount();
});


test("unapproved App recipes do not appear as Installations alongside managed Skills", async t => {
  const f = await fixture(t, ["pi"], true);
  const view = await mount(f);
  deferCleanup(t, () => view.unmount());
  await revealSkill(view);
  assert.doesNotMatch(view.lastFrame()!, /Apps \(user-global\)/);
  assert.match(view.lastFrame()!, /portable\/demo/);
  assert.deepEqual(await hostsOf(f.operations), ["pi"]);
});

for (const size of PREVIEW_SIZES) {
  test(`adding hosts accepts y exactly when its footer reads to the end at ${size.columns}x${size.rows}`, async (t) => {
    const f = await fixture(t, ["pi"]);
    const view = await mount(f);
    deferCleanup(t, () => view.unmount());
    resizeTerminal(view, size);
    await revealSkill(view);
    view.stdin.write("h");
    await waitForFrame(view.lastFrame, /\[ \] 1 claude/);
    view.stdin.write("1");
    await waitForFrame(view.lastFrame, /\[x\] 1 claude/);
    view.stdin.write(ENTER);
    await confirmAtEnd(view, size.rows, /\[y\] Add hosts to demo/, () => /needs\s+separate\s+confirmation/.test(view.lastFrame() ?? ""));
    assert.equal(await exists(claude(f.home)), false);
  });

  test(`removing hosts accepts y exactly when its footer reads to the end at ${size.columns}x${size.rows}`, async (t) => {
    const f = await fixture(t, ["pi", "claude"]);
    const view = await mount(f);
    deferCleanup(t, () => view.unmount());
    resizeTerminal(view, size);
    await revealSkill(view);
    view.stdin.write("u");
    await waitForFrame(view.lastFrame, /1\s+all\s+hosts.*2\s+choose\s+hosts/s);
    view.stdin.write("2");
    await waitForFrame(view.lastFrame, /\[ \] 1 pi.*\[ \] 2 claude/s);
    view.stdin.write("2");
    await waitForFrame(view.lastFrame, /\[x\] 2 claude/);
    view.stdin.write(ENTER);
    await confirmAtEnd(view, size.rows, /\[y\] Remove hosts from demo/, () => /Changing hosts of demo…|Removed hosts claude/.test(view.lastFrame() ?? ""));
    await waitForFrame(view.lastFrame, /Removed hosts claude/);
    assert.deepEqual(await hostsOf(f.operations), ["pi"]);
  });

  test(`uninstalling accepts y exactly when its footer reads to the end at ${size.columns}x${size.rows}`, async (t) => {
    const f = await fixture(t, ["pi"]);
    const view = await mount(f);
    deferCleanup(t, () => view.unmount());
    resizeTerminal(view, size);
    await revealSkill(view);
    view.stdin.write("u");
    await confirmAtEnd(view, size.rows, /\[y\] Uninstall demo/, () => /Removing demo…|Removed demo/.test(view.lastFrame() ?? ""));
    await waitForFrame(view.lastFrame, /Removed demo/);
    assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
  });
}

// 40x12 forces the preview onto several pages whatever the temporary paths look like, so the reading state is always reached.
for (const flow of ["add", "remove"] as const) {
  for (const [answer, key] of [["n", "n"], ["Esc", ESC]] as const) {
    test(`a host ${flow} preview forced onto several pages ignores y mid-read and ${answer} cancels it`, async (t) => {
      const f = await fixture(t, flow === "add" ? ["pi"] : ["pi", "claude"]);
      const view = await mount(f);
      deferCleanup(t, () => view.unmount());
      resizeTerminal(view, { columns: 40, rows: 12 });
      await revealSkill(view);
      if (flow === "add") {
        view.stdin.write("h");
        await waitForFrame(view.lastFrame, /\[ \] 1 claude/);
        view.stdin.write("1");
        await waitForFrame(view.lastFrame, /\[x\] 1 claude/);
      } else {
        view.stdin.write("u");
        await waitForFrame(view.lastFrame, /1\s+all\s+hosts.*2\s+choose\s+hosts/s);
        view.stdin.write("2");
        await waitForFrame(view.lastFrame, /\[ \] 1 pi.*\[ \] 2 claude/s);
        view.stdin.write("2");
        await waitForFrame(view.lastFrame, /\[x\] 2 claude/);
      }
      view.stdin.write(ENTER);
      const first = await waitForFrame(view.lastFrame, /read [█░]* ?\d+%/u);
      assert.match(first, /Review 1 of (?!1\b)\d+/u, `the preview should span several pages:\n${first}`);
      view.stdin.write("y");
      await new Promise(resolve => setTimeout(resolve, 50));
      const afterY = view.lastFrame() ?? "";
      assert.match(afterY, /read [█░]* ?\d+%/u, `y left the preview before the footer read ✓:\n${afterY}`);
      assert.doesNotMatch(afterY, /needs\s+separate\s+confirmation|Changing hosts|Removed hosts/u);
      assert.deepEqual(await hostsOf(f.operations), flow === "add" ? ["pi"] : ["pi", "claude"]);
      view.stdin.write(key);
      await waitForFrame(view.lastFrame, flow === "add" ? /Install cancelled/ : /Uninstall cancelled/);
      assert.deepEqual(await hostsOf(f.operations), flow === "add" ? ["pi"] : ["pi", "claude"]);
      assert.equal(await exists(claude(f.home)), flow === "remove");
    });
  }
}

test("a y pasted in the same block as the cursor moves does not confirm the uninstall", async (t) => {
  const f = await fixture(t, ["pi"]);
  const view = await mount(f);
  deferCleanup(t, () => view.unmount());
  resizeTerminal(view, { columns: 40, rows: 17 });
  await revealSkill(view);
  view.stdin.write("u");
  await waitForFrame(view.lastFrame, /read [█░]* ?\d+%|read ✓/u);
  view.stdin.write(`${"j".repeat(200)}y`);
  await waitForFrame(view.lastFrame, /read ✓|Removing demo…|Removed demo/u);
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.doesNotMatch(view.lastFrame() ?? "", /Removing demo…|Removed demo/, "the y in the burst ran the uninstall");
  assert.match(view.lastFrame() ?? "", /read ✓/u);
  assert.equal((await f.operations.listUserGlobalInstallations!()).length, 1);
  view.stdin.write("y");
  await waitForFrame(view.lastFrame, /Removed demo/);
  assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
});

for (const [name, burst] of [["Down arrows", `${"\u001B[B".repeat(200)}y`], ["Page Down", `${"\u001B[6~".repeat(200)}y`]] as const) {
  test(`a y read in the same chunk as ${name} does not confirm the uninstall`, async (t) => {
    const f = await fixture(t, ["pi"]);
    const view = await mount(f);
    deferCleanup(t, () => view.unmount());
    resizeTerminal(view, { columns: 40, rows: 17 });
    await revealSkill(view);
    view.stdin.write("u");
    await waitForFrame(view.lastFrame, /read [█░]* ?\d+%|read ✓/u);
    view.stdin.write(burst);
    await waitForFrame(view.lastFrame, /read ✓|Removing demo…|Removed demo/u);
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.doesNotMatch(view.lastFrame() ?? "", /Removing demo…|Removed demo/, "the y in the chunk ran the uninstall");
    assert.match(view.lastFrame() ?? "", /read ✓/u);
    assert.equal((await f.operations.listUserGlobalInstallations!()).length, 1);
    view.stdin.write("y");
    await waitForFrame(view.lastFrame, /Removed demo/);
    assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
  });
}

test("a preview longer than a page keeps y inert until the uninstall footer reads to the end", async (t) => {
  const f = await fixture(t, ["pi"]);
  const view = await mount(f);
  deferCleanup(t, () => view.unmount());
  resizeTerminal(view, { columns: 40, rows: 12 });
  await revealSkill(view);
  view.stdin.write("u");
  const first = await waitForFrame(view.lastFrame, /read [█░]* ?\d+%/u);
  view.stdin.write("y");
  view.stdin.write("y");
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.doesNotMatch(view.lastFrame() ?? "", /Removing demo…|Removed demo/);
  assert.match(first, /Review 1 of \d+/);
  assert.equal((await f.operations.listUserGlobalInstallations!()).length, 1);
});
