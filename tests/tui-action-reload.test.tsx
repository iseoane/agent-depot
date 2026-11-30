import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";

import { createAppOperations } from "../src/app-flow.js";
import type { InstalledPackage, PackageInspection, PackageLifecycleResult } from "../src/package-model.js";
import {
  AGENT_DEPOT_PACKAGE_VERSION,
  defaultProjectManifestPath,
  parseProjectManifest,
  ProjectManifestStore,
} from "../src/project-manifest.js";
import { skillTreeBaseline, type SkillTreeFile } from "../src/skill-discovery.js";
import { BUILT_IN_SOURCE, createSourceOperations, type SourceOperations } from "../src/sources.js";
import { CatalogView } from "../src/tui/catalog-view.js";
import { InstallationsView } from "../src/tui/installations-view.js";
import { createViewRetention, watchSourceRefreshes, type ViewRetention } from "../src/tui/view-retention.js";
import { createSourceRefreshSession } from "../src/source-refresh-session.js";
import { sourceIdForUrl, type GitSource } from "../src/git-source.js";
import { fakePackageOperations } from "./fake-package-operations.js";
import { readToEnd } from "./package-panel.js";
import { readPreview } from "./preview-footer.js";
import { renderExpanded } from "./render-expanded.js";
import { deferCleanup } from "./test-cleanup.js";
import { waitForFrame, waitForSettled } from "./wait-for-frame.js";

const ENTER = "\r";

const SKILL_MD = "---\nname: demo\ndescription: Demo skill\n---\n\nBody\n";
const tree: readonly SkillTreeFile[] = [
  { path: "portable/demo/SKILL.md", content: Buffer.from(SKILL_MD), executable: false },
];

const pstack: InstalledPackage = {
  selection: { host: "pi", root: "plugins/pstack", source: { kind: "builtin", id: BUILT_IN_SOURCE.id }, version: { policy: "latest" } },
  installId: "pi:github.com/iseoane/pstack",
  verified: { kind: "manifest-version", version: "1.0.0", declaredBy: "bundle" },
  verifiedAt: "2026-01-01T00:00:00.000Z",
};

interface Reads {
  /** User-global Skill listings and Package listings made so far. */
  readonly skills: number;
  readonly packages: number;
}

interface Fixture {
  readonly view: Awaited<ReturnType<typeof renderExpanded>>;
  readonly reads: () => Reads;
  /** Removes the App recipe, so reading the Apps again would no longer list it. */
  removeRecipe(): Promise<void>;
}

/** One user-global Skill, one tracked App and one recorded Package, each counting how often it is read. */
async function installationsFixture(t: TestContext, retention?: ViewRetention): Promise<Fixture> {
  const home = await mkdtemp(path.join(tmpdir(), "agent-depot-action-reload-home-"));
  const project = await mkdtemp(path.join(tmpdir(), "agent-depot-action-reload-project-"));
  const state = await mkdtemp(path.join(tmpdir(), "agent-depot-action-reload-state-"));
  const recipesDirectory = path.join(state, "apps");
  await mkdir(recipesDirectory, { recursive: true });
  const recipeFile = path.join(recipesDirectory, "demo.json");
  await writeFile(recipeFile, JSON.stringify({
    name: "demo",
    install: { argv: ["demo", "install"] },
    update: { argv: ["demo", "update"] },
    uninstall: { argv: ["demo", "uninstall"] },
    version: { argv: ["demo", "--version"], pattern: "(\\d+\\.\\d+\\.\\d+)" },
  }));
  let appInstalled = false;
  const appEnvironment = {
    homeDirectory: home,
    recipesDirectory,
    platform: "linux" as const,
    isWsl: false,
    resolveExecutable: async (name: string) => `/fake-bin/${name}`,
    runner: async (_executable: string, args: readonly string[]) => {
      if (args[0] === "install") appInstalled = true;
      else if (args[0] === "uninstall") appInstalled = false;
      if (args[0] === "--version") {
        return { code: appInstalled ? 0 : 1, signal: null, stdout: Buffer.from("1.0.0"), stderr: "", outputTooLarge: false };
      }
      return { code: 0, signal: null, stdout: Buffer.from("done"), stderr: "", outputTooLarge: false };
    },
  };
  const apps = createAppOperations(appEnvironment);
  const [entry] = await apps.load();
  await apps.approve(entry!);
  await apps.executeLifecycle(await apps.planLifecycle(entry!, "install"), true);

  const real = createSourceOperations({ statePath: path.join(state, "sources.json"), homeDirectory: home });
  const canonical = path.join(home, ".agents", "skills", "demo");
  await mkdir(canonical, { recursive: true });
  await writeFile(path.join(canonical, "SKILL.md"), SKILL_MD, "utf8");
  await real.addUserGlobalInstallation!(parseProjectManifest({
    version: 1,
    skills: [{
      source: { kind: "builtin", id: BUILT_IN_SOURCE.id },
      path: "portable/demo",
      version: { policy: "latest" },
      hosts: ["pi"],
      installation: {
        path: ".agents/skills/demo",
        adopted: false,
        resolvedVersion: { kind: "builtin-package", version: AGENT_DEPOT_PACKAGE_VERSION! },
        baseline: skillTreeBaseline(tree),
      },
    }],
  }).skills[0]!);

  let skillReads = 0;
  let packageReads = 0;
  const operations: SourceOperations = {
    ...real,
    listUserGlobalInstallations: async () => {
      skillReads += 1;
      return real.listUserGlobalInstallations!();
    },
  };
  const packages = fakePackageOperations({
    list: async () => {
      packageReads += 1;
      return [pstack];
    },
    inspect: async (): Promise<PackageInspection> => ({ installed: { kind: "installed", version: "1.0.0" }, approval: "approved" }),
    forget: async () => {},
    executeLifecycle: async (): Promise<PackageLifecycleResult> => ({ status: "removed" }),
  });
  const view = await renderExpanded(
    <InstallationsView
      operations={operations}
      retention={retention}
      environment={{ homeDirectory: home, projectRoot: project, appEnvironment, packages, projectManifestStore: new ProjectManifestStore(defaultProjectManifestPath(project)) }}
    />,
  );
  deferCleanup(t, async () => {
    try {
      await waitForSettled(view.lastFrame);
    } finally {
      view.unmount();
      await Promise.all([home, project, state].map(directory => rm(directory, { recursive: true, force: true })));
    }
  });
  await waitForFrame(view.lastFrame, /Packages \(user-global\) \(1\)/);
  await waitForFrame(view.lastFrame, /Apps \(user-global\) \(1\)/);
  return { view, reads: () => ({ skills: skillReads, packages: packageReads }), removeRecipe: () => rm(recipeFile) };
}

const selectedLine = (frame: string) => frame.split("\n").find(line => line.startsWith("> ")) ?? "";

async function moveDownTo(view: Fixture["view"], pattern: RegExp): Promise<void> {
  for (let moves = 0; moves < 30; moves += 1) {
    const frame = view.lastFrame() ?? "";
    if (pattern.test(selectedLine(frame))) return;
    view.stdin.write("j");
    await waitForFrame(view.lastFrame, next => next !== frame);
  }
  assert.fail(`selection never reached ${pattern}`);
}

/** Opens a group and highlights the row inside it. */
async function reveal(view: Fixture["view"], group: RegExp, row: RegExp): Promise<void> {
  await moveDownTo(view, group);
  if (selectedLine(view.lastFrame() ?? "").includes("▸")) view.stdin.write(ENTER);
  await waitForFrame(view.lastFrame, frame => row.test(frame));
  await moveDownTo(view, row);
}

test("an Installations Skill action reloads only the Skill sections", async t => {
  const f = await installationsFixture(t);
  await reveal(f.view, /builtin:agent-depot/, /portable\/demo/);
  const before = f.reads();
  await f.removeRecipe();
  f.view.stdin.write("u");
  await readPreview(f.view, /Uninstall demo\? y\/n/);
  f.view.stdin.write("y");
  const done = await waitForFrame(f.view.lastFrame, /Removed demo/);
  const after = f.reads();
  assert.ok(after.skills > before.skills, "the Skill listing is read again");
  assert.equal(after.packages, before.packages, "no Package listing after a Skill action");
  assert.match(done, /Apps \(user-global\) \(1\)/, "the Apps are not read again, so the removed recipe still shows");
  assert.match(done, /Packages \(user-global\) \(1\)/, "the Package section keeps its data");
});

test("an Installations App action reloads the Apps and the Skill sections, whose unmanaged inventory reads App locations, not the Packages", async t => {
  const f = await installationsFixture(t);
  await reveal(f.view, /Apps \(user-global\)/, /demo {2}1\.0\.0/);
  const before = f.reads();
  f.view.stdin.write("u");
  await readPreview(f.view, /uninstall demo\? y\/n/);
  f.view.stdin.write("y");
  const done = await waitForFrame(f.view.lastFrame, /demo: /);
  const after = f.reads();
  assert.ok(after.skills > before.skills, "the Skill listing is read again");
  assert.equal(after.packages, before.packages, "no Package listing after an App action");
  assert.match(done, /Managed \(user-global\) \(1\)/, "the Skill section is still listed");
});

test("an Installations Package action reloads the Packages and the Skill sections, not the Apps", async t => {
  const f = await installationsFixture(t);
  await reveal(f.view, /Packages \(user-global\)/, /pstack/);
  const before = f.reads();
  await f.removeRecipe();
  f.view.stdin.write("f");
  await readPreview(f.view, /Forget the selection record of .*\? y\/n/);
  f.view.stdin.write("y");
  const done = await waitForFrame(f.view.lastFrame, /Forgot .*; no host command ran/);
  const after = f.reads();
  assert.ok(after.packages > before.packages, "the Package listing is read again");
  assert.ok(after.skills > before.skills, "Package ownership can change the Skill sections");
  assert.match(done, /Apps \(user-global\) \(1\)/, "the Apps are not read again, so the removed recipe still shows");
});

interface CatalogFixture {
  readonly view: Awaited<ReturnType<typeof renderExpanded>>;
  /** Version checks of the App recipe made so far; every read of the Apps makes one. */
  readonly versionChecks: () => number;
  /** Discoveries of the Source content made so far. */
  readonly discoveries: () => number;
  /** While held, the next installed-Skill listings wait; `held()` says one is waiting and `checksAtHold()` is the App version checks made when it began. */
  readonly installedGate: { hold(): void; release(): void; held(): boolean; checksAtHold(): number };
}

const catalogTree: readonly SkillTreeFile[] = [
  { path: "portable/demo/SKILL.md", content: Buffer.from(SKILL_MD), executable: false },
];
const demoSkill = { sourceId: BUILT_IN_SOURCE.id, path: "portable/demo", name: "demo", description: "Demo skill" };

/** A Catalog with one installable Skill and one approved, not installed App. */
async function catalogFixture(t: TestContext, retention?: ViewRetention): Promise<CatalogFixture> {
  const home = await mkdtemp(path.join(tmpdir(), "agent-depot-catalog-reload-home-"));
  const project = await mkdtemp(path.join(tmpdir(), "agent-depot-catalog-reload-project-"));
  const state = await mkdtemp(path.join(tmpdir(), "agent-depot-catalog-reload-state-"));
  const recipesDirectory = path.join(state, "apps");
  await mkdir(recipesDirectory, { recursive: true });
  await writeFile(path.join(recipesDirectory, "gentle-shell.json"), JSON.stringify({
    name: "gentle-shell",
    platform: "linux",
    install: { argv: ["npm", "install", "-g", "gentle-shell"] },
    update: { argv: ["npm", "update", "-g", "gentle-shell"] },
    uninstall: { argv: ["npm", "uninstall", "-g", "gentle-shell"] },
    version: { argv: ["gentle-shell", "--version"], pattern: "(\\d+\\.\\d+\\.\\d+)" },
  }));
  let appInstalled = false;
  let versionChecks = 0;
  let discoveries = 0;
  const appEnvironment = {
    homeDirectory: home,
    recipesDirectory,
    platform: "linux" as const,
    resolveExecutable: async (name: string) => (name === "npm" || appInstalled ? `/test-bin/${name}` : undefined),
    runner: async (command: string, args: readonly string[]) => {
      if (command.endsWith("/gentle-shell")) {
        versionChecks += 1;
        return { code: 0, signal: null, stdout: Buffer.from("1.2.3"), stderr: "", outputTooLarge: false };
      }
      if (args[0] === "install") appInstalled = true;
      return { code: 0, signal: null, stdout: Buffer.from("done"), stderr: "", outputTooLarge: false };
    },
  };
  const apps = createAppOperations(appEnvironment);
  await apps.approve((await apps.load())[0]!);

  const real = createSourceOperations({ statePath: path.join(state, "sources.json"), homeDirectory: home });
  let holding = false;
  let waiting = false;
  let checksAtHold = 0;
  let open = () => {};
  let opened = Promise.resolve();
  const operations: SourceOperations = {
    ...real,
    discoverSkills: async () => {
      discoveries += 1;
      return [demoSkill];
    },
    listUserGlobalInstallations: async () => {
      if (holding) {
        waiting = true;
        checksAtHold = versionChecks;
        await opened;
      }
      return real.listUserGlobalInstallations!();
    },
  };
  const sourceAccess = {
    async readSkillTree() {
      return catalogTree;
    },
    async readSkillTreeSnapshot() {
      return { files: catalogTree, resolvedVersion: { kind: "builtin-package" as const, version: AGENT_DEPOT_PACKAGE_VERSION! } };
    },
  };
  const view = await renderExpanded(
    <CatalogView
      operations={operations}
      sourceId={BUILT_IN_SOURCE.id}
      retention={retention}
      environment={{ homeDirectory: home, projectRoot: project, appEnvironment, sourceAccess, projectManifestStore: new ProjectManifestStore(defaultProjectManifestPath(project)) }}
    />,
  );
  deferCleanup(t, async () => {
    try {
      await waitForSettled(view.lastFrame);
    } finally {
      view.unmount();
      await Promise.all([home, project, state].map(directory => rm(directory, { recursive: true, force: true })));
    }
  });
  await waitForFrame(view.lastFrame, /Apps \(user-global\) \(1\)/);
  return {
    view,
    versionChecks: () => versionChecks,
    discoveries: () => discoveries,
    installedGate: {
      hold: () => {
        holding = true;
        opened = new Promise<void>(resolve => { open = resolve; });
      },
      release: () => {
        holding = false;
        open();
      },
      held: () => waiting,
      checksAtHold: () => checksAtHold,
    },
  };
}

async function waitUntil(condition: () => boolean, message: string, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() >= deadline) assert.fail(message);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

test("a Catalog App action reads the Apps while the installed Skills are still loading", async t => {
  const f = await catalogFixture(t);
  await reveal(f.view, /Apps \(user-global\)/, /App gentle-shell/);
  f.view.stdin.write("i");
  await readPreview(f.view, /install gentle-shell\? y\/n/);
  f.installedGate.hold();
  f.view.stdin.write("y");
  await waitUntil(f.installedGate.held, "the installed Skills were never reloaded after the App action");
  // Counted when the installed listing began, not when the poll noticed it: a fast Apps read may already be done by then.
  await waitUntil(() => f.versionChecks() > f.installedGate.checksAtHold(), "the Apps were not read again until the installed Skills finished");
  f.installedGate.release();
  await waitForFrame(f.view.lastFrame, /gentle-shell: installed 1\.2\.3/);
});

test("a Catalog Skill action does not read the Apps again", async t => {
  const f = await catalogFixture(t);
  await reveal(f.view, /builtin:agent-depot/, /demo/);
  const before = f.versionChecks();
  f.view.stdin.write("i");
  await waitForFrame(f.view.lastFrame, /1 pi/);
  f.view.stdin.write("1");
  f.view.stdin.write(ENTER);
  await waitForFrame(f.view.lastFrame, /Skill installation scope/);
  f.view.stdin.write("2");
  await waitForFrame(f.view.lastFrame, /Skill version policy/);
  f.view.stdin.write("1");
  await readToEnd(f.view.lastFrame, f.view.stdin);
  f.view.stdin.write("y");
  await waitForFrame(f.view.lastFrame, /Installed Skill "demo"/);
  assert.equal(f.versionChecks(), before, "installing a Skill cannot change an App");
});

/** Installs the Catalog's App; `beforeConfirm` runs while the preview is open, as a Source refresh by it would. */
async function installApp(f: CatalogFixture, beforeConfirm: () => void | Promise<void>): Promise<void> {
  await reveal(f.view, /Apps \(user-global\)/, /App gentle-shell/);
  f.view.stdin.write("i");
  await readPreview(f.view, /install gentle-shell\? y\/n/);
  await beforeConfirm();
  f.view.stdin.write("y");
  await waitForFrame(f.view.lastFrame, /gentle-shell: installed 1\.2\.3/);
}

test("a Catalog action discovers the Source content again when a Source refresh moved a commit while it ran", async t => {
  const retention = createViewRetention();
  const f = await catalogFixture(t, retention);
  assert.equal(f.discoveries(), 1);
  await installApp(f, () => { retention.sourceVersion += 1; });
  await waitUntil(() => f.discoveries() === 2, "the Source content was not discovered again after the refresh moved a commit");
});

test("a Catalog action does not discover the Source content again when no Source refresh moved a commit", async t => {
  const retention = createViewRetention();
  const f = await catalogFixture(t, retention);
  await installApp(f, () => {});
  await waitForSettled(f.view.lastFrame);
  assert.equal(f.discoveries(), 1);
});

test("a refresh made through the session while a Catalog action previews makes the action rediscover the Source content", async t => {
  const retention = createViewRetention();
  const f = await catalogFixture(t, retention);
  const url = "https://github.com/example/skills.git";
  const source: GitSource = { id: sourceIdForUrl(url), kind: "git", url };
  let head = "a".repeat(40);
  const session = createSourceRefreshSession({
    async addGitSource() { throw new Error("unused"); },
    async listSources() { return []; },
    async refreshSource() { head = "b".repeat(40); return source; },
    async selectSources() { return []; },
    async resolveSourceVersion() { return { kind: "git-commit", commit: head }; },
  });
  const unwatch = watchSourceRefreshes(retention, session);
  t.after(unwatch);
  await installApp(f, () => session.refresh(source, { force: true }));
  await waitUntil(() => f.discoveries() === 2, "the Source content was not discovered again after the refresh");
});

test("a Skill action after a Source commit moved reads the Packages again, since the kept Package rows predate the move", async t => {
  const retention = createViewRetention();
  const f = await installationsFixture(t, retention);
  const url = "https://github.com/example/skills.git";
  const source: GitSource = { id: sourceIdForUrl(url), kind: "git", url };
  let head = "a".repeat(40);
  const session = createSourceRefreshSession({
    async addGitSource() { throw new Error("unused"); },
    async listSources() { return []; },
    async refreshSource() { head = "b".repeat(40); return source; },
    async selectSources() { return []; },
    async resolveSourceVersion() { return { kind: "git-commit", commit: head }; },
  });
  t.after(watchSourceRefreshes(retention, session));
  await session.refresh(source, { force: true });
  await reveal(f.view, /builtin:agent-depot/, /portable\/demo/);
  const before = f.reads();
  f.view.stdin.write("u");
  await readPreview(f.view, /Uninstall demo\? y\/n/);
  f.view.stdin.write("y");
  await waitForFrame(f.view.lastFrame, /Removed demo/);
  assert.ok(f.reads().packages > before.packages, "the Package listing is read again");
});
