import { describeAgentInstallPlan, describeAgentRemovalPlan, requireAgentHost, type AgentOperations } from "./agent-flow.js";
import type { AgentCandidate, AgentDiscovery } from "./agent-discovery.js";
import { NO_PROGRESS, type Progress } from "./progress.js";
import { SourceNotFoundError, type Source, type SourceOperations } from "./sources.js";
import { CliUsageError } from "./usage-error.js";

export const AGENT_USAGE = "Usage: agent-depot agent discover <source-id>; agent list; agent install <source-id> <path> [--overwrite] [--yes]; agent remove <host> <name-or-destination> [--overwrite] [--yes] (without --yes they only preview)";

const PREVIEW_ONLY = "Preview only; nothing changed. Re-run with --yes to confirm.";

interface Parsed<P extends readonly string[] = readonly string[]> {
  readonly positionals: P;
  readonly yes: boolean;
  readonly overwrite: boolean;
}

export async function runAgentCommand(
  values: readonly string[],
  agents: AgentOperations,
  sources: SourceOperations,
  output: (line: string) => void,
  progress: Progress = NO_PROGRESS,
): Promise<number> {
  const [command, ...args] = values;
  // Source text reaches the terminal here, so control characters are escaped, in rows cell by cell.
  const show = (line: string): void => output(escapeControls(line));
  const parsed = parseArguments(args);

  if (command === "list" && parsed.positionals.length === 0 && !parsed.yes && !parsed.overwrite) {
    for (const entry of await agents.list()) {
      output(row(entry.host, entry.name, entry.destination, entry.status, `${entry.sourceId} ${entry.sourcePath}`));
    }
    return 0;
  }
  if (command === "discover" && parsed.positionals.length === 1 && !parsed.yes && !parsed.overwrite) {
    const source = await findSource(sources, parsed.positionals[0]!);
    const discovery = await agents.discover([source]);
    for (const candidate of discovery.candidates) {
      output(row(`Agent ${candidate.host} ${candidate.name}`, candidate.sourceId, candidate.path, candidate.description));
    }
    for (const rejection of discovery.rejections) {
      show(`Rejected ${rejection.host} ${rejection.sourceId} ${rejection.path}: ${rejection.reason}`);
    }
    for (const unsupported of discovery.unsupportedHosts) {
      show(`Unsupported host ${unsupported.host}: ${unsupported.reason}`);
    }
    return 0;
  }
  if (command === "install" && parsed.positionals.length === 2) {
    return install({ ...parsed, positionals: [parsed.positionals[0]!, parsed.positionals[1]!] }, agents, sources, show, progress);
  }
  if (command === "remove" && parsed.positionals.length === 2) {
    return remove({ ...parsed, positionals: [parsed.positionals[0]!, parsed.positionals[1]!] }, agents, show);
  }
  throw new CliUsageError(AGENT_USAGE);
}

async function install(
  { positionals: [sourceId, sourcePath], yes, overwrite }: Parsed<readonly [string, string]>,
  agents: AgentOperations,
  sources: SourceOperations,
  show: (line: string) => void,
  progress: Progress,
): Promise<number> {
  let source = await findSource(sources, sourceId);
  let plan = await agents.planInstall(source, requireCandidate(await agents.discover([source]), sourcePath, sourceId));
  if (!yes) {
    for (const line of describeAgentInstallPlan(plan)) show(line);
    if (plan.outcome === "conflict") show("Replacing it needs --overwrite together with --yes.");
    show(PREVIEW_ONLY);
    return 0;
  }
  if (source.kind === "git") {
    // The confirmed write acts on fresh Source content, so the plan is rebuilt after the refresh.
    source = await progress.run("Refreshing Source", () => sources.refreshSource(sourceId));
    plan = await agents.planInstall(source, requireCandidate(await agents.discover([source]), sourcePath, sourceId));
  }
  for (const line of describeAgentInstallPlan(plan)) show(line);
  const result = await agents.install(plan, { overwrite });
  if (result.status === "refused") {
    show(`Not installed: ${result.reason}`);
    return 1;
  }
  const label = { installed: "Installed", adopted: "Adopted", unchanged: "Already installed" }[result.status];
  show(`${label} ${plan.candidate.name} (${plan.candidate.host}): ${plan.destination}`);
  return 0;
}

async function remove(
  { positionals: [host, selector], yes, overwrite }: Parsed<readonly [string, string]>,
  agents: AgentOperations,
  show: (line: string) => void,
): Promise<number> {
  const plan = await agents.planRemoval(requireAgentHost(host), selector);
  for (const line of describeAgentRemovalPlan(plan)) show(line);
  if (!yes) {
    if (plan.outcome === "modified") show("Removing it needs --overwrite together with --yes.");
    show(PREVIEW_ONLY);
    return 0;
  }
  const result = await agents.remove(plan, { overwrite });
  if (result.status === "refused") {
    show(`Not removed: ${result.reason}`);
    return 1;
  }
  const { record } = plan;
  show(`${result.status === "removed" ? "Removed" : "Forgot the record of"} ${record.name} (${record.host}): ${record.destination}`);
  return 0;
}

function requireCandidate(discovery: AgentDiscovery, sourcePath: string, sourceId: string): AgentCandidate {
  const candidate = discovery.candidates.find((entry) => entry.path === sourcePath);
  if (candidate) return candidate;
  const rejection = discovery.rejections.find((entry) => entry.path === sourcePath);
  throw new Error(`No Agent definition at ${JSON.stringify(sourcePath)} in Source ${sourceId}${rejection ? `: ${rejection.reason}` : "; run `agent-depot agent discover` to list them"}`);
}

async function findSource(sources: SourceOperations, sourceId: string): Promise<Source> {
  const source = (await sources.listSources()).find((entry) => entry.id === sourceId);
  if (!source) throw new SourceNotFoundError(sourceId);
  return source;
}

function parseArguments(args: readonly string[]): Parsed {
  const positionals: string[] = [];
  let yes = false;
  let overwrite = false;
  for (const argument of args) {
    if (argument === "--yes") yes = true;
    else if (argument === "--overwrite") overwrite = true;
    else if (argument.startsWith("--")) throw new CliUsageError(AGENT_USAGE);
    else positionals.push(argument);
  }
  return { positionals, yes, overwrite };
}

/** A tab-separated line whose cells cannot add columns or control sequences. */
function row(...cells: readonly string[]): string {
  return cells.map(escapeControls).join("\t");
}

function escapeControls(text: string): string {
  return text.replace(/\p{Cc}/gu, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`);
}
