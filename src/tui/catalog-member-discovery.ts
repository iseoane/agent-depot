import type { AgentCandidate } from "../agent-discovery.js";
import type { Source, SourceOperations } from "../sources.js";
import type { LooseMcpServer } from "./catalog-members.js";
import { agentOperationsOf, mcpOperationsOf, type TuiEnvironment } from "./environment.js";

/** What of one Source could not be read, and why. */
export interface MemberFailure {
  readonly sourceId: string;
  readonly what: string;
  readonly detail: string;
}

export interface LooseMembers {
  readonly agents: readonly AgentCandidate[];
  readonly servers: readonly LooseMcpServer[];
  readonly failures: readonly MemberFailure[];
}

/** The loose agents and MCP servers of the Sources, each Source read on its own and all together. Runs no Host command. */
export async function discoverMembers(env: TuiEnvironment, operations: SourceOperations, sources: readonly Source[]): Promise<LooseMembers> {
  const agentOperations = agentOperationsOf(env);
  const mcpOperations = mcpOperationsOf(env, operations);
  const read = await Promise.all(sources.map(async (source) => {
    const [agents, servers] = await Promise.allSettled([
      (async () => (await agentOperations.discover([source])).candidates)(),
      (async () => (await mcpOperations.discover(source.id)).servers
        .map(({ name, transport }): LooseMcpServer => ({ sourceId: source.id, name, transport })))(),
    ]);
    // Both reads of one missing copy fail alike and make one failure.
    const failed = new Map<string, string[]>();
    for (const [what, result] of [["agents", agents], ["MCP servers", servers]] as const) {
      if (result.status === "fulfilled") continue;
      const detail = result.reason instanceof Error ? result.reason.message : String(result.reason);
      failed.set(detail, [...(failed.get(detail) ?? []), what]);
    }
    return {
      agents: agents.status === "fulfilled" ? agents.value : [],
      servers: servers.status === "fulfilled" ? servers.value : [],
      failures: [...failed].map(([detail, what]): MemberFailure => ({ sourceId: source.id, what: what.join(" and "), detail })),
    };
  }));
  return {
    agents: read.flatMap((source) => source.agents),
    servers: read.flatMap((source) => source.servers),
    failures: read.flatMap((source) => source.failures),
  };
}
