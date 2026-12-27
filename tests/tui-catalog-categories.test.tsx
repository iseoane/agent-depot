import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";

import { render } from "ink-testing-library";

import type { AgentOperations } from "../src/agent-flow.js";
import { createAppOperations, type AppEnvironment } from "../src/app-flow.js";
import type { GitSource } from "../src/git-source.js";
import { parseProjectManifest, ProjectManifestStore } from "../src/project-manifest.js";
import type { SkillCandidate } from "../src/skill-discovery.js";
import { packageSelectionFor, type BundleDescriptor } from "../src/package-model.js";
import { assignCategory, SourceCategoryStore, type SourceCategories } from "../src/source-categories.js";
import { BUILT_IN_SOURCE, projectSourceOf, type SourceOperations } from "../src/sources.js";
import { App } from "../src/tui/app.js";
import { buildTree } from "../src/tui/catalog-tree.js";
import { CatalogView } from "../src/tui/catalog-view.js";
import type { TuiEnvironment } from "../src/tui/environment.js";
import { createViewRetention } from "../src/tui/view-retention.js";
import { fakePackageOperations } from "./fake-package-operations.js";
import { resizeTerminal } from "./preview-footer.js";
import { deferCleanup } from "./test-cleanup.js";
import { squash, waitForFrame } from "./wait-for-frame.js";

const DOWN = "\u001B[B";
const RIGHT = "\u001B[C";

class EmptyManifestStore extends ProjectManifestStore {
  constructor() {
    super("/nonexistent/agent-depot-test/agent-depot.json");
  }

  override async load() {
    return parseProjectManifest({ version: 1, skills: [] });
  }
}
const NO_AGENTS = { discover: async () => ({ candidates: [], rejections: [], unsupportedHosts: [] }) } as unknown as AgentOperations;
const ENVIRONMENT: TuiEnvironment = { projectManifestStore: new EmptyManifestStore(), packages: fakePackageOperations(), agents: NO_AGENTS };

const source = (digit: string, name: string): GitSource =>
  ({ id: `git:${digit.repeat(24)}`, kind: "git", url: `https://github.com/example/${name}.git` });
const one = source("1", "one");
const two = source("2", "two");
const three = source("3", "three");

const skill = (sourceId: string, name: string): SkillCandidate => ({ sourceId, path: `skills/${name}`, name, description: `About ${name}` });
const SKILLS = [
  skill(BUILT_IN_SOURCE.id, "epsilon"), skill(one.id, "alpha"), skill(one.id, "beta"), skill(two.id, "gamma"), skill(three.id, "delta"),
];

const categoriesOf = (assignments: Readonly<Record<string, string>>): SourceCategories =>
  ({ categories: ["Development", "Research"], assignments: new Map(Object.entries(assignments)) });
const GROUPED = categoriesOf({ [one.id]: "Development", [two.id]: "Development", [three.id]: "Research" });

function operationsFor(read?: SourceOperations["readSourceCategories"], sources: readonly GitSource[] = [one, two, three], skills: readonly SkillCandidate[] = SKILLS): SourceOperations {
  return {
    async addGitSource() { throw new Error("unused"); },
    async listSources() { return [BUILT_IN_SOURCE, ...sources]; },
    async refreshSource() { throw new Error("unused"); },
    async selectSources() { return []; },
    async discoverSkills(ids) { return skills.filter((candidate) => ids.includes(candidate.sourceId)); },
    ...(read === undefined ? {} : { readSourceCategories: read }),
  };
}

type View = ReturnType<typeof render>;

/** The tree rows of a frame without cursor and mark boxes, indented as shown. */
const tree = (frame: string) => frame.split("\n").flatMap((line) => {
  const row = /^[ >] ( *(?:\[[ x]\] |[▸▾] ).*?)\s*$/u.exec(line)?.[1];
  return row === undefined ? [] : [row];
});
const highlighted = (frame: string) => frame.split("\n").find((line) => line.startsWith("> "))?.slice(2).trim() ?? "";

async function mount(element: Parameters<typeof render>[0], ready: RegExp = /Scope:/u): Promise<View> {
  const view = render(element);
  await waitForFrame(view.lastFrame, ready);
  return view;
}

/** Moves down until the highlighted row contains `label`. */
async function highlight(view: View, label: string): Promise<void> {
  for (let moves = 0; !highlighted(view.lastFrame() ?? "").includes(label); moves += 1) {
    assert.ok(moves < 30, `cannot highlight ${label}:\n${view.lastFrame()}`);
    const before = view.lastFrame();
    view.stdin.write(DOWN);
    await waitForFrame(view.lastFrame, (frame) => frame !== before);
  }
}

async function open(view: View, label: string): Promise<string> {
  await highlight(view, label);
  view.stdin.write(RIGHT);
  return waitForFrame(view.lastFrame, (frame) => highlighted(frame).startsWith("▾"));
}

async function press(view: View, key: string, expected: RegExp): Promise<string> {
  view.stdin.write(key);
  return waitForFrame(view.lastFrame, expected);
}

/** An approved App recipe whose App is verified as not installed. */
async function environmentWithApp(t: TestContext): Promise<TuiEnvironment> {
  const home = await mkdtemp(path.join(tmpdir(), "ad-categories-home-"));
  deferCleanup(t, () => rm(home, { recursive: true, force: true }));
  const recipesDirectory = path.join(home, "apps");
  await mkdir(recipesDirectory);
  const argv = (verb: string) => ({ argv: ["npm", verb, "-g", "tool"] });
  await writeFile(path.join(recipesDirectory, "tool.json"), JSON.stringify({
    name: "tool", install: argv("install"), update: argv("update"), uninstall: argv("uninstall"),
    version: { argv: ["tool", "--version"], pattern: "(\\d+)" },
  }));
  const appEnvironment: AppEnvironment = {
    homeDirectory: home,
    recipesDirectory,
    resolveExecutable: async (name) => name === "npm" ? "/test-bin/npm" : undefined,
    runner: async () => { throw new Error("unused"); },
  };
  const apps = createAppOperations(appEnvironment);
  await apps.approve((await apps.load())[0]!);
  return { ...ENVIRONMENT, homeDirectory: home, appEnvironment };
}

test("the Catalog lists categories first, Uncategorized last and the Apps at the end, each opening to its Sources", async (t) => {
  // The built-in Source takes no category, whatever a hand-edited file says.
  const state = categoriesOf({ [one.id]: "Research", [two.id]: "Development", [BUILT_IN_SOURCE.id]: "Research" });
  const environment = await environmentWithApp(t);
  const view = await mount(<CatalogView operations={operationsFor(async () => state)} environment={environment} listHeight={30} />, /Apps \(user-global\)/u);
  assert.deepEqual(tree(view.lastFrame()!), ["▸ Development (1)", "▸ Research (1)", "▸ Uncategorized (2)", "▸ Apps (user-global) (1)"]);
  await open(view, "Development (1)");
  await open(view, "Research (1)");
  const frame = await open(view, "Uncategorized (2)");
  assert.deepEqual(tree(frame), [
    "▾ Development (1)", "  ▸ example/two (1)",
    "▾ Research (1)", "  ▸ example/one (2)",
    "▾ Uncategorized (2)", "  ▸ builtin:agent-depot (1)", "  ▸ example/three (1)",
    "▸ Apps (user-global) (1)",
  ]);
  view.unmount();
});

test("with no assignment, or in a Catalog of one Source, the frame is the one without categories", async () => {
  const frameOf = async (operations: SourceOperations, sourceId?: string) => {
    const view = await mount(<CatalogView operations={operations} environment={ENVIRONMENT} sourceId={sourceId} />);
    const frame = await waitForFrame(view.lastFrame, /▸/u);
    view.unmount();
    return frame;
  };
  assert.equal(await frameOf(operationsFor(async () => categoriesOf({}))), await frameOf(operationsFor()));
  assert.equal(await frameOf(operationsFor(async () => GROUPED), one.id), await frameOf(operationsFor(), one.id));
});

test("s widens a Catalog of one Source to all of them under their categories", async () => {
  const view = await mount(<CatalogView operations={operationsFor(async () => GROUPED)} environment={ENVIRONMENT} sourceId={one.id} />);
  const frame = await press(view, "s", /Uncategorized/u);
  assert.deepEqual(tree(frame), ["▸ Development (2)", "▸ Research (1)", "▸ Uncategorized (1)"]);
  view.unmount();
});

test("space, a, the selected count and a batch install reach the Skills under categories", async () => {
  const view = await mount(<CatalogView operations={operationsFor(async () => GROUPED)} environment={ENVIRONMENT} listHeight={30} />);
  await open(view, "Development (2)");
  await highlight(view, "example/one");
  await press(view, "a", /2 selected/u);
  await open(view, "Research (1)");
  await open(view, "example/three");
  await open(view, "Skills (1)");
  await highlight(view, "delta");
  await press(view, " ", /3 selected/u);
  view.stdin.write("k".repeat(30));
  await waitForFrame(view.lastFrame, (frame) => highlighted(frame).includes("Development"));
  await open(view, "example/one");
  const frame = await open(view, "Skills (2)");
  assert.deepEqual(tree(frame).filter((row) => row.includes("[x]")).map((row) => row.trim()), ["[x] alpha  About alpha", "[x] beta  About beta", "[x] delta  About delta"]);
  view.stdin.write("k".repeat(30));
  await waitForFrame(view.lastFrame, (candidate) => highlighted(candidate).includes("Development"));
  assert.match(await press(view, "i", /Skill selection/u), /Skill selection · 3 selected[\s\S]*Install 3 skills\./u);
  view.unmount();
});

test("a filter lists only the categories with a match, already open", async () => {
  const view = await mount(<CatalogView operations={operationsFor(async () => GROUPED)} environment={ENVIRONMENT} listHeight={30} />);
  view.stdin.write("/");
  const frame = await press(view, "gamma", /Filter: gamma/u);
  assert.deepEqual(tree(frame), ["▾ Development (1)", "  ▾ example/two (1)", "    ▾ Skills (1)", "      [ ] gamma  About gamma"]);
  view.unmount();
});

test("a filter keeps the category level when all its matches are uncategorized", async () => {
  const view = await mount(<CatalogView operations={operationsFor(async () => GROUPED)} environment={ENVIRONMENT} listHeight={30} />);
  view.stdin.write("/");
  const frame = await press(view, "epsilon", /Filter: epsilon/u);
  assert.deepEqual(tree(frame), ["▾ Uncategorized (1)", "  ▾ builtin:agent-depot (1)", "    ▾ Skills (1)", "      [ ] epsilon  About epsilon"]);
  view.unmount();
});

test("a filter leaves out the Packages whose name does not match, which still own their Skills", () => {
  const descriptor: BundleDescriptor = {
    host: "claude", coordinates: { host: "claude", marketplaceRoot: "", pluginName: "toolbox" }, name: "toolbox",
    components: [{ kind: "skills", ownership: "skill-category", effect: "instruction", paths: ["skills"], skillNames: ["alpha"] }],
    warnings: [], installable: true, manifestDigest: "a".repeat(64),
  };
  const bundles = [one, two].map((item) => ({ sourceId: item.id, selection: packageSelectionFor(descriptor, projectSourceOf(item)), descriptor }));
  const sections = (packageQuery: string) => buildTree([skill(one.id, "alpha")], [one, two], bundles, [descriptor], [], undefined, { packageQuery })
    .map((node) => [node.id, node.children?.map((group) => group.data.kind === "group" ? group.data.label : "")]);
  assert.deepEqual(sections("Tool"), [[`source:${one.id}`, ["Packages (1)", "Skills (1)"]], [`source:${two.id}`, ["Packages (1)"]]]);
  assert.deepEqual(sections("alpha"), [[`source:${one.id}`, ["Skills (1)"]]]);
  const [owned] = buildTree([skill(one.id, "alpha")], [one], bundles, [descriptor], [], undefined, { packageQuery: "alpha" });
  const row = owned?.children?.[0]?.children?.[0]?.data;
  assert.equal(row?.kind === "skill" ? row.ownedBy?.name : undefined, "toolbox");
});

test("the first list waits for the categories", async () => {
  let resolve!: (state: SourceCategories) => void;
  const pending = new Promise<SourceCategories>((done) => { resolve = done; });
  const view = render(<CatalogView operations={operationsFor(() => pending)} environment={ENVIRONMENT} />);
  await new Promise((done) => setTimeout(done, 100));
  assert.match(view.lastFrame() ?? "", /Loading catalog/u);
  resolve(GROUPED);
  const frame = await waitForFrame(view.lastFrame, /Scope:/u);
  assert.deepEqual(tree(frame), ["▸ Development (2)", "▸ Research (1)", "▸ Uncategorized (1)"]);
  view.unmount();
});

test("a category changed between two visits shows in the second, without discovering again", async () => {
  let state = categoriesOf({ [one.id]: "Development" });
  let discoveries = 0;
  const base = operationsFor(async () => state);
  const operations: SourceOperations = { ...base, discoverSkills: async (ids) => { discoveries += 1; return base.discoverSkills!(ids); } };
  const retention = createViewRetention();
  const visit = () => mount(<CatalogView operations={operations} environment={ENVIRONMENT} retention={retention} />);
  const first = await visit();
  await waitForFrame(first.lastFrame, /Development \(1\)/u);
  first.unmount();
  state = categoriesOf({ [one.id]: "Research" });
  const second = await visit();
  const frame = await waitForFrame(second.lastFrame, /Research \(1\)/u);
  assert.deepEqual(tree(frame), ["▸ Research (1)", "▸ Uncategorized (3)"]);
  assert.equal(discoveries, 1);
  second.unmount();
});

test("a category name with a control character and a line break stays escaped on one row", async () => {
  const hostile = "Bad\u001B[2J\nname";
  const state: SourceCategories = { categories: [hostile], assignments: new Map([[one.id, hostile]]) };
  const view = await mount(<CatalogView operations={operationsFor(async () => state)} environment={ENVIRONMENT} />);
  const frame = view.lastFrame()!;
  assert.deepEqual(tree(frame), ["▸ Bad\\x1b[2J name (1)", "▸ Uncategorized (3)"]);
  assert.ok(!frame.includes("\u001B[2J"), JSON.stringify(frame));
  view.unmount();
});

test("a, space and i on a category row change nothing and say what to do", async () => {
  const view = await mount(<CatalogView operations={operationsFor(async () => GROUPED)} environment={ENVIRONMENT} listHeight={30} />);
  const before = tree(view.lastFrame()!);
  for (const [key, message] of [
    ["a", /Open this category and press a on one of its Sources/u],
    [" ", /Open this category and press space on a Skill/u],
    ["i", /Open this category and press i on a Skill or a Package/u],
  ] as const) {
    const frame = await press(view, key, message);
    assert.deepEqual(tree(frame), before);
    assert.doesNotMatch(frame, /selected|Skill selection/u);
  }
  view.unmount();
});

/** A category file that does not parse, read by the real store. */
async function invalidCategories(t: TestContext): Promise<() => Promise<SourceCategories>> {
  const state = await mkdtemp(path.join(tmpdir(), "ad-categories-state-"));
  deferCleanup(t, () => rm(state, { recursive: true, force: true }));
  const file = path.join(state, "source-categories.json");
  await writeFile(file, "{ not json");
  const store = new SourceCategoryStore(file);
  return () => store.read();
}

test("an invalid category file warns, lists the Sources without categories and fits 80x24", async (t) => {
  const sources = Array.from({ length: 30 }, (_, index) => source(String(index + 10), `repository-${index + 10}`));
  const skills = sources.map((item) => skill(item.id, "alpha"));
  const view = render(<App operations={operationsFor(await invalidCategories(t), sources, skills)} environment={ENVIRONMENT} />);
  resizeTerminal(view, { columns: 80, rows: 24 });
  view.stdin.write("2");
  const frame = await waitForFrame(view.lastFrame, (candidate) => /Scope:/u.test(candidate) && /q quit/u.test(candidate));
  const lines = frame.split("\n");
  assert.equal(lines.length, 24, frame);
  assert.equal(lines.filter((line) => line.includes("Categories unavailable:")).length, 1, frame);
  // The warning names a temporary file, so where its rows break depends on the system.
  assert.match(squash(frame), /inspectorrepairitbeforeretrying\./u);
  assert.doesNotMatch(frame, /Uncategorized/u);
  const shown = lines.filter((line) => line.includes("▸ example/repository-"));
  const indicator = /1–(\d+) of 30/u.exec(frame);
  assert.equal(shown.length, Number(indicator?.[1]), frame);
  view.unmount();
});

test("a Catalog of one Source says nothing about categories it does not show", async (t) => {
  const operations = operationsFor(await invalidCategories(t));
  const view = await mount(<CatalogView operations={operations} environment={ENVIRONMENT} sourceId={one.id} />);
  assert.doesNotMatch(view.lastFrame()!, /Categories unavailable/u);
  view.stdin.write("s");
  await waitForFrame(view.lastFrame, /Categories unavailable/u);
  view.unmount();
});

/** The whole App over operations whose categories change and whose discoveries of every Source are counted. */
function appHarness(sources: GitSource[] = [one, two, three]) {
  const held = { categories: categoriesOf({ [one.id]: "Development" }), discoveries: 0, read: async () => undefined as void };
  const base = operationsFor(async () => { await held.read(); return held.categories; }, sources);
  const operations: SourceOperations = {
    ...base,
    addGitSource: async () => { sources.push(three); return three; },
    // The picker of Sources reads the Skill names of one Source; the Catalog reads all of them.
    discoverSkills: async (ids) => { if (ids.length > 1) held.discoveries += 1; return base.discoverSkills!(ids); },
    assignSourceCategory: async (category, ids) => {
      const change = assignCategory(held.categories, category, ids);
      held.categories = change.state;
      return change.result;
    },
    clearSourceCategories: async () => { throw new Error("unused"); },
  };
  return { held, view: render(<App operations={operations} environment={ENVIRONMENT} />) };
}

test("after choosing a category in Sources the Catalog shows it without discovering again", async () => {
  const { held, view } = appHarness();
  await press(view, "2", /Development \(1\)/u);
  await press(view, "1", /> \[ \] git:/u);
  await press(view, "c", /Category for example\/one/u);
  await press(view, "j", /> Research/u);
  await press(view, "\r", /^Research \(1\)/mu);
  const frame = await press(view, "2", /Scope:/u);
  assert.deepEqual(tree(frame), ["▸ Research (1)", "▸ Uncategorized (3)"]);
  assert.equal(held.discoveries, 1);
  view.unmount();
});

test("a revisit shows the kept list at once while the categories are read again, then what they say", async () => {
  const { held, view } = appHarness();
  await press(view, "2", /Development \(1\)/u);
  await press(view, "3", /▶ \[3\] Installations/u);
  let release!: () => void;
  const gate = new Promise<void>((done) => { release = done; });
  held.read = () => gate;
  held.categories = categoriesOf({ [one.id]: "Research" });
  const revisit = await press(view, "2", /▶ \[2\] Catalog/u);
  assert.deepEqual(tree(revisit), ["▸ Development (1)", "▸ Uncategorized (3)"]);
  assert.doesNotMatch(revisit, /Loading catalog/u);
  release();
  const frame = await waitForFrame(view.lastFrame, /Research \(1\)/u);
  assert.deepEqual(tree(frame), ["▸ Research (1)", "▸ Uncategorized (3)"]);
  assert.equal(held.discoveries, 1);
  view.unmount();
});

// The picker drops only the categories; opened by an add, it must not lower what the add drops.
test("a repository added and categorized in Sources is in the Catalog under its category", async () => {
  const { held, view } = appHarness([one, two]);
  await press(view, "2", /Development \(1\)/u);
  await press(view, "1", /> \[ \] git:/u);
  await press(view, "n", /Add: 1 Git Source/u);
  await press(view, "1", /URL:/u);
  await press(view, three.url, /URL: .*three\.git/u);
  await press(view, "\r", /Category for example\/three/u);
  await press(view, "j", /> Research/u);
  await press(view, "\r", /^Research \(1\)/mu);
  const frame = await press(view, "2", /Scope:/u);
  assert.deepEqual(tree(frame), ["▸ Development (1)", "▸ Research (1)", "▸ Uncategorized (2)"]);
  assert.equal(held.discoveries, 2);
  view.unmount();
});
