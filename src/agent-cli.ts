import type { AgentOperations } from "./agent-flow.js";
import type { Progress } from "./progress.js";
import type { SourceOperations } from "./sources.js";

export const AGENT_USAGE = "Usage: agent-depot agent ...";

export async function runAgentCommand(
  values: readonly string[],
  agents: AgentOperations,
  sources: SourceOperations,
  output: (line: string) => void,
  progress?: Progress,
): Promise<number> {
  void [values, agents, sources, output, progress];
  throw new Error("not implemented");
}
