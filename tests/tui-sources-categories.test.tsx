import assert from "node:assert/strict";
import { test } from "node:test";

import { render } from "ink-testing-library";

import type { GitSource } from "../src/git-source.js";
import { SourceCategoryStateError, type SourceCategories } from "../src/source-categories.js";
import { BUILT_IN_SOURCE, type Source, type SourceOperations } from "../src/sources.js";
import { sourceListLayout } from "../src/tui/sources-lines.js";
import { SourcesView } from "../src/tui/sources-view.js";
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
