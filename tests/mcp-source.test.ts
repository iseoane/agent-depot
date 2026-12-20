import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import "./isolated-env.js";

import { GitSourceAccessAdapter, sourceIdForUrl } from "../src/git-source.js";
import { discoverMcpServers } from "../src/mcp-discovery.js";
import { createMcpOperations } from "../src/mcp-flow.js";
import { discoverBundlesInSnapshot } from "../src/package-bundles.js";
import { runProcess } from "../src/process-runner.js";
import { discoverSkillsFromSources, NodeSourceContentAccess } from "../src/skill-discovery.js";
import { isolateUserState } from "./state-home.js";

async function git(args: readonly string[]): Promise<void> {
  const result = await runProcess("git", args);
  assert.equal(result.code, 0, result.stderr);
}

test("a Git Source's root .mcp.json reaches MCP discovery and is ignored by Skill and Package discovery", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "ad-mcp-source-"));
  const state = isolateUserState(home);
  try {
    const root = path.join(home, "source");
    await mkdir(path.join(root, "skills", "demo"), { recursive: true });
    await writeFile(path.join(root, "skills", "demo", "SKILL.md"), "---\nname: demo\ndescription: demo fixture Skill\n---\n");
    await writeFile(path.join(root, ".mcp.json"), JSON.stringify({ mcpServers: { files: { type: "stdio", command: "npx", args: ["-y", "@example/server"] } } }));
    await writeFile(path.join(root, "nested.mcp.json"), "{}");
    await mkdir(path.join(root, "sub"), { recursive: true });
    await writeFile(path.join(root, "sub", ".mcp.json"), JSON.stringify({ mcpServers: { deep: { type: "http", url: "https://mcp.example.com" } } }));
    await git(["init", "--initial-branch=main", root]);
    await git(["-C", root, "add", "."]);
    await git(["-C", root, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-m", "fixture"]);

    const cachePath = path.join(home, "cache");
    const url = "https://github.com/example/mcp-source.git";
    const adapter = new GitSourceAccessAdapter({
      cachePath,
      runner: { async run(_command, args) { await git(args.map(argument => argument === url ? root : argument)); } },
    });
    const source = { id: sourceIdForUrl(url), kind: "git" as const, url };
    await adapter.refresh(source);
    const access = new NodeSourceContentAccess({ gitCachePath: cachePath });

    const snapshot = await access.readSnapshot(source);
    const paths = snapshot.map(file => file.path);
    assert.ok(!paths.includes("sub/.mcp.json"), paths.join(","));
    assert.ok(!paths.includes("nested.mcp.json"), paths.join(","));
    const found = discoverMcpServers(snapshot);
    assert.deepEqual(found.rejected, []);
    assert.deepEqual(found.servers.map(server => [server.name, server.target]), [["files", "npx -y @example/server"]]);

    const skills = await discoverSkillsFromSources([source], access);
    assert.deepEqual(skills.map(skill => skill.path), ["skills/demo"]);
    assert.deepEqual(discoverBundlesInSnapshot(await access.readSnapshot(source)), []);
  } finally {
    state.restore();
    await rm(home, { recursive: true, force: true });
  }
});

test("a directory-scoped Git Source reads <dir>/.mcp.json as its root .mcp.json and ignores the repository root one", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "ad-mcp-scope-"));
  const state = isolateUserState(home);
  try {
    const root = path.join(home, "source");
    await mkdir(path.join(root, "tools", "deep"), { recursive: true });
    const declaration = (command: string) => JSON.stringify({ mcpServers: { [command]: { type: "stdio", command } } });
    await writeFile(path.join(root, ".mcp.json"), declaration("outside"));
    await writeFile(path.join(root, "tools", ".mcp.json"), declaration("inside"));
    await writeFile(path.join(root, "tools", "deep", ".mcp.json"), declaration("deeper"));
    await git(["init", "--initial-branch=main", root]);
    await git(["-C", root, "add", "."]);
    await git(["-C", root, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-m", "fixture"]);

    const cachePath = path.join(home, "cache");
    const url = "https://github.com/example/mcp-scoped/tree/main/tools";
    const adapter = new GitSourceAccessAdapter({
      cachePath,
      runner: { async run(_command, args) { await git(args.map(argument => argument.startsWith("https://github.com/example/mcp-scoped") ? root : argument)); } },
    });
    const source = { id: sourceIdForUrl(url), kind: "git" as const, url };
    await adapter.refresh(source);
    const access = new NodeSourceContentAccess({ gitCachePath: cachePath });
    const mcp = createMcpOperations({ sourceContentAccess: access, sourceOperations: { selectSources: async () => [source] } as never });

    const found = await mcp.discover(source.id);
    assert.deepEqual(found.servers.map(server => server.name), ["inside"]);
  } finally {
    state.restore();
    await rm(home, { recursive: true, force: true });
  }
});
