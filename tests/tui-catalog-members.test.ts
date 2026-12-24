import assert from "node:assert/strict";
import { test } from "node:test";

import type { AgentCandidate, AgentHost } from "../src/agent-discovery.js";
import { packageSelectionFor, type BundleDescriptor } from "../src/package-model.js";
import { mergeMembers, type AgentRow, type McpRow } from "../src/tui/catalog-members.js";
import { packageMemberAction, packageMemberNotice } from "../src/tui/catalog-ownership.js";
import type { BundleEntry } from "../src/tui/catalog-tree.js";

const SOURCE = "git:1234567890abcdef12345678";
const OTHER = "git:abcdefabcdefabcdefabcdef";

function agent(name: string, host: AgentHost = "claude", file = `.${host}/agents/${name}.md`, sourceId = SOURCE): AgentCandidate {
  return { sourceId, path: file, host, name, description: `${name} description`, digest: "d".repeat(64) };
}

function bundle(pluginName: string, agents: readonly string[], servers: readonly string[] = [], sourceId = SOURCE): BundleEntry {
  const descriptor: BundleDescriptor = {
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
  const selection = packageSelectionFor(descriptor, { kind: "external", url: "https://github.com/example/repo.git" });
  return { sourceId, selection, descriptor };
}

const agentSummary = (row: AgentRow) => ({
  name: row.name,
  host: row.host,
  loose: row.loose?.path,
  showPath: row.showPath === true,
  packages: row.packages.map((entry) => entry.descriptor.name),
});
const serverSummary = (row: McpRow) => ({
  name: row.name,
  transport: row.transport,
  packages: row.packages.map((entry) => entry.descriptor.name),
});

test("a loose Claude agent and a Package agent of one name are one loose row that names the Package", () => {
  const { agents } = mergeMembers([agent("reviewer"), agent("reviewer", "codex", ".codex/agents/reviewer.toml")], [], [bundle("plug", ["reviewer", "planner"])]);
  assert.deepEqual(agents.map(agentSummary), [
    { name: "reviewer", host: "claude", loose: ".claude/agents/reviewer.md", showPath: false, packages: ["plug"] },
    { name: "reviewer", host: "codex", loose: ".codex/agents/reviewer.toml", showPath: false, packages: [] },
    { name: "planner", host: "claude", loose: undefined, showPath: false, packages: ["plug"] },
  ]);
});

test("a name that several Packages bring is one row, and a repeated descriptor is named once", () => {
  const twice = bundle("one", ["shared"], ["docs"]);
  const merged = mergeMembers([], [], [twice, twice, bundle("two", ["shared"], ["docs"])]);
  assert.deepEqual(merged.agents.map(agentSummary), [{ name: "shared", host: "claude", loose: undefined, showPath: false, packages: ["one", "two"] }]);
  assert.deepEqual(merged.mcpServers.map(serverSummary), [{ name: "docs", transport: undefined, packages: ["one", "two"] }]);
});

test("loose agents of one name and Host stay separate rows that name their path", () => {
  const { agents } = mergeMembers([agent("a", "claude", ".claude/agents/a.md"), agent("a", "claude", ".claude/agents/sub/a.md")], [], []);
  assert.deepEqual(agents.map((row) => [row.loose?.path, row.showPath]), [[".claude/agents/a.md", true], [".claude/agents/sub/a.md", true]]);
});

test("a loose MCP server and a Package server of one name are one row, and Sources never merge", () => {
  const { agents, mcpServers } = mergeMembers(
    [agent("reviewer", "claude", undefined, OTHER)],
    [{ sourceId: SOURCE, name: "docs", transport: "stdio" }],
    [bundle("plug", ["reviewer"], ["docs", "search"])],
  );
  assert.deepEqual(mcpServers.map(serverSummary), [
    { name: "docs", transport: "stdio", packages: ["plug"] },
    { name: "search", transport: undefined, packages: ["plug"] },
  ]);
  assert.deepEqual(agents.map((row) => [row.sourceId, row.packages.length]), [[OTHER, 0], [SOURCE, 1]]);
});

test("the Package notes name at most three Packages and count the rest, so the help line stays short", () => {
  const owners = ["one", "two", "three", "four", "five"].map((name) => bundle(name, []).descriptor);
  assert.equal(packageMemberNotice(owners.slice(0, 3), true), "Also comes with the claude Package one and the claude Package two and the claude Package three.");
  assert.equal(packageMemberNotice(owners, false), "Comes with the claude Package one and the claude Package two and the claude Package three and 2 more Packages. It is installed only with it.");
  assert.equal(packageMemberAction(owners.slice(0, 4), []), "Install the claude Package one or the claude Package two or the claude Package three or 1 more Package from its Package row.");
});
