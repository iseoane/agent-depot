import { escapeControlText } from "./control-text.js";
import { MCP_HOSTS, type McpHost, type McpOperations, type McpPlan } from "./mcp-flow.js";
import { commandLine } from "./preview-model.js";
import { CliUsageError } from "./usage-error.js";

export const MCP_USAGE = "Usage: agent-depot mcp discover <source-id>; mcp install <source-id> <name> --host claude [--yes]; mcp remove <name> --host claude [--yes]; mcp status <name> --host claude";

interface ParsedArgs {
  readonly positionals: readonly string[];
  readonly host: McpHost;
  readonly confirmed: boolean;
}

export async function runMcpCommand(
  values: readonly string[],
  mcp: McpOperations,
  output: (line: string) => void,
): Promise<number> {
  const [command, ...args] = values;
  if (command === "discover") {
    const [sourceId, ...extra] = args;
    if (sourceId === undefined || sourceId.startsWith("--") || extra.length > 0) {
      throw new CliUsageError(MCP_USAGE);
    }
    const found = await mcp.discover(sourceId);
    for (const server of found.servers) {
      const variables = server.variables.length === 0 ? "none" : server.variables.map(escapeControlText).join(", ");
      // The target is already a `commandLine`, which escapes control and format characters itself.
      output(`MCP server ${escapeControlText(server.name)}: ${server.transport} ${server.target}; variables=${variables}`);
    }
    for (const entry of found.rejected) {
      output(`Rejected MCP server ${commandLine([entry.name])}: ${entry.reason}`);
    }
    return 0;
  }
  if (command === "install") {
    const parsed = parseArgs(args, 2, true);
    const plan = await mcp.planInstall(parsed.positionals[0]!, parsed.positionals[1]!, parsed.host);
    return confirmAndRun(plan, parsed.confirmed, mcp, output);
  }
  if (command === "remove") {
    const parsed = parseArgs(args, 1, true);
    return confirmAndRun(await mcp.planRemove(parsed.positionals[0]!, parsed.host), parsed.confirmed, mcp, output);
  }
  if (command === "status") {
    const parsed = parseArgs(args, 1, false);
    const name = parsed.positionals[0]!;
    const state = await mcp.status(name, parsed.host);
    output(`MCP server ${name} on ${parsed.host}: ${state.status === "unknown" ? `unknown (${state.reason})` : state.status}`);
    return 0;
  }
  throw new CliUsageError(MCP_USAGE);
}

async function confirmAndRun(plan: McpPlan, confirmed: boolean, mcp: McpOperations, output: (line: string) => void): Promise<number> {
  describePlan(plan, output);
  if (!confirmed) {
    throw new Error(`MCP server ${plan.action} not confirmed; rerun with --yes after reviewing the preview`);
  }
  const result = await mcp.execute(plan, true);
  output(`MCP server ${plan.name}: ${result.status === "failed" ? `failed: ${result.reason}` : result.status}`);
  return result.status === "failed" ? 1 : 0;
}

/** Names the server, Host and variable names; never a variable value. */
function describePlan(plan: McpPlan, output: (line: string) => void): void {
  output(`MCP server ${plan.action} preview: ${plan.name}`);
  output(`  Host: ${plan.host} (user scope)`);
  if (plan.action === "install") {
    output(`  Source: ${plan.sourceId}`);
    output(`  ${plan.server.transport === "stdio" ? "Command" : "URL"}: ${plan.server.target}`);
    output(`  Variables: ${plan.server.variables.length === 0 ? "none" : plan.server.variables.join(", ")}`);
  }
  output("  Risk: executable: the Host starts this MCP server and sends it what the agent passes; review its command or URL");
}

function parseArgs(args: readonly string[], positionalCount: number, allowConfirmation: boolean): ParsedArgs {
  const positionals: string[] = [];
  let host: McpHost | undefined;
  let confirmed = false;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index]!;
    if (argument === "--yes" && allowConfirmation) {
      confirmed = true;
    } else if (argument === "--host") {
      const value = args[++index];
      if (!MCP_HOSTS.includes(value as McpHost)) {
        throw new CliUsageError(MCP_USAGE);
      }
      host = value as McpHost;
    } else if (argument.startsWith("--")) {
      throw new CliUsageError(MCP_USAGE);
    } else {
      positionals.push(argument);
    }
  }
  if (host === undefined || positionals.length !== positionalCount) {
    throw new CliUsageError(MCP_USAGE);
  }
  return { positionals, host, confirmed };
}
