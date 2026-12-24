import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";

import { render } from "ink-testing-library";

import type { AgentCandidate, AgentHost } from "../src/agent-discovery.js";
import type { AgentOperations } from "../src/agent-flow.js";
import { sourceIdForUrl } from "../src/git-source.js";
import type { McpServerDeclaration } from "../src/mcp-discovery.js";
import type { McpOperations } from "../src/mcp-flow.js";
import { packageSelectionFor, type BundleDescriptor } from "../src/package-model.js";
import { parseProjectManifest, ProjectManifestStore } from "../src/project-manifest.js";
import type { SkillCandidate } from "../src/skill-discovery.js";
import { createSourceOperations, type Source, type SourceOperations } from "../src/sources.js";
import { CatalogView } from "../src/tui/catalog-view.js";
import { deferCleanup } from "./test-cleanup.js";
import { fakePackageOperations } from "./fake-package-operations.js";
import { waitForFrame, waitForSettled } from "./wait-for-frame.js";

const gitSource = (name: string) => {
  const url = `https://github.com/example/${name}.git`;
  return { id: sourceIdForUrl(url), kind: "git" as const, url };
};
const one = gitSource("one");
const two = gitSource("two");

class EmptyManifestStore extends ProjectManifestStore {
  constructor() { super("/nonexistent/agent-depot-test/agent-depot.json"); }
  override async load() { return parseProjectManifest({ version: 1, skills: [] }); }
}

const skill = (source: Source, name: string): SkillCandidate =>
  ({ sourceId: source.id, path: `skills/${name}`, name, description: `${name} skill` });

const agent = (source: Source, name: string, host: AgentHost = "claude", description = `${name} agent`): AgentCandidate =>
  ({ sourceId: source.id, path: `.${host}/agents/${name}.md`, host, name, description, digest: "d".repeat(64) });

const server = (name: string): McpServerDeclaration =>
  ({ name, transport: "stdio", target: "secret-command --token", variables: ["SECRET_VARIABLE"], config: {} });

function plugin(pluginName: string, agents: readonly string[], servers: readonly string[] = []): BundleDescriptor {
  return {
    host: "claude",
    coordinates: { host: "claude", marketplaceRoot: "", pluginName },
    name: pluginName,
    components: [
      { kind: "agents", ownership: "host-only", effect: "instruction", paths: ["agents"], memberNames: agents },
      { kind: "mcp-servers", ownership: "host-only", effect: "executable", paths: [".mcp.json"], memberNames: servers },
    ],
    warnings: [],
    installable: true,
    manifestDigest: "a".repeat(64),
  };
}

interface Offer {
  readonly sources?: readonly Source[];
  readonly skills?: readonly SkillCandidate[];
  readonly agents?: readonly AgentCandidate[];
  readonly servers?: Readonly<Record<string, readonly McpServerDeclaration[]>>;
  readonly bundles?: Readonly<Record<string, readonly BundleDescriptor[]>>;
  /** Names of the plugins the Host already has installed. */
  readonly installed?: readonly string[];
  readonly failing?: { readonly agents?: string; readonly servers?: string };
}

interface View {
  readonly view: ReturnType<typeof render>;
  readonly hostCommands: string[];
}

async function open(t: TestContext, offer: Offer, props: { readonly listHeight?: number } = { listHeight: 40 }): Promise<View> {
  const hostCommands: string[] = [];
  const sources = offer.sources ?? [one];
  const operations = {
    listSources: async () => sources,
    discoverSkills: async (ids: readonly string[]) => (offer.skills ?? []).filter((entry) => ids.includes(entry.sourceId)),
    listUserGlobalInstallations: async () => [],
  } as unknown as SourceOperations;
  const agents = {
    discover: async (asked: readonly Source[]) => {
      if (asked.some((source) => source.id === offer.failing?.agents)) throw new Error("agent listing broke");
      return { candidates: (offer.agents ?? []).filter((entry) => asked.some((source) => source.id === entry.sourceId)), rejections: [], unsupportedHosts: [] };
    },
  } as unknown as AgentOperations;
  const mcp = {
    discover: async (id: string) => {
      if (id === offer.failing?.servers) throw new Error("server listing broke");
      return { servers: offer.servers?.[id] ?? [], rejected: [] };
    },
    status: async () => { hostCommands.push("status"); return "unknown"; },
    execute: async () => { hostCommands.push("execute"); return { status: "not confirmed" }; },
  } as unknown as McpOperations;
  const packages = fakePackageOperations({
    discover: async (ids) => ids.flatMap((id) => offer.bundles?.[id] ?? []),
    activeBundles: async (discovered) => discovered
      .filter(({ descriptor }) => offer.installed?.includes(descriptor.name))
      .map(({ source, descriptor }) => ({ descriptor, selection: packageSelectionFor(descriptor, source), reason: "installed" })),
  });
  const environment = { projectManifestStore: new EmptyManifestStore(), packages, agents, mcp };
  const view = render(<CatalogView operations={operations} environment={environment} {...props} />);
  t.after(() => view.unmount());
  await waitForFrame(view.lastFrame, /Scope:/u);
  return { view, hostCommands };
}

const selectedLine = (frame: string) => frame.split("\n").find((line) => line.startsWith("> ")) ?? "";
const pause = () => new Promise((resolve) => setTimeout(resolve, 40));

/** Opens every group, walking down from the top. */
async function expandAll({ view }: View): Promise<string> {
  for (let steps = 0; steps < 60; steps += 1) {
    const before = view.lastFrame();
    if (selectedLine(before ?? "").includes("▸")) {
      view.stdin.write("\r");
      await waitForFrame(view.lastFrame, (frame) => frame !== before);
      continue;
    }
    view.stdin.write("j");
    await pause();
    if (view.lastFrame() === before) return before ?? "";
  }
  assert.fail(`the tree never ended:\n${view.lastFrame()}`);
}

async function highlight({ view }: View, pattern: RegExp): Promise<string> {
  for (const key of ["k", "j"]) {
    for (let steps = 0; steps < 40; steps += 1) {
      if (pattern.test(selectedLine(view.lastFrame() ?? ""))) return view.lastFrame()!;
      const before = view.lastFrame();
      view.stdin.write(key);
      await pause();
      if (view.lastFrame() === before) break;
    }
  }
  assert.fail(`no row matches ${pattern}:\n${view.lastFrame()}`);
}

async function type({ view }: View, text: string, expected: RegExp): Promise<string> {
  view.stdin.write(text);
  return waitForFrame(view.lastFrame, expected);
}

const rowsNamed = (frame: string, name: string) =>
  frame.split("\n").filter((line) => new RegExp(`^[> ] +${name}( |$)`, "u").test(line));

test("a Source that offers only agents or only MCP servers is listed, counted and found by the filter", async (t) => {
  const f = await open(t, { sources: [one, two], agents: [agent(one, "reviewer", "claude", "Reads diffs")], servers: { [two.id]: [server("docs")] } });
  const closed = await waitForFrame(f.view.lastFrame, /example\/two \(1\)/u);
  assert.match(closed, /example\/one \(1\)/u);
  assert.doesNotMatch(closed, /No skills|No matching skills/u);
  const all = await expandAll(f);
  assert.match(all, /Agents \(1\)/u);
  assert.match(all, /reviewer {2}claude {2}Reads diffs/u);
  assert.match(all, /MCP servers \(1\)/u);
  assert.match(all, /docs {2}stdio/u);
  assert.doesNotMatch(all, /secret-command|SECRET_VARIABLE|Skills \(/u);
  f.view.stdin.write("/");
  await waitForFrame(f.view.lastFrame, /Filter: _/u);
  const byDescription = await type(f, "diffs", /Filter: diffs/u);
  assert.match(byDescription, /reviewer/u);
  assert.doesNotMatch(byDescription, /docs|example\/two|No matching skills/u);
  f.view.stdin.write("\u001B");
  await waitForFrame(f.view.lastFrame, (frame) => !frame.includes("Filter:"));
  f.view.stdin.write("/");
  await waitForFrame(f.view.lastFrame, /Filter: _/u);
  const byName = await type(f, "docs", /Filter: docs/u);
  assert.match(byName, /docs {2}stdio/u);
  assert.doesNotMatch(byName, /reviewer|No matching skills/u);
  assert.deepEqual(f.hostCommands, []);
});

test("an agent or MCP server of a Package names it, and i says to install that Package even with Skills marked", async (t) => {
  const f = await open(t, { skills: [skill(one, "loose")], bundles: { [one.id]: [plugin("kit", ["planner"], ["search"])] } });
  await expandAll(f);
  await highlight(f, /loose/u);
  f.view.stdin.write(" ");
  await waitForFrame(f.view.lastFrame, /1 selected/u);
  for (const name of ["planner", "search"]) {
    const frame = await highlight(f, new RegExp(name, "u"));
    assert.match(selectedLine(frame), /\[claude:kit\]/u);
    assert.match(frame, /Comes with the claude Package kit\. It is installed only with it\./u);
    f.view.stdin.write(" ");
    await waitForFrame(f.view.lastFrame, /Only Skills can be marked/u);
    f.view.stdin.write("i");
    const refused = await waitForFrame(f.view.lastFrame, /Install the claude Package kit from its Package row\./u);
    assert.doesNotMatch(refused, /Host \(space/u);
  }
});

test("a member of a Package the Host has installed stays listed and i says it is already installed", async (t) => {
  const f = await open(t, { bundles: { [one.id]: [plugin("kit", ["planner"])] }, installed: ["kit"] });
  await expandAll(f);
  await highlight(f, /planner/u);
  assert.doesNotMatch(f.view.lastFrame()!, /Packages \(/u);
  f.view.stdin.write("i");
  await waitForFrame(f.view.lastFrame, /Already installed with the claude Package kit\./u);
});

test("a loose agent a Package also brings is one row, a Codex agent of that name stays apart, and i says where to install the loose ones", async (t) => {
  const f = await open(t, {
    agents: [agent(one, "reviewer"), agent(one, "reviewer", "codex")],
    servers: { [one.id]: [server("docs")] },
    bundles: { [one.id]: [plugin("kit", ["reviewer"], ["docs"])] },
  });
  const all = await expandAll(f);
  assert.match(all, /Agents \(2\)/u);
  assert.match(all, /example\/one \(3\)/u);
  const reviewers = rowsNamed(all, "reviewer");
  assert.equal(reviewers.length, 2, all);
  assert.match(reviewers[0]!, /reviewer {2}\[claude:kit\] {2}claude {2}reviewer agent/u);
  assert.match(reviewers[1]!, /reviewer {2}codex {2}reviewer agent/u);
  assert.match(all, /docs {2}\[claude:kit\] {2}stdio/u);
  await highlight(f, /reviewer {2}\[claude:kit\]/u);
  assert.match(f.view.lastFrame()!, /Also comes with the claude Package kit\./u);
  f.view.stdin.write("i");
  await waitForFrame(f.view.lastFrame, /Install this agent from the Agents view \(6\)\./u);
  await highlight(f, /docs/u);
  f.view.stdin.write("i");
  await waitForFrame(f.view.lastFrame, new RegExp(`agent-depot mcp install ${one.id} docs --host\\s+claude`, "u"));
});

test("a failure reading one Source's agents or MCP servers warns and hides nothing else", async (t) => {
  const f = await open(t, {
    sources: [one, two],
    skills: [skill(one, "kept")],
    bundles: { [one.id]: [plugin("kit", [])] },
    agents: [agent(two, "other")],
    failing: { agents: one.id, servers: two.id },
  });
  const frame = await expandAll(f);
  assert.match(frame, /Source example\/one agents unavailable: agent listing broke/u);
  assert.match(frame, /Source example\/two MCP servers unavailable: server listing broke/u);
  assert.match(frame, /Package kit \(claude\)/u);
  assert.match(frame, /kept {2}kept skill/u);
  assert.match(frame, /other {2}claude/u);
});

test("a Source whose copy is missing gets no warning beyond the Skills and Packages ones", async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), "agent-depot-catalog-missing-"));
  deferCleanup(t, () => rm(base, { recursive: true, force: true }));
  // The default agent and MCP operations read the same missing copy as the real Skill discovery.
  const real = createSourceOperations({ statePath: path.join(base, "sources.json") });
  const operations = Object.assign(Object.create(real) as SourceOperations, { listSources: async () => [one] });
  const environment = { projectManifestStore: new EmptyManifestStore(), packages: fakePackageOperations(), homeDirectory: base };
  const view = render(<CatalogView operations={operations} environment={environment} />);
  deferCleanup(t, async () => { await waitForSettled(view.lastFrame); view.unmount(); });
  const frame = await waitForFrame(view.lastFrame, /Scope:/u);
  assert.equal(frame.match(/unavailable/gu)?.length, 1, frame);
  assert.match(frame, /Source example\/one unavailable: Git Source mirror is not available/u);
});

test("a name with control characters and a line break stays on one row, escaped", async (t) => {
  const hostile = "evil\u001B]0;owned\u0007\nnext";
  const f = await open(t, { agents: [agent(one, hostile)], bundles: { [one.id]: [plugin("kit\u001B[2J\nx", [hostile])] } });
  await expandAll(f);
  const frame = await highlight(f, /evil/u);
  assert.match(selectedLine(frame), /evil\\x1b\]0;owned\\x07 next {2}\[claude:kit\\x1b\[2J x\]/u);
  assert.ok(!f.view.frames.join("").includes("\u001B]0;"));
  assert.ok(!f.view.frames.join("").includes("\u001B[2J"));
});

test("in a small terminal the list and the Package help line fit in the available rows", async (t) => {
  const long = "a-package-with-a-very-long-name-that-needs-wrapping";
  const f = await open(t, { bundles: { [one.id]: [plugin(long, Array.from({ length: 30 }, (_, index) => `agent-${index}`))] } }, {});
  Object.defineProperty(f.view.stdout, "columns", { configurable: true, value: 40 });
  Object.defineProperty(f.view.stdout, "rows", { configurable: true, value: 20 });
  f.view.stdout.emit("resize");
  f.view.stdin.write("j");
  await waitForFrame(f.view.lastFrame, /> /u);
  await highlight(f, /example\/one/u);
  f.view.stdin.write("\r");
  await waitForFrame(f.view.lastFrame, /Agents \(30\)/u);
  await highlight(f, /Agents \(30\)/u);
  f.view.stdin.write("\r");
  await waitForFrame(f.view.lastFrame, /agent-0/u);
  const frame = await highlight(f, /agent-5/u);
  assert.match(frame.replace(/\s+/gu, ""), /ComeswiththeclaudePackagea-package/u);
  assert.ok(frame.split("\n").length + 4 <= 19, `the view exceeded the 20-row terminal with shell chrome:\n${frame}`);
});
