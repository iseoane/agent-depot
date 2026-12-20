import type { SourceContentAccess } from "./skill-discovery.js";
import type { Source } from "./sources.js";

export type AgentHost = "claude" | "codex" | "opencode";

export interface AgentCandidate {
  readonly sourceId: string;
  /** POSIX path of the definition file, relative to the Source root. */
  readonly path: string;
  readonly host: AgentHost;
  readonly name: string;
  readonly description: string;
  /** sha256 hex of the file content. */
  readonly digest: string;
}

export interface AgentRejection {
  readonly sourceId: string;
  readonly path: string;
  readonly host: AgentHost;
  readonly reason: string;
}

export interface UnsupportedAgentHost {
  readonly host: "pi";
  readonly reason: string;
}

export interface AgentDiscovery {
  readonly candidates: readonly AgentCandidate[];
  readonly rejections: readonly AgentRejection[];
  readonly unsupportedHosts: readonly UnsupportedAgentHost[];
}

export async function discoverAgentsFromSources(
  _sources: readonly Source[],
  _contentAccess: SourceContentAccess,
): Promise<AgentDiscovery> {
  return { candidates: [], rejections: [], unsupportedHosts: [] };
}
