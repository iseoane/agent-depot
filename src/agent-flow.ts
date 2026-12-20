import type { AgentCandidate, AgentHost } from "./agent-discovery.js";
import type { ManagedAgent } from "./agent-state.js";
import type { SourceContentAccess } from "./skill-discovery.js";
import type { Source } from "./sources.js";

export interface AgentEnvironment {
  readonly homeDirectory?: string;
  readonly stateDirectory?: string;
  readonly sourceContentAccess?: SourceContentAccess;
}

export type AgentInstallOutcome = "create" | "adopt" | "unchanged" | "conflict";

export interface AgentInstallPlan {
  readonly source: Source;
  readonly candidate: AgentCandidate;
  readonly hostRoot: string;
  readonly destination: string;
  readonly content: string;
  readonly outcome: AgentInstallOutcome;
  readonly createdDirectories: readonly string[];
}

export interface AgentInstallResult {
  readonly status: "installed" | "adopted" | "unchanged" | "refused";
  readonly reason?: string;
}

export type AgentRemovalOutcome = "remove" | "modified" | "missing";

export interface AgentRemovalPlan {
  readonly record: ManagedAgent;
  readonly hostRoot: string;
  readonly outcome: AgentRemovalOutcome;
}

export interface AgentRemovalResult {
  readonly status: "removed" | "forgotten" | "refused";
  readonly reason?: string;
}

export interface AgentInstallation extends ManagedAgent {
  readonly status: "ok" | "modified" | "missing";
}

export interface AgentOperations {
  planInstall(source: Source, candidate: AgentCandidate): Promise<AgentInstallPlan>;
  install(plan: AgentInstallPlan, options: { readonly overwrite: boolean }): Promise<AgentInstallResult>;
  list(): Promise<readonly AgentInstallation[]>;
  planRemoval(host: AgentHost, selector: string): Promise<AgentRemovalPlan>;
  remove(plan: AgentRemovalPlan, options: { readonly overwrite: boolean }): Promise<AgentRemovalResult>;
}

export function createAgentOperations(environment: AgentEnvironment = {}): AgentOperations {
  void environment;
  const notImplemented = (): never => {
    throw new Error("not implemented");
  };
  return { planInstall: notImplemented, install: notImplemented, list: notImplemented, planRemoval: notImplemented, remove: notImplemented };
}
