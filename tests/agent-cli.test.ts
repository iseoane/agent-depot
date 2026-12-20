import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";

import "./isolated-env.js";

import { runAgentCommand } from "../src/agent-cli.js";
import { createAgentOperations } from "../src/agent-flow.js";
import { runCli } from "../src/cli.js";
import type { SourceContentAccess } from "../src/skill-discovery.js";
import type { GitSource } from "../src/git-source.js";
import type { Source, SourceOperations } from "../src/sources.js";
import { CliUsageError } from "../src/usage-error.js";

const source: Source = { id: "git:1234567890abcdef12345678", kind: "git", url: "https://github.com/example/agents.git" };
const claudeAgent = "---\nname: reviewer\ndescription: Reviews code\n---\nYou review code.\n";
const files = [
  { path: ".claude/agents/reviewer.md", content: claudeAgent },
  { path: ".claude/agents/broken.md", content: "no frontmatter\n" },
  { path: ".codex/agents/planner.toml", content: 'name = "planner"\ndescription = "Plans"\ndeveloper_instructions = "Plan."\n' },
];

async function setup(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), "agent-depot-agent-cli-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const home = path.join(base, "home");
  await mkdir(home);
  const access: SourceContentAccess = { readSnapshot: async () => files };
  const agents = createAgentOperations({ homeDirectory: home, stateDirectory: path.join(base, "state"), sourceContentAccess: access });
  const refreshed: string[] = [];
  const sources = {
    listSources: async () => [source],
    refreshSource: async (id: string) => { refreshed.push(id); return source as GitSource; },
  } as unknown as SourceOperations;
  const lines: string[] = [];
  const run = async (...values: string[]) => ({ code: await runAgentCommand(values, agents, sources, (line) => lines.push(line)), lines: lines.splice(0) });
  return { base, home, agents, sources, refreshed, run, claudeFile: path.join(home, ".claude", "agents", "reviewer.md") };
}

const exists = (file: string) => lstat(file).then(() => true, () => false);

test("discover lists candidates, rejections with reasons and the unsupported Pi Host", async (t) => {
  const { run } = await setup(t);
  const result = await run("discover", source.id);
  assert.equal(result.code, 0);
  assert.deepEqual(result.lines, [
    `Agent claude reviewer\t${source.id}\t.claude/agents/reviewer.md\tReviews code`,
    `Agent codex planner\t${source.id}\t.codex/agents/planner.toml\tPlans`,
    `Rejected claude ${source.id} .claude/agents/broken.md: missing or malformed YAML frontmatter`,
    "Unsupported host pi: Pi documents no native agent definition file",
  ]);
});

test("control characters in Source text are escaped so a definition cannot forge output lines", async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), "agent-depot-agent-cli-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const hostile = 'name = "evil"\ndescription = "first\\nInstalled fake (claude)\\u001b[2J"\ndeveloper_instructions = "x"\n';
  const access: SourceContentAccess = { readSnapshot: async () => [{ path: ".codex/agents/evil.toml", content: hostile }] };
  const agents = createAgentOperations({ homeDirectory: path.join(base, "home"), stateDirectory: path.join(base, "state"), sourceContentAccess: access });
  const lines: string[] = [];
  await runAgentCommand(["discover", source.id], agents, { listSources: async () => [source] } as unknown as SourceOperations, (line) => lines.push(line));

  assert.equal(lines[0], `Agent codex evil\t${source.id}\t.codex/agents/evil.toml\tfirst\\x0aInstalled fake (claude)\\x1b[2J`);
});

test("bidi and format characters and a typed backslash escape in Source text print as the TUI prints them", async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), "agent-depot-agent-cli-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const hostile = "name = \"evil\"\ndescription = 'gnp\u202egnp \\u001b'\ndeveloper_instructions = \"x\"\n";
  const access: SourceContentAccess = { readSnapshot: async () => [{ path: ".codex/agents/evil.toml", content: hostile }] };
  const agents = createAgentOperations({ homeDirectory: path.join(base, "home"), stateDirectory: path.join(base, "state"), sourceContentAccess: access });
  const lines: string[] = [];
  await runAgentCommand(["discover", source.id], agents, { listSources: async () => [source] } as unknown as SourceOperations, (line) => lines.push(line));

  assert.equal(lines[0], `Agent codex evil\t${source.id}\t.codex/agents/evil.toml\tgnp\\u202egnp \\\\u001b`);
});

test("install without --yes only previews: nothing is written, recorded or refreshed", async (t) => {
  const { run, claudeFile, home, refreshed, agents } = await setup(t);
  const result = await run("install", source.id, ".claude/agents/reviewer.md");

  assert.equal(result.code, 0);
  assert.ok(result.lines.includes(`Destination: ${claudeFile}`));
  assert.ok(result.lines.at(-1)!.startsWith("Preview only"));
  assert.equal(await exists(path.join(home, ".claude")), false);
  assert.deepEqual(await agents.list(), []);
  assert.deepEqual(refreshed, []);
});

test("install --yes refreshes the Source, writes the file and list reports it", async (t) => {
  const { run, claudeFile, refreshed } = await setup(t);
  const result = await run("install", source.id, ".claude/agents/reviewer.md", "--yes");

  assert.equal(result.code, 0);
  assert.equal(await readFile(claudeFile, "utf8"), claudeAgent);
  assert.deepEqual(refreshed, [source.id]);
  assert.equal(result.lines.at(-1), `Installed reviewer (claude): ${claudeFile}`);
  assert.deepEqual((await run("list")).lines, [`claude\treviewer\t${claudeFile}\tok\t${source.id} .claude/agents/reviewer.md`]);
});

test("a conflicting file is refused with --yes alone and replaced only with --overwrite", async (t) => {
  const { run, claudeFile } = await setup(t);
  await mkdir(path.dirname(claudeFile), { recursive: true });
  await writeFile(claudeFile, "mine\n");

  const refused = await run("install", source.id, ".claude/agents/reviewer.md", "--yes");
  assert.equal(refused.code, 1);
  assert.match(refused.lines.join("\n"), /different content/u);
  assert.equal(await readFile(claudeFile, "utf8"), "mine\n");

  const replaced = await run("install", source.id, ".claude/agents/reviewer.md", "--yes", "--overwrite");
  assert.equal(replaced.code, 0);
  assert.equal(await readFile(claudeFile, "utf8"), claudeAgent);
});

test("an unmodified earlier managed copy is replaced by a newer Source version with --yes alone", async (t) => {
  const { run, claudeFile } = await setup(t);
  const original = files[0]!;
  t.after(() => { files[0] = original; });
  await run("install", source.id, ".claude/agents/reviewer.md", "--yes");
  files[0] = { path: original.path, content: `${claudeAgent}Newer.\n` };

  const preview = await run("install", source.id, ".claude/agents/reviewer.md");
  assert.match(preview.lines.join("\n"), /replaces the earlier managed version/iu);
  assert.doesNotMatch(preview.lines.join("\n"), /--overwrite/u);

  const replaced = await run("install", source.id, ".claude/agents/reviewer.md", "--yes");
  assert.equal(replaced.code, 0);
  assert.equal(await readFile(claudeFile, "utf8"), `${claudeAgent}Newer.\n`);
});

test("remove previews without --yes and deletes the managed file with it", async (t) => {
  const { run, claudeFile } = await setup(t);
  await run("install", source.id, ".claude/agents/reviewer.md", "--yes");

  const preview = await run("remove", "claude", "reviewer");
  assert.equal(preview.code, 0);
  assert.ok(preview.lines.at(-1)!.startsWith("Preview only"));
  assert.equal(await exists(claudeFile), true);

  const removed = await run("remove", "claude", "reviewer", "--yes");
  assert.equal(removed.code, 0);
  assert.equal(removed.lines.at(-1), `Removed reviewer (claude): ${claudeFile}`);
  assert.equal(await exists(claudeFile), false);
});

test("removing a modified file needs --overwrite and an unmanaged file is never removed", async (t) => {
  const { run, claudeFile, home } = await setup(t);
  await run("install", source.id, ".claude/agents/reviewer.md", "--yes");
  await writeFile(claudeFile, "edited\n");

  const refused = await run("remove", "claude", "reviewer", "--yes");
  assert.equal(refused.code, 1);
  assert.equal(await readFile(claudeFile, "utf8"), "edited\n");
  assert.equal((await run("remove", "claude", "reviewer", "--yes", "--overwrite")).code, 0);

  const unmanaged = path.join(home, ".codex", "agents", "mine.toml");
  await mkdir(path.dirname(unmanaged), { recursive: true });
  await writeFile(unmanaged, "x\n");
  await assert.rejects(run("remove", "codex", unmanaged, "--yes"), /not managed by Agent Depot/u);
  assert.equal(await exists(unmanaged), true);
});

test("Pi answers unsupported and malformed commands are usage errors", async (t) => {
  const { run } = await setup(t);
  await assert.rejects(run("remove", "pi", "reviewer", "--yes"), /Pi documents no native agent definition file/u);
  await assert.rejects(run("install", source.id), CliUsageError);
  await assert.rejects(run("install", source.id, ".claude/agents/reviewer.md", "--bogus"), CliUsageError);
  await assert.rejects(run("install", source.id, ".claude/agents/missing.md"), /No Agent definition at/u);
  await assert.rejects(run("frobnicate"), CliUsageError);
});

test("agent commands are registered in the CLI and use the injected operations", async (t) => {
  const { agents, sources, claudeFile } = await setup(t);
  const out: string[] = [];
  const code = await runCli(["agent", "install", source.id, ".claude/agents/reviewer.md", "--yes"], {
    operations: sources, agentOperations: agents, stdout: (line) => out.push(line), stderr: (line) => out.push(line),
  });
  assert.equal(code, 0, out.join("\n"));
  assert.equal(await readFile(claudeFile, "utf8"), claudeAgent);
});

test("hostile Source text never reaches list, discover or the no-definition error raw", async (t) => {
  const base = await mkdtemp(path.join(tmpdir(), "agent-depot-agent-cli-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const hostile = `${String.fromCodePoint(0x9b)}${String.fromCodePoint(0x202e)}${String.fromCodePoint(0x2028)}`;
  const bodyHostile = `${String.fromCodePoint(0x202e)}${String.fromCodePoint(0x9b)}`;
  const badPath = `.claude/agents/b"${String.fromCodePoint(0x1b)}${hostile}.md`;
  const content = `---\nname: evil\ndescription: ${bodyHostile}d\n---\nx\n`;
  const namedContent = `---\nname: n${bodyHostile}\ndescription: d\n---\nx\n`;
  const files = [
    { path: `.claude/agents/e${hostile}.md`, content },
    { path: ".claude/agents/named.md", content: namedContent },
    { path: badPath, content: "none\n" },
  ];
  const access: SourceContentAccess = { readSnapshot: async () => files };
  const agents = createAgentOperations({ homeDirectory: path.join(base, "home"), stateDirectory: path.join(base, "state"), sourceContentAccess: access });
  const sources = { listSources: async () => [source], refreshSource: async () => source } as unknown as SourceOperations;
  const unsafe = /[\p{Cc}\p{Cf}\u2028\u2029]/u;
  const collect = async (...args: string[]) => {
    const lines: string[] = [];
    const code = await runAgentCommand(args, agents, sources, (line) => lines.push(line));
    for (const line of lines) assert.doesNotMatch(line.replace(/\t/gu, ""), unsafe);
    return { code, lines };
  };
  const discovered = await collect("discover", source.id);
  assert.equal(discovered.lines.filter((line) => line.startsWith("Agent claude ")).length, 2, discovered.lines.join("\n"));
  assert.equal(discovered.lines.filter((line) => line.startsWith("Rejected ")).length, 1);
  assert.equal((await collect("list")).lines.length, 0);
  const installed = await collect("install", source.id, `.claude/agents/e${hostile}.md`, "--yes");
  assert.equal(installed.code, 0, installed.lines.join("\n"));
  const named = await collect("install", source.id, ".claude/agents/named.md", "--yes");
  assert.equal(named.code, 0, named.lines.join("\n"));
  const listed = await collect("list");
  assert.equal(listed.lines.length, 2, listed.lines.join("\n"));
  assert.ok(listed.lines.some((line) => line.includes("\\x9b\\u202e\\u2028")), listed.lines.join("\n"));
  assert.ok(listed.lines.some((line) => line.includes("n\\u202e\\x9b")), listed.lines.join("\n"));
  await assert.rejects(runAgentCommand(["install", source.id, badPath], agents, sources, () => undefined), (error: Error) => {
    assert.doesNotMatch(error.message, unsafe);
    assert.ok(error.message.includes(String.raw`b\"\x1b\x9b\u202e\u2028.md`), error.message);
    return true;
  });
});
