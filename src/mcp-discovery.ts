import type { SourceContentFile } from "./skill-discovery.js";

export interface McpServerDeclaration {
  readonly name: string;
  readonly transport: "stdio" | "http" | "sse";
  /** The command line (stdio) or URL (http, sse) shown in previews. */
  readonly target: string;
  /** Environment-variable names the declaration references; never values. */
  readonly variables: readonly string[];
  /** The Host-neutral JSON the Host adapter hands to its CLI. */
  readonly config: Readonly<Record<string, unknown>>;
}

export interface McpRejection {
  readonly name: string;
  readonly reason: string;
}

export interface McpDiscovery {
  readonly servers: readonly McpServerDeclaration[];
  readonly rejected: readonly McpRejection[];
}

export function discoverMcpServers(_files: readonly SourceContentFile[]): McpDiscovery {
  throw new Error("not implemented");
}
