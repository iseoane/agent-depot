import type { AgentHost } from "./agent-discovery.js";

/** One Agent definition file that Agent Depot wrote and may remove. */
export interface ManagedAgent {
  readonly sourceId: string;
  /** POSIX path of the definition file in the Source snapshot. */
  readonly sourcePath: string;
  readonly host: AgentHost;
  readonly name: string;
  /** Absolute path of the installed file. */
  readonly destination: string;
  /** sha256 hex of the content Agent Depot installed. */
  readonly digest: string;
  /** Directories below the Host agents directory that the install created, outermost first. */
  readonly createdDirectories: readonly string[];
}

export class AgentStateStore {
  readonly path: string;

  constructor(stateDirectory: string) {
    this.path = `${stateDirectory}/agents.json`;
  }

  async list(): Promise<readonly ManagedAgent[]> {
    throw new Error("not implemented");
  }

  async upsert(): Promise<void> {
    throw new Error("not implemented");
  }

  async drop(): Promise<void> {
    throw new Error("not implemented");
  }
}
