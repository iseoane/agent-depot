import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";

import "./isolated-env.js";

import { discoverAgentsFromSources, type AgentCandidate, type AgentHost } from "../src/agent-discovery.js";
import { createAgentOperations, describeAgentInstallPlan, type AgentOperations } from "../src/agent-flow.js";
import type { SourceContentAccess } from "../src/skill-discovery.js";
import type { Source } from "../src/sources.js";
import { skipWithoutFileSymlinks } from "./link-helpers.js";

const source: Source = { id: "git:1234567890abcdef12345678", kind: "git", url: "https://github.com/example/agents.git" };

const DEFINITIONS: Readonly<Record<AgentHost, { readonly sourcePath: string; readonly content: string; readonly root: readonly string[]; readonly relative: string }>> = {
  claude: {
    sourcePath: ".claude/agents/team/reviewer.md",
    content: "---\nname: reviewer\ndescription: Reviews code\n---\nYou review code.\r\né\n",
    root: [".claude", "agents"],
    relative: "team/reviewer.md",
  },
  codex: {
    sourcePath: ".codex/agents/planner.toml",
    content: 'name = "planner"\ndescription = "Plans work"\ndeveloper_instructions = """\nPlan carefully.\n"""\n',
    root: [".codex", "agents"],
    relative: "planner.toml",
  },
  opencode: {
    sourcePath: ".opencode/agents/team/security.md",
    content: "---\ndescription: Audits security\nmode: subagent\n---\nAudit.\n",
    root: [".config", "opencode", "agents"],
    relative: "team/security.md",
  },
};
const HOSTS = Object.keys(DEFINITIONS) as AgentHost[];

interface Sandbox {
  readonly base: string;
  readonly home: string;
  readonly state: string;
  readonly outside: string;
  readonly agents: AgentOperations;
  hostRoot(host: AgentHost): string;
  candidate(host: AgentHost, content?: string): Promise<AgentCandidate>;
}

async function sandbox(t: TestContext, files?: readonly { path: string; content: string }[]): Promise<Sandbox> {
  const base = await mkdtemp(path.join(tmpdir(), "agent-depot-agent-flow-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const home = path.join(base, "home");
  const state = path.join(base, "state");
  const outside = path.join(base, "outside");
  await mkdir(home);
  await mkdir(outside);
  const snapshot = files ?? HOSTS.map((host) => ({ path: DEFINITIONS[host].sourcePath, content: DEFINITIONS[host].content }));
  const access: SourceContentAccess = { readSnapshot: async () => snapshot };
  const agents = createAgentOperations({ homeDirectory: home, stateDirectory: state, sourceContentAccess: access });
  return {
    base, home, state, outside, agents,
    hostRoot: (host) => path.join(home, ...DEFINITIONS[host].root),
    candidate: async (host) => {
      const found = (await discoverAgentsFromSources([source], access)).candidates.find((entry) => entry.host === host);
      assert.ok(found, `fixture candidate for ${host}`);
      return found;
    },
  };
}

async function tree(directory: string, prefix = ""): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  const lines: string[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    lines.push(`${prefix}${entry.name}${entry.isDirectory() ? "/" : ""}`);
    if (entry.isDirectory()) lines.push(...await tree(path.join(directory, entry.name), `${prefix}${entry.name}/`));
  }
  return lines;
}

const sha256 = (content: string) => createHash("sha256").update(content, "utf8").digest("hex");

for (const host of HOSTS) {
  const definition = DEFINITIONS[host];

  test(`${host}: install writes the Source bytes below the Host directory and nothing else`, async (t) => {
    const box = await sandbox(t);
    const plan = await box.agents.planInstall(source, await box.candidate(host));
    assert.equal(plan.outcome, "create");
    assert.equal(plan.destination, path.join(box.hostRoot(host), ...definition.relative.split("/")));
    assert.deepEqual(await tree(box.home), [], "planning is a preview and writes nothing");

    assert.deepEqual(await box.agents.install(plan, { overwrite: false }), { status: "installed" });

    assert.equal(await readFile(plan.destination, "utf8"), definition.content);
    assert.deepEqual(
      (await tree(box.home)).filter((line) => !line.endsWith("/")),
      [[...definition.root, definition.relative].join("/")],
      "the only file written below home is the definition, in this Host's directory",
    );
    assert.deepEqual(await tree(box.outside), []);
    const listed = await box.agents.list();
    assert.deepEqual(listed.map(({ host: h, destination, digest, status, sourceId, sourcePath }) => ({ h, destination, digest, status, sourceId, sourcePath })), [
      { h: host, destination: plan.destination, digest: sha256(definition.content), status: "ok", sourceId: source.id, sourcePath: definition.sourcePath },
    ]);
  });

  test(`${host}: a same-name file with different content is refused unless overwrite is confirmed`, async (t) => {
    const box = await sandbox(t);
    const candidate = await box.candidate(host);
    const destination = path.join(box.hostRoot(host), ...definition.relative.split("/"));
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, "my own agent\n");

    const plan = await box.agents.planInstall(source, candidate);
    assert.equal(plan.outcome, "conflict");
    const refused = await box.agents.install(plan, { overwrite: false });
    assert.equal(refused.status, "refused");
    assert.equal(await readFile(destination, "utf8"), "my own agent\n");
    assert.deepEqual(await box.agents.list(), []);

    assert.deepEqual(await box.agents.install(plan, { overwrite: true }), { status: "installed" });
    assert.equal(await readFile(destination, "utf8"), definition.content);
    assert.equal((await box.agents.list()).length, 1);
  });

  test(`${host}: an unmodified earlier managed copy is replaced by a newer Source version without overwrite, a modified one is not`, async (t) => {
    const files = [{ path: definition.sourcePath, content: definition.content }];
    const box = await sandbox(t, files);
    const destination = path.join(box.hostRoot(host), ...definition.relative.split("/"));
    await box.agents.install(await box.agents.planInstall(source, await box.candidate(host)), { overwrite: false });

    files[0] = { path: definition.sourcePath, content: `${definition.content}\n` };
    const plan = await box.agents.planInstall(source, await box.candidate(host));
    assert.equal(plan.outcome, "update");
    assert.match(describeAgentInstallPlan(plan).join("\n"), /replaces the earlier managed version/iu);
    assert.deepEqual(await box.agents.install(plan, { overwrite: false }), { status: "installed" });
    assert.equal(await readFile(destination, "utf8"), `${definition.content}\n`);
    assert.equal((await box.agents.list())[0]!.status, "ok");

    await writeFile(destination, "edited by me\n");
    files[0] = { path: definition.sourcePath, content: `${definition.content}\n\n` };
    const conflict = await box.agents.planInstall(source, await box.candidate(host));
    assert.equal(conflict.outcome, "conflict");
    assert.equal((await box.agents.install(conflict, { overwrite: false })).status, "refused");
    assert.equal(await readFile(destination, "utf8"), "edited by me\n");
  });

  test(`${host}: an unmodified copy managed for another Source is a conflict that names that Source`, async (t) => {
    const files = [{ path: definition.sourcePath, content: definition.content }];
    const box = await sandbox(t, files);
    const destination = path.join(box.hostRoot(host), ...definition.relative.split("/"));
    await box.agents.install(await box.agents.planInstall(source, await box.candidate(host)), { overwrite: false });

    const otherSource: Source = { id: "git:abcdef123456789012345678", kind: "git", url: "https://github.com/example/other.git" };
    files[0] = { path: definition.sourcePath, content: `${definition.content}\n` };
    const plan = await box.agents.planInstall(otherSource, await box.candidate(host));
    assert.equal(plan.outcome, "conflict");
    assert.match(describeAgentInstallPlan(plan).join("\n"), new RegExp(`installed from Source ${source.id}`, "u"));
    assert.equal((await box.agents.install(plan, { overwrite: false })).status, "refused");
    assert.equal(await readFile(destination, "utf8"), definition.content);
  });

  test(`${host}: identical existing content is adopted as managed without a write`, async (t) => {
    const box = await sandbox(t);
    const destination = path.join(box.hostRoot(host), ...definition.relative.split("/"));
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, definition.content);

    const plan = await box.agents.planInstall(source, await box.candidate(host));
    assert.equal(plan.outcome, "adopt");
    assert.deepEqual(await box.agents.install(plan, { overwrite: false }), { status: "adopted" });
    assert.equal((await box.agents.list()).length, 1);

    const removal = await box.agents.planRemoval(host, destination);
    assert.deepEqual(await box.agents.remove(removal, { overwrite: false }), { status: "removed" });
    await assert.rejects(lstat(destination), { code: "ENOENT" });
  });

  test(`${host}: removal deletes the managed file and the directories the install created, never the Host directory`, async (t) => {
    const box = await sandbox(t);
    const plan = await box.agents.planInstall(source, await box.candidate(host));
    await box.agents.install(plan, { overwrite: false });

    const installed = await box.agents.list();
    const removal = await box.agents.planRemoval(host, installed[0]!.name);
    assert.equal(removal.outcome, "remove");
    assert.deepEqual(await box.agents.remove(removal, { overwrite: false }), { status: "removed" });

    assert.deepEqual(await box.agents.list(), []);
    await assert.rejects(lstat(plan.destination), { code: "ENOENT" });
    if (definition.relative.includes("/")) {
      await assert.rejects(lstat(path.dirname(plan.destination)), { code: "ENOENT" });
    }
    assert.ok((await lstat(box.hostRoot(host))).isDirectory(), "the Host agents directory is kept");
  });

  test(`${host}: a modified managed file is refused for removal unless overwrite is confirmed`, async (t) => {
    const box = await sandbox(t);
    const plan = await box.agents.planInstall(source, await box.candidate(host));
    await box.agents.install(plan, { overwrite: false });
    await writeFile(plan.destination, "edited by the user\n");

    const removal = await box.agents.planRemoval(host, plan.destination);
    assert.equal(removal.outcome, "modified");
    assert.equal((await box.agents.remove(removal, { overwrite: false })).status, "refused");
    assert.equal(await readFile(plan.destination, "utf8"), "edited by the user\n");
    assert.deepEqual((await box.agents.list()).map((entry) => entry.status), ["modified"]);

    assert.deepEqual(await box.agents.remove(removal, { overwrite: true }), { status: "removed" });
    await assert.rejects(lstat(plan.destination), { code: "ENOENT" });
  });

  test(`${host}: a file that is not recorded as managed is never removed`, async (t) => {
    const box = await sandbox(t);
    const destination = path.join(box.hostRoot(host), ...definition.relative.split("/"));
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(destination, definition.content);

    await assert.rejects(box.agents.planRemoval(host, destination), /not managed by Agent Depot/u);
    assert.equal(await readFile(destination, "utf8"), definition.content);
  });

  test(`${host}: a destination that is a symbolic link is refused and its target is untouched`, async (t) => {
    if (await skipWithoutFileSymlinks(t)) return;
    const box = await sandbox(t);
    const destination = path.join(box.hostRoot(host), ...definition.relative.split("/"));
    await mkdir(path.dirname(destination), { recursive: true });
    const target = path.join(box.outside, "victim.txt");
    await writeFile(target, "victim\n");
    await symlink(target, destination);

    await assert.rejects(box.agents.planInstall(source, await box.candidate(host)), /symbolic link|not a regular file/u);
    assert.equal(await readFile(target, "utf8"), "victim\n");
  });
}

for (const host of ["claude", "opencode"] as const) {
  test(`${host}: a symbolic-linked ancestor below the Host directory is refused and nothing is written through it`, async (t) => {
    if (await skipWithoutFileSymlinks(t)) return;
    const box = await sandbox(t);
    await mkdir(box.hostRoot(host), { recursive: true });
    await symlink(box.outside, path.join(box.hostRoot(host), "team"), process.platform === "win32" ? "junction" : "dir");

    await assert.rejects(box.agents.planInstall(source, await box.candidate(host)), /symbolic link|link/u);
    assert.deepEqual(await tree(box.outside), []);
  });
}

test("a Source path that climbs out of the Host directory is refused before any write", async (t) => {
  const box = await sandbox(t);
  const candidate = await box.candidate("claude");
  const escaping: AgentCandidate = { ...candidate, path: ".claude/agents/../../../outside/evil.md" };

  await assert.rejects(box.agents.planInstall(source, escaping), /outside|invalid|not inside/iu);
  assert.deepEqual(await tree(box.base), ["home/", "outside/"]);
});

test("Pi is unsupported: a Pi candidate is refused and nothing is written", async (t) => {
  const box = await sandbox(t);
  const candidate = await box.candidate("claude");
  await assert.rejects(box.agents.planInstall(source, { ...candidate, host: "pi" as AgentHost }), /Pi documents no native agent definition file/u);
  await assert.rejects(box.agents.planRemoval("pi" as AgentHost, "reviewer"), /Pi documents no native agent definition file/u);
  assert.deepEqual(await tree(box.home), []);
});

test("an install is refused when the Source content no longer matches the discovered digest", async (t) => {
  const box = await sandbox(t);
  const candidate = await box.candidate("claude");
  await assert.rejects(box.agents.planInstall(source, { ...candidate, digest: sha256("something else") }), /changed since discovery/u);
  assert.deepEqual(await tree(box.home), []);
});

test("an install is refused when the destination changed after the preview", async (t) => {
  const box = await sandbox(t);
  const plan = await box.agents.planInstall(source, await box.candidate("codex"));
  await mkdir(box.hostRoot("codex"), { recursive: true });
  await writeFile(plan.destination, "appeared after the preview\n");

  await assert.rejects(box.agents.install(plan, { overwrite: true }), /changed since the preview/u);
  assert.equal(await readFile(plan.destination, "utf8"), "appeared after the preview\n");
});

test("a state record that points outside the Host directory never deletes that file", async (t) => {
  const box = await sandbox(t);
  const victim = path.join(box.outside, "victim.md");
  await writeFile(victim, "victim\n");
  await mkdir(box.state, { recursive: true });
  await writeFile(path.join(box.state, "agents.json"), JSON.stringify({
    version: 1,
    agents: [{
      sourceId: source.id, sourcePath: DEFINITIONS.claude.sourcePath, host: "claude", name: "victim",
      destination: victim, digest: sha256("victim\n"), createdDirectories: [],
    }],
  }));

  await assert.rejects(box.agents.planRemoval("claude", "victim"), /outside|not inside/iu);
  assert.equal(await readFile(victim, "utf8"), "victim\n");
});

test("removal of an ambiguous name asks for the destination instead of guessing", async (t) => {
  const box = await sandbox(t, [
    { path: ".claude/agents/a/reviewer.md", content: DEFINITIONS.claude.content },
    { path: ".claude/agents/b/reviewer.md", content: DEFINITIONS.claude.content },
  ]);
  const found = (await discoverAgentsFromSources([source], { readSnapshot: async () => [
    { path: ".claude/agents/a/reviewer.md", content: DEFINITIONS.claude.content },
    { path: ".claude/agents/b/reviewer.md", content: DEFINITIONS.claude.content },
  ] })).candidates;
  for (const candidate of found) {
    await box.agents.install(await box.agents.planInstall(source, candidate), { overwrite: false });
  }

  await assert.rejects(box.agents.planRemoval("claude", "reviewer"), /more than one/u);
});
