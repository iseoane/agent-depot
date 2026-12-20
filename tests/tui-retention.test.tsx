import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";

import { render } from "ink-testing-library";

import { createAppOperations, type AppEnvironment } from "../src/app-flow.js";
import { sourceIdForUrl, type GitSource } from "../src/git-source.js";
import { defaultProjectManifestPath, ProjectManifestStore, type ResolvedVersionEvidence } from "../src/project-manifest.js";
import type { SkillCandidate } from "../src/skill-discovery.js";
import { createSourceRefreshSession } from "../src/source-refresh-session.js";
import { BUILT_IN_SOURCE, createSourceOperations, type SourceOperations } from "../src/sources.js";
import { App } from "../src/tui/app.js";
import type { TuiEnvironment } from "../src/tui/environment.js";
import { waitForFrame, waitForSettled } from "./wait-for-frame.js";
import { readPreview } from "./preview-footer.js";
import { deferCleanup } from "./test-cleanup.js";

const demo: SkillCandidate = { sourceId: BUILT_IN_SOURCE.id, path: "portable/demo", name: "demo", description: "Demo skill" };

interface Gate {
  /** While held, every call of the gated operation waits for `release`. */
  hold(): void;
  release(): void;
  wait(): Promise<void>;
}

function gate(): Gate {
  let holding = false;
  let open!: () => void;
  let opened = Promise.resolve();
  return {
    hold: () => {
      holding = true;
      opened = new Promise<void>(resolve => { open = resolve; });
    },
    release: () => {
      holding = false;
      open();
    },
    wait: () => (holding ? opened : Promise.resolve()),
  };
}

async function directories(t: TestContext) {
  const home = await mkdtemp(path.join(tmpdir(), "agent-depot-tui-retention-home-"));
  const project = await mkdtemp(path.join(tmpdir(), "agent-depot-tui-retention-project-"));
  const state = await mkdtemp(path.join(tmpdir(), "agent-depot-tui-retention-state-"));
  deferCleanup(t, async () => {
    await Promise.all([home, project, state].map(directory => rm(directory, { recursive: true, force: true })));
  });
  const environment: TuiEnvironment = {
    homeDirectory: home,
    projectRoot: project,
    projectManifestStore: new ProjectManifestStore(defaultProjectManifestPath(project)),
  };
  return { home, state, environment };
}

/** A Git Source whose refresh finishes at the commit `head()` names, so a test decides whether the refresh moved it. */
function refreshableSource(real: SourceOperations, head: () => string) {
  const source: GitSource = { id: sourceIdForUrl("https://github.com/example/skills.git"), kind: "git", url: "https://github.com/example/skills.git" };
  const operations = {
    ...real,
    refreshProjectSource: async () => source,
    resolveSourceVersion: async (): Promise<ResolvedVersionEvidence> => ({ kind: "git-commit", commit: head() }),
  };
  return { source, operations };
}

test("revisiting Catalog with nothing changed shows the retained catalog without discovering again", async t => {
  const { home, state, environment } = await directories(t);
  const real = createSourceOperations({ statePath: path.join(state, "sources.json"), homeDirectory: home });
  let discoveries = 0;
  const operations: SourceOperations = {
    ...real,
    discoverSkills: async () => {
      discoveries += 1;
      return [demo];
    },
  };
  const view = render(<App operations={operations} environment={environment} />);
  deferCleanup(t, async () => {
    try {
      await waitForSettled(view.lastFrame);
    } finally {
      view.unmount();
    }
  });
  view.stdin.write("2");
  await waitForFrame(view.lastFrame, /Scope: all sources {2}1 of 1 Skills/);
  view.stdin.write("3");
  await waitForFrame(view.lastFrame, /▶ \[3\] Installations/);
  await waitForSettled(view.lastFrame);

  view.stdin.write("2");
  const revisit = await waitForFrame(view.lastFrame, /▶ \[2\] Catalog/);
  assert.match(revisit, /Scope: all sources {2}1 of 1 Skills/);
  assert.doesNotMatch(revisit, /Loading catalog|Refreshing catalog/);
  await waitForSettled(view.lastFrame);
  assert.equal(discoveries, 1, "the retained catalog was not discovered again");
});

test("a Source refresh that left the commit as it was keeps the retained catalog", async t => {
  const { home, state, environment } = await directories(t);
  let discoveries = 0;
  // A slow read keeps the Installations load running past the moment the test leaves that view.
  let listingsRunning = 0;
  const { source, operations: refreshing } = refreshableSource(createSourceOperations({ statePath: path.join(state, "sources.json"), homeDirectory: home }), () => "a".repeat(40));
  const operations: SourceOperations = {
    ...refreshing,
    discoverSkills: async () => {
      discoveries += 1;
      return [demo];
    },
    listUserGlobalInstallations: async () => {
      listingsRunning += 1;
      try {
        await new Promise(resolve => setTimeout(resolve, 100));
        return await refreshing.listUserGlobalInstallations!();
      } finally {
        listingsRunning -= 1;
      }
    },
  };
  const session = createSourceRefreshSession(operations);
  const view = render(<App operations={operations} environment={environment} refreshSession={session} />);
  deferCleanup(t, async () => {
    try {
      await waitForSettled(view.lastFrame);
    } finally {
      view.unmount();
      // The App starts background refreshes; let them finish before the state directory is removed.
      session.stop();
      await session.settled();
    }
  });
  view.stdin.write("2");
  await waitForFrame(view.lastFrame, /Scope: all sources {2}1 of 1 Skills/);
  view.stdin.write("3");
  await waitForFrame(view.lastFrame, /▶ \[3\] Installations/);
  await waitForSettled(view.lastFrame);
  await session.refresh(source, { force: true });

  view.stdin.write("2");
  const revisit = await waitForFrame(view.lastFrame, /▶ \[2\] Catalog/);
  assert.doesNotMatch(revisit, /Loading catalog|Refreshing catalog/);
  await waitForSettled(view.lastFrame);
  assert.equal(discoveries, 1);
  assert.equal(listingsRunning, 0, "no view still reads the state directory when the test ends");
});

test("revisiting Catalog after a Source refresh moved a commit shows the last catalog at once, marked as refreshing, then the fresh one", async t => {
  const { home, state, environment } = await directories(t);
  const discovery = gate();
  let head = "a".repeat(40);
  const { source, operations: refreshing } = refreshableSource(createSourceOperations({ statePath: path.join(state, "sources.json"), homeDirectory: home }), () => head);
  let skills: readonly SkillCandidate[] = [demo];
  const operations: SourceOperations = {
    ...refreshing,
    discoverSkills: async () => {
      await discovery.wait();
      return skills;
    },
  };
  const session = createSourceRefreshSession({
    ...operations,
    // The refresh itself is what moves the Source.
    refreshProjectSource: async () => {
      head = "b".repeat(40);
      return source;
    },
  });
  const view = render(<App operations={operations} environment={environment} refreshSession={session} />);
  deferCleanup(t, async () => {
    try {
      await waitForSettled(view.lastFrame);
    } finally {
      view.unmount();
      // The App starts background refreshes; let them finish before the state directory is removed.
      session.stop();
      await session.settled();
    }
  });
  view.stdin.write("2");
  await waitForFrame(view.lastFrame, /Scope: all sources {2}1 of 1 Skills/);
  view.stdin.write("3");
  await waitForFrame(view.lastFrame, /▶ \[3\] Installations/);
  await waitForSettled(view.lastFrame);

  // The refresh moves the Source, and the next discovery finds one more Skill there.
  await session.refresh(source, { force: true });
  skills = [demo, { ...demo, path: "portable/other", name: "other" }];
  discovery.hold();
  view.stdin.write("2");
  const revisit = await waitForFrame(view.lastFrame, /▶ \[2\] Catalog/);
  assert.match(revisit, /Scope: all sources {2}1 of 1 Skills/, "the retained catalog is shown without waiting");
  assert.match(revisit, /Refreshing catalog \(last data shown\)/);
  assert.doesNotMatch(revisit, /Loading catalog/);
  discovery.release();
  const fresh = await waitForFrame(view.lastFrame, frame => /Scope: all sources/.test(frame) && !/Refreshing catalog/.test(frame));
  assert.match(fresh, /2 of 2 Skills/);
});

test("revisiting Installations with nothing changed shows the retained list without reading it again", async t => {
  const { home, state, environment } = await directories(t);
  const real = createSourceOperations({ statePath: path.join(state, "sources.json"), homeDirectory: home });
  let listings = 0;
  const operations: SourceOperations = {
    ...real,
    listUserGlobalInstallations: async () => {
      listings += 1;
      return real.listUserGlobalInstallations!();
    },
  };
  const view = render(<App operations={operations} environment={environment} />);
  deferCleanup(t, async () => {
    try {
      await waitForSettled(view.lastFrame);
    } finally {
      view.unmount();
    }
  });
  view.stdin.write("3");
  await waitForFrame(view.lastFrame, /▶ \[3\] Installations/);
  await waitForSettled(view.lastFrame);
  view.stdin.write("2");
  await waitForFrame(view.lastFrame, /▶ \[2\] Catalog/);
  await waitForSettled(view.lastFrame);

  const afterFirstLoad = listings;
  view.stdin.write("3");
  const revisit = await waitForFrame(view.lastFrame, /▶ \[3\] Installations/);
  assert.doesNotMatch(revisit, /Loading installations|Refreshing installations/);
  await waitForSettled(view.lastFrame);
  assert.equal(listings, afterFirstLoad, "the retained list was not read again");
});

test("revisiting Installations after a Source refresh moved a commit reads the list again", async t => {
  const { home, state, environment } = await directories(t);
  let head = "a".repeat(40);
  const { source, operations: refreshing } = refreshableSource(createSourceOperations({ statePath: path.join(state, "sources.json"), homeDirectory: home }), () => head);
  let listings = 0;
  const operations: SourceOperations = {
    ...refreshing,
    listUserGlobalInstallations: async () => {
      listings += 1;
      return refreshing.listUserGlobalInstallations!();
    },
  };
  const session = createSourceRefreshSession({
    ...operations,
    refreshProjectSource: async () => {
      head = "b".repeat(40);
      return source;
    },
  });
  const view = render(<App operations={operations} environment={environment} refreshSession={session} />);
  deferCleanup(t, async () => {
    try {
      await waitForSettled(view.lastFrame);
    } finally {
      view.unmount();
      // The App starts background refreshes; let them finish before the state directory is removed.
      session.stop();
      await session.settled();
    }
  });
  view.stdin.write("3");
  await waitForFrame(view.lastFrame, /▶ \[3\] Installations/);
  await waitForSettled(view.lastFrame);
  view.stdin.write("2");
  await waitForFrame(view.lastFrame, /▶ \[2\] Catalog/);
  await waitForSettled(view.lastFrame);
  const afterFirstLoad = listings;
  // Package rows are derived from the Source commit, so a moved commit makes the kept list out of date.
  await session.refresh(source, { force: true });

  view.stdin.write("3");
  await waitForFrame(view.lastFrame, /▶ \[3\] Installations/);
  await waitForSettled(view.lastFrame);
  assert.ok(listings > afterFirstLoad, "the list was read again");
});

test("a commit that moves while Installations loads makes the revisit read the list again", async t => {
  const { home, state, environment } = await directories(t);
  let head = "a".repeat(40);
  const { source, operations: refreshing } = refreshableSource(createSourceOperations({ statePath: path.join(state, "sources.json"), homeDirectory: home }), () => head);
  const listing = gate();
  let listings = 0;
  const operations: SourceOperations = {
    ...refreshing,
    listUserGlobalInstallations: async () => {
      listings += 1;
      await listing.wait();
      return refreshing.listUserGlobalInstallations!();
    },
  };
  const session = createSourceRefreshSession({
    ...operations,
    refreshProjectSource: async () => {
      head = "b".repeat(40);
      return source;
    },
  });
  const view = render(<App operations={operations} environment={environment} refreshSession={session} />);
  deferCleanup(t, async () => {
    try {
      await waitForSettled(view.lastFrame);
    } finally {
      view.unmount();
      // The App starts background refreshes; let them finish before the state directory is removed.
      session.stop();
      await session.settled();
    }
  });
  listing.hold();
  view.stdin.write("3");
  await waitForFrame(view.lastFrame, /Loading installations/);
  await session.refresh(source, { force: true });
  listing.release();
  await waitForFrame(view.lastFrame, frame => /Managed/.test(frame));
  await waitForSettled(view.lastFrame);
  view.stdin.write("2");
  await waitForFrame(view.lastFrame, /▶ \[2\] Catalog/);
  await waitForSettled(view.lastFrame);
  const afterFirstLoad = listings;

  view.stdin.write("3");
  await waitForFrame(view.lastFrame, /▶ \[3\] Installations/);
  await waitForSettled(view.lastFrame);
  assert.ok(listings > afterFirstLoad, "the list was read again");
});

interface AppsFixture {
  readonly view: ReturnType<typeof render>;
  readonly runs: string[];
  /** Holds the next uninstall of `name` until the returned function is called. */
  holdUninstall(name: string): () => void;
  /** Holds the next resolution of `name`'s executable, as planning a step does. */
  holdResolve(name: string): () => void;
}

/** Two approved, installed Apps (`alpha`, `beta`); `failing` Apps fail their uninstall. */
async function appsFixture(
  t: TestContext,
  failing: readonly string[] = [],
  wrap: (operations: SourceOperations) => SourceOperations = operations => operations,
): Promise<AppsFixture> {
  const { home, state, environment } = await directories(t);
  const recipes = path.join(state, "apps");
  await mkdir(recipes, { recursive: true });
  const names = ["alpha", "beta"] as const;
  for (const name of names) {
    await writeFile(path.join(recipes, `${name}.json`), JSON.stringify({
      name,
      install: { argv: [name, "install"] },
      update: { argv: [name, "update"] },
      uninstall: { argv: [name, "uninstall"] },
      version: { argv: [name, "--version"], pattern: "(\\d+\\.\\d+\\.\\d+)" },
    }));
  }
  const installed = new Set<string>();
  const runs: string[] = [];
  const uninstallHolds = new Map<string, Promise<void>>();
  const resolveHolds = new Map<string, Promise<void>>();
  const appEnvironment: AppEnvironment = {
    homeDirectory: home,
    recipesDirectory: recipes,
    resolveExecutable: async name => {
      await resolveHolds.get(name);
      return `/fake-bin/${name}`;
    },
    runner: async (executable, args) => {
      const name = path.posix.basename(executable);
      if (args[0] === "install") installed.add(name);
      if (args[0] === "--version") {
        return { code: installed.has(name) ? 0 : 1, signal: null, stdout: Buffer.from("1.0.0"), stderr: "", outputTooLarge: false };
      }
      if (args[0] === "uninstall") {
        runs.push(`${name} uninstall`);
        await uninstallHolds.get(name);
        if (failing.includes(name)) return { code: 2, signal: null, stdout: Buffer.alloc(0), stderr: "boom", outputTooLarge: false };
        installed.delete(name);
      }
      return { code: 0, signal: null, stdout: Buffer.from("done"), stderr: "", outputTooLarge: false };
    },
  };
  const apps = createAppOperations(appEnvironment);
  for (const entry of await apps.load()) {
    await apps.approve(entry);
    await apps.executeLifecycle(await apps.planLifecycle(entry, "install"), true);
  }
  const operations = wrap(createSourceOperations({ statePath: path.join(state, "sources.json"), homeDirectory: home }));
  const view = render(<App operations={operations} environment={{ ...environment, appEnvironment }} />);
  deferCleanup(t, async () => {
    try {
      await waitForSettled(view.lastFrame);
    } finally {
      view.unmount();
    }
  });
  const hold = (holds: Map<string, Promise<void>>) => (name: string) => {
    let release!: () => void;
    holds.set(name, new Promise<void>(resolve => { release = () => { holds.delete(name); resolve(); }; }));
    return release;
  };
  return { view, runs, holdUninstall: hold(uninstallHolds), holdResolve: hold(resolveHolds) };
}

/** Opens Installations, expands the Apps group and marks every App in it. */
async function markBothApps(view: AppsFixture["view"]): Promise<void> {
  view.stdin.write("3");
  await waitForFrame(view.lastFrame, /Apps \(user-global\)/);
  for (let moves = 0; moves < 20; moves += 1) {
    const frame = view.lastFrame() ?? "";
    if ((frame.split("\n").find(line => line.includes("> ")) ?? "").includes("Apps (user-global)")) break;
    view.stdin.write("j");
    await waitForFrame(view.lastFrame, next => next !== frame);
  }
  view.stdin.write("\r");
  await waitForFrame(view.lastFrame, /alpha {2}1\.0\.0[\s\S]*beta {2}1\.0\.0/);
  view.stdin.write("a");
  await waitForFrame(view.lastFrame, /2 Apps marked/);
}

for (const failing of [[], ["alpha"]] as const) {
  test(`a marked-App uninstall names each item and its position${failing.length ? ", and a failure keeps the rest going" : ""}`, async t => {
    const fixture = await appsFixture(t, failing);
    await markBothApps(fixture.view);
    const releaseAlpha = fixture.holdUninstall("alpha");
    fixture.view.stdin.write("u");
    await readPreview(fixture.view, /uninstall alpha\? y\/n/);
    fixture.view.stdin.write("y");
    await waitForFrame(fixture.view.lastFrame, /Running App step: alpha \(1\/2\)…/);

    const releaseBetaResolve = fixture.holdResolve("beta");
    releaseAlpha();
    const preparing = await waitForFrame(fixture.view.lastFrame, /Preparing App step: beta \(2\/2\)…/);
    assert.match(preparing, failing.length ? /alpha: failed/ : /alpha: \w+/, "the finished item stays visible");
    releaseBetaResolve();
    await readPreview(fixture.view, /uninstall beta\? y\/n/);

    const releaseBeta = fixture.holdUninstall("beta");
    fixture.view.stdin.write("y");
    const running = await waitForFrame(fixture.view.lastFrame, /Running App step: beta \(2\/2\)…/);
    assert.match(running, failing.length ? /alpha: failed/ : /alpha: \w+/);
    releaseBeta();
    const done = await waitForFrame(fixture.view.lastFrame, frame => /Result · /.test(frame) && !/(?:Running|Preparing) App step/.test(frame));
    assert.match(done, /alpha: /);
    assert.deepEqual(fixture.runs, ["alpha uninstall", "beta uninstall"]);
  });
}

test("a change made in Sources drops the retained Installations, so the revisit loads from scratch", async t => {
  const { home, state, environment } = await directories(t);
  const listing = gate();
  const real = createSourceOperations({ statePath: path.join(state, "sources.json"), homeDirectory: home });
  const operations: SourceOperations = {
    ...real,
    listUserGlobalInstallations: async () => {
      await listing.wait();
      return real.listUserGlobalInstallations!();
    },
  };
  const view = render(<App operations={operations} environment={environment} />);
  deferCleanup(t, async () => {
    try {
      await waitForSettled(view.lastFrame);
    } finally {
      view.unmount();
    }
  });
  view.stdin.write("3");
  await waitForFrame(view.lastFrame, /Managed \(user-global\)/);
  view.stdin.write("1");
  await waitForFrame(view.lastFrame, /▶ \[1\] Sources/);
  await waitForSettled(view.lastFrame);
  // Adding a Source captures keys: from here on Sources may change what Installations describes.
  view.stdin.write("n");
  await waitForFrame(view.lastFrame, frame => /Add/i.test(frame) && !/q quit/.test(frame));
  view.stdin.write("\u001b");
  await waitForFrame(view.lastFrame, /q quit|n add/);

  listing.hold();
  view.stdin.write("3");
  const revisit = await waitForFrame(view.lastFrame, /▶ \[3\] Installations/);
  assert.match(revisit, /Loading installations/);
  listing.release();
  await waitForFrame(view.lastFrame, /Managed \(user-global\)/);
});

test("an App uninstall in Installations replaces the retained rows with the reloaded ones, so the revisit does not show the removed Apps", async t => {
  const listing = gate();
  const fixture = await appsFixture(t, [], real => ({
    ...real,
    listUserGlobalInstallations: async () => {
      await listing.wait();
      return real.listUserGlobalInstallations!();
    },
  }));
  await markBothApps(fixture.view);
  fixture.view.stdin.write("u");
  await readPreview(fixture.view, /uninstall alpha\? y\/n/);
  fixture.view.stdin.write("y");
  await readPreview(fixture.view, /uninstall beta\? y\/n/);
  fixture.view.stdin.write("y");
  await waitForFrame(fixture.view.lastFrame, /Result · |Error:/);
  fixture.view.stdin.write("2");
  await waitForFrame(fixture.view.lastFrame, /▶ \[2\] Catalog/);
  await waitForSettled(fixture.view.lastFrame);

  listing.hold();
  fixture.view.stdin.write("3");
  const revisit = await waitForFrame(fixture.view.lastFrame, /▶ \[3\] Installations/);
  assert.doesNotMatch(revisit, /Loading installations|Refreshing installations/, "the rows the uninstall reloaded are kept, not read again");
  assert.doesNotMatch(revisit, /alpha|beta/);
  listing.release();
});

test("an App uninstall whose reload fails leaves nothing retained, so the revisit loads from scratch", async t => {
  const listing = gate();
  let failReload = false;
  const fixture = await appsFixture(t, [], real => ({
    ...real,
    listUserGlobalInstallations: async () => {
      if (failReload) throw new Error("reload failed");
      await listing.wait();
      return real.listUserGlobalInstallations!();
    },
  }));
  await markBothApps(fixture.view);
  fixture.view.stdin.write("u");
  await readPreview(fixture.view, /uninstall alpha\? y\/n/);
  fixture.view.stdin.write("y");
  await readPreview(fixture.view, /uninstall beta\? y\/n/);
  // The reload that follows the action fails, so nothing fresh replaces what the action invalidated.
  failReload = true;
  fixture.view.stdin.write("y");
  await waitForFrame(fixture.view.lastFrame, /Result · |Error:/);
  failReload = false;
  fixture.view.stdin.write("2");
  await waitForFrame(fixture.view.lastFrame, /▶ \[2\] Catalog/);
  await waitForSettled(fixture.view.lastFrame);

  listing.hold();
  fixture.view.stdin.write("3");
  const revisit = await waitForFrame(fixture.view.lastFrame, /▶ \[3\] Installations/);
  assert.match(revisit, /Loading installations/);
  assert.doesNotMatch(revisit, /alpha|Apps \(user-global\)/);
  listing.release();
  await waitForFrame(fixture.view.lastFrame, frame => !/Loading installations/.test(frame) && /▶ \[3\] Installations/.test(frame));
});

test("an App install in Catalog replaces the retained Apps but keeps the Source content, so the revisit lists no installed App", async t => {
  const { home, state, environment } = await directories(t);
  const discovery = gate();
  const recipes = path.join(state, "apps");
  await mkdir(recipes, { recursive: true });
  await writeFile(path.join(recipes, "gentle.json"), JSON.stringify({
    name: "gentle",
    platform: "linux",
    install: { argv: ["npm", "install", "-g", "gentle"] },
    update: { argv: ["npm", "update", "-g", "gentle"] },
    uninstall: { argv: ["npm", "uninstall", "-g", "gentle"] },
    version: { argv: ["gentle", "--version"], pattern: "(\\d+\\.\\d+\\.\\d+)" },
  }));
  let installed = false;
  const appEnvironment: AppEnvironment = {
    homeDirectory: home,
    recipesDirectory: recipes,
    platform: "linux",
    resolveExecutable: async name => name === "npm" || (name === "gentle" && installed) ? `/fake-bin/${name}` : undefined,
    runner: async (executable, args) => {
      if (executable.endsWith("/npm") && args[0] === "install") installed = true;
      const version = executable.endsWith("/gentle");
      return {
        code: 0, signal: null, stdout: Buffer.from(version ? "1.0.0" : "done"), stderr: "", outputTooLarge: false,
      };
    },
  };
  const apps = createAppOperations(appEnvironment);
  for (const entry of await apps.load()) await apps.approve(entry);
  const real = createSourceOperations({ statePath: path.join(state, "sources.json"), homeDirectory: home });
  const operations: SourceOperations = {
    ...real,
    discoverSkills: async () => {
      await discovery.wait();
      return [demo];
    },
  };
  const view = render(<App operations={operations} environment={{ ...environment, appEnvironment }} />);
  deferCleanup(t, async () => {
    try {
      await waitForSettled(view.lastFrame);
    } finally {
      view.unmount();
    }
  });
  view.stdin.write("2");
  let frame = await waitForFrame(view.lastFrame, /Scope: all sources {2}1 of 1 Skills {2}· {2}1 Apps/);
  for (let moves = 0; moves < 10 && !/^>\s+App gentle/m.test(frame); moves += 1) {
    const before = frame;
    view.stdin.write("j");
    frame = await waitForFrame(view.lastFrame, next => next !== before);
    if (/^> ▸ Apps/m.test(frame)) {
      view.stdin.write("\r");
      frame = await waitForFrame(view.lastFrame, /App gentle/);
    }
  }
  view.stdin.write("i");
  await readPreview(view, /install gentle\? y\/n/);
  view.stdin.write("y");
  await waitForFrame(view.lastFrame, /gentle: installed/);
  view.stdin.write("3");
  await waitForFrame(view.lastFrame, /▶ \[3\] Installations/);
  await waitForSettled(view.lastFrame);

  discovery.hold();
  view.stdin.write("2");
  const revisit = await waitForFrame(view.lastFrame, /▶ \[2\] Catalog/);
  assert.match(revisit, /Scope: all sources {2}1 of 1 Skills {2}· {2}0 Apps/);
  assert.doesNotMatch(revisit, /Loading catalog|Refreshing catalog/, "the Source content is kept, not discovered again");
  discovery.release();
});
