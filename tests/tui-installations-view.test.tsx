import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
  type ProjectSkillSelection,
} from "../src/project-manifest.js";
import { skillTreeBaseline, type SkillCandidate, type SkillTreeFile } from "../src/skill-discovery.js";
import { BUILT_IN_SOURCE, createSourceOperations, type SourceOperations } from "../src/sources.js";
import { InstallationsView } from "../src/tui/installations-view.js";
import type { TuiEnvironment } from "../src/tui/environment.js";
import { confirmAtEnd, PREVIEW_SIZES, resizeTerminal, type TerminalSize } from "./preview-footer.js";
import { waitForFrame } from "./wait-for-frame.js";
import { readToEnd } from "./package-panel.js";
import { deferCleanup } from "./test-cleanup.js";

const ESC = "\u001B";
const ENTER = "\r";

const SKILL_MD = "---\nname: demo\ndescription: Demo skill\n---\n\nBody\n";
const tree: readonly SkillTreeFile[] = [
  { path: "portable/demo/SKILL.md", content: Buffer.from(SKILL_MD), executable: false },
];
const resolvedVersion = { kind: "builtin-package" as const, version: AGENT_DEPOT_PACKAGE_VERSION! };
const demo: SkillCandidate = { sourceId: BUILT_IN_SOURCE.id, path: "portable/demo", name: "demo", description: "Demo skill" };
const sourceAccess = {
  async readSkillTree() {
    return tree;
  },
  async readSkillTreeSnapshot() {
    return { files: tree, resolvedVersion };
  },
};

interface Fixture {
  readonly operations: SourceOperations;
  readonly environment: TuiEnvironment;
  readonly home: string;
  readonly project: string;
  readonly manifestStore: ProjectManifestStore;
}

async function fixture(t: TestContext, discover: SkillCandidate[] = [demo]): Promise<Fixture> {
  const home = await mkdtemp(path.join(tmpdir(), "agent-depot-tui-inst-home-"));
  const project = await mkdtemp(path.join(tmpdir(), "agent-depot-tui-inst-project-"));
  const state = await mkdtemp(path.join(tmpdir(), "agent-depot-tui-inst-state-"));
  deferCleanup(t, async () => {
    // Background reads that show no Working line may still hold a state lock, which Windows refuses to remove.
    await Promise.all([home, project, state].map((directory) => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
  });
  const real = createSourceOperations({ statePath: path.join(state, "sources.json"), homeDirectory: home });
  const operations: SourceOperations = { ...real, discoverSkills: async () => discover };
  const manifestStore = new ProjectManifestStore(defaultProjectManifestPath(project));
  return {
    operations,
    home,
    project,
    manifestStore,
    environment: { homeDirectory: home, projectRoot: project, sourceAccess, projectManifestStore: manifestStore },
  };
}

function record(hosts: readonly ProjectHost[], adopted = false, skillPath = "portable/demo"): ProjectSkillSelection {
  return parseProjectManifest({
    version: 1,
    skills: [{
      source: { kind: "builtin", id: BUILT_IN_SOURCE.id },
      path: skillPath,
      version: { policy: "latest" },
      hosts,
      installation: { path: `.agents/skills/${path.posix.basename(skillPath)}`, adopted, resolvedVersion, baseline: skillTreeBaseline(tree) },
    }],
  }).skills[0]!;
}

async function writeUnmanaged(home: string, content = SKILL_MD, name = "demo") {
  const directory = path.join(home, ".agents", "skills", name);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, "SKILL.md"), content, "utf8");
  return directory;
}

type Stdin = { write(data: string): void };
const press = (stdin: Stdin, data: string) => stdin.write(data);

const ENTER_KEY = ENTER;
const RIGHT = "\u001B[C";
const LEFT = "\u001B[D";
const PAGE_DOWN = "\u001B[6~";

function selectedLine(frame: string): string {
  return frame.split("\n").find((line) => line.startsWith("> ")) ?? "";
}

type View = ReturnType<typeof render>;

/** Presses one key and waits for the frame to change, so keystrokes never race the renderer. */
async function step(view: View, key: string): Promise<string> {
  const before = view.lastFrame();
  press(view.stdin, key);
  return waitForFrame(view.lastFrame, (frame) => frame !== before);
}

/** Moves the highlight down until the selected line matches. */
async function goto(view: View, pattern: RegExp): Promise<string> {
  let frame = view.lastFrame() ?? "";
  for (let moves = 0; !pattern.test(selectedLine(frame)); moves += 1) {
    assert.ok(moves < 40, `never highlighted ${pattern}:\n${frame}`);
    frame = await step(view, "j");
  }
  return frame;
}

/** Highlights a group and opens it, returning the frame with its children. */
async function open(view: View, pattern: RegExp): Promise<string> {
  await goto(view, pattern);
  return step(view, ENTER_KEY);
}

function mount(f: Fixture, extra: { onCapturingChange?: (capturing: boolean) => void } = {}) {
  return renderExpanded(
    <InstallationsView operations={f.operations} environment={f.environment} {...extra} />,
  );
}

test("shows a tree of scope, then Source, then Skills with counts, source and managed state on each leaf", async (t) => {
  const f = await fixture(t);
  await f.operations.addUserGlobalInstallation!(record(["claude", "codex"], true));
  await f.manifestStore.save(parseProjectManifest({ version: 1, skills: [record(["pi"], false, "portable/other")] }));
  const view = await mount(f);
  const collapsed = await waitForFrame(view.lastFrame, /Managed \(project\) \(1\)/);
  assert.match(collapsed, /▾ Managed \(user-global\) \(1\)/);
  assert.match(collapsed, /▸ builtin:agent-depot \(1\)/);
  assert.match(collapsed, /Unmanaged \(user-global\) \(0\)/);
  assert.ok(!collapsed.includes("portable/demo"), "Sources start collapsed");
  assert.ok(collapsed.indexOf("Managed (user-global)") < collapsed.indexOf("Managed (project)"));
  const expanded = await open(view, /builtin:agent-depot/);
  const globalLine = expanded.split("\n").find((line) => line.includes("portable/demo")) ?? "";
  assert.ok(!globalLine.includes("managed by"), "the parent Source node already says it");
  assert.ok(!globalLine.includes("builtin:agent-depot"));
  assert.match(globalLine, /latest/);
  assert.match(globalLine, new RegExp(AGENT_DEPOT_PACKAGE_VERSION!.replace(/\./gu, "\\.")));
  assert.match(globalLine, /claude, codex/);
  assert.match(globalLine, /adopted/);
  await open(view, /Managed \(project\)/);
  const projectFrame = await open(view, /builtin:agent-depot \(1\)$/);
  const projectLine = projectFrame.split("\n").find((line) => line.includes("portable/other")) ?? "";
  assert.match(projectLine, /pi/);
  assert.ok(!projectLine.includes("adopted"));
  assert.ok(!projectLine.includes("modified"));
  assert.match(projectFrame, /adopted: tracked in place · modified: changed on disk/);
  view.unmount();
});

test("the legend appears only while a visible row carries adopted or modified", async (t) => {
  const f = await fixture(t);
  await f.operations.addUserGlobalInstallation!(record(["pi"], false, "portable/plain"));
  await f.operations.addUserGlobalInstallation!(record(["pi"], true, "portable/kept"));
  const view = await mount(f);
  const collapsed = await waitForFrame(view.lastFrame, /▸ builtin:agent-depot \(2\)/);
  assert.ok(!collapsed.includes("tracked in place"), "no visible row carries a marker yet");
  const expanded = await open(view, /builtin:agent-depot/);
  assert.match(expanded, /portable\/kept.*adopted/);
  assert.match(expanded, /adopted: tracked in place · modified: changed on disk/);
  const closed = await step(view, LEFT);
  assert.ok(!closed.includes("tracked in place"), "collapsing hides the rows, so the legend goes");
  view.unmount();
});

test("Enter and the right arrow expand, the left arrow collapses or moves to the parent", async (t) => {
  const f = await fixture(t);
  await f.operations.addUserGlobalInstallation!(record(["pi"], false, "portable/alpha"));
  const view = await mount(f);
  await waitForFrame(view.lastFrame, /▸ builtin:agent-depot \(1\)/);
  await goto(view, /builtin:agent-depot/);
  const opened = await step(view, RIGHT);
  assert.match(opened, /▾ builtin:agent-depot/);
  assert.match(opened, /portable\/alpha/);
  const child = await step(view, "j");
  assert.match(selectedLine(child), /portable\/alpha/);
  const parent = await step(view, LEFT);
  assert.match(selectedLine(parent), /builtin:agent-depot/);
  assert.match(parent, /portable\/alpha/, "moving to the parent keeps it open");
  const closed = await step(view, LEFT);
  assert.match(closed, /▸ builtin:agent-depot/);
  assert.ok(!closed.includes("portable/alpha"));
  const reopened = await step(view, ENTER_KEY);
  assert.match(reopened, /portable\/alpha/);
  view.unmount();
});

test("keys pressed in one burst act on the latest tree state", async (t) => {
  const f = await fixture(t);
  await f.operations.addUserGlobalInstallation!(record(["pi"], false, "portable/alpha"));
  const view = await mount(f);
  await waitForFrame(view.lastFrame, /▸ builtin:agent-depot \(1\)/);
  press(view.stdin, "j");
  press(view.stdin, RIGHT);
  press(view.stdin, "j");
  await waitForFrame(view.lastFrame, (frame) => /portable\/alpha/.test(selectedLine(frame)));
  view.unmount();
});

test("shows loading, then the empty state", async (t) => {
  const f = await fixture(t);
  const { lastFrame, unmount } = render(<InstallationsView operations={f.operations} environment={f.environment} />);
  assert.match(lastFrame() ?? "", /Loading installations/);
  const frame = await waitForFrame(lastFrame, /Managed \(project\) \(0\)/);
  assert.match(frame, /Managed \(user-global\) \(0\)/);
  assert.match(frame, /Unmanaged \(user-global\) \(0\)/);
  unmount();
});

test("shows an error when the installation state cannot be read", async (t) => {
  const f = await fixture(t);
  const operations: SourceOperations = {
    ...f.operations,
    listUserGlobalInstallations: async () => {
      throw new Error("state is corrupt");
    },
  };
  const { lastFrame, unmount } = await mount({ ...f, operations });
  await waitForFrame(lastFrame, /Error: state is corrupt/);
  unmount();
});

test("missing user-global operations are reported as not supported", async (t) => {
  const f = await fixture(t);
  const rest: SourceOperations = { ...f.operations };
  delete rest.addUserGlobalInstallation;
  delete rest.listUserGlobalInstallations;
  const { lastFrame, unmount } = await mount({ ...f, operations: rest });
  await waitForFrame(lastFrame, /not supported/i);
  unmount();
});

test("j and k move the highlight across installations", async (t) => {
  const f = await fixture(t);
  await f.operations.addUserGlobalInstallation!(record(["pi"], false, "portable/alpha"));
  await f.operations.addUserGlobalInstallation!(record(["pi"], false, "portable/beta"));
  const view = await mount(f);
  await waitForFrame(view.lastFrame, /builtin:agent-depot \(2\)/);
  await open(view, /builtin:agent-depot/);
  await step(view, "j");
  assert.match(selectedLine(view.lastFrame() ?? ""), /portable\/alpha/);
  await step(view, "j");
  assert.match(selectedLine(view.lastFrame() ?? ""), /portable\/beta/);
  await step(view, "k");
  assert.match(selectedLine(view.lastFrame() ?? ""), /portable\/alpha/);
  view.unmount();
});

test("a long tree renders only the rows that fit, keeps the highlight visible and pages with PgDn", async (t) => {
  const f = await fixture(t);
  for (let n = 0; n < 12; n += 1) {
    await f.operations.addUserGlobalInstallation!(record(["pi"], false, `portable/skill${String(n).padStart(2, "0")}`));
  }
  const view = await renderExpanded(<InstallationsView operations={f.operations} environment={f.environment} listHeight={5} />);
  await waitForFrame(view.lastFrame, /builtin:agent-depot \(12\)/);
  await open(view, /builtin:agent-depot/);
  const top = await waitForFrame(view.lastFrame, /1–5 of 16/);
  assert.equal(top.split("\n").filter((line) => /skill\d\d/.test(line)).length, 3);
  const paged = await step(view, PAGE_DOWN);
  assert.match(paged, /\d+–\d+ of 16/);
  assert.match(selectedLine(paged), /skill0[34]/);
  await step(view, PAGE_DOWN);
  await step(view, PAGE_DOWN);
  const end = await waitForFrame(view.lastFrame, /12–16 of 16/);
  assert.match(selectedLine(end), /Unmanaged/);
  view.unmount();
});

test("lists unmanaged user-global Skills in their own section, one leaf per name with its hosts", async (t) => {
  const f = await fixture(t);
  await writeUnmanaged(f.home);
  const { lastFrame, unmount } = await mount(f);
  const frame = await waitForFrame(lastFrame, /Unmanaged \(user-global\) \(1\)/);
  const line = frame.split("\n").find((candidate) => /(^|\s)demo \[/.test(candidate)) ?? "";
  assert.match(line, /demo \[pi, codex, opencode\]/);
  unmount();
});

async function startAdoption(f: Fixture, keys: readonly string[] = [ENTER]) {
  const view = await mount(f);
  await waitForFrame(view.lastFrame, /Unmanaged \(user-global\) \(1\)/);
  await goto(view, /(^|\s)demo \[/);
  press(view.stdin, "A");
  await waitForFrame(view.lastFrame, /Adopt demo/);
  for (const data of keys) press(view.stdin, data);
  return view;
}

test("A adopts an identical unmanaged Skill after host, version, preview and y", async (t) => {
  const f = await fixture(t);
  const directory = await writeUnmanaged(f.home);
  const before = await readFile(path.join(directory, "SKILL.md"), "utf8");
  const captures: boolean[] = [];
  const view = await renderExpanded(
    <InstallationsView operations={f.operations} environment={f.environment} onCapturingChange={(value) => captures.push(value)} />,
  );
  const { lastFrame, stdin, unmount } = view;
  await waitForFrame(lastFrame, /Unmanaged \(user-global\) \(1\)/);
  await goto(view, /(^|\s)demo \[/);
  press(stdin, "A");
  await waitForFrame(lastFrame, /Host \(space/);
  assert.equal(captures.at(-1), true);
  press(stdin, ENTER);
  await waitForFrame(lastFrame, /Version: 1 latest/);
  press(stdin, "1");
  const preview = await readToEnd(lastFrame, stdin);
  assert.match(preview, /can be adopted/);
  assert.ok(!preview.includes("ADDITIONAL HOST EXPOSURE"));
  assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
  press(stdin, "y");
  const done = await waitForFrame(lastFrame, /Managed \(user-global\) \(1\)/);
  assert.match(done, /Adopted Skill "demo"/);
  assert.match(done, /Unmanaged \(user-global\) \(0\)/);
  const [installed] = await f.operations.listUserGlobalInstallations!();
  assert.equal(installed?.installation?.adopted, true);
  assert.equal(await readFile(path.join(directory, "SKILL.md"), "utf8"), before);
  assert.equal(captures.at(-1), false);
  unmount();
});

test("adoption of a Skill whose content differs shows why and writes nothing", async (t) => {
  const f = await fixture(t);
  const directory = await writeUnmanaged(f.home, `${SKILL_MD}local edit\n`);
  const { lastFrame, stdin, unmount } = await startAdoption(f, [ENTER, "1"]);
  const frame = await waitForFrame(lastFrame, /Cannot adopt/);
  assert.match(frame, /does not match|content-mismatch/);
  assert.ok(!frame.includes("y/n"));
  press(stdin, "y");
  press(stdin, ESC);
  await waitForFrame(lastFrame, /Adoption cancelled/);
  assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
  assert.equal(await readFile(path.join(directory, "SKILL.md"), "utf8"), `${SKILL_MD}local edit\n`);
  unmount();
});

test("adoption without a Source Skill of the same name explains why", async (t) => {
  const f = await fixture(t, []);
  await writeUnmanaged(f.home);
  const view = await mount(f);
  const { lastFrame, stdin, unmount } = view;
  await waitForFrame(lastFrame, /Unmanaged \(user-global\) \(1\)/);
  await goto(view, /(^|\s)demo \[/);
  press(stdin, "A");
  await waitForFrame(lastFrame, /No Source Skill named "demo"/);
  assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
  unmount();
});

test("adopting with an extra host needs a separate exposure confirmation; n writes nothing", async (t) => {
  const f = await fixture(t);
  await writeUnmanaged(f.home);
  const view = await mount(f);
  const { lastFrame, stdin, unmount } = view;
  await waitForFrame(lastFrame, /Unmanaged \(user-global\) \(1\)/);
  await goto(view, /(^|\s)demo \[/);
  press(stdin, ENTER);
  await waitForFrame(lastFrame, /Host \(space/);
  // Defaults are the shared hosts; also selecting Claude (4th is opencode, 2nd is claude) exposes another location.
  press(stdin, "2");
  await waitForFrame(lastFrame, /\[x\] 2 claude/);
  press(stdin, ENTER);
  await waitForFrame(lastFrame, /Version: 1 latest/);
  press(stdin, "1");
  const preview = await readToEnd(lastFrame, stdin);
  assert.match(preview, /ADDITIONAL HOST EXPOSURE/);
  press(stdin, "y");
  await waitForFrame(lastFrame, /--confirm-additional-host/);
  press(stdin, "n");
  await waitForFrame(lastFrame, /Adoption cancelled/);
  assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
  unmount();
});

test("n at the preview cancels without writing", async (t) => {
  const f = await fixture(t);
  await writeUnmanaged(f.home);
  const { lastFrame, stdin, unmount } = await startAdoption(f, [ENTER, "1"]);
  await readToEnd(lastFrame, stdin);
  press(stdin, "n");
  await waitForFrame(lastFrame, /Adoption cancelled/);
  assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
  unmount();
});

/** The Claude host location adoption would create; it must not exist unless the adoption was applied. */
const claudeLocation = (home: string) => path.join(home, ".claude", "skills", "demo");

async function assertAbsent(location: string) {
  await assert.rejects(lstat(location), { code: "ENOENT" });
}

/** Walks the host step (Claude added to the defaults) and the version step up to the preview. */
async function chooseClaudeHost(view: View) {
  await waitForFrame(view.lastFrame, /Host \(space/);
  press(view.stdin, "2");
  await waitForFrame(view.lastFrame, /\[x\] 2 claude/);
  press(view.stdin, ENTER);
  await waitForFrame(view.lastFrame, /Version: 1 latest/);
  press(view.stdin, "1");
}

test("adopting with an extra host: two confirmations create the host location and update the record", async (t) => {
  const f = await fixture(t);
  const directory = await writeUnmanaged(f.home);
  const before = await readFile(path.join(directory, "SKILL.md"), "utf8");
  const view = await startAdoption(f, []);
  await chooseClaudeHost(view);
  const preview = await readToEnd(view.lastFrame, view.stdin);
  assert.match(preview, /ADDITIONAL HOST EXPOSURE/);
  await assertAbsent(claudeLocation(f.home));
  press(view.stdin, "y");
  await waitForFrame(view.lastFrame, /--confirm-additional-host/);
  await assertAbsent(claudeLocation(f.home));
  press(view.stdin, "y");
  await waitForFrame(view.lastFrame, /Adopted Skill "demo"/);
  assert.ok((await lstat(claudeLocation(f.home))).isSymbolicLink() || (await lstat(claudeLocation(f.home))).isDirectory(), "the host location exists");
  const [installed] = await f.operations.listUserGlobalInstallations!();
  assert.equal(installed?.installation?.adopted, true);
  assert.ok(installed?.hosts.includes("claude"), `hosts: ${installed?.hosts.join(",")}`);
  assert.equal(await readFile(path.join(directory, "SKILL.md"), "utf8"), before);
  view.unmount();
});

test("declining the exposure confirmation creates no host location", async (t) => {
  const f = await fixture(t);
  await writeUnmanaged(f.home);
  const view = await startAdoption(f, []);
  await chooseClaudeHost(view);
  await readToEnd(view.lastFrame, view.stdin);
  press(view.stdin, "y");
  await waitForFrame(view.lastFrame, /--confirm-additional-host/);
  press(view.stdin, "n");
  await waitForFrame(view.lastFrame, /Adoption cancelled/);
  await assertAbsent(claudeLocation(f.home));
  assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
  view.unmount();
});

test("a content mismatch with an extra host creates no host location", async (t) => {
  const f = await fixture(t);
  await writeUnmanaged(f.home, `${SKILL_MD}local edit\n`);
  const view = await startAdoption(f, []);
  await chooseClaudeHost(view);
  await waitForFrame(view.lastFrame, /Cannot adopt/);
  press(view.stdin, ENTER);
  await waitForFrame(view.lastFrame, /Adoption cancelled/);
  await assertAbsent(claudeLocation(f.home));
  assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
  view.unmount();
});

test("several Source Skills with the same name open a picker, and the chosen one is adopted", async (t) => {
  const other: SkillCandidate = { sourceId: BUILT_IN_SOURCE.id, path: "extras/demo", name: "demo", description: "Other demo" };
  const base = await fixture(t, [demo, other]);
  const at = (skillPath: string): readonly SkillTreeFile[] => [{ path: `${skillPath}/SKILL.md`, content: Buffer.from(SKILL_MD), executable: false }];
  const f: Fixture = {
    ...base,
    environment: {
      ...base.environment,
      sourceAccess: {
        readSkillTree: async (_source, skillPath) => at(skillPath),
        readSkillTreeSnapshot: async (_source, skillPath) => ({ files: at(skillPath), resolvedVersion }),
      },
    },
  };
  await writeUnmanaged(f.home);
  const view = await startAdoption(f, []);
  const picker = await waitForFrame(view.lastFrame, /several Source Skills match/);
  assert.match(picker, /portable\/demo/);
  assert.match(picker, /extras\/demo/);
  assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
  press(view.stdin, "j");
  await waitForFrame(view.lastFrame, /> extras\/demo/);
  press(view.stdin, ENTER);
  await waitForFrame(view.lastFrame, /Adopt demo as extras\/demo/);
  press(view.stdin, ENTER);
  await waitForFrame(view.lastFrame, /Version: 1 latest/);
  press(view.stdin, "1");
  await readToEnd(view.lastFrame, view.stdin);
  press(view.stdin, "y");
  await waitForFrame(view.lastFrame, /Adopted Skill "demo"/);
  const [installed] = await f.operations.listUserGlobalInstallations!();
  assert.equal(installed?.path, "extras/demo");
  assert.equal(installed?.installation?.adopted, true);
  view.unmount();
});

test("Esc in the picker adopts nothing", async (t) => {
  const other: SkillCandidate = { sourceId: BUILT_IN_SOURCE.id, path: "extras/demo", name: "demo", description: "Other demo" };
  const f = await fixture(t, [demo, other]);
  await writeUnmanaged(f.home);
  const view = await startAdoption(f, []);
  await waitForFrame(view.lastFrame, /several Source Skills match/);
  press(view.stdin, ESC);
  await waitForFrame(view.lastFrame, /Adoption cancelled/);
  assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
  view.unmount();
});

test("several keys delivered in a single write are handled one by one", async (t) => {
  const f = await fixture(t);
  await f.operations.addUserGlobalInstallation!(record(["pi"], false, "portable/alpha"));
  const view = await mount(f);
  await waitForFrame(view.lastFrame, /▸ builtin:agent-depot \(1\)/);
  press(view.stdin, "jj");
  await waitForFrame(view.lastFrame, (frame) => /Managed \(project\)/.test(selectedLine(frame)));
  view.unmount();
});


test("InstallationsView starts with every scope collapsed and opens each level on demand", async (t) => {
  const f = await fixture(t);
  await f.operations.addUserGlobalInstallation!(record(["pi"]));
  await f.manifestStore.save(parseProjectManifest({ version: 1, skills: [record(["pi"], false, "portable/project")] }));
  await writeUnmanaged(f.home, SKILL_MD, "loose");
  const view = render(<InstallationsView operations={f.operations} environment={f.environment} />);
  try {
    const frame = await waitForFrame(view.lastFrame, /Managed \(user-global\) \(1\)/);
    assert.match(frame, /▸ Managed \(user-global\)/);
    assert.match(frame, /▸ Managed \(project\)/);
    assert.match(frame, /▸ Unmanaged \(user-global\)/);
    assert.doesNotMatch(frame, /builtin:agent-depot|portable\/|loose/);
    await step(view, RIGHT);
    assert.match(view.lastFrame() ?? "", /▸ builtin:agent-depot/);
    assert.doesNotMatch(view.lastFrame() ?? "", /portable\/demo/);
    await step(view, "j");
    await step(view, ENTER);
    assert.match(view.lastFrame() ?? "", /portable\/demo/);
  } finally { view.unmount(); }
});

/** Opens the adoption preview of the unmanaged `demo` at the given terminal size. */
async function adoptionPreview(f: Fixture, size: TerminalSize) {
  const view = await mount(f);
  resizeTerminal(view, size);
  await waitForFrame(view.lastFrame, /Unmanaged \(user-global\) \(1\)/);
  await goto(view, /(^|\s)demo \[/);
  press(view.stdin, "A");
  await waitForFrame(view.lastFrame, /Adopt demo/);
  press(view.stdin, ENTER);
  await waitForFrame(view.lastFrame, /Version: 1 latest/);
  press(view.stdin, "1");
  return view;
}

for (const size of PREVIEW_SIZES) {
  test(`adopting accepts y exactly when its footer reads to the end at ${size.columns}x${size.rows}`, async (t) => {
    const f = await fixture(t);
    await writeUnmanaged(f.home);
    const view = await adoptionPreview(f, size);
    deferCleanup(t, () => view.unmount());
    await confirmAtEnd(view, size.rows, /\[y\] Adopt demo/, () => /Adopting demo…|Adopted Skill "demo"/.test(view.lastFrame() ?? ""));
    await waitForFrame(view.lastFrame, /Adopted Skill "demo"/);
    assert.equal((await f.operations.listUserGlobalInstallations!()).length, 1);
  });
}

for (const [cancelName, cancelKey] of [["n", "n"], ["Esc", ESC]] as const) {
test(`a preview longer than a page keeps y inert until the adoption footer reads to the end, and ${cancelName} cancels mid-read`, async (t) => {
  const f = await fixture(t);
  await writeUnmanaged(f.home);
  const view = await adoptionPreview(f, { columns: 40, rows: 12 });
  deferCleanup(t, () => view.unmount());
  const first = await waitForFrame(view.lastFrame, /read [█░]* ?\d+%/u);
  press(view.stdin, "y");
  press(view.stdin, "y");
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.doesNotMatch(view.lastFrame() ?? "", /Adopting demo…|Adopted Skill "demo"/);
  assert.match(first, /Review 1 of \d+/);
  assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
  press(view.stdin, cancelKey);
  await waitForFrame(view.lastFrame, /Adoption cancelled/);
  assert.deepEqual(await f.operations.listUserGlobalInstallations!(), []);
});
}
