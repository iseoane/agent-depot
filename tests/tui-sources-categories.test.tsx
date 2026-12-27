import assert from "node:assert/strict";
import { test } from "node:test";

import { render } from "ink-testing-library";

import type { GitSource } from "../src/git-source.js";
import { assignCategory, clearCategories, SourceCategoryStateError, type SourceCategories } from "../src/source-categories.js";
import { BUILT_IN_SOURCE, type Source, type SourceOperations } from "../src/sources.js";
import { createSourceRefreshSession, withRefreshSession } from "../src/source-refresh-session.js";
import { App } from "../src/tui/app.js";
import { pageToRow, sourceListLayout } from "../src/tui/sources-lines.js";
import { SourcesView } from "../src/tui/sources-view.js";
import { resizeTerminal } from "./preview-footer.js";
import { squash, waitForFrame } from "./wait-for-frame.js";

const source = (digit: string, name: string): GitSource =>
  ({ id: `git:${digit.repeat(24)}`, kind: "git", url: `https://github.com/example/${name}.git` });
const one = source("1", "one");
const two = source("2", "two");
const three = source("3", "three");
const four = source("4", "four");

const DOWN = "\u001B[B";
const UP = "\u001B[A";

const state = (assignments: readonly (readonly [GitSource, string])[] = []): SourceCategories => ({
  categories: ["Development", "Research"],
  assignments: new Map(assignments.map(([item, category]) => [item.id, category])),
});

function operationsFor(sources: readonly GitSource[], read: () => Promise<SourceCategories>): SourceOperations {
  const listed: readonly Source[] = [BUILT_IN_SOURCE, ...sources];
  return {
    async addGitSource() { throw new Error("unused"); },
    async listSources() { return listed; },
    async refreshSource() { throw new Error("unused"); },
    async selectSources() { return []; },
    readSourceCategories: read,
  };
}

const highlighted = (frame: string) => frame.split("\n").filter((line) => line.startsWith("> "));
/** The frame's lines that are category headers or Git Source rows, as `header` or the repository name. */
const listed = (frame: string) => frame.split("\n").flatMap((line) => {
  const header = /^([^>\s[].*\(\d+\))\s*$/u.exec(line)?.[1];
  const repository = /example\/(\w+)\.git/u.exec(line)?.[1];
  return header !== undefined ? [header] : repository !== undefined ? [repository] : [];
});

test("Sources are shown under category headers that no key highlights or marks", async () => {
  const categories = state([[two, "Research"], [three, "Development"], [four, "Development"]]);
  const view = render(<SourcesView operations={operationsFor([one, two, three, four], async () => categories)} />);
  const frame = await waitForFrame(view.lastFrame, /Uncategorized \(1\)/);
  assert.deepEqual(listed(frame), ["Development (2)", "three", "four", "Research (1)", "two", "Uncategorized (1)", "one"]);
  assert.match(highlighted(frame)[0] ?? "", /three\.git/);
  const visited: string[] = [];
  for (const key of [UP, DOWN, DOWN, DOWN, DOWN]) {
    view.stdin.write(key);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const rows = highlighted(view.lastFrame() ?? "");
    assert.equal(rows.length, 1, view.lastFrame());
    visited.push(/example\/(\w+)\.git/u.exec(rows[0]!)?.[1] ?? rows[0]!);
  }
  assert.deepEqual(visited, ["three", "four", "two", "one", "one"]);
  view.stdin.write("a");
  const marked = await waitForFrame(view.lastFrame, /4 selected/);
  assert.equal(marked.match(/\[x\]/gu)?.length, 4);
  view.unmount();
});

test("headers take rows of the list height and the highlighted row stays visible", async () => {
  const categories = state([[two, "Research"], [three, "Development"]]);
  const view = render(<SourcesView operations={operationsFor([one, two, three, four], async () => categories)} listHeight={3} />);
  let frame = await waitForFrame(view.lastFrame, /Development \(1\)/);
  for (const name of ["three", "two", "one", "four"]) {
    frame = await waitForFrame(view.lastFrame, (candidate) => highlighted(candidate)[0]?.includes(`/${name}.git`) ?? false);
    assert.ok(listed(frame).length <= 3, frame);
    assert.match(frame, /\d–\d of 7/);
    view.stdin.write("j");
  }
  view.unmount();
});

test("with no assignment the list has no header and keeps its order", async () => {
  const view = render(<SourcesView operations={operationsFor([one, two], async () => state())} />);
  const frame = await waitForFrame(view.lastFrame, /two\.git/);
  assert.deepEqual(listed(frame), ["one", "two"]);
  view.unmount();
});

test("an unreadable category file is reported and the Sources are listed ungrouped", async () => {
  const failure = new SourceCategoryStateError("/state/source-categories.json", "malformed JSON (boom)");
  const view = render(<SourcesView operations={operationsFor([one, two], async () => { throw failure; })} />);
  const frame = await waitForFrame(view.lastFrame, /two\.git/);
  assert.match(frame.replace(/\s+/gu, " "), /Categories unavailable: .*malformed JSON \(boom\)/u);
  assert.deepEqual(listed(frame), ["one", "two"]);
  view.stdin.write("j");
  await waitForFrame(view.lastFrame, (candidate) => highlighted(candidate)[0]?.includes("two.git") ?? false);
  view.stdin.write("c");
  await waitForFrame(view.lastFrame, (candidate) => (squash(candidate).match(/malformedJSON/gu)?.length ?? 0) === 2);
  view.unmount();
});

test("the list layout adds no header without an assigned listed Source, and heads the App rows when grouped", () => {
  const unlisted: SourceCategories = { categories: ["Development"], assignments: new Map([[four.id, "Development"]]) };
  assert.deepEqual(sourceListLayout([one], 1, unlisted).lines, [{ kind: "row", index: 0 }, { kind: "row", index: 1 }]);
  const grouped = sourceListLayout([one, two], 1, state([[two, "Research"]]));
  assert.deepEqual(grouped.sources, [two, one]);
  assert.deepEqual(grouped.lines, [
    { kind: "header", text: "Research (1)" }, { kind: "row", index: 0 },
    { kind: "header", text: "Uncategorized (1)" }, { kind: "row", index: 1 },
    { kind: "header", text: "App recipes (1)" }, { kind: "row", index: 2 },
  ]);
});

const numbered = (count: number) => Array.from({ length: count }, (_, index): GitSource => {
  const name = `repository-${String(index + 1).padStart(2, "0")}`;
  return { id: `git:${String(index + 1).padStart(24, "0")}`, kind: "git", url: `https://github.com/an-organization/${name}.git` };
});
const repositoriesIn = (frame: string) => frame.match(/repository-\d\d/gu) ?? [];

for (const grouped of [true, false]) {
  test(`at 80x24 every ${grouped ? "grouped" : "ungrouped"} Source takes one row that keeps its repository name and refresh mark`, async () => {
    const sources = numbered(10);
    const operations = operationsFor(sources, async () => state(grouped ? sources.slice(0, 6).map((item) => [item, "Research"] as const) : []));
    const session = createSourceRefreshSession(operations);
    const view = render(<App operations={withRefreshSession(operations, session)} refreshSession={session} />);
    resizeTerminal(view, { columns: 80, rows: 24 });
    const frame = await waitForFrame(view.lastFrame, (candidate) => /repository-04/u.test(candidate) && /q quit/u.test(candidate));
    const lines = frame.split("\n");
    assert.equal(lines.length, 24, frame);
    const rows = lines.filter((line) => line.includes("[ ] git:"));
    assert.ok(rows.length >= 7, frame);
    for (const row of rows) assert.match(row, /repository-\d\d\.git {2}· not refreshed/u, frame);
    assert.equal(repositoriesIn(frame).length, rows.length, frame);
    if (grouped) assert.match(frame, /^Research \(6\)/mu);
    assert.match(frame, /1–9 of 1\d/u);
    view.unmount();
  });
}

test("paging down and up through grouped Sources shows every one of them", async () => {
  const sources = numbered(30);
  const categories: SourceCategories = {
    categories: ["A", "B", "C", "D", "E"],
    assignments: new Map(sources.slice(0, 25).map((item, index) => [item.id, "ABCDE"[Math.floor(index / 5)]!])),
  };
  const view = render(<SourcesView operations={operationsFor(sources, async () => categories)} listHeight={9} />);
  await waitForFrame(view.lastFrame, /repository-01/u);
  for (const [key, last] of [["\u001B[6~", "repository-30"], ["\u001B[5~", "repository-01"]] as const) {
    const seen = new Set(repositoriesIn(view.lastFrame() ?? ""));
    for (let page = 0; page < 10 && !(highlighted(view.lastFrame() ?? "")[0] ?? "").includes(last); page += 1) {
      const before = view.lastFrame();
      view.stdin.write(key);
      const frame = await waitForFrame(view.lastFrame, (candidate) => candidate !== before);
      for (const name of repositoriesIn(frame)) seen.add(name);
    }
    assert.equal(seen.size, 30, `${last}: ${[...seen].sort().join(" ")}`);
  }
  view.unmount();
});

test("a page that ends on a header takes the row before it on the way, or the next one when it started there", () => {
  // Lines: header, rows 0-2, header, rows 3-5, header, rows 6-8.
  const sources = numbered(9);
  const { lines } = sourceListLayout(sources, 0, {
    categories: ["A", "B", "C"],
    assignments: new Map(sources.map((item, index) => [item.id, "ABC"[Math.floor(index / 3)]!])),
  });
  assert.equal(pageToRow(lines, 0, 3), 2);
  assert.equal(pageToRow(lines, 8, -3), 6);
  assert.equal(pageToRow(lines, 5, -3), 3);
  assert.equal(pageToRow(lines, 2, 1), 3);
  assert.equal(pageToRow(lines, 3, -1), 2);
  assert.equal(pageToRow(lines, 0, -5), 0);
  assert.equal(pageToRow(lines, 8, 5), 8);
});

const ESC = "\u001B";

/** In-memory operations whose category changes follow the real rules. */
function harness(sources: readonly GitSource[], initial = state(), overrides: Partial<SourceOperations> = {}) {
  const held = { categories: initial, refreshed: [] as string[] };
  const listedSources: GitSource[] = [...sources];
  const operations: SourceOperations = {
    async addGitSource() { listedSources.push(four); return four; },
    async listSources() { return [BUILT_IN_SOURCE, ...listedSources]; },
    async refreshSource(id) { held.refreshed.push(id); throw new Error("unused"); },
    async selectSources() { return []; },
    async discoverSkills([id]) {
      return ["alpha", "beta"].map((name) => ({ sourceId: id!, path: name, name, description: name }));
    },
    async readSourceCategories() { return held.categories; },
    async assignSourceCategory(category, ids) {
      const change = assignCategory(held.categories, category, ids);
      held.categories = change.state;
      return change.result;
    },
    async clearSourceCategories(ids) { held.categories = clearCategories(held.categories, ids).state; },
    ...overrides,
  };
  const assigned = () => Object.fromEntries(held.categories.assignments);
  return { operations, held, assigned };
}

async function open(operations: SourceOperations, listHeight?: number) {
  const view = render(<SourcesView operations={operations} listHeight={listHeight} />);
  await waitForFrame(view.lastFrame, /builtin:agent-depot/);
  return view;
}

type View = Awaited<ReturnType<typeof open>>;

/** Writes the key and waits until the highlighted line matches. */
async function press(view: View, key: string, expected: RegExp) {
  view.stdin.write(key);
  return waitForFrame(view.lastFrame, (frame) => expected.test(highlighted(frame)[0] ?? ""));
}

test("c gives one Source a listed category, a new one and none, keeping the highlight on it", async () => {
  const h = harness([one, two], state([[one, "Research"]]));
  const view = await open(h.operations);
  await press(view, DOWN, /two\.git/);
  view.stdin.write("c");
  let frame = await waitForFrame(view.lastFrame, /alpha, beta/);
  assert.match(frame, /example\/two\b/);
  assert.match(frame, /https:\/\/github\.com\/example\/two\.git/);
  assert.match(frame, /New category…/);
  assert.match(frame, /No category/);
  assert.match(frame, /Code generation/);
  assert.match(highlighted(frame)[0] ?? "", /Development/);
  view.stdin.write("\r");
  frame = await waitForFrame(view.lastFrame, /Development \(1\)/);
  assert.deepEqual(listed(frame), ["Development (1)", "two", "Research (1)", "one"]);
  assert.match(highlighted(frame)[0] ?? "", /two\.git/);

  await press(view, "c", /Development/);
  await press(view, "j", /Research/);
  await press(view, "j", /New category/);
  view.stdin.write("\r");
  await waitForFrame(view.lastFrame, /New category:/);
  view.stdin.write("Tools q1");
  await waitForFrame(view.lastFrame, /New category: Tools q1/);
  view.stdin.write("\r");
  frame = await waitForFrame(view.lastFrame, /Tools q1 \(1\)/);
  assert.match(highlighted(frame)[0] ?? "", /two\.git/);

  await press(view, "c", /Tools q1/);
  await press(view, "j", /New category/);
  await press(view, "j", /No category/);
  view.stdin.write("\r");
  frame = await waitForFrame(view.lastFrame, /Uncategorized \(1\)/);
  assert.match(highlighted(frame)[0] ?? "", /two\.git/);
  assert.deepEqual(h.assigned(), { [one.id]: "Research" });
  view.unmount();
});

test("c acts on the marked Sources and clears the marks only after a change", async () => {
  const h = harness([one, two, three]);
  const view = await open(h.operations);
  view.stdin.write(" ");
  await press(view, "j", /two\.git/);
  await press(view, "j", /three\.git/);
  view.stdin.write(" ");
  await waitForFrame(view.lastFrame, /2 selected/);
  view.stdin.write("c");
  await waitForFrame(view.lastFrame, /2 Sources: example\/one, example\/three/);
  view.stdin.write(ESC);
  await waitForFrame(view.lastFrame, /2 selected/);
  assert.deepEqual(h.assigned(), {});
  await press(view, "c", /Development/);
  view.stdin.write("\r");
  const frame = await waitForFrame(view.lastFrame, /Development \(2\)/);
  assert.doesNotMatch(frame, /selected|\[x\]/);
  assert.match(highlighted(frame)[0] ?? "", /three\.git/);
  assert.deepEqual(h.assigned(), { [one.id]: "Development", [three.id]: "Development" });
  view.unmount();
});

test("a refused name keeps the text and shows why, and a failed change changes nothing", async () => {
  const h = harness([one], state(), { async clearSourceCategories() { throw new Error("state is busy"); } });
  const view = await open(h.operations);
  await press(view, "c", /Development/);
  await press(view, "k", /Development/);
  await press(view, "j", /Research/);
  await press(view, "j", /New category/);
  view.stdin.write("\r");
  await waitForFrame(view.lastFrame, /New category:/);
  view.stdin.write("Uncategorized");
  await waitForFrame(view.lastFrame, /New category: Uncategorized/);
  view.stdin.write("\r");
  const refused = await waitForFrame(view.lastFrame, /reserved/);
  assert.match(refused, /New category: Uncategorized/);
  view.stdin.write(ESC);
  await waitForFrame(view.lastFrame, (candidate) => /New category/.test(highlighted(candidate)[0] ?? ""));
  await press(view, "j", /No category/);
  view.stdin.write("\r");
  const frame = await waitForFrame(view.lastFrame, /state is busy/);
  assert.deepEqual(listed(frame), ["one"]);
  assert.deepEqual(h.assigned(), {});
  view.unmount();
});

test("a choice does not wait for the Skill names, and opening the picker refreshes nothing", async () => {
  const slow = harness([one], state(), { discoverSkills: () => new Promise(() => undefined) });
  const view = await open(slow.operations);
  await press(view, "c", /Development/);
  view.stdin.write("\r");
  await waitForFrame(view.lastFrame, /Development \(1\)/);
  assert.deepEqual(slow.held.refreshed, []);
  view.unmount();

  const missing = harness([one], state(), { async discoverSkills() { throw new Error("Git Source mirror is not available"); } });
  const failing = await open(missing.operations);
  failing.stdin.write("c");
  await waitForFrame(failing.lastFrame, /r in Sources downloads the repository/);
  assert.deepEqual(missing.held.refreshed, []);
  failing.unmount();
});

test("c says so when categories are not available", async () => {
  const h = harness([one], state(), { assignSourceCategory: undefined });
  const view = await open(h.operations);
  view.stdin.write("c");
  await waitForFrame(view.lastFrame, /categories are not available/i);
  view.unmount();
});

for (const rows of [24, 14]) {
  test(`the picker fits ${rows} rows and keeps the highlighted choice visible`, async () => {
    const categories: SourceCategories = { categories: Array.from({ length: 20 }, (_, index) => `Category ${index}`), assignments: new Map() };
    const h = harness([one], categories);
    const view = await open(h.operations);
    resizeTerminal(view, { columns: 80, rows });
    view.stdin.write("c");
    await waitForFrame(view.lastFrame, /alpha, beta/);
    for (let index = 0; index < 22; index += 1) {
      const name = index < 20 ? `Category ${index}` : index === 20 ? "New category…" : "No category";
      const frame = await waitForFrame(view.lastFrame, (candidate) => highlighted(candidate)[0]?.trim() === `> ${name}`);
      // The shell takes five rows around the view.
      assert.ok(frame.split("\n").length <= rows - 5, frame);
      view.stdin.write("j");
    }
    view.unmount();
  });
}

test("category and Skill names with control characters and line breaks stay on one escaped row", async () => {
  const hostile = "Bad\u001B[2J\nname";
  const h = harness([one], { categories: [hostile], assignments: new Map([[one.id, hostile]]) }, {
    async discoverSkills([id]) { return [{ sourceId: id!, path: "a", name: hostile, description: "a" }]; },
  });
  const view = await open(h.operations);
  const grouped = await waitForFrame(view.lastFrame, /\(1\)/);
  assert.match(grouped, /Bad\\x1b\[2J name \(1\)/);
  view.stdin.write("c");
  const picker = await waitForFrame(view.lastFrame, /Skills/);
  assert.match(picker, /Skills \(1\): Bad\\x1b\[2J name/);
  assert.match(highlighted(picker)[0] ?? "", /> Bad\\x1b\[2J name/);
  assert.ok(!picker.includes("\u001B[2J"), JSON.stringify(picker));
  view.unmount();
});

async function addRepository(view: View, url: string) {
  view.stdin.write("n");
  await waitForFrame(view.lastFrame, /Add: 1 Git Source/);
  view.stdin.write("1");
  await waitForFrame(view.lastFrame, /URL:/);
  view.stdin.write(url);
  await waitForFrame(view.lastFrame, (frame) => frame.includes(`URL: ${url}`));
  view.stdin.write("\r");
}

test("after adding a repository the picker opens for it and Esc leaves it uncategorized", async () => {
  const h = harness([one]);
  const view = await open(h.operations);
  await addRepository(view, four.url);
  const picker = await waitForFrame(view.lastFrame, /Category for example\/four/);
  assert.match(picker, new RegExp(`Added Git Source: ${four.id}`));
  view.stdin.write(ESC);
  const frame = await waitForFrame(view.lastFrame, /builtin:agent-depot/);
  assert.match(frame, new RegExp(`Added Git Source: ${four.id}`));
  assert.deepEqual(listed(frame), ["one", "four"]);
  assert.deepEqual(h.assigned(), {});
  view.unmount();
});

for (const [when, h] of [
  ["it already has a category", harness([one], state([[four, "Research"]]))],
  ["categories are not available", harness([one], state(), { readSourceCategories: undefined })],
] as const) {
  test(`after adding a repository no picker opens when ${when}`, async () => {
    const view = await open(h.operations);
    await addRepository(view, four.url);
    const frame = await waitForFrame(view.lastFrame, /Source action · complete/);
    assert.doesNotMatch(frame, /Category for/);
    assert.match(frame, /four\.git/);
    view.unmount();
  });
}
