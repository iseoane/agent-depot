import assert from "node:assert/strict";
import { test } from "node:test";

import { MCP_USAGE, runMcpCommand } from "../src/mcp-cli.js";
import { discoverMcpServers } from "../src/mcp-discovery.js";
import { commandLine } from "../src/preview-model.js";
import type { McpOperations, McpPlan } from "../src/mcp-flow.js";

const SECRET = "ghp_resolved_secret_value";
const FILE = [{ path: ".mcp.json", content: JSON.stringify({ mcpServers: {
  stdio: { command: "npx", args: ["-y", "@example/server"], env: { API_TOKEN: "${API_TOKEN}" } },
  bad: { command: "npx", env: { T: "literal" } },
} }) }];
function fixture(): { mcp: McpOperations; executed: boolean[]; lines: string[] } {
  const DISCOVERY = discoverMcpServers(FILE);
  const SERVER = DISCOVERY.servers[0]!;
  const executed: boolean[] = [];
  const plan: McpPlan = { action: "install", host: "claude", name: "stdio", sourceId: "src", server: SERVER };
  const mcp: McpOperations = {
    discover: async () => DISCOVERY,
    planInstall: async () => plan,
    planRemove: async (name) => ({ action: "remove", host: "claude", name }),
    execute: async (_plan, confirmed) => {
      executed.push(confirmed);
      return confirmed ? { status: plan.action === "install" ? "installed" : "removed" } : { status: "not confirmed" };
    },
    status: async () => ({ status: "unknown", reason: "claude mcp get failed" }),
  };
  return { mcp, executed, lines: [] };
}

test("mcp discover lists accepted servers with variable names and rejected ones with reasons", async () => {
  process.env.API_TOKEN = SECRET;
  try {
    const f = fixture();
    assert.equal(await runMcpCommand(["discover", "src"], f.mcp, (line) => f.lines.push(line)), 0);
    const text = f.lines.join("\n");
    assert.match(text, /MCP server stdio: stdio npx -y @example\/server; variables=API_TOKEN/u);
    assert.match(text, /Rejected MCP server bad: /u);
    assert.ok(!text.includes(SECRET));
    assert.ok(!text.includes("literal"));
  } finally {
    delete process.env.API_TOKEN;
  }
});

test("mcp install without --yes only previews with the executable risk line and variable names", async () => {
  const f = fixture();
  await assert.rejects(runMcpCommand(["install", "src", "stdio", "--host", "claude"], f.mcp, (line) => f.lines.push(line)), /not confirmed.*--yes/u);
  const text = f.lines.join("\n");
  assert.match(text, /MCP server install preview: stdio/u);
  assert.match(text, /Host: claude \(user scope\)/u);
  assert.match(text, /Command: npx -y @example\/server/u);
  assert.match(text, /Variables: API_TOKEN/u);
  assert.match(text, /Risk: executable/u);
  assert.deepEqual(f.executed, []);
});

test("mcp install --yes runs the flow and reports the result", async () => {
  const f = fixture();
  assert.equal(await runMcpCommand(["install", "src", "stdio", "--host", "claude", "--yes"], f.mcp, (line) => f.lines.push(line)), 0);
  assert.deepEqual(f.executed, [true]);
  assert.ok(f.lines.some((line) => /MCP server stdio: installed/u.test(line)));
});

test("mcp remove without --yes only previews", async () => {
  const f = fixture();
  await assert.rejects(runMcpCommand(["remove", "stdio", "--host", "claude"], f.mcp, (line) => f.lines.push(line)), /not confirmed.*--yes/u);
  assert.match(f.lines.join("\n"), /MCP server remove preview: stdio/u);
  assert.deepEqual(f.executed, []);
});

test("mcp status prints the Host state, including unknown with its reason", async () => {
  const f = fixture();
  assert.equal(await runMcpCommand(["status", "stdio", "--host", "claude"], f.mcp, (line) => f.lines.push(line)), 0);
  assert.deepEqual(f.lines, ["MCP server stdio on claude: unknown (claude mcp get failed)"]);
});

test("mcp requires --host and rejects unknown hosts, flags and missing arguments", async () => {
  const f = fixture();
  const usage = { name: "CliUsageError", message: MCP_USAGE };
  await assert.rejects(runMcpCommand(["install", "src", "stdio"], f.mcp, () => undefined), usage);
  await assert.rejects(runMcpCommand(["install", "src", "stdio", "--host", "nope"], f.mcp, () => undefined), usage);
  await assert.rejects(runMcpCommand(["status", "stdio", "--host", "claude", "--yes"], f.mcp, () => undefined), usage);
  await assert.rejects(runMcpCommand(["discover"], f.mcp, () => undefined), usage);
  await assert.rejects(runMcpCommand([], f.mcp, () => undefined), usage);
});

test("mcp discover escapes a rejected name that carries control or bidi characters", async () => {
  const hostile = discoverMcpServers([{ path: ".mcp.json", content: JSON.stringify({ mcpServers: { "bad\u001b[2K\u202ename": { command: "npx" } } }) }]);
  const f = fixture();
  const lines: string[] = [];
  await runMcpCommand(["discover", "src"], { ...f.mcp, discover: async () => hostile }, (line) => lines.push(line));
  assert.equal(lines.length, 1);
  assert.doesNotMatch(lines[0]!, /[\p{Cc}\p{Cf}]/u);
});

const hostileKey = (): string => `k${String.fromCodePoint(0x9b)}${String.fromCodePoint(0x202e)}${String.fromCodePoint(0x2028)}z`;
const RAW_UNSAFE = /[\p{Cc}\p{Cf}\u2028\u2029]/u;

test("mcp discover prints no raw control, bidi or line-separator character from a hostile env key or unknown key", async () => {
  const key = hostileKey();
  const hostile = discoverMcpServers([{ path: ".mcp.json", content: JSON.stringify({ mcpServers: {
    envKey: { command: "npx", env: { [key]: "literal" } },
    headerKey: { type: "http", url: "https://mcp.example.com/mcp", headers: { [key]: "literal" } },
    unknownKey: { command: "npx", [key]: 1 },
  } }) }]);
  const f = fixture();
  const lines: string[] = [];
  await runMcpCommand(["discover", "src"], { ...f.mcp, discover: async () => hostile }, (line) => lines.push(line));
  assert.equal(lines.length, 3);
  for (const line of lines) assert.doesNotMatch(line, RAW_UNSAFE);
  assert.match(lines[0]!, /env "k\\x9b\\u202e\\u2028z" must be exactly/u);
  assert.match(lines[2]!, /unsupported key "k\\x9b\\u202e\\u2028z"/u);
});

test("mcp discover prints a key with a quote or ESC once-escaped, not with doubled backslashes", async () => {
  const key = `a"b${String.fromCodePoint(0x1b)}c`;
  const hostile = discoverMcpServers([{ path: ".mcp.json", content: JSON.stringify({ mcpServers: {
    envKey: { command: "npx", env: { [key]: "literal" } },
    unknownKey: { command: "npx", [key]: 1 },
  } }) }]);
  const f = fixture();
  const lines: string[] = [];
  await runMcpCommand(["discover", "src"], { ...f.mcp, discover: async () => hostile }, (line) => lines.push(line));
  assert.equal(lines.length, 2);
  assert.ok(lines[0]!.includes(String.raw`env "a\"b\x1bc" must be`), lines[0]);
  assert.ok(lines[1]!.includes(String.raw`unsupported key "a\"b\x1bc"`), lines[1]);
});

test("mcp discover prints no raw unsafe character from a server name, target or variable list", async () => {
  const f = fixture();
  const server = { name: `n${hostileKey()}`, transport: "stdio" as const, target: commandLine([`t${hostileKey()}`]), variables: [`v${hostileKey()}`], config: { command: "x" } };
  const lines: string[] = [];
  await runMcpCommand(["discover", "src"], { ...f.mcp, discover: async () => ({ servers: [server], rejected: [] }) }, (line) => lines.push(line));
  assert.equal(lines.length, 1);
  assert.doesNotMatch(lines[0]!, RAW_UNSAFE);
});
