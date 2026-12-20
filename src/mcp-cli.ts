import type { McpOperations } from "./mcp-flow.js";

export const MCP_USAGE = "Usage: agent-depot mcp discover <source-id>; mcp install <source-id> <name> --host claude [--yes]; mcp remove <name> --host claude [--yes]; mcp status <name> --host claude";

export async function runMcpCommand(
  _values: readonly string[],
  _mcp: McpOperations,
  _output: (line: string) => void,
): Promise<number> {
  throw new Error("not implemented");
}
