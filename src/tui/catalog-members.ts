import type { AgentCandidate, AgentHost } from "../agent-discovery.js";
import type { McpServerDeclaration } from "../mcp-discovery.js";
import type { PackageHost } from "../package-model.js";
import type { BundleEntry } from "./catalog-tree.js";

/** A loose MCP server of one Source. Its command, URL and variables are left out, so no row can show them. */
export interface LooseMcpServer {
  readonly sourceId: string;
  readonly name: string;
  readonly transport: McpServerDeclaration["transport"];
}

/** An agent of one Source: loose, brought by Packages, or both. */
export interface AgentRow {
  readonly sourceId: string;
  readonly name: string;
  readonly host: AgentHost | PackageHost;
  readonly loose?: { readonly path: string; readonly description: string };
  /** The Packages that bring it, once each. */
  readonly packages: readonly BundleEntry[];
  /** Another loose agent of this Source has this name and Host, so the row names its path. */
  readonly showPath?: boolean;
}

/** An MCP server of one Source: loose, brought by Packages, or both. */
export interface McpRow {
  readonly sourceId: string;
  readonly name: string;
  /** Present when the server is loose. */
  readonly transport?: McpServerDeclaration["transport"];
  readonly packages: readonly BundleEntry[];
}

export interface CatalogMembers {
  readonly agents: readonly AgentRow[];
  readonly mcpServers: readonly McpRow[];
}

export const NO_MEMBERS: CatalogMembers = { agents: [], mcpServers: [] };

/** One row per name of what a Source offers loose and what its installable Packages bring. */
export function mergeMembers(
  _agents: readonly AgentCandidate[],
  _servers: readonly LooseMcpServer[],
  _bundles: readonly BundleEntry[],
): CatalogMembers {
  return NO_MEMBERS;
}
