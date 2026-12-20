import type { ProcessRunResult } from "./process-runner.js";
import type { McpServerDeclaration } from "./mcp-discovery.js";

export type McpInstalledState =
  | { readonly status: "installed" }
  | { readonly status: "unknown"; readonly reason: string };

export function claudeInstallArgs(_server: McpServerDeclaration): readonly string[] {
  throw new Error("not implemented");
}

export function claudeRemoveArgs(_name: string): readonly string[] {
  throw new Error("not implemented");
}

export function claudeGetArgs(_name: string): readonly string[] {
  throw new Error("not implemented");
}

export function parseClaudeServerState(_result: ProcessRunResult, _name: string): McpInstalledState {
  throw new Error("not implemented");
}
