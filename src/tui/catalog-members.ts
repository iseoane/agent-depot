import type { AgentCandidate, AgentHost } from "../agent-discovery.js";
import type { AgentInstallation } from "../agent-flow.js";
import type { McpServerDeclaration } from "../mcp-discovery.js";
import { selectionKey, type PackageHost } from "../package-model.js";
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

type Named = ReadonlyMap<string, { readonly sourceId: string; readonly host: PackageHost; readonly name: string; readonly packages: readonly BundleEntry[] }>;

/** What the Packages bring in one kind of component, keyed by `keyOf`, each Package once per key. */
function broughtBy(
  bundles: readonly BundleEntry[],
  kind: "agents" | "mcp-servers",
  keyOf: (sourceId: string, host: PackageHost, name: string) => string,
): Named {
  const found = new Map<string, { sourceId: string; host: PackageHost; name: string; packages: BundleEntry[] }>();
  const seen = new Set<string>();
  for (const entry of bundles) {
    // Descriptors with identical coordinates are one Package.
    const identity = JSON.stringify([entry.sourceId, selectionKey(entry.selection)]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    const { host, components } = entry.descriptor;
    for (const name of new Set(components.filter((component) => component.kind === kind).flatMap((component) => component.memberNames ?? []))) {
      const key = keyOf(entry.sourceId, host, name);
      const member = found.get(key) ?? { sourceId: entry.sourceId, host, name, packages: [] };
      member.packages.push(entry);
      found.set(key, member);
    }
  }
  return found;
}

// An agent file belongs to one Host, so only a Package of that Host merges with it; an MCP server has none.
const agentKey = (sourceId: string, host: string, name: string): string => JSON.stringify([sourceId, host, name]);
const serverKey = (sourceId: string, name: string): string => JSON.stringify([sourceId, name]);

/** One row per name of what a Source offers loose and what its installable Packages bring. */
export function mergeMembers(
  agents: readonly AgentCandidate[],
  servers: readonly LooseMcpServer[],
  bundles: readonly BundleEntry[],
): CatalogMembers {
  const packageAgents = broughtBy(bundles, "agents", agentKey);
  const packageServers = broughtBy(bundles, "mcp-servers", (sourceId, _host, name) => serverKey(sourceId, name));

  const looseCounts = new Map<string, number>();
  for (const agent of agents) {
    const key = agentKey(agent.sourceId, agent.host, agent.name);
    looseCounts.set(key, (looseCounts.get(key) ?? 0) + 1);
  }
  const looseAgents = agents.map((agent): AgentRow => {
    const key = agentKey(agent.sourceId, agent.host, agent.name);
    return {
      sourceId: agent.sourceId,
      name: agent.name,
      host: agent.host,
      loose: { path: agent.path, description: agent.description },
      packages: packageAgents.get(key)?.packages ?? [],
      ...(looseCounts.get(key)! > 1 ? { showPath: true } : {}),
    };
  });
  const packageOnlyAgents = [...packageAgents].filter(([key]) => !looseCounts.has(key)).map(([, member]): AgentRow => member);

  const looseServers = servers.map((server): McpRow => ({
    ...server,
    packages: packageServers.get(serverKey(server.sourceId, server.name))?.packages ?? [],
  }));
  const looseServerKeys = new Set(servers.map((server) => serverKey(server.sourceId, server.name)));
  const packageOnlyServers = [...packageServers]
    .filter(([key]) => !looseServerKeys.has(key))
    .map(([, { sourceId, name, packages }]): McpRow => ({ sourceId, name, packages }));

  return { agents: [...looseAgents, ...packageOnlyAgents], mcpServers: [...looseServers, ...packageOnlyServers] };
}

/** Leaves out the loose agents installed from their Source and path; one whose file is missing stays. */
export function withoutInstalledAgents(members: CatalogMembers, installed: readonly AgentInstallation[]): CatalogMembers {
  const present = installed.filter((entry) => entry.status !== "missing");
  return {
    ...members,
    agents: members.agents.filter(({ sourceId, loose }) =>
      !present.some((entry) => entry.sourceId === sourceId && entry.sourcePath === loose?.path)),
  };
}
