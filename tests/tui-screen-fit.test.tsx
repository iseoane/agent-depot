import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";

import { render } from "ink-testing-library";

import type { AgentOperations } from "../src/agent-flow.js";
import type { GitSource } from "../src/git-source.js";
import type { SkillCandidate } from "../src/skill-discovery.js";
import { BUILT_IN_SOURCE, type SourceOperations } from "../src/sources.js";
import { App } from "../src/tui/app.js";
import type { TuiEnvironment } from "../src/tui/environment.js";
import { ListFooter } from "../src/tui/panel-parts.js";
import { Text } from "../src/tui/safe-text.js";
import { fakePackageOperations } from "./fake-package-operations.js";
import { resizeTerminal, type TerminalSize } from "./preview-footer.js";
import { assertScreenFits, type ScreenParts } from "./screen-fit.js";
import { deferCleanup } from "./test-cleanup.js";
import { updatesLayout } from "../src/tui/updates-panel.js";
import { waitForFrame } from "./wait-for-frame.js";

const errors: string[] = [];
const { error: logError } = console;
console.error = (...parts: unknown[]) => {
  errors.push(parts.map(String).join(" "));
  logError(...parts);
};

const ESC = "\u001B";
const DOWN = "\u001B[B";
const STANDARD: TerminalSize = { columns: 80, rows: 24 };
const BROWSE: ScreenParts = { footer: /j\/k move ·[^│]*q quit/u, listRow: /^[> ] .*(?:\[[ x]\]|[▸▾]) /u };
const STEP_FOOTER = /Enter submit · Esc cancel · y\/n confirm · space toggle/u;

const source = (digit: string, name: string): GitSource =>
  ({ id: `git:${digit.repeat(24)}`, kind: "git", url: `https://github.com/example/${name}.git` });
const one = source("1", "one");
const two = source("2", "two");
const skillsOf = ({ id }: GitSource): readonly SkillCandidate[] => Array.from({ length: 25 }, (_, index) =>
  ({ sourceId: id, path: `skills/skill-${index}`, name: `skill-${index}`, description: `About ${index}` }));

const failingSources = (count: number) => Array.from({ length: count }, (_, index) => source("abcdef3456"[index]!, `broken-${index}`));

interface Options {
  readonly size?: TerminalSize;
  /** Git Sources that cannot be read; each gives the Catalog one warning. */
  readonly failing?: readonly GitSource[];
  readonly detail?: string;
  /** Skills nobody manages in the home directory, for Installations; both Sources offer each of them. */
  readonly unmanaged?: number;
}

async function openApp(t: TestContext, { size = STANDARD, failing = [], detail = "the local copy is missing", unmanaged = 0 }: Options = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), "ad-screen-fit-"));
  deferCleanup(t, () => rm(directory, { recursive: true, force: true }));
  const homeDirectory = path.join(directory, "home");
  await Promise.all(Array.from({ length: unmanaged }, async (_, index) => {
    const skill = path.join(homeDirectory, ".agents", "skills", `copy-${index}`);
    await mkdir(skill, { recursive: true });
    await writeFile(path.join(skill, "SKILL.md"), `---\nname: copy-${index}\ndescription: Copy ${index}\n---\n`);
  }));
  const files = [{ path: "SKILL.md", content: Uint8Array.from([0x23]), executable: false }];
  const operations: SourceOperations = {
    async addGitSource() { throw new Error("unused"); },
    async listSources() { return [BUILT_IN_SOURCE, one, two, ...failing]; },
    async refreshSource(id) { throw new Error(`cannot reach ${id}`); },
    async listUserGlobalInstallations() { return []; },
    async selectSources() { return []; },
    async discoverSkills(ids) {
      if (failing.some(({ id }) => ids.includes(id))) throw new Error(detail);
      return [one, two].filter(({ id }) => ids.includes(id)).flatMap((from) => [...skillsOf(from), ...Array.from({ length: unmanaged }, (_, index) =>
        ({ sourceId: from.id, path: `skills/copy-${index}`, name: `copy-${index}`, description: `Copy ${index}` }))]);
    },
  };
  const environment: TuiEnvironment = {
    homeDirectory,
    projectRoot: path.join(directory, "project"),
    packages: fakePackageOperations(),
    agents: { discover: async () => ({ candidates: [], rejections: [], unsupportedHosts: [] }) } as unknown as AgentOperations,
    sourceAccess: {
      readSkillTree: async () => files,
      readSkillTreeSnapshot: async () => ({ files, resolvedVersion: { kind: "git-commit" as const, commit: "a".repeat(40) } }),
    },
  };
  const view = render(<App operations={operations} environment={environment} />);
  deferCleanup(t, async () => view.unmount());
  resizeTerminal(view, size);
  await waitForFrame(view.lastFrame, /builtin:agent-depot/u);
  const press = async (key: string, expected: RegExp | ((frame: string) => boolean)) => {
    view.stdin.write(key);
    return waitForFrame(view.lastFrame, expected);
  };
  return { view, press };
}

/** The Catalog with the Skills of the first Source listed and its sixth Skill highlighted. */
async function openCatalog(t: TestContext, options?: Options) {
  const app = await openApp(t, options);
  await app.press("2", /▸ example\/one \(25\)/u);
  await app.press("\r", /▸ Skills \(25\)/u);
  await app.press(DOWN, /^> .*Skills \(25\)/mu);
  let frame = await app.press("\r", /skill-0/u);
  for (let index = 0; index < 6; index += 1) frame = await app.press(DOWN, new RegExp(`^> .*skill-${index} `, "mu"));
  return { ...app, frame };
}

async function markTwo(press: Awaited<ReturnType<typeof openApp>>["press"]) {
  await press(" ", /1 selected/u);
  await press("j", /^> .*skill-6 /mu);
  return press(" ", /2 selected/u);
}

test("the Catalog fits while browsing, with marks, with a result and with a filter", async (t) => {
  const { press, frame } = await openCatalog(t);
  assertScreenFits(frame, { ...BROWSE, shows: ["Scope: all sources"] });
  assertScreenFits(await markTwo(press), { ...BROWSE, shows: ["Scope: all sources", "2 selected"] });
  // `space` on a group row answers with a result of one line.
  for (let index = 5; index >= 0; index -= 1) await press("k", new RegExp(`^> .*skill-${index} `, "mu"));
  await press("k", /^> .*Skills \(25\)/mu);
  const answered = await press(" ", /Result · failed/u);
  assertScreenFits(answered, { ...BROWSE, shows: ["Scope: all sources", "2 selected", "Mark skills, not source rows"] });
  await press("/", /Filter: _/u);
  const filtered = await press("skill", /Filter: skill_/u);
  assertScreenFits(filtered, { ...BROWSE, footer: STEP_FOOTER, shows: ["Scope: all sources", "Filter: skill_"] });
});

test("each step of a Skill install shows all its options, and Esc returns to the list as it was", async (t) => {
  const { press } = await openCatalog(t);
  const hosts = ["1 pi", "2 claude", "3 codex", "4 opencode"];
  assertScreenFits(await press("i", /Host \(space/u), { footer: STEP_FOOTER, shows: ["Skill selection · 1 selected", ...hosts] });
  assert.match(await press(ESC, /Install cancelled/u), /^> .*skill-5 /mu);
  await markTwo(press);
  assertScreenFits(await press("i", /Host \(space/u), { footer: STEP_FOOTER, shows: ["Skill selection · 2 selected", ...hosts] });
  assertScreenFits(await press("\r", /Select at least one host/u), { footer: STEP_FOOTER, shows: [...hosts, "Result · failed"] });
  await press(" ", /\[x\] 1 pi/u);
  assertScreenFits(await press("\r", /Skill installation scope/u), { footer: STEP_FOOTER, shows: ["Skill installation scope", /1 \S+ {2}2 /u] });
  assertScreenFits(await press("1", /Skill version policy/u), { footer: STEP_FOOTER, shows: ["1 latest  2 fixed"] });
  const back = await press(ESC, /2 selected/u);
  assertScreenFits(back, { ...BROWSE, shows: ["Scope: all sources", "2 selected"] });
  assert.match(back, /^> .*\[x\] skill-6 /mu);
});

test("the Catalog fits with the warnings of its Sources, and says how many rows are left out", async (t) => {
  const two = await openCatalog(t, { failing: failingSources(2) });
  assertScreenFits(two.frame, { ...BROWSE, shows: ["Source example/broken-0 unavailable", "Source example/broken-1 unavailable", "Scope: all sources"] });
  const many = await openCatalog(t, { failing: failingSources(10), detail: "the local copy is missing and the remote repository does not answer\u202E" });
  assertScreenFits(many.frame, { ...BROWSE, shows: ["Source example/broken-0 unavailable", /… \d+ more rows/u, "Scope: all sources"] });
  assert.doesNotMatch(many.frame, /\u202E/u);
  await markTwo(many.press);
  await many.press("i", /Host \(space/u);
  const cancelled = await many.press(ESC, /Install cancelled/u);
  assertScreenFits(cancelled, { ...BROWSE, shows: ["Scope: all sources", "2 selected", "Result · complete"] });
});

test("the Catalog fits when its key hints take two rows", async (t) => {
  const { press } = await openApp(t);
  await press("j", /^> .*git:2/mu);
  await press("k", /^> .*git:1/mu);
  await press("\r", /Scope: git:1/u);
  await press("\r", /▸ Skills \(25\)/u);
  await press(DOWN, /^> .*Skills \(25\)/mu);
  await press("\r", /skill-0/u);
  const answered = await press("i", /Install is not available/u);
  assertScreenFits(answered, { ...BROWSE, shows: ["Scope: git:1", /s all\s+sources/u, "Result · failed", "with space"] });
});

test("a result with many lines keeps its first and last row", () => {
  const text = Array.from({ length: 20 }, (_, index) => `line ${index}\u202E`).join("\n");
  const { lastFrame, unmount } = render(<ListFooter indicator={undefined} selectedCount={0} message={{ kind: "error", text }} maxMessageRows={4} />);
  const rows = (lastFrame() ?? "").split("\n").map((line) => line.replace(/[│]/gu, "").trim());
  assert.deepEqual(rows.slice(1, -1), ["Result · failed", "line 0\\u202e", "… 17 more rows", "line 18\\u202e", "line 19\\u202e"]);
  unmount();
});

test("the other views keep their header, panels and footer whole", async (t) => {
  const { view, press } = await openApp(t);
  assertScreenFits(await waitForFrame(view.lastFrame, /j\/k move/u), { footer: /j\/k move ·[^│]*q quit/u });
  assertScreenFits(await press("3", /▶ \[3\] Installations/u), { footer: /j\/k move ·[^│]*q quit/u });
  assertScreenFits(await press("4", /▶ \[4\] Updates[\s\S]*j\/k move/u), { footer: /j\/k move ·[^│]*q quit/u });
  assertScreenFits(await press("5", /▶ \[5\] Profile/u), { footer: /e export ·[^│]*q quit/u });
  assertScreenFits(await press("6", /j\/k move · i install/u), { footer: /j\/k move ·[^│]*q quit/u });
});

test("Sources fits with the failures of a refresh of many Sources", async (t) => {
  const { view, press } = await openApp(t, { failing: failingSources(10) });
  await press("a", /12 selected/u);
  await press("r", /Refresh/u);
  for (let page = 0; page < 5; page += 1) await press("\u001B[6~", /\[y\]|read/u);
  await press("y", /Source action · failed/u);
  const refreshed = await waitForFrame(view.lastFrame, /q quit/u);
  assertScreenFits(refreshed, { footer: /j\/k move ·[^│]*q quit/u, listRow: /^[> ] \[[ x]\] git:/u, shows: ["Source action · failed", /… \d+ more rows/u, "ID  KIND"] });
});

test("Installations fits with a full list, and each step shows its choices alone", async (t) => {
  const { press } = await openApp(t, { unmanaged: 30 });
  await press("3", /Unmanaged \(user-global\) \(30\)/u);
  let frame = "";
  for (let moves = 0; !/^> .*copy-\d+/mu.test(frame); moves += 1) {
    assert.ok(moves < 12, `no unmanaged Skill is reachable:\n${frame}`);
    frame = await press(/^> .*Unmanaged .*\(30\)/mu.test(frame) && !frame.includes("copy-") ? "\r" : DOWN, (next) => next !== frame);
  }
  const listRow = /^[> ] .*(?:\[[ x]\]|[▸▾]|Managed|copy-)/u;
  assertScreenFits(frame, { footer: /j\/k move ·[^│]*q quit/u, listRow });
  const step = await press("A", /several Source Skills match/u);
  assertScreenFits(step, { footer: STEP_FOOTER });
  assert.doesNotMatch(step, /Unmanaged|\d+–\d+ of \d+/u, "the list is drawn beside the step");
  const cancelled = await press(ESC, /j\/k move ·[^│]*q quit/u);
  assertScreenFits(cancelled, { footer: /j\/k move ·[^│]*q quit/u, listRow });
});

test("a result of Updates that does not fit keeps its failures and counts the rest", () => {
  const lines = ["Update summary: 14 updated, 1 failed", ...Array.from({ length: 14 }, (_, index) => `Updated skill-${index}: 1 -> 2`), "Failed skill-14: network unreachable"];
  const layout = updatesLayout(undefined, { kind: "error", lines }, 19, 80);
  assert.deepEqual([layout.list, layout.result.length], [3, 5]);
  assert.deepEqual(layout.result.map(({ label, value }) => `${label ?? ""} ${value}`.trim()), [
    "Update summary: 14 updated, 1 failed", "Updated skill-0: 1 -> 2", "Updated skill-1: 1 -> 2", "Failed skill-14: network unreachable", "… 12 more",
  ]);

  const failed = Array.from({ length: 10 }, (_, index) => ({ source: `example/broken-${index}`, reason: "unreachable" }));
  const data = { results: [], rows: [], refresh: { attempted: true, refreshed: [], failed, unreadable: [] }, checkedAt: 0 };
  const offline = updatesLayout(data, undefined, 19, 80);
  assert.deepEqual([offline.list, offline.check.length, offline.check.at(-1)?.value], [3, 8, "… 3 more"]);
  const both = updatesLayout(data, { kind: "error", lines }, 19, 80);
  assert.deepEqual([both.list, both.check, both.result.length], [3, [{ value: "… 10 more" }], 4]);
});

test("each row of Sources takes one terminal row at 40 columns", async (t) => {
  const { view } = await openApp(t, { size: { columns: 40, rows: 24 } });
  const lines = (await waitForFrame(view.lastFrame, /▶ \[1\] Sources[\s\S]*git:1/u)).split("\n");
  const at = lines.findIndex((line) => line.includes("builtin:agent-depot"));
  assert.match(lines[at - 1] ?? "", /ID {2}KIND/u);
  assert.match(lines[at + 1] ?? "", /git:1/u);
});

// React reports a component once per process, so this also covers what every test above rendered.
test("text with a fragment among its children logs no React key warning", () => {
  const { lastFrame, unmount } = render(<Text>{"row "}<>{"name"}<Text>{" [owner]"}</Text></>{" end"}</Text>);
  assert.equal(lastFrame(), "row name [owner] end");
  unmount();
  assert.deepEqual(errors.filter((error) => error.includes('unique "key"')), []);
});
