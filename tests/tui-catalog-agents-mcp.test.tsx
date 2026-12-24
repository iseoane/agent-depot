import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";

import { render } from "ink-testing-library";

import type { AgentCandidate, AgentHost } from "../src/agent-discovery.js";
import { createAgentOperations, describeAgentInstallPlan, type AgentOperations } from "../src/agent-flow.js";
import { runMcpCommand } from "../src/mcp-cli.js";
import { sourceIdForUrl } from "../src/git-source.js";
import type { McpServerDeclaration } from "../src/mcp-discovery.js";
import { createMcpOperations, type McpOperations } from "../src/mcp-flow.js";
import { packageSelectionFor, type BundleDescriptor } from "../src/package-model.js";
import { parseProjectManifest, ProjectManifestStore } from "../src/project-manifest.js";
import type { SkillCandidate } from "../src/skill-discovery.js";
import { createSourceOperations, type Source, type SourceOperations } from "../src/sources.js";
import { App } from "../src/tui/app.js";
import { CatalogView } from "../src/tui/catalog-view.js";
import { startAgentInstall, startMcpInstall, type MemberInstallHost, type MemberPreviewMode } from "../src/tui/member-install.js";
import { createViewRetention } from "../src/tui/view-retention.js";
import { confirmAtEnd, resizeTerminal } from "./preview-footer.js";
import { deferCleanup } from "./test-cleanup.js";
import { fakePackageOperations } from "./fake-package-operations.js";
import { squash, waitForFrame, waitForSettled } from "./wait-for-frame.js";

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

test("a loose agent a Package also brings is one row, a Codex agent of that name stays apart", async (t) => {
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

const definition = (name: string) => `---\nname: ${name}\ndescription: ${name} agent\n---\nYou are ${name}.\n`;
const agentPath = (name: string) => `.claude/agents/${name}.md`;
const exists = (file: string) => lstat(file).then(() => true, () => false);

/** The real Agent and MCP flows over a temporary home and a scripted Source; no Host command ever starts. */
async function installFixture(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), "agent-depot-catalog-install-"));
  const home = path.join(base, "home");
  await mkdir(home);
  const source = {
    agents: ["reviewer", "tester"],
    servers: ["docs"] as string[],
    refreshes: 0,
    refreshFailure: undefined as string | undefined,
    onRefresh: () => {},
  };
  const readSnapshot = async () => [
    ...source.agents.map((name) => ({ path: agentPath(name), content: definition(name) })),
    { path: ".mcp.json", content: JSON.stringify({ mcpServers: Object.fromEntries(source.servers.map((name) =>
      [name, { command: "npx", args: ["-y", "@example/docs"], env: { API_TOKEN: "${API_TOKEN}" } }])) }) },
  ];
  const operations = {
    listSources: async () => [one],
    selectSources: async () => [one],
    discoverSkills: async () => [skill(one, "loose")],
    listUserGlobalInstallations: async () => [],
    refreshSource: async () => {
      source.refreshes += 1;
      if (source.refreshFailure !== undefined) throw new Error(source.refreshFailure);
      source.onRefresh();
      return one;
    },
  } as unknown as SourceOperations;
  const real = createAgentOperations({ homeDirectory: home, stateDirectory: path.join(base, "state"), sourceContentAccess: { readSnapshot } });
  const calls = { installs: 0 };
  const agents: AgentOperations = { ...real, install: (plan, options) => { calls.installs += 1; return real.install(plan, options); } };
  const commands: (readonly string[])[] = [];
  const host = { code: 0, stderr: "" };
  const mcp = createMcpOperations({
    sourceOperations: operations,
    sourceContentAccess: { readSnapshot },
    resolveExecutable: async (name) => `/usr/bin/${name}`,
    platform: "linux",
    isWsl: false,
    runner: async (_command, args) => {
      commands.push(args);
      return { code: host.code, signal: null, stdout: Buffer.alloc(0), stderr: host.stderr, outputTooLarge: false };
    },
  });
  const environment = { homeDirectory: home, projectRoot: base, projectManifestStore: new EmptyManifestStore(), packages: fakePackageOperations(), agents, mcp };
  const views: ReturnType<typeof render>[] = [];
  deferCleanup(t, async () => {
    for (const view of views) {
      await waitForSettled(view.lastFrame);
      view.unmount();
    }
    await rm(base, { recursive: true, force: true });
  });
  const mount = (element: Parameters<typeof render>[0]) => {
    const view = render(element);
    views.push(view);
    return view;
  };
  const show = async (retention = createViewRetention()): Promise<View> => {
    const view = mount(<CatalogView operations={operations} environment={environment} listHeight={40} retention={retention} />);
    await waitForFrame(view.lastFrame, /Scope:/u);
    const shown = { view, hostCommands: [] };
    await expandAll(shown);
    return shown;
  };
  const destination = (name: string) => path.join(home, ".claude", "agents", `${name}.md`);
  const installBefore = async (name: string) => {
    const candidate = (await real.discover([one])).candidates.find((entry) => entry.name === name)!;
    await real.install(await real.planInstall(one, candidate), { overwrite: false });
  };
  return { source, operations, environment, real, calls, commands, host, show, mount, destination, installBefore };
}

const cancel = async (f: View, key: string) => {
  f.view.stdin.write(key);
  return waitForFrame(f.view.lastFrame, /Cancelled; nothing changed/u);
};

test("i on a loose agent refreshes, previews and installs only that row, keeping the marks", async (t) => {
  const x = await installFixture(t);
  const f = await x.show();
  await highlight(f, /loose/u);
  await type(f, " ", /1 selected/u);
  await highlight(f, /reviewer/u);
  const candidate = (await x.real.discover([one])).candidates.find((entry) => entry.name === "reviewer")!;
  const lines = describeAgentInstallPlan(await x.real.planInstall(one, candidate));

  for (const [refreshes, key] of [[1, "n"], [2, "\u001B"]] as const) {
    const preview = await type(f, "i", /Destination:/u);
    for (const line of lines) assert.ok(squash(preview).includes(squash(line)), `${line}\n${preview}`);
    assert.equal(x.source.refreshes, refreshes, "the Source is refreshed before the preview");
    await cancel(f, key);
    assert.equal(await exists(x.destination("reviewer")), false);
  }
  assert.equal(x.calls.installs, 0);

  resizeTerminal(f.view, { columns: 40, rows: 17 });
  f.view.stdin.write("i");
  await confirmAtEnd(f.view, 17, /Install reviewer/u, () => x.calls.installs > 0);
  resizeTerminal(f.view, { columns: 100, rows: 40 });
  const after = await waitForFrame(f.view.lastFrame, /Installed reviewer \(claude\)/u);
  assert.equal(await readFile(x.destination("reviewer"), "utf8"), definition("reviewer"));
  assert.deepEqual((await x.real.list()).map((entry) => [entry.sourceId, entry.sourcePath, entry.status]), [[one.id, agentPath("reviewer"), "ok"]]);
  assert.equal(x.calls.installs, 1);
  assert.equal(await exists(x.destination("tester")), false);
  assert.match(after, /1 selected/u);
  assert.equal(rowsNamed(after, "reviewer").length, 0, after);
  assert.match(selectedLine(after), /tester/u, "the list keeps its position");
  assert.equal(x.commands.length, 0);
});

test("i on a conflicting agent replaces the file only through the overwrite question", async (t) => {
  const x = await installFixture(t);
  await mkdir(path.dirname(x.destination("reviewer")), { recursive: true });
  await writeFile(x.destination("reviewer"), "mine\n");
  const f = await x.show();
  await highlight(f, /reviewer/u);
  await type(f, "i", /different content/u);
  await cancel(f, "n");
  assert.equal(await readFile(x.destination("reviewer"), "utf8"), "mine\n");
  f.view.stdin.write("i");
  await confirmAtEnd(f.view, 24, /Overwrite/u, () => x.calls.installs > 0);
  await waitForFrame(f.view.lastFrame, /Installed reviewer/u);
  assert.equal(await readFile(x.destination("reviewer"), "utf8"), definition("reviewer"));
});

test("i on a loose MCP server shows the CLI preview and runs the Host command only on y", async (t) => {
  const x = await installFixture(t);
  const lines: string[] = [];
  await assert.rejects(runMcpCommand(["install", one.id, "docs", "--host", "claude"], x.environment.mcp, (line) => lines.push(line)), /not confirmed/u);
  const f = await x.show();
  await highlight(f, /docs/u);
  for (const key of ["n", "\u001B"]) {
    const preview = await type(f, "i", /Risk: executable/u);
    for (const line of lines) assert.ok(squash(preview).includes(squash(line)), `${line}\n${preview}`);
    await cancel(f, key);
  }
  assert.equal(x.source.refreshes, 2);
  assert.equal(x.commands.length, 0);

  resizeTerminal(f.view, { columns: 40, rows: 17 });
  f.view.stdin.write("i");
  await confirmAtEnd(f.view, 17, /Install docs/u, () => x.commands.length > 0);
  resizeTerminal(f.view, { columns: 100, rows: 40 });
  const after = await waitForFrame(f.view.lastFrame, /MCP server docs: installed/u);
  assert.equal(x.commands.length, 1);
  assert.deepEqual(x.commands[0]!.slice(0, 2), ["mcp", "add-json"]);
  assert.match(selectedLine(after), /docs/u, "the server stays listed");

  x.host.code = 1;
  x.host.stderr = "already exists \u001B]0;owned";
  f.view.stdin.write("i");
  await confirmAtEnd(f.view, 24, /Install docs/u, () => x.commands.length > 1);
  const failed = await waitForFrame(f.view.lastFrame, /MCP server docs: failed/u);
  assert.match(squash(failed), /alreadyexists\\x1b\]0;owned/u);
  assert.ok(!f.view.frames.join("").includes("\u001B]0;"));
});

test("a definition the refreshed Source dropped, or a Source that cannot be refreshed, installs nothing", async (t) => {
  for (const failure of ["gone", "offline"] as const) {
    const x = await installFixture(t);
    const f = await x.show();
    if (failure === "offline") x.source.refreshFailure = "network down";
    else x.source.onRefresh = () => { x.source.agents = []; x.source.servers = []; };
    for (const [name, gone] of [["reviewer", /isnolongerofferedbySource/u], ["docs", /isnotdeclaredintheroot/u]] as const) {
      await highlight(f, new RegExp(name, "u"));
      f.view.stdin.write("i");
      const expected = failure === "offline" ? /couldnotberefreshed.*networkdown/u : gone;
      await waitForFrame(f.view.lastFrame, (frame) => expected.test(squash(frame)));
    }
    assert.equal(x.calls.installs, 0);
    assert.equal(x.commands.length, 0);
    assert.equal(await exists(x.destination("reviewer")), false);
  }
});

test("an installed agent is not listed, one whose file is missing is, and unreadable records hide nothing", async (t) => {
  const x = await installFixture(t);
  await x.installBefore("reviewer");
  await x.installBefore("tester");
  await unlink(x.destination("tester"));
  const listed = (await x.show()).view.lastFrame()!;
  assert.equal(rowsNamed(listed, "reviewer").length, 0, listed);
  assert.equal(rowsNamed(listed, "tester").length, 1, listed);
  assert.match(listed, /Agents \(1\)/u);

  (x.environment as { agents: AgentOperations }).agents = { ...x.real, list: async () => { throw new Error("agents.json is broken"); } };
  const all = (await x.show()).view.lastFrame()!;
  assert.equal(rowsNamed(all, "reviewer").length, 1, all);
  assert.match(all, /loose {2}loose skill/u);
});

test("an agent installed or removed in either view is current on the next visit to the Catalog", async (t) => {
  const x = await installFixture(t);
  const app = x.mount(<App operations={x.operations} environment={x.environment} />);
  const f: View = { view: app, hostCommands: [] };
  const catalog = async () => {
    app.stdin.write("2");
    await waitForFrame(app.lastFrame, /Scope:/u);
    await waitForSettled(app.lastFrame);
    return expandAll(f);
  };
  const agentsView = async () => {
    app.stdin.write("6");
    await waitForFrame(app.lastFrame, /> reviewer/u);
  };
  assert.equal(rowsNamed(await catalog(), "reviewer").length, 1);

  await agentsView();
  app.stdin.write("i");
  await confirmAtEnd(app, 24, /Install reviewer/u, () => x.calls.installs > 0);
  await waitForFrame(app.lastFrame, /Installed reviewer/u);
  assert.equal(rowsNamed(await catalog(), "reviewer").length, 0);

  await agentsView();
  app.stdin.write("u");
  await waitForFrame(app.lastFrame, /Delete the file/u);
  await confirmAtEnd(app, 24, /Remove reviewer/u, () => true);
  await waitForFrame(app.lastFrame, /Removed reviewer/u);
  assert.equal(rowsNamed(await catalog(), "reviewer").length, 1);

  await highlight(f, /reviewer/u);
  app.stdin.write("i");
  await confirmAtEnd(app, 24, /Install reviewer/u, () => x.calls.installs > 1);
  await waitForFrame(app.lastFrame, /Installed reviewer/u);
  app.stdin.write("3");
  await waitForFrame(app.lastFrame, /▶ \[3\] Installations/u);
  await waitForSettled(app.lastFrame);
  assert.equal(rowsNamed(await catalog(), "reviewer").length, 0);
});

test("when the refresh moved the commit, the Catalog reads its Source content again", async (t) => {
  const x = await installFixture(t);
  const retention = createViewRetention();
  const f = await x.show(retention);
  x.source.onRefresh = () => {
    x.source.agents = ["reviewer", "tester", "newcomer"];
    retention.sourceVersion += 1;
  };
  await highlight(f, /reviewer/u);
  await type(f, "i", /Destination:/u);
  await cancel(f, "n");
  await waitForFrame(f.view.lastFrame, /newcomer/u);
});

test("a line break in a name or path adds no line to the texts of an install", async (t) => {
  const x = await installFixture(t);
  const texts: string[] = [];
  let preview: MemberPreviewMode | undefined;
  const host: MemberInstallHost = {
    setMode: (mode) => {
      if (mode.kind === "busy") texts.push(mode.label);
      else preview = mode;
    },
    browse: () => {},
    setMessage: () => {},
    isMounted: () => true,
    finish: async (result) => { texts.push(result.text); },
  };
  const confirm = async () => { texts.push(preview!.running, (await preview!.confirm()).text); };
  const agents = createAgentOperations({
    homeDirectory: x.environment.homeDirectory,
    stateDirectory: path.join(x.environment.projectRoot, "state"),
    sourceContentAccess: { readSnapshot: async () => [{ path: agentPath("split"), content: "---\nname: \"two\\nlines\"\ndescription: d\n---\nBody\n" }] },
  });
  const flow = { operations: x.operations, agents };
  const definitionRow = { name: "two\nlines", path: agentPath("split") };
  await startAgentInstall(host, flow, one, definitionRow);
  await confirm();
  await startAgentInstall(host, flow, one, definitionRow);
  await startAgentInstall(host, flow, one, { name: "two\nlines", path: ".claude/agents/go\nne.md" });

  const requested: string[] = [];
  const server = { transport: "stdio", target: "npx", variables: [] };
  const mcp = {
    planInstall: async (sourceId: string, name: string) => {
      requested.push(name);
      return { action: "install", name, host: "claude", sourceId, server };
    },
    execute: async () => ({ status: "installed" }),
  } as unknown as McpOperations;
  await startMcpInstall(host, { operations: x.operations, mcp }, one, "two\nlines");
  await confirm();

  assert.deepEqual(requested, ["two\nlines"], "the Host gets the name as declared");
  assert.equal(texts.length, 10, texts.join("|"));
  assert.deepEqual(texts.filter((text) => /[\r\n]/u.test(text)), []);
});
