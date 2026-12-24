import { claudeGetArgs, claudeInstallArgs, claudeRemoveArgs, parseClaudeServerState, type McpInstalledState } from "./mcp-claude-adapter.js";
import { discoverMcpServers, MCP_NAME_PATTERN, type McpDiscovery, type McpServerDeclaration } from "./mcp-discovery.js";
import { gitSourceScopeDirectory } from "./git-source.js";
import { createPortableExecutableResolver } from "./executable-resolution.js";
import { runProcess } from "./process-runner.js";
import { createSourceContentAccess, type SourceContentAccess } from "./skill-discovery.js";
import { createSourceOperations, type SourceOperations } from "./sources.js";

export const MCP_HOSTS = ["pi", "claude", "codex", "opencode"] as const;
export type McpHost = (typeof MCP_HOSTS)[number];

/** A Host without a documented add and remove CLI is unsupported: Agent Depot never edits its config file. */
const UNSUPPORTED_REASONS: Readonly<Record<Exclude<McpHost, "claude">, string>> = {
  codex: "Codex is unsupported for MCP servers: it documents no `mcp remove` command, and Agent Depot never edits a Host config file itself",
  opencode: "OpenCode is unsupported for MCP servers until it documents an add and remove CLI; Agent Depot never edits a Host config file itself",
  pi: "Pi is unsupported for MCP servers until Pi has native MCP support",
};

const MCP_COMMAND_TIMEOUT_MS = 60_000;
const MCP_OUTPUT_LIMIT = 1024 * 1024;
const DIAGNOSTIC_BYTES = 4096;

export type McpPlan =
  | { readonly action: "install"; readonly host: "claude"; readonly name: string; readonly sourceId: string; readonly server: McpServerDeclaration }
  | { readonly action: "remove"; readonly host: "claude"; readonly name: string };

export type McpResult =
  | { readonly status: "installed" | "removed" | "not confirmed" }
  | { readonly status: "failed"; readonly reason: string };

/** Everything the MCP flow reads or runs; every field has a production default. */
export interface McpEnvironment {
  readonly runner?: typeof runProcess;
  readonly resolveExecutable?: (name: string) => Promise<string | undefined>;
  readonly sourceOperations?: SourceOperations;
  readonly sourceContentAccess?: SourceContentAccess;
  readonly platform?: NodeJS.Platform;
  readonly isWsl?: boolean;
  readonly wslMountRoot?: string;
}

export interface McpOperations {
  /** Declarations in a Source's root `.mcp.json`. Runs no Host command. */
  discover(sourceId: string): Promise<McpDiscovery>;
  /** Runs no Host command; refuses an unsupported Host and an undeclared or rejected server. */
  planInstall(sourceId: string, name: string, host: McpHost): Promise<McpPlan>;
  planRemove(name: string, host: McpHost): Promise<McpPlan>;
  /** Without confirmation nothing runs. The Host CLI is the only writer of Host configuration. */
  execute(plan: McpPlan, confirmed: boolean): Promise<McpResult>;
  /** Reads the Host; any failure or unparseable output is `unknown`. */
  status(name: string, host: McpHost): Promise<McpInstalledState>;
}

/** Preview lines, shared by the CLI and the TUI. Names the server, Host and variable names; never a variable value. */
export function describeMcpPlan(plan: McpPlan): readonly string[] {
  return [
    `MCP server ${plan.action} preview: ${plan.name}`,
    `  Host: ${plan.host} (user scope)`,
    ...(plan.action === "install" ? [
      `  Source: ${plan.sourceId}`,
      `  ${plan.server.transport === "stdio" ? "Command" : "URL"}: ${plan.server.target}`,
      `  Variables: ${plan.server.variables.length === 0 ? "none" : plan.server.variables.join(", ")}`,
    ] : []),
    "  Risk: executable: the Host starts this MCP server and sends it what the agent passes; review its command or URL",
  ];
}

export function createMcpOperations(environment: McpEnvironment = {}): McpOperations {
  const runner = environment.runner ?? runProcess;
  const contentAccess = environment.sourceContentAccess ?? createSourceContentAccess();
  const sourceOperations = environment.sourceOperations ?? createSourceOperations({ sourceContentAccess: contentAccess });
  const resolve = createPortableExecutableResolver({
    ...(environment.platform === undefined ? {} : { platform: environment.platform }),
    ...(environment.isWsl === undefined ? {} : { isWsl: environment.isWsl }),
    ...(environment.wslMountRoot === undefined ? {} : { wslMountRoot: environment.wslMountRoot }),
    ...(environment.resolveExecutable === undefined ? {} : { resolveExecutable: environment.resolveExecutable }),
  });

  async function discover(sourceId: string): Promise<McpDiscovery> {
    const [source] = await sourceOperations.selectSources([sourceId]);
    return source === undefined ? { servers: [], rejected: [] } : discoverMcpServers(await contentAccess.readSnapshot(source), source.kind === "git" ? gitSourceScopeDirectory(source.url) : undefined);
  }

  /** Resolves `claude`, or says why it cannot run; never starts a process. */
  async function claudeExecutable(): Promise<{ executable: string } | { reason: string }> {
    const resolution = await resolve("claude");
    if (resolution.blocked) {
      return { reason: 'Cannot run "claude": it is a Windows executable on WSL and will not run; run the Host command manually' };
    }
    if (resolution.executable === undefined) {
      return { reason: 'Required executable "claude" was not found. Install Claude Code or make it available on the PATH used by Agent Depot, then retry.' };
    }
    return { executable: resolution.executable };
  }

  async function runClaude(executable: string, args: readonly string[]) {
    return runner(executable, args, {
      captureStdout: true,
      maxOutputBytes: MCP_OUTPUT_LIMIT,
      maxStderrBytes: MCP_OUTPUT_LIMIT,
      timeoutMs: MCP_COMMAND_TIMEOUT_MS,
    });
  }

  return {
    discover,

    async planInstall(sourceId, name, host) {
      requireSupportedHost(host);
      requireSafeName(name);
      const found = await discover(sourceId);
      const server = found.servers.find((candidate) => candidate.name === name);
      if (server === undefined) {
        const refusal = found.rejected.find((entry) => entry.name === name);
        throw new Error(refusal === undefined
          ? `MCP server ${JSON.stringify(name)} is not declared in the root .mcp.json of Source ${sourceId}`
          : `MCP server ${JSON.stringify(name)} was rejected: ${refusal.reason}`);
      }
      return { action: "install", host: "claude", name, sourceId, server };
    },

    async planRemove(name, host) {
      requireSupportedHost(host);
      requireSafeName(name);
      return { action: "remove", host: "claude", name };
    },

    async execute(plan, confirmed) {
      if (!confirmed) {
        return { status: "not confirmed" };
      }
      const claude = await claudeExecutable();
      if ("reason" in claude) {
        return { status: "failed", reason: claude.reason };
      }
      const args = plan.action === "install" ? claudeInstallArgs(plan.server) : claudeRemoveArgs(plan.name);
      let result;
      try {
        result = await runClaude(claude.executable, args);
      } catch (error) {
        return { status: "failed", reason: `Cannot run "claude" for the MCP server ${plan.action}: ${error instanceof Error ? error.message : String(error)}` };
      }
      if (result.code !== 0 || result.signal || result.outputTooLarge) {
        const failure = result.outputTooLarge ? `output exceeded ${MCP_OUTPUT_LIMIT} bytes` : `exit ${result.code}, signal ${result.signal}`;
        const output = result.stderr.slice(-DIAGNOSTIC_BYTES).trim();
        return { status: "failed", reason: `claude mcp ${plan.action === "install" ? "add-json" : "remove"} failed (${failure})${output === "" ? "" : `: ${output}`}` };
      }
      return { status: plan.action === "install" ? "installed" : "removed" };
    },

    async status(name, host) {
      requireSupportedHost(host);
      requireSafeName(name);
      const claude = await claudeExecutable();
      if ("reason" in claude) {
        return { status: "unknown", reason: claude.reason };
      }
      try {
        return parseClaudeServerState(await runClaude(claude.executable, claudeGetArgs(name)), name);
      } catch (error) {
        return { status: "unknown", reason: `claude mcp get could not run: ${error instanceof Error ? error.message : String(error)}` };
      }
    },
  };
}

function requireSupportedHost(host: McpHost): asserts host is "claude" {
  if (host !== "claude") {
    throw new Error(UNSUPPORTED_REASONS[host]);
  }
}

function requireSafeName(name: string): void {
  if (!MCP_NAME_PATTERN.test(name)) {
    throw new Error(`Invalid MCP server name ${JSON.stringify(name)}: use letters, digits, "_", "." or "-", starting with a letter or digit (at most 64)`);
  }
}
