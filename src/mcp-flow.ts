import type { McpServerDeclaration, McpDiscovery } from "./mcp-discovery.js";
import type { McpInstalledState } from "./mcp-claude-adapter.js";
import { runProcess } from "./process-runner.js";
import type { SourceContentAccess } from "./skill-discovery.js";
import type { SourceOperations } from "./sources.js";

export const MCP_HOSTS = ["pi", "claude", "codex", "opencode"] as const;
export type McpHost = (typeof MCP_HOSTS)[number];

export interface McpPlan {
  readonly action: "install" | "remove";
  readonly host: "claude";
  readonly name: string;
  readonly sourceId?: string;
  readonly server?: McpServerDeclaration;
}

export type McpResult =
  | { readonly status: "installed" | "removed" | "not confirmed" }
  | { readonly status: "failed"; readonly reason: string };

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
  discover(sourceId: string): Promise<McpDiscovery>;
  planInstall(sourceId: string, name: string, host: McpHost): Promise<McpPlan>;
  planRemove(name: string, host: McpHost): Promise<McpPlan>;
  execute(plan: McpPlan, confirmed: boolean): Promise<McpResult>;
  status(name: string, host: McpHost): Promise<McpInstalledState>;
}

export function createMcpOperations(_environment: McpEnvironment = {}): McpOperations {
  throw new Error("not implemented");
}
