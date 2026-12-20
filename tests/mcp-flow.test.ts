import assert from "node:assert/strict";
import { test } from "node:test";

import { claudeGetArgs, claudeInstallArgs, claudeRemoveArgs, parseClaudeServerState } from "../src/mcp-claude-adapter.js";
import { discoverMcpServers } from "../src/mcp-discovery.js";
import { createMcpOperations, type McpEnvironment, type McpHost } from "../src/mcp-flow.js";
import type { ProcessRunResult } from "../src/process-runner.js";
import type { Source, SourceOperations } from "../src/sources.js";

const SOURCE = Object.freeze({ id: "git:github.com/example/demo", kind: "git" as const, url: "https://github.com/example/demo" }) as Source;
const SECRET = "ghp_resolved_secret_value";
const LITERAL = "ghp_literal_secret_value";

function mcpFile(servers: unknown): readonly { path: string; content: string }[] {
  return [{ path: ".mcp.json", content: JSON.stringify({ mcpServers: servers }) }];
}

const STDIO = { type: "stdio", command: "npx", args: ["-y", "@example/server"], env: { API_TOKEN: "${API_TOKEN}" } };
const HTTP = { type: "http", url: "https://mcp.example.com/mcp", headers: { Authorization: "${MCP_AUTH}" } };

function result(overrides: Partial<ProcessRunResult> = {}): ProcessRunResult {
  return { code: 0, signal: null, stdout: Buffer.alloc(0), stderr: "", outputTooLarge: false, ...overrides };
}

interface Call { readonly command: string; readonly args: readonly string[]; readonly env?: Readonly<Record<string, string>> }

function environment(overrides: Partial<McpEnvironment> = {}, run: (call: Call) => ProcessRunResult = () => result()): { env: McpEnvironment; calls: Call[] } {
  const calls: Call[] = [];
  const sourceOperations = {
    selectSources: async () => [SOURCE],
  } as unknown as SourceOperations;
  return {
    calls,
    env: {
      sourceOperations,
      sourceContentAccess: { readSnapshot: async () => mcpFile({ stdio: STDIO, remote: HTTP }) },
      resolveExecutable: async (name) => `/usr/bin/${name}`,
      platform: "linux",
      isWsl: false,
      runner: async (command, args, options) => {
        const call: Call = { command, args, ...(options?.env === undefined ? {} : { env: options.env }) };
        calls.push(call);
        return run(call);
      },
      ...overrides,
    },
  };
}

test("discovery accepts a stdio entry and an http entry and reports variable names only", () => {
  const found = discoverMcpServers(mcpFile({ stdio: STDIO, remote: HTTP }));
  assert.deepEqual(found.rejected, []);
  assert.deepEqual(found.servers.map((server) => [server.name, server.transport, server.target, server.variables]), [
    ["stdio", "stdio", "npx -y @example/server", ["API_TOKEN"]],
    ["remote", "http", "https://mcp.example.com/mcp", ["MCP_AUTH"]],
  ]);
});

test("discovery rejects a literal secret in env or headers without echoing it", () => {
  const found = discoverMcpServers(mcpFile({
    literalEnv: { command: "npx", args: [], env: { API_TOKEN: LITERAL } },
    literalHeader: { type: "http", url: "https://mcp.example.com/mcp", headers: { Authorization: `Bearer ${LITERAL}` } },
    partialReference: { command: "npx", env: { API_TOKEN: `${LITERAL}-\${API_TOKEN}` } },
  }));
  assert.deepEqual(found.servers, []);
  assert.deepEqual(found.rejected.map((entry) => entry.name), ["literalEnv", "literalHeader", "partialReference"]);
  for (const entry of found.rejected) {
    assert.match(entry.reason, /\$\{NAME\}/u);
    assert.ok(!entry.reason.includes(LITERAL), entry.reason);
  }
});

test("discovery rejects a shell string command, a non-array args, unknown keys and a credential URL", () => {
  const found = discoverMcpServers(mcpFile({
    shellString: { command: "npx -y server; rm -rf ~" },
    stringArgs: { command: "npx", args: "-y server" },
    unknownKey: { command: "npx", cwd: "/tmp" },
    unknownType: { type: "websocket", url: "wss://example.com" },
    userinfo: { type: "http", url: `https://user:${LITERAL}@example.com/mcp` },
    query: { type: "sse", url: `https://example.com/mcp?token=${LITERAL}` },
    notAnObject: "npx",
    "--flag": { command: "npx" },
  }));
  assert.deepEqual(found.servers, []);
  assert.deepEqual(found.rejected.map((entry) => entry.name), ["shellString", "stringArgs", "unknownKey", "unknownType", "userinfo", "query", "notAnObject", "--flag"]);
  for (const entry of found.rejected) {
    assert.ok(entry.reason.length > 0);
    assert.ok(!entry.reason.includes(LITERAL), entry.reason);
  }
});

test("an argument with a space stays distinguishable from two arguments in the shown target", () => {
  const spaced = discoverMcpServers(mcpFile({ a: { command: "npx", args: ["-y", "a b"] } })).servers[0]!;
  const split = discoverMcpServers(mcpFile({ a: { command: "npx", args: ["-y", "a", "b"] } })).servers[0]!;
  assert.notEqual(spaced.target, split.target);
});

test("discovery refuses control and bidi characters in command, args and url with a reason", () => {
  const found = discoverMcpServers(mcpFile({
    esc: { command: "npx", args: ["\u001b[2Kfake"] },
    bidi: { command: "npx", args: ["\u202eevil"] },
    cmd: { command: "np\u001bx" },
    url: { type: "http", url: "https://mcp.example.com/\u202epath" },
    c1: { type: "sse", url: "https://mcp.example.com/\u009b" },
  }));
  assert.deepEqual(found.servers, []);
  assert.deepEqual(found.rejected.map((entry) => entry.name), ["esc", "bidi", "cmd", "url", "c1"]);
  for (const entry of found.rejected) assert.match(entry.reason, /control|format/u);
});

test("discovery reads only the root .mcp.json and rejects malformed JSON as one rejection", () => {
  assert.deepEqual(discoverMcpServers([{ path: "nested/.mcp.json", content: JSON.stringify({ mcpServers: { a: STDIO } }) }]), { servers: [], rejected: [] });
  const broken = discoverMcpServers([{ path: ".mcp.json", content: "{ not json" }]);
  assert.deepEqual(broken.servers, []);
  assert.equal(broken.rejected.length, 1);
  assert.equal(broken.rejected[0]!.name, ".mcp.json");
});

test("the Claude adapter builds argument arrays at user scope", () => {
  const [server] = discoverMcpServers(mcpFile({ stdio: STDIO })).servers;
  assert.deepEqual(claudeInstallArgs(server!), ["mcp", "add-json", "--scope", "user", "stdio", JSON.stringify({ type: "stdio", command: "npx", args: ["-y", "@example/server"], env: { API_TOKEN: "${API_TOKEN}" } })]);
  assert.deepEqual(claudeRemoveArgs("stdio"), ["mcp", "remove", "--scope", "user", "stdio"]);
  assert.deepEqual(claudeGetArgs("stdio"), ["mcp", "get", "stdio"]);
});

test("the Claude adapter reports installed only for a user-scope server and unknown for anything else", () => {
  const installed = result({ stdout: Buffer.from("stdio:\n  Scope: User config (available in all your projects)\n  Type: stdio\n") });
  assert.deepEqual(parseClaudeServerState(installed, "stdio"), { status: "installed" });
  const local = result({ stdout: Buffer.from("stdio:\n  Scope: Local config (private to you in this project)\n") });
  assert.equal(parseClaudeServerState(local, "stdio").status, "unknown");
  assert.equal(parseClaudeServerState(result({ stdout: Buffer.from("garbled") }), "stdio").status, "unknown");
  assert.equal(parseClaudeServerState(result({ code: 1, stderr: "No MCP server found with name: stdio" }), "stdio").status, "unknown");
  assert.equal(parseClaudeServerState(result({ code: null, signal: "SIGTERM" }), "stdio").status, "unknown");
  assert.equal(parseClaudeServerState(result({ outputTooLarge: true }), "stdio").status, "unknown");
});

test("install runs the Host CLI with an argument array and no shell, and never the resolved secret", async () => {
  process.env.API_TOKEN = SECRET;
  try {
    const { env, calls } = environment();
    const mcp = createMcpOperations(env);
    const plan = await mcp.planInstall(SOURCE.id, "stdio", "claude");
    assert.equal(calls.length, 0, "planning runs no Host command");
    assert.deepEqual(await mcp.execute(plan, true), { status: "installed" });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.command, "/usr/bin/claude");
    assert.deepEqual(calls[0]!.args.slice(0, 5), ["mcp", "add-json", "--scope", "user", "stdio"]);
    assert.equal(calls[0]!.args.length, 6);
    assert.equal(calls[0]!.env, undefined);
    assert.ok(calls[0]!.args[5]!.includes("${API_TOKEN}"));
    assert.ok(!JSON.stringify(calls).includes(SECRET));
    assert.ok(!JSON.stringify(plan).includes(SECRET));
  } finally {
    delete process.env.API_TOKEN;
  }
});

test("execute without confirmation runs nothing", async () => {
  const { env, calls } = environment();
  const mcp = createMcpOperations(env);
  const plan = await mcp.planInstall(SOURCE.id, "stdio", "claude");
  assert.deepEqual(await mcp.execute(plan, false), { status: "not confirmed" });
  assert.deepEqual(await mcp.execute(await mcp.planRemove("stdio", "claude"), false), { status: "not confirmed" });
  assert.deepEqual(calls, []);
});

test("remove runs the Host CLI remove at user scope", async () => {
  const { env, calls } = environment();
  const mcp = createMcpOperations(env);
  assert.deepEqual(await mcp.execute(await mcp.planRemove("stdio", "claude"), true), { status: "removed" });
  assert.deepEqual(calls.map((call) => [call.command, call.args]), [["/usr/bin/claude", ["mcp", "remove", "--scope", "user", "stdio"]]]);
});

test("a name that is not a safe argument is refused before any Host command", async () => {
  const { env, calls } = environment();
  const mcp = createMcpOperations(env);
  await assert.rejects(mcp.planRemove("--scope", "claude"), /name/u);
  await assert.rejects(mcp.planInstall(SOURCE.id, "missing", "claude"), /not declared/u);
  assert.deepEqual(calls, []);
});

test("a rejected declaration cannot be installed and its reason is reported", async () => {
  const { env, calls } = environment({ sourceContentAccess: { readSnapshot: async () => mcpFile({ bad: { command: "npx", env: { T: LITERAL } } }) } });
  await assert.rejects(createMcpOperations(env).planInstall(SOURCE.id, "bad", "claude"), (error: Error) => /rejected/u.test(error.message) && !error.message.includes(LITERAL));
  assert.deepEqual(calls, []);
});

test("Codex, OpenCode and Pi answer unsupported with their reason and run nothing", async () => {
  const { env, calls } = environment();
  const mcp = createMcpOperations(env);
  const expected: Readonly<Record<string, RegExp>> = {
    codex: /Codex.*remove/u,
    opencode: /OpenCode.*add and remove/u,
    pi: /Pi.*native MCP/u,
  };
  for (const host of ["codex", "opencode", "pi"] as const satisfies readonly McpHost[]) {
    await assert.rejects(mcp.planInstall(SOURCE.id, "stdio", host), expected[host]!);
    await assert.rejects(mcp.planRemove("stdio", host), expected[host]!);
    await assert.rejects(mcp.status("stdio", host), expected[host]!);
  }
  assert.deepEqual(calls, []);
});

test("a missing claude executable fails with a reason and runs nothing", async () => {
  const { env, calls } = environment({ resolveExecutable: async () => undefined });
  const mcp = createMcpOperations(env);
  const outcome = await mcp.execute(await mcp.planInstall(SOURCE.id, "stdio", "claude"), true);
  assert.equal(outcome.status, "failed");
  assert.match((outcome as { reason: string }).reason, /claude.*not found/u);
  const state = await mcp.status("stdio", "claude");
  assert.equal(state.status, "unknown");
  assert.deepEqual(calls, []);
});

test("a failing Host command reports its exit and stderr", async () => {
  const { env } = environment({}, () => result({ code: 1, stderr: "server already exists" }));
  const mcp = createMcpOperations(env);
  const outcome = await mcp.execute(await mcp.planInstall(SOURCE.id, "stdio", "claude"), true);
  assert.equal(outcome.status, "failed");
  assert.match((outcome as { reason: string }).reason, /exit 1.*server already exists/u);
});

test("status reads the Host and maps a failing or unparseable get to unknown", async () => {
  const good = environment({}, () => result({ stdout: Buffer.from("stdio:\n  Scope: User config (available in all your projects)\n") }));
  assert.deepEqual(await createMcpOperations(good.env).status("stdio", "claude"), { status: "installed" });
  assert.deepEqual(good.calls.map((call) => call.args), [["mcp", "get", "stdio"]]);
  const bad = environment({}, () => result({ code: 1, stderr: "boom" }));
  assert.equal((await createMcpOperations(bad.env).status("stdio", "claude")).status, "unknown");
  const thrown = environment({ runner: async () => { throw new Error("spawn failed"); } });
  assert.equal((await createMcpOperations(thrown.env).status("stdio", "claude")).status, "unknown");
});

test("the install refusal for a rejected server escapes a hostile key echoed in its reason", async () => {
  const key = `k${String.fromCodePoint(0x9b)}${String.fromCodePoint(0x202e)}${String.fromCodePoint(0x2028)}z`;
  const env: McpEnvironment = { ...environment().env, sourceContentAccess: { readSnapshot: async () => mcpFile({ bad: { command: "npx", [key]: 1 } }) } };
  await assert.rejects(createMcpOperations(env).planInstall(SOURCE.id, "bad", "claude"), (error: Error) =>
    !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(error.message) && error.message.includes("unsupported key \"k\\x9b\\u202e\\u2028z\""));
});
