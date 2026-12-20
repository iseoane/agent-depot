import type { ProcessRunResult } from "./process-runner.js";
import type { McpServerDeclaration } from "./mcp-discovery.js";

export type McpInstalledState =
  | { readonly status: "installed" }
  | { readonly status: "unknown"; readonly reason: string };

const USER_SCOPE = ["--scope", "user"] as const;

/** Argument arrays for the Claude Code CLI; Agent Depot never edits `~/.claude.json`. */
export function claudeInstallArgs(server: McpServerDeclaration): readonly string[] {
  return ["mcp", "add-json", ...USER_SCOPE, server.name, JSON.stringify(server.config)];
}

export function claudeRemoveArgs(name: string): readonly string[] {
  return ["mcp", "remove", ...USER_SCOPE, name];
}

export function claudeGetArgs(name: string): readonly string[] {
  return ["mcp", "get", name];
}

/**
 * `claude mcp get` prints text without a documented schema, so only a clean
 * exit that names the server at user scope counts as installed; every other
 * outcome is `unknown` (a same-name local or project server must not read as ours).
 */
export function parseClaudeServerState(result: ProcessRunResult, name: string): McpInstalledState {
  if (result.outputTooLarge) {
    return { status: "unknown", reason: "claude mcp get output exceeded the size limit" };
  }
  if (result.code !== 0) {
    return { status: "unknown", reason: `claude mcp get failed (exit ${result.code}, signal ${result.signal})` };
  }
  const text = result.stdout.toString("utf8");
  if (!text.trimStart().startsWith(`${name}:`) || !/^\s*Scope:\s*User\b/mu.test(text)) {
    return { status: "unknown", reason: "claude mcp get output did not show the server at user scope" };
  }
  return { status: "installed" };
}
