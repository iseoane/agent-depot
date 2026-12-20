import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import { discoverAgentsFromSources } from "../src/agent-discovery.js";
import type { SourceContentAccess } from "../src/skill-discovery.js";
import type { Source } from "../src/sources.js";

const source: Source = {
  id: "git:1234567890abcdef12345678",
  kind: "git",
  url: "https://github.com/example/agents.git",
};

function accessFor(files: readonly { path: string; content: string }[]): SourceContentAccess {
  return { readSnapshot: async () => files };
}

function sha256(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

const claudeAgent = "---\nname: reviewer\ndescription: Reviews code\ntools: Read\n---\nYou review code.\n";
const codexAgent = 'name = "planner"\ndescription = "Plans work"\ndeveloper_instructions = """\nPlan carefully.\n"""\n';
const openCodeAgent = "---\ndescription: Audits security\nmode: subagent\n---\nAudit.\n";

test("discovers each Host's native format in its own directory, sorted by path", async () => {
  const files = [
    { path: ".opencode/agents/team/security.md", content: openCodeAgent },
    { path: ".codex/agents/planner.toml", content: codexAgent },
    { path: ".claude/agents/review/reviewer.md", content: claudeAgent },
  ];
  const result = await discoverAgentsFromSources([source], accessFor(files));

  assert.deepEqual(result.rejections, []);
  assert.deepEqual(result.candidates, [
    {
      sourceId: source.id,
      path: ".claude/agents/review/reviewer.md",
      host: "claude",
      name: "reviewer",
      description: "Reviews code",
      digest: sha256(claudeAgent),
    },
    {
      sourceId: source.id,
      path: ".codex/agents/planner.toml",
      host: "codex",
      name: "planner",
      description: "Plans work",
      digest: sha256(codexAgent),
    },
    {
      sourceId: source.id,
      path: ".opencode/agents/team/security.md",
      host: "opencode",
      name: "team/security",
      description: "Audits security",
      digest: sha256(openCodeAgent),
    },
  ]);
});

test("an OpenCode frontmatter name overrides the path-derived ID", async () => {
  const content = "---\nname: auditor\ndescription: Audits\n---\n";
  const result = await discoverAgentsFromSources([source], accessFor([
    { path: ".opencode/agents/team/security.md", content },
  ]));

  assert.deepEqual(result.candidates.map((candidate) => candidate.name), ["auditor"]);
});

test("a file in a Host directory that breaks the Host's rules is a rejection with a reason, never a candidate", async () => {
  const result = await discoverAgentsFromSources([source], accessFor([
    { path: ".claude/agents/no-description.md", content: "---\nname: solo\n---\nBody\n" },
    { path: ".claude/agents/no-frontmatter.md", content: "# just markdown\n" },
    { path: ".claude/agents/colon.md", content: "---\nname: team:reviewer\ndescription: Bad name\n---\n" },
    { path: ".codex/agents/missing-instructions.toml", content: 'name = "x"\ndescription = "y"\n' },
    { path: ".codex/agents/broken.toml", content: "name = \n" },
    { path: ".codex/agents/nested/deep.toml", content: codexAgent },
    { path: ".opencode/agents/no-description.md", content: "---\nmode: subagent\n---\n" },
    { path: ".opencode/agents/broken.md", content: "---\ndescription: Audits\nnot a mapping line\n---\n" },
  ]));

  assert.deepEqual(result.candidates, []);
  assert.deepEqual(
    result.rejections.map(({ sourceId, path, host, reason }) => ({ sourceId, path, host, reason })),
    [
      { sourceId: source.id, path: ".claude/agents/colon.md", host: "claude", reason: "name must not contain \":\"" },
      { sourceId: source.id, path: ".claude/agents/no-description.md", host: "claude", reason: "missing required field: description" },
      { sourceId: source.id, path: ".claude/agents/no-frontmatter.md", host: "claude", reason: "missing or malformed YAML frontmatter" },
      { sourceId: source.id, path: ".codex/agents/broken.toml", host: "codex", reason: "malformed TOML" },
      { sourceId: source.id, path: ".codex/agents/missing-instructions.toml", host: "codex", reason: "missing required field: developer_instructions" },
      { sourceId: source.id, path: ".codex/agents/nested/deep.toml", host: "codex", reason: "Codex agents must sit directly in .codex/agents" },
      { sourceId: source.id, path: ".opencode/agents/broken.md", host: "opencode", reason: "missing or malformed YAML frontmatter" },
      { sourceId: source.id, path: ".opencode/agents/no-description.md", host: "opencode", reason: "missing required field: description" },
    ],
  );
});

test("files outside the three Host directories are ignored and no file is offered to another Host", async () => {
  const result = await discoverAgentsFromSources([source], accessFor([
    { path: "docs/agents/reviewer.md", content: claudeAgent },
    { path: "agents/reviewer.md", content: claudeAgent },
    { path: ".claude/agents/notes.txt", content: claudeAgent },
    { path: ".claude/agents/planner.toml", content: codexAgent },
    { path: ".codex/agents/reviewer.md", content: claudeAgent },
    { path: ".opencode/agents/planner.toml", content: codexAgent },
    { path: ".claude/agents/reviewer.md", content: claudeAgent },
  ]));

  assert.deepEqual(result.rejections, []);
  assert.deepEqual(result.candidates.map(({ host, path }) => ({ host, path })), [
    { host: "claude", path: ".claude/agents/reviewer.md" },
  ]);
});

test("lifecycle and test trees below a Host directory are skipped silently, like Skills", async () => {
  const result = await discoverAgentsFromSources([source], accessFor([
    { path: ".claude/agents/beta/draft.md", content: claudeAgent },
    { path: ".claude/agents/fixtures/sample.md", content: claudeAgent },
    { path: ".opencode/agents/retired/old.md", content: openCodeAgent },
  ]));

  assert.deepEqual(result, { candidates: [], rejections: [], unsupportedHosts: result.unsupportedHosts });
});

test("a Package plugin's agents folder is not a loose Agent definition", async () => {
  const result = await discoverAgentsFromSources([source], accessFor([
    { path: ".claude-plugin/plugin.json", content: '{"name":"bundle"}' },
    { path: "agents/helper.md", content: claudeAgent },
    { path: "plugins/bundle/agents/helper.md", content: claudeAgent },
    { path: "plugins/bundle/.claude/agents/nested.md", content: claudeAgent },
  ]));

  assert.deepEqual(result.candidates, []);
  assert.deepEqual(result.rejections, []);
});

test("Pi is reported unsupported with a reason", async () => {
  const result = await discoverAgentsFromSources([source], accessFor([]));

  assert.deepEqual(result.unsupportedHosts, [
    { host: "pi", reason: "Pi documents no native agent definition file" },
  ]);
});

test("every Source is discovered separately and read-only from its own snapshot", async () => {
  const other: Source = { id: "git:abcdef1234567890abcdef12", kind: "git", url: "https://github.com/example/other.git" };
  const snapshots = new Map([[source.id, [{ path: ".claude/agents/a.md", content: claudeAgent }]], [other.id, [{ path: ".codex/agents/b.toml", content: codexAgent }]]]);
  const result = await discoverAgentsFromSources([source, other], {
    readSnapshot: async (candidate) => snapshots.get(candidate.id) ?? [],
  });

  assert.deepEqual(result.candidates.map(({ sourceId, path }) => ({ sourceId, path })), [
    { sourceId: source.id, path: ".claude/agents/a.md" },
    { sourceId: other.id, path: ".codex/agents/b.toml" },
  ]);
});
