#!/usr/bin/env node

import { realpathSync } from "node:fs";
import { enableCompileCache } from "node:module";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { checkAppUpdates, createAppOperations, type AppOperations, type AppUpdateCheck } from "./app-flow.js";
import { runAgentCommand } from "./agent-cli.js";
import { createAgentOperations, type AgentOperations } from "./agent-flow.js";
import { appThenLines, describeAppResult, describeManualCompletion, runAppCommand } from "./app-cli.js";
import { runMcpCommand } from "./mcp-cli.js";
import { createMcpOperations, type McpOperations } from "./mcp-flow.js";
import { createPackageOperations, type PackageOperations } from "./package-flow.js";
import { describeLifecyclePlan, describePackageResult, describePackageUpdateCheck, packageSelectionMatches, planWithRefresh, printPackageLine, printEscapedText, runPackageCommand, withEscapedErrors } from "./package-cli.js";
import { formatPackageSelection, selectionKey, type PackageSelection, type PackageUpdateCheck } from "./package-model.js";
import { EXPORT_USAGE, IMPORT_USAGE, runProfileExport, runProfileImport } from "./profile-cli.js";
import { escapeControlText } from "./control-text.js";
import { pathsOverlap } from "./path-safety.js";
import { withChildOutput } from "./process-runner.js";
import { createProgress, NO_PROGRESS, type Progress } from "./progress.js";
import { skillTreeBaseline, type SkillCandidate, type SourceContentAccess } from "./skill-discovery.js";
import {
  applySourcePrune,
  describeCopyRemovalPlan,
  describePruneOutcome,
  describeSourcePrunePlan,
  planCopyRemoval,
  planSourcePrune,
  settleCopyRemoval,
} from "./source-cache.js";
import { gitSourceSelection } from "./git-source.js";
import { runSourceCategoryCommand, SOURCE_CATEGORY_USAGE } from "./source-category-cli.js";
import {
  BUILT_IN_SOURCE,
  BuiltInSourceError,
  createSourceOperations,
  resolveProjectSource,
  SourceMetadataError,
  SourceNotFoundError,
  type Source,
  type SourceOperations,
  type UserGlobalSkillMigration,
} from "./sources.js";
import {
  AGENT_DEPOT_PACKAGE_NAME,
  AGENT_DEPOT_PACKAGE_ROOT,
  AGENT_DEPOT_PACKAGE_VERSION,
  builtinPinMismatch,
  defaultProjectManifestPath,
  parseProjectManifest,
  ProjectManifestStore,
  PROJECT_HOSTS,
  sourceContentBaseline,
  type ProjectHost,
  type ProjectSkillSelection,
  type VersionPolicy,
} from "./project-manifest.js";
import {
  inspectAbsentManagedSkillRecord,
  inspectProjectSkillInstallation,
  assertNoOverlappingProjectSkillRemovalTargets,
  isValidSkillAliasName,
  type ProjectInstallationOptions,
  type ProjectSkillInstallationInspection,
  type ProjectSkillInstallationResult,
  type ProjectSkillInstallationTransaction,
  type ProjectSkillRemovalInspection,
  type ProjectSkillTreeAccess,
} from "./project-installation.js";
import {
  selectUpdateBatch,
  UpdateBatchSelectionError,
  type UpdateBatchAssessment,
  type UpdateBatchAssessmentItem,
} from "./update-batch.js";
import { describeUnmanagedRemoval, removeInspectedUnmanagedSkills } from "./unmanaged-removal.js";
import { executeHostAddition, executeHostRemoval, planHostAddition, planHostRemoval } from "./skill-hosts.js";
import {
  executeSkillRemoval,
  inspectSkillRemovals,
  planSkillRemoval,
  describeSkillRemoval,
  recheckSkillRemoval,
  removeSkillFiles,
  removeSkillsAndRecords,
  assertManagedInstallationRecordsUnchanged,
  assertRemovalInspectionUnchanged,
  selectUserGlobalSkills,
  SkillSelectionError,
  userGlobalRemovalOptions,
  type SkillRemovalPlan,
} from "./skill-removal.js";
import {
  defaultProjectSkillTreeAccess,
  assertNoManagedInstallationOverlap,
  executeOrRejectMethod,
  executeSingleInstall,
  externalMethodFailure,
  isValidFixedVersion,
  findSource,
  installOne,
  outputInstallationResult,
  outputInstallPreview,
  outputSingleInstallPreview,
  planSingleInstall,
  refreshResolvedSource,
  rejectInstallationCollision,
  resolveSelection,
  rollbackTransactions,
  type ResolvedManifestSelection,
} from "./skill-install.js";
import type { TuiEnvironment } from "./tui/environment.js";
import { describeProjectTarget, resolveProjectRootOption } from "./project-target.js";
import { CliUsageError } from "./usage-error.js";
import { runDoctorCommand } from "./doctor-cli.js";
import type { DoctorOptions } from "./doctor.js";
import { createSelfUpdateOperations, type SelfUpdateOperations } from "./self-update.js";
import { selectionWithInstallation } from "./skill-update.js";
import { applyConfirmedUpdates, describeUpdatePreview, findPathConfirmationProblem, loadUpdates, previewUpdateCandidates } from "./update-flow.js";
import {
  assertNoOverlappingUserGlobalSkillRemovals,
  inspectUserGlobalSkillRemoval,
  scanUserGlobalSkillInventory,
  type UserGlobalSkillInventory,
  type UserGlobalSkillRemovalInspection,
} from "./user-global-skill-inventory.js";

export interface CliDependencies {
  readonly appOperations?: AppOperations;
  readonly operations?: SourceOperations;
  readonly stdout?: (line: string) => void;
  readonly stderr?: (line: string) => void;
  readonly projectRoot?: string;
  readonly sourceAccess?: ProjectSkillTreeAccess;
  /** Test/embedding seam for the Package-owned Skill guard's Source snapshots. */
  readonly sourceContentAccess?: SourceContentAccess;
  readonly installationOptions?: Omit<ProjectInstallationOptions, "projectRoot" | "sourceAccess">;
  /** Test/embedding seam for the manifest transaction boundary. */
  readonly projectManifestStore?: ProjectManifestStore;
  /** Home directory used by user-global installation; injectable for tests. */
  readonly homeDirectory?: string;
  /** Test/embedding seam for Package operations. */
  readonly packageOperations?: PackageOperations;
  /** Test/embedding seam for Agent definition operations. */
  readonly agentOperations?: AgentOperations;
  /** Test/embedding seam for MCP server operations. */
  readonly mcpOperations?: McpOperations;
  /** Test seam for the doctor checks: locations, environment and platform. */
  readonly doctorOptions?: DoctorOptions;
  /** Test seam for the self-update flow. */
  readonly selfUpdateOperations?: SelfUpdateOperations;
  /** Test/embedding seam for the interactive TUI; defaults to the Ink renderer. */
  readonly renderTui?: (operations: SourceOperations, environment?: TuiEnvironment) => Promise<void>;
  /** Test seam: whether stdin supports raw-mode keyboard input; defaults to the real stdin. */
  readonly isInteractive?: () => boolean;
  /**
   * Where long steps report progress. Defaults to the process's stderr, unless `stderr` is
   * injected: a caller that redirects stderr lines gets no progress unless it passes its own.
   */
  readonly progress?: Progress;
}

const USAGE = [
  "Usage:",
  "  agent-depot source list",
  "  agent-depot source add <url>",
  "  agent-depot source refresh <id> [--yes]",
  "  agent-depot source remove <id> [--skill <id|path>...] [--all] [--yes]",
  "  agent-depot source migrate <old-id> <new-id> (--skill <path>... | --all) [--yes]",
  "  agent-depot source prune [--yes] (deletes cached copies that nothing uses)",
  ...SOURCE_CATEGORY_USAGE,
  "  agent-depot discover <source-id> [source-id...]",
  "  agent-depot install --scope <project|user-global> --source <id> --skill <path> [--as <name>] --host <host>... --version <latest|version> [--ref <git-ref>] [--method <json>] --portable-v1 [--yes] [--confirm-additional-host] [--project <path>]",
  "  agent-depot install --scope project --manifest --portable-v1 [--overwrite] [--yes] [--confirm-additional-host] [--project <path>]",
  "    --yes confirms the install; replacing a colliding Skill requires --overwrite and --yes together.",
  "  agent-depot update check --scope <project|user-global> [--package <selection>...] [--project <path>]",
  "  agent-depot update apply --scope <project|user-global> (--all | --skill <id|path>... | --app <name>... | --package <selection>...) [--yes] [--confirm-path <relative-path>...] [--project <path>]",
  "    --project <path> picks the project directory for --scope project (default: the current directory).",
  "    Apps and Packages run after Skills; --all --scope project skips Apps and Packages.",
  "  agent-depot self update [--yes] (npm global installations only; otherwise prints manual guidance)",
  "  agent-depot doctor [--json] [--fix [--yes]] (diagnosis of installation, state, caches, Skill links and App recipes; --fix previews, then removes stale locks and leftovers)",
  "  agent-depot skill remove <id|path>... [--yes]",
  "  agent-depot skill remove <id|path> --host <host>... [--yes]",
  "  agent-depot skill host add <id|path> --host <host>... [--yes] [--confirm-additional-host]",
  "  agent-depot uninstall [--skills] [--unmanaged-skill <exact-global-path>...] [--data] [--cli] [--yes]",
  "  agent-depot app schema|list",
  "  agent-depot app validate <file>...",
  "  agent-depot app approve <name> [--yes]",
  "  agent-depot app install|update|uninstall <name> [--yes] [--manual-done]",
  "  agent-depot app uninstall <name> --forget [--yes]",
  "  agent-depot agent discover <source-id>",
  "  agent-depot agent list",
  "  agent-depot agent install <source-id> <path> [--overwrite] [--yes]",
  "  agent-depot agent remove <host> <name-or-destination> [--overwrite] [--yes]",
  "  agent-depot package list",
  "  agent-depot package discover <source-id>",
  "  agent-depot package inspect <selection> --host <host>",
  "  agent-depot package approve <selection> --host <host> [--action <install|update|uninstall>]",
  "  agent-depot package install|update|uninstall <selection> --host <host> [--yes]",
  "  agent-depot package forget <selection> --host <host> --yes",
  "  agent-depot mcp discover <source-id>",
  "  agent-depot mcp install <source-id> <name> --host claude [--yes]",
  "  agent-depot mcp remove <name> --host claude [--yes]",
  "  agent-depot mcp status <name> --host claude",
  `  ${EXPORT_USAGE}`,
  `  ${IMPORT_USAGE}`,
  "  agent-depot tui [--project <path>]",
  "  agent-depot --version",
  "",
  "Options for every command, anywhere on the line:",
  "  --verbose  stream the full child output (npm, pi, git, App commands) to stderr line by line as it runs,",
  "             instead of a spinner and the last few lines; stdout is unchanged.",
].join("\n");
const INSTALL_USAGE = "Usage: agent-depot install --scope <project|user-global> --source <id> --skill <path> [--as <name>] --host <host>... --version <latest|version> [--ref <git-ref>] [--method <json>] --portable-v1 [--overwrite --yes] [--confirm-additional-host] [--project <path>]";
const DISCOVER_USAGE = "Usage: agent-depot discover <source-id> [source-id...]\nSelect at least one Source ID explicitly; run `agent-depot source list` to see registered Sources";
const REMOVE_SOURCE_USAGE = "Usage: agent-depot source remove <id> [--skill <id|path>...] [--all] [--yes]";
const MIGRATE_SOURCE_USAGE = "Usage: agent-depot source migrate <old-id> <new-id> (--skill <path>... | --all) [--yes]";
const SKILL_REMOVE_USAGE = "Usage: agent-depot skill remove <id|path>... [--yes]\n       agent-depot skill remove <id|path> --host <host>... [--yes]";
const SKILL_HOST_ADD_USAGE = "Usage: agent-depot skill host add <id|path> --host <host>... [--yes] [--confirm-additional-host]";
const UNINSTALL_USAGE = "Usage: agent-depot uninstall [--skills] [--unmanaged-skill <exact-global-path>...] [--data] [--cli] [--yes]";

interface CommandContext {
  readonly operations: SourceOperations;
  readonly dependencies: CliDependencies;
  readonly output: (line: string) => void;
  readonly errorOutput: (line: string) => void;
  readonly progress: Progress;
}

type CommandHandler = (values: readonly string[], context: CommandContext) => Promise<number>;
type SourceSubcommandHandler = (values: readonly string[], context: CommandContext) => Promise<void>;

const SOURCE_SUBCOMMANDS = new Map<string, SourceSubcommandHandler>([
  ["list", async (values, { operations, output }) => {
    requireArgumentCount(values, 0, "source list");
    for (const source of await operations.listSources()) {
      output(formatSource(source));
    }
  }],
  ["add", async (values, { operations, output }) => {
    requireArgumentCount(values, 1, "source add <url>");
    // Registration only: nothing is cloned until the first refresh, so there is no long step to report.
    const source = await operations.addGitSource(values[0]);
    output(`Added Git Source: ${source.id}\t${source.url}`);
  }],
  ["refresh", runSourceRefresh],
  ["category", (values, { operations, output }) => withEscapedErrors(() => runSourceCategoryCommand(values, operations, output))],
  ["remove", (values, { operations, dependencies, output, progress }) => runSourceRemoval(values, operations, dependencies, output, progress)],
  ["prune", runSourcePrune],
  ["migrate", (values, { operations, dependencies, output }) => runSourceMigration(values, operations, dependencies, output)],
]);

function packageOperationsFor(dependencies: CliDependencies, operations: SourceOperations): PackageOperations {
  return dependencies.packageOperations ?? createPackageOperations({
    ...(dependencies.homeDirectory === undefined ? {} : { homeDirectory: dependencies.homeDirectory }),
    sourceOperations: operations,
    ...(dependencies.sourceContentAccess === undefined ? {} : { sourceContentAccess: dependencies.sourceContentAccess }),
  });
}

const COMMANDS = new Map<string, CommandHandler>([
  ["import", (values, { operations, dependencies, output, progress }) => runProfileImport(values, operations,
    dependencies.appOperations ?? createAppOperations({ homeDirectory: dependencies.homeDirectory }), output,
    { ...dependencies, packageOperations: packageOperationsFor(dependencies, operations) }, progress)],
  ["export", (values, { operations, dependencies, output, errorOutput, progress }) => runProfileExport(values, operations,
    dependencies.appOperations ?? createAppOperations({ homeDirectory: dependencies.homeDirectory }),
    output, errorOutput, dependencies.homeDirectory,
    packageOperationsFor(dependencies, operations), progress)],
  ["app", (values, { dependencies, output, progress }) => runAppCommand(values, dependencies.appOperations ?? createAppOperations({ homeDirectory: dependencies.homeDirectory }), output, progress)],
  ["agent", (values, { operations, dependencies, output, progress }) => runAgentCommand(values,
    dependencies.agentOperations ?? createAgentOperations({
      ...(dependencies.homeDirectory === undefined ? {} : { homeDirectory: dependencies.homeDirectory }),
      ...(dependencies.sourceContentAccess === undefined ? {} : { sourceContentAccess: dependencies.sourceContentAccess }),
    }), operations, output, progress)],
  ["package", (values, { operations, dependencies, output, progress }) => runPackageCommand(values, packageOperationsFor(dependencies, operations), operations, output, progress)],
  ["mcp", (values, { operations, dependencies, output }) => runMcpCommand(values, dependencies.mcpOperations ?? createMcpOperations({
    sourceOperations: operations,
    ...(dependencies.sourceContentAccess === undefined ? {} : { sourceContentAccess: dependencies.sourceContentAccess }),
  }), output)],
  ["install", async (values, { operations, dependencies, output, progress }) => {
    await withEscapedErrors(() => runInstall(values, operations, dependencies, output, progress));
    return 0;
  }],
  ["update", (values, { operations, dependencies, output, progress }) => runUpdate(values, operations, dependencies, output, progress)],
  ["doctor", (values, { dependencies, output }) => runDoctorCommand(values, {
    ...(dependencies.homeDirectory === undefined ? {} : { homeDirectory: dependencies.homeDirectory }),
    ...dependencies.doctorOptions,
  }, output)],
  ["self", async (values, { dependencies, output, progress }) => {
    if (values[0] !== "update") throw new CliUsageError("Usage: agent-depot self update [--yes]");
    return runSelfUpdate(values.slice(1), dependencies, output, progress);
  }],
  ["skill", async (values, { operations, dependencies, output, progress }) => {
    if (values[0] === "remove") {
      await runSkillRemoval(values.slice(1), operations, dependencies, output, progress);
    } else if (values[0] === "host" && values[1] === "add") {
      await runSkillHostAdd(values.slice(2), operations, dependencies, output, progress);
    } else {
      throw new CliUsageError(USAGE);
    }
    return 0;
  }],
  ["uninstall", async (values, { operations, dependencies, output, progress }) => {
    await withEscapedErrors(() => runUninstall(values, operations, dependencies, output, progress));
    return 0;
  }],
  ["discover", async (values, { operations, output }) => {
    requireSourceIds(values);
    const discoverSkills = operations.discoverSkills;
    if (!discoverSkills) {
      throw new CliUsageError("Discovery is unavailable in the configured Source operations");
    }
    let candidates: readonly SkillCandidate[];
    try {
      candidates = await discoverSkills.call(operations, values);
    } catch (error) {
      throw new Error(formatDiscoveryError(error));
    }
    for (const candidate of candidates) {
      output(formatCandidate(candidate));
    }
    return 0;
  }],
  ["tui", async (values, { operations, dependencies }) => {
    const isInteractive = dependencies.isInteractive ?? (() => process.stdin.isTTY === true);
    if (!isInteractive()) {
      throw new Error("agent-depot tui requires an interactive terminal");
    }
    const projectRoot = await parseTuiProjectRoot(values, dependencies);
    // Loaded lazily so non-interactive commands never import Ink/React.
    const renderTui = dependencies.renderTui ?? (await import("./tui/render.js")).renderTui;
    await renderTui(operations, {
      // The one place the opt-out is read: E2E tests start the real binary and cannot inject options.
      refreshOnStart: process.env.AGENT_DEPOT_NO_BACKGROUND_REFRESH !== "1",
      homeDirectory: dependencies.homeDirectory,
      projectRoot,
      sourceAccess: dependencies.sourceAccess,
      installationOptions: dependencies.installationOptions,
      projectManifestStore: dependencies.projectManifestStore,
    });
    return 0;
  }],
  ["source", async (values, context) => {
    const subcommand = SOURCE_SUBCOMMANDS.get(values[0] ?? "");
    if (!subcommand) {
      throw new CliUsageError(USAGE);
    }
    await subcommand(values.slice(1), context);
    return 0;
  }],
]);

/** `tui [--project <path>]`: the project directory the TUI acts on; also where its file browser opens. */
async function parseTuiProjectRoot(values: readonly string[], dependencies: CliDependencies): Promise<string | undefined> {
  if (values.length === 0) return dependencies.projectRoot;
  if (values.length !== 2 || values[0] !== "--project") throw new CliUsageError(USAGE);
  return resolveProjectRootOption(requireOptionValue(values, 1, "--project"));
}

async function runSourceRefresh(
  values: readonly string[],
  { operations, output, progress }: CommandContext,
): Promise<void> {
  if (values.length < 1 || values.length > 2 || (values.length === 2 && values[1] !== "--yes")) {
    throw new CliUsageError("Usage: agent-depot source refresh <id> [--yes]");
  }
  const source = await findSource(operations, values[0]);
  if (source.kind === "builtin") {
    throw new BuiltInSourceError();
  }
  output(`Preview: refresh Git Source ${source.id} from ${source.url}`);
  if (values[1] !== "--yes") {
    throw new CliUsageError("Refresh not confirmed; rerun with --yes to continue");
  }
  // `git clone`/`fetch` may ask for credentials on the terminal, so this step never animates.
  const refreshed = await progress.run(`Refreshing Git Source ${source.id}`, () => operations.refreshSource(source.id), { mayPrompt: true });
  output(`Refreshed Git Source: ${refreshed.id}\t${refreshed.url}`);
}

async function runSourcePrune(values: readonly string[], { operations, output, progress }: CommandContext): Promise<void> {
  if (values.length > 1 || (values.length === 1 && values[0] !== "--yes")) {
    throw new CliUsageError("Usage: agent-depot source prune [--yes]");
  }
  const locations = operations.sourceCache;
  if (locations === undefined) {
    throw new Error("source prune is not available: the configured Source operations do not name their Source cache");
  }
  const print = (line: string): void => output(escapeControlText(line));
  const plan = await progress.run("Looking for unused Source copies", () => planSourcePrune(locations));
  describeSourcePrunePlan(locations, plan).forEach(print);
  if (plan.length === 0) return;
  requireConfirmation(values[0] === "--yes", "Prune not confirmed; rerun with --yes after reviewing the copies");
  const outcomes = await progress.run("Deleting unused Source copies", () => applySourcePrune(locations, plan));
  outcomes.map(describePruneOutcome).forEach(print);
  if (outcomes.some((outcome) => outcome.status === "busy" || outcome.status === "failed")) {
    throw new Error("Some unused Source copies were not deleted");
  }
}

/** Runs the CLI application and returns a process exit code. */
export async function runCli(rawArgv: readonly string[] = process.argv.slice(2), dependencies: CliDependencies = {}): Promise<number> {
  // A global flag, so every command's own option parser never sees it.
  const verbose = rawArgv.includes("--verbose");
  const argv = verbose ? rawArgv.filter((argument) => argument !== "--verbose") : rawArgv;
  const progress = dependencies.progress ?? (dependencies.stderr === undefined ? createProgress({ verbose, tapChildOutput: withChildOutput }) : NO_PROGRESS);
  // Every line is written after erasing any spinner, so a step that prints while it runs is never garbled.
  const writeStdout = dependencies.stdout ?? ((line: string) => console.log(line));
  const writeStderr = dependencies.stderr ?? ((line: string) => console.error(line));
  const output = (line: string): void => { progress.clear(); writeStdout(line); };
  const errorOutput = (line: string): void => { progress.clear(); writeStderr(line); };
  const operations = dependencies.operations ?? createSourceOperations({ homeDirectory: dependencies.homeDirectory });

  try {
    if (argv[0] === "--version" || argv[0] === "-v") {
      if (argv.length !== 1) throw new CliUsageError(USAGE);
      if (AGENT_DEPOT_PACKAGE_VERSION === undefined) throw new Error("Unable to determine the Agent Depot package version");
      output(AGENT_DEPOT_PACKAGE_VERSION);
      return 0;
    }
    if (argv[0] === "--help" || argv[0] === "-h" || argv[0] === "help") {
      if (argv.length !== 1) throw new CliUsageError(USAGE);
      output(USAGE);
      return 0;
    }
    const command = COMMANDS.get(argv[0] ?? "");
    if (!command) {
      throw new CliUsageError(USAGE);
    }
    return await command(argv.slice(1), { operations, dependencies, output, errorOutput, progress });
  } catch (error) {
    errorOutput(`Error: ${error instanceof Error ? error.message : "unknown error"}`);
    return 1;
  }
}

/** Alias retained as a discoverable public CLI seam for embedding and tests. */
export const main = runCli;

interface RemoveSourceOptions {
  readonly sourceId: string;
  readonly all: boolean;
  readonly requested: readonly string[];
  readonly confirmed: boolean;
}

interface MigrateSourceOptions {
  readonly oldSourceId: string;
  readonly newSourceId: string;
  readonly all: boolean;
  readonly requested: readonly string[];
  readonly confirmed: boolean;
}

async function runSourceRemoval(
  argv: readonly string[],
  operations: SourceOperations,
  dependencies: CliDependencies,
  output: (line: string) => void,
  progress: Progress,
): Promise<void> {
  const options = parseRemoveSourceOptions(argv);
  const source = await findSource(operations, options.sourceId);
  if (source.kind === "builtin") {
    throw new BuiltInSourceError();
  }
  if (!operations.listUserGlobalInstallations || !operations.removeGitSource) {
    throw new Error("Configured Source operations cannot remove user-global Sources");
  }

  const installations = await operations.listUserGlobalInstallations();
  const dependent = installations.filter((selection) =>
    selection.source.kind === "external" && "url" in selection.source && selection.source.url === source.url,
  );
  const selected = options.all
    ? dependent
    : resolveRemovalSelections(dependent, options.requested);
  const removalOptions = userGlobalRemovalOptions(path.resolve(dependencies.homeDirectory ?? homedir()), {
    ...dependencies.installationOptions,
    otherInstallationPaths: installations.filter((record) => !selected.includes(record)).flatMap((record) => record.installation ? [record.installation.path] : []),
  });

  output(`Preview: remove Git Source ${source.id} from ${source.url}`);
  output(`Dependent user-global Skills (${dependent.length}):`);
  for (const [index, selection] of dependent.entries()) {
    const location = selection.installation?.path ?? "missing installation location";
    output(`  [${index}] ${selection.path} -> ${location}${selected.includes(selection) ? " (selected for removal)" : " (kept)"}`);
  }
  output("  Default: keep all dependent Skills tracked by default after Source removal");

  const plan = await progress.run(`Inspecting ${selected.length} Skill${selected.length === 1 ? "" : "s"} for removal`,
    () => inspectSkillRemovals(selected, removalOptions, (selection, inspection) => {
      for (const line of describeSkillRemoval(selection, inspection, "Skill ")) output(line);
    }));

  assertNoOverlappingProjectSkillRemovalTargets(plan.inspections);
  const locations = operations.sourceCache;
  const copyPlan = locations === undefined ? undefined : await planCopyRemoval(locations, source.id, selected);
  if (copyPlan !== undefined) describeCopyRemovalPlan(copyPlan).forEach((line) => output(escapeControlText(line)));
  requireConfirmation(options.confirmed, "Removal not confirmed; rerun with --yes after reviewing every Source and Skill preview");
  // Recheck every selected target before deleting the first one. A changed later
  // target must never result in a partially removed batch.
  const rechecked = await progress.run("Removing Skill files", async () => {
    const current = await recheckSkillRemoval(plan, removalOptions);
    assertManagedInstallationRecordsUnchanged(installations, await operations.listUserGlobalInstallations!());
    await removeSkillFiles(plan, current, removalOptions);
    return current;
  });
  // Source removal persists records rather than reconciling them one by one.
  // Revalidate every record-only target and the complete record snapshot just
  // before that persistence boundary so a stale preview cannot forget a changed record.
  await progress.run("Revalidating Skill records before Source removal", async () => {
    for (const [index, inspection] of rechecked.inspections.entries()) {
      if (!inspection.recordOnly) continue;
      const latest = await inspectAbsentManagedSkillRecord(rechecked.selections[index]!, removalOptions);
      assertRemovalInspectionUnchanged(inspection, latest);
    }
    assertManagedInstallationRecordsUnchanged(installations, await operations.listUserGlobalInstallations!());
  });
  await progress.run(`Removing Git Source ${source.id}`, () => operations.removeGitSource!(source.id, selected));
  output(`Removed Git Source: ${source.id}`);
  if (selected.length > 0) {
    const forgotten = plan.inspections.filter((inspection) => inspection.recordOnly).length;
    const removed = selected.length - forgotten;
    if (removed > 0) output(`Removed ${removed} dependent user-global Skill${removed === 1 ? "" : "s"}; other dependent Skills remain tracked`);
    if (forgotten > 0) output(`Forgot ${forgotten} missing dependent Skill installation record${forgotten === 1 ? "" : "s"}; no files were removed`);
  }
  // Last, so that the records which would keep the copy are already saved.
  if (locations !== undefined && copyPlan !== undefined) {
    const result = await settleCopyRemoval(locations, copyPlan);
    if (result !== undefined) output(escapeControlText(result));
  }
}

function parseMigrateSourceOptions(argv: readonly string[]): MigrateSourceOptions {
  if (argv.length < 2 || argv[0]?.startsWith("--") || argv[1]?.startsWith("--")) {
    throw new CliUsageError(MIGRATE_SOURCE_USAGE);
  }
  const oldSourceId = argv[0]!;
  const newSourceId = argv[1]!;
  const requested: string[] = [];
  let all = false;
  let confirmed = false;
  for (let index = 2; index < argv.length; index += 1) {
    switch (argv[index]) {
      case "--all":
        if (all || requested.length > 0) throw new CliUsageError(MIGRATE_SOURCE_USAGE);
        all = true;
        break;
      case "--skill":
        if (all) throw new CliUsageError(MIGRATE_SOURCE_USAGE);
        requested.push(requireOptionValue(argv, ++index, "--skill"));
        break;
      case "--yes":
        confirmed = true;
        break;
      default:
        throw new CliUsageError(MIGRATE_SOURCE_USAGE);
    }
  }
  if (all === (requested.length > 0)) {
    throw new CliUsageError("Source migration requires exactly one selection mode: --all or one or more --skill paths");
  }
  return { oldSourceId, newSourceId, all, requested: Object.freeze(requested), confirmed };
}

async function runSourceMigration(
  argv: readonly string[],
  operations: SourceOperations,
  _dependencies: CliDependencies,
  output: (line: string) => void,
): Promise<void> {
  const options = parseMigrateSourceOptions(argv);
  if (!operations.listUserGlobalInstallations || !operations.migrateUserGlobalInstallations) {
    throw new Error("Configured Source operations cannot migrate user-global Source selections");
  }
  const oldSource = await findSource(operations, options.oldSourceId);
  const newSource = await findSource(operations, options.newSourceId);
  if (oldSource.kind !== "git" || newSource.kind !== "git") {
    throw new CliUsageError("Source migration requires two registered Git Sources; the built-in Source cannot be migrated");
  }
  if (oldSource.id === newSource.id) {
    throw new CliUsageError("Source migration requires two different registered Git Sources");
  }
  const installations = await operations.listUserGlobalInstallations();
  const dependent = installations.filter((selection) =>
    selection.source.kind === "external" && "url" in selection.source && selection.source.url === oldSource.url,
  );
  const selected = options.all ? dependent : resolveMigrationSelections(dependent, options.requested);
  const migrations: UserGlobalSkillMigration[] = [];
  output(`Preview: migrate user-global selections from ${oldSource.id} (${oldSource.url}) to ${newSource.id} (${newSource.url})`);
  output(`Dependent user-global Skills (${dependent.length}):`);
  for (const selection of dependent) {
    output(`  ${selection.path}${selected.includes(selection) ? " (selected for migration)" : " (kept)"}`);
  }

  for (const selection of selected) {
    const migration = await planUserGlobalSkillMigration(selection, newSource, operations);
    migrations.push(migration);
    const installation = migration.to.installation;
    output(`  migrate ${JSON.stringify(selection.path)} -> ${JSON.stringify(migration.to.source)}`);
    output(`    retain installation at ${JSON.stringify(installation?.path ?? "missing installation location")}; no files or project manifests are changed`);
    if (selection.installation?.baseline && installation?.resolvedVersion) {
      output("    preserve content baseline and replace resolved version with evidence from the new Source");
    } else if (selection.installation?.baseline) {
      output("    preserve content baseline; drop old resolved version evidence because it belongs to the old Source");
    } else {
      output("    preserve installation location/adoption only; no trusted version evidence is carried over");
    }
  }

  requireConfirmation(options.confirmed, "Migration not confirmed; rerun with --yes after reviewing every selected Skill");
  await operations.migrateUserGlobalInstallations(oldSource.id, newSource.id, migrations);
  output(`Migrated ${migrations.length} user-global Skill${migrations.length === 1 ? "" : "s"}; physical installations and project manifests were unchanged`);
}

async function planUserGlobalSkillMigration(
  selection: ProjectSkillSelection,
  newSource: Extract<Source, { readonly kind: "git" }>,
  operations: SourceOperations,
): Promise<UserGlobalSkillMigration> {
  const snapshot = operations.readSkillTreeSnapshot
    ? await operations.readSkillTreeSnapshot(newSource, selection.path)
    : undefined;
  assertReplacementSnapshot(selection, snapshot);
  const recordedSourceBaseline = selection.installation === undefined
    ? undefined : sourceContentBaseline(selection.installation);
  const contentMatches = recordedSourceBaseline !== undefined && snapshot !== undefined &&
    recordedSourceBaseline.digest === skillTreeBaseline(snapshot.files).digest;
  const source = selection.version.policy === "fixed"
    ? { kind: "external" as const, url: newSource.url, ref: selection.version.version }
    : { kind: "external" as const, url: newSource.url };
  const installation = selection.installation === undefined
    ? undefined
    : {
      path: selection.installation.path,
      adopted: selection.installation.adopted,
      ...(selection.installation.baseline === undefined ? {} : { baseline: selection.installation.baseline }),
      ...(selection.installation.sourceBaseline === undefined ? {} : { sourceBaseline: selection.installation.sourceBaseline }),
      ...(contentMatches && snapshot?.resolvedVersion !== undefined ? { resolvedVersion: snapshot.resolvedVersion } : {}),
    };
  return {
    from: selection,
    to: {
      ...selection,
      source,
      ...(installation === undefined ? {} : { installation }),
    },
  };
}

function assertReplacementSnapshot(
  selection: ProjectSkillSelection,
  snapshot: Awaited<ReturnType<NonNullable<SourceOperations["readSkillTreeSnapshot"]>>> | undefined,
): void {
  if (snapshot !== undefined && !snapshot.files.some((file) => file.path === `${selection.path}/SKILL.md`)) {
    throw new Error(`Replacement Source does not contain selected Skill ${JSON.stringify(selection.path)}`);
  }
  if (selection.version.policy === "fixed" &&
    (snapshot?.resolvedVersion?.kind !== "git-commit" || snapshot.resolvedVersion.commit !== selection.version.version)) {
    throw new Error(`Cannot migrate fixed Skill ${JSON.stringify(selection.path)} without matching version evidence from the replacement Source`);
  }
}

function resolveMigrationSelections(
  dependent: readonly ProjectSkillSelection[],
  requested: readonly string[],
): readonly ProjectSkillSelection[] {
  const selected: ProjectSkillSelection[] = [];
  for (const value of requested) {
    const candidate = dependent.find((selection) => selection.path === value);
    if (!candidate) {
      throw new CliUsageError(`Unknown dependent user-global Skill selection ${JSON.stringify(value)}`);
    }
    if (!selected.includes(candidate)) selected.push(candidate);
  }
  return Object.freeze(selected);
}

function parseRemoveSourceOptions(argv: readonly string[]): RemoveSourceOptions {
  if (argv.length === 0 || argv[0]?.startsWith("--")) {
    throw new CliUsageError(REMOVE_SOURCE_USAGE);
  }
  const sourceId = argv[0]!;
  const requested: string[] = [];
  let all = false;
  let confirmed = false;
  for (let index = 1; index < argv.length; index += 1) {
    switch (argv[index]) {
      case "--all":
        if (all) throw new CliUsageError(REMOVE_SOURCE_USAGE);
        if (requested.length > 0) throw new CliUsageError("source remove cannot combine --all with --skill");
        all = true;
        break;
      case "--skill":
        if (all) throw new CliUsageError("source remove cannot combine --all with --skill");
        requested.push(requireOptionValue(argv, ++index, "--skill"));
        break;
      case "--yes":
        confirmed = true;
        break;
      default:
        throw new CliUsageError(REMOVE_SOURCE_USAGE);
    }
  }
  return { sourceId, all, requested: Object.freeze(requested), confirmed };
}

function resolveRemovalSelections(
  dependent: readonly ProjectSkillSelection[],
  requested: readonly string[],
): readonly ProjectSkillSelection[] {
  const selected: ProjectSkillSelection[] = [];
  for (const value of requested) {
    const pathMatch = dependent.find((selection) => selection.path === value);
    const numeric = /^\d+$/u.test(value) ? Number(value) : undefined;
    const candidate = pathMatch ?? (numeric !== undefined && Number.isSafeInteger(numeric)
      ? dependent[numeric]
      : undefined);
    if (!candidate) {
      throw new CliUsageError(`Unknown dependent user-global Skill selection ${JSON.stringify(value)}`);
    }
    if (!selected.includes(candidate)) selected.push(candidate);
  }
  return Object.freeze(selected);
}

async function runSkillRemoval(
  argv: readonly string[],
  operations: SourceOperations,
  dependencies: CliDependencies,
  output: (line: string) => void,
  progress: Progress,
): Promise<void> {
  const requested: string[] = [];
  const hosts: ProjectHost[] = [];
  let confirmed = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    if (argument === "--yes") {
      confirmed = true;
    } else if (argument === "--host") {
      collectHosts(hosts, requireOptionValue(argv, ++index, argument));
    } else if (argument.startsWith("--")) {
      throw new CliUsageError(SKILL_REMOVE_USAGE);
    } else {
      requested.push(argument);
    }
  }
  if (requested.length === 0 || (hosts.length > 0 && requested.length !== 1)) throw new CliUsageError(SKILL_REMOVE_USAGE);
  if (!operations.listUserGlobalInstallations || !operations.removeUserGlobalInstallations) {
    throw new Error("Configured Source operations cannot remove user-global Skills");
  }

  const installations = await operations.listUserGlobalInstallations();
  const selected = selectManagedSkills(installations, requested);
  const removalOptions = userGlobalRemovalOptions(path.resolve(dependencies.homeDirectory ?? homedir()), {
    ...dependencies.installationOptions,
    otherInstallationPaths: installations.filter((record) => !selected.includes(record)).flatMap((record) => record.installation ? [record.installation.path] : []),
  });
  if (hosts.length > 0) {
    await runSkillHostRemoval(selected[0]!, hosts, installations, confirmed, operations, removalOptions, output, progress);
    return;
  }

  output(`Preview: remove ${selected.length} user-global Skill${selected.length === 1 ? "" : "s"}`);
  const plan = await planSkillRemoval(selected, removalOptions);
  for (const line of plan.preview) output(line);
  output("  Installation records are reconciled after each successful Skill removal");
  requireConfirmation(confirmed, "Removal not confirmed; rerun with --yes after reviewing every Skill preview");
  await progress.run(`Removing ${selected.length} user-global Skill${selected.length === 1 ? "" : "s"}`,
    () => executeSkillRemoval(plan, operations, removalOptions, installations));
  const forgotten = plan.inspections.filter((inspection) => inspection.recordOnly).length;
  const removed = selected.length - forgotten;
  if (removed > 0) output(`Removed ${removed} user-global Skill${removed === 1 ? "" : "s"}`);
  if (forgotten > 0) output(`Forgot ${forgotten} missing user-global Skill installation record${forgotten === 1 ? "" : "s"}; no files were removed`);
}

/** Resolves `<id|path>` arguments to managed installations, reporting selection problems as usage errors. */
function selectManagedSkills(
  installations: readonly ProjectSkillSelection[],
  requested: readonly string[],
): readonly ProjectSkillSelection[] {
  try {
    return selectUserGlobalSkills(installations, requested);
  } catch (error) {
    if (error instanceof SkillSelectionError) throw new CliUsageError(error.message);
    throw error;
  }
}

async function runSkillHostRemoval(
  selection: ProjectSkillSelection,
  hosts: readonly ProjectHost[],
  installations: readonly ProjectSkillSelection[],
  confirmed: boolean,
  operations: SourceOperations,
  options: ProjectInstallationOptions,
  output: (line: string) => void,
  progress: Progress,
): Promise<void> {
  const plan = await planHostRemoval(selection, hosts, options).catch(rethrowSelectionError);
  const recordOnly = plan.kind === "full" && plan.plan.inspections.every((inspection) => inspection.recordOnly);
  output(plan.kind === "full"
    ? recordOnly
      ? "Preview: forget 1 missing user-global Skill installation record (every recorded Host is removed)"
      : "Preview: remove 1 user-global Skill (every recorded Host is removed)"
    : `Preview: remove ${hosts.length} Host${hosts.length === 1 ? "" : "s"} from 1 user-global Skill`);
  for (const line of plan.kind === "full" ? plan.plan.preview : plan.preview) output(line);
  output(recordOnly
    ? "  Only the installation record will be forgotten; no files are removed"
    : "  The installation record is reconciled after the locations are removed");
  requireConfirmation(confirmed, "Removal not confirmed; rerun with --yes after reviewing the preview");
  await progress.run(plan.kind === "full" ? "Removing 1 user-global Skill" : `Removing Hosts from ${selection.path}`,
    () => executeHostRemoval(plan, operations, options, installations));
  output(plan.kind === "full" && plan.plan.inspections.every((inspection) => inspection.recordOnly)
    ? `Forgot missing installation record for ${JSON.stringify(selection.path)}; no files were removed`
    : plan.kind === "full"
      ? "Removed 1 user-global Skill"
      : `Removed hosts ${plan.removed.join(", ")} from ${JSON.stringify(selection.path)}`);
}

async function runSkillHostAdd(
  argv: readonly string[],
  operations: SourceOperations,
  dependencies: CliDependencies,
  output: (line: string) => void,
  progress: Progress,
): Promise<void> {
  const requested: string[] = [];
  const hosts: ProjectHost[] = [];
  let confirmed = false;
  let confirmAdditionalHost = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    if (argument === "--yes") {
      confirmed = true;
    } else if (argument === "--confirm-additional-host") {
      confirmAdditionalHost = true;
    } else if (argument === "--host") {
      collectHosts(hosts, requireOptionValue(argv, ++index, argument));
    } else if (argument.startsWith("--")) {
      throw new CliUsageError(SKILL_HOST_ADD_USAGE);
    } else {
      requested.push(argument);
    }
  }
  if (requested.length !== 1 || hosts.length === 0) throw new CliUsageError(SKILL_HOST_ADD_USAGE);
  if (!operations.listUserGlobalInstallations || !operations.updateUserGlobalInstallation) {
    throw new Error("Configured Source operations cannot update user-global Skills");
  }

  const installations = await operations.listUserGlobalInstallations();
  const [selection] = selectManagedSkills(installations, requested);
  const options = userGlobalRemovalOptions(path.resolve(dependencies.homeDirectory ?? homedir()), dependencies.installationOptions);
  const plan = await planHostAddition(selection!, hosts, options).catch(rethrowSelectionError);
  output("Preview: add Hosts to 1 user-global Skill");
  for (const line of plan.preview) output(line);
  requireConfirmation(confirmed, "Host change not confirmed; rerun with --yes after reviewing the preview");
  requireConfirmation(confirmAdditionalHost, "Adding a Host exposes the installed Skill to more hosts; rerun with --yes --confirm-additional-host");
  await progress.run(`Adding Hosts to ${plan.selection.path}`, () => executeHostAddition(plan, operations, options, installations, true));
  output(`Added hosts ${plan.hosts.join(", ")} to ${JSON.stringify(plan.selection.path)}`);
}

function rethrowSelectionError(error: unknown): never {
  if (error instanceof SkillSelectionError) throw new CliUsageError(error.message);
  throw error;
}

interface UninstallOptions {
  readonly skills: boolean;
  readonly unmanagedSkills: readonly string[];
  readonly data: boolean;
  readonly cli: boolean;
  readonly confirmed: boolean;
}

function parseUninstallOptions(argv: readonly string[]): UninstallOptions {
  let skills = false;
  const unmanagedSkills: string[] = [];
  let data = false;
  let cli = false;
  let confirmed = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    switch (argument) {
      case "--skills":
        if (skills) throw new CliUsageError(UNINSTALL_USAGE);
        skills = true;
        break;
      case "--unmanaged-skill": {
        const selected = requireOptionValue(argv, ++index, "--unmanaged-skill");
        if (unmanagedSkills.includes(selected)) throw new CliUsageError(`Duplicate --unmanaged-skill path ${JSON.stringify(selected)}`);
        unmanagedSkills.push(selected);
        break;
      }
      case "--data":
        if (data) throw new CliUsageError(UNINSTALL_USAGE);
        data = true;
        break;
      case "--cli":
        if (cli) throw new CliUsageError(UNINSTALL_USAGE);
        cli = true;
        break;
      case "--yes":
        confirmed = true;
        break;
      default:
        throw new CliUsageError(UNINSTALL_USAGE);
    }
  }
  if (!skills && unmanagedSkills.length === 0 && !data && !cli) {
    throw new CliUsageError("Select at least one uninstall choice: --skills, --unmanaged-skill, --data, or --cli");
  }
  return { skills, unmanagedSkills: Object.freeze(unmanagedSkills), data, cli, confirmed };
}

function assertUninstallCapabilities(options: UninstallOptions, operations: SourceOperations): void {
  if (options.skills && !operations.listUserGlobalInstallations) {
    throw new Error("Configured Source operations cannot inspect user-global Skill installations");
  }
  if (options.skills && !operations.removeUserGlobalInstallations) {
    throw new Error("Configured Source operations cannot reconcile removed user-global Skills");
  }
  if (options.unmanagedSkills.length > 0 && !operations.listUserGlobalInstallations) {
    throw new Error("Configured Source operations cannot inspect managed paths before removing unmanaged Skills");
  }
  if (options.data && !operations.removeCatalogData) {
    throw new Error("Configured Source operations cannot remove user-global catalog data");
  }
}

async function previewManagedUninstall(
  options: UninstallOptions,
  installations: readonly ProjectSkillSelection[],
  removalOptions: ProjectInstallationOptions,
  output: (line: string) => void,
): Promise<SkillRemovalPlan> {
  if (!options.skills) {
    output("Managed Skills: preserve (not selected)");
    return { selections: [], inspections: [] };
  }
  output(`Managed Skills (${installations.length}):`);
  const plan = await inspectSkillRemovals(installations, removalOptions, (selection, inspection) => {
    for (const line of describeSkillRemoval(selection, inspection, "")) output(line);
  });
  output("  Installation records are reconciled after each successful Skill removal");
  return plan;
}

async function previewUnmanagedUninstall(
  options: UninstallOptions,
  homeDirectory: string,
  installations: readonly ProjectSkillSelection[],
  output: (line: string) => void,
): Promise<UserGlobalSkillRemovalInspection[]> {
  const inspections: UserGlobalSkillRemovalInspection[] = [];
  if (options.unmanagedSkills.length === 0) return inspections;
  output(`Unmanaged Skills (${options.unmanagedSkills.length}):`);
  for (const selectedPath of options.unmanagedSkills) {
    const inspection = await inspectUserGlobalSkillRemoval(selectedPath, {
      homeDirectory,
      managedInstallations: installations,
    });
    inspections.push(inspection);
    for (const line of describeUnmanagedRemoval(inspection)) output(line);
  }
  output("  Unmanaged Skills are never inferred from a Source and no project scope is used");
  return inspections;
}

function outputDataAndCliUninstallPreview(options: UninstallOptions, output: (line: string) => void): void {
  if (options.data) {
    output("Catalog/configuration data: remove the user-global Source state file and Source categories file");
    output("  Git Source caches are retained");
    if (!options.skills) {
      output("  Managed Skills are preserved but become untracked when their state is removed");
    }
  } else {
    output("Catalog/configuration data: preserve (not selected)");
  }

  if (options.cli) {
    output("Persistent CLI: package-manager handoff only; Agent Depot will not invoke or infer a package manager");
  } else {
    output("Persistent CLI: preserve (not selected)");
  }
}

function assertNoManagedUnmanagedOverlap(
  managed: readonly ProjectSkillRemovalInspection[],
  unmanaged: readonly UserGlobalSkillRemovalInspection[],
  message: (unmanagedPath: string) => string,
): void {
  for (const managedInspection of managed) {
    for (const unmanagedInspection of unmanaged) {
      if (managedInspection.paths.some((managedPath) => pathsOverlap(path.resolve(managedPath), path.resolve(unmanagedInspection.path)))) {
        throw new Error(message(unmanagedInspection.path));
      }
    }
  }
}

interface UninstallRemovalContext {
  readonly operations: SourceOperations;
  readonly homeDirectory: string;
  readonly removalOptions: ProjectInstallationOptions;
}

function outputUninstallSummary(
  options: UninstallOptions,
  removedManagedCount: number,
  forgottenManagedCount: number,
  output: (line: string) => void,
): void {
  if (options.skills && removedManagedCount > 0) {
    output(`Removed ${removedManagedCount} managed user-global Skill${removedManagedCount === 1 ? "" : "s"}`);
  }
  if (options.skills && forgottenManagedCount > 0) {
    output(`Forgot ${forgottenManagedCount} missing managed user-global Skill installation record${forgottenManagedCount === 1 ? "" : "s"}; no files were removed`);
  }
  if (options.unmanagedSkills.length > 0) {
    output(`Permanently deleted ${options.unmanagedSkills.length} unmanaged user-global Skill${options.unmanagedSkills.length === 1 ? "" : "s"}`);
  }
  if (options.data) {
    output("Removed user-global catalog/configuration data; Git Source caches were retained");
  }
  if (options.cli) {
    output("Handoff: remove the persistent Agent Depot CLI with the package manager that installed it; no package manager was invoked or inferred");
    if (AGENT_DEPOT_PACKAGE_NAME !== undefined) {
      output("Run the command for the package manager you used:");
      output(`  npm uninstall --global ${AGENT_DEPOT_PACKAGE_NAME}`);
      output(`  pnpm remove --global ${AGENT_DEPOT_PACKAGE_NAME}`);
    }
    output("  npx/pnpm dlx runs need no uninstall (only a cache entry)");
  }
}

async function runUninstall(
  argv: readonly string[],
  operations: SourceOperations,
  dependencies: CliDependencies,
  output: (line: string) => void,
  progress: Progress,
): Promise<void> {
  const options = parseUninstallOptions(argv);
  assertUninstallCapabilities(options, operations);

  const homeDirectory = path.resolve(dependencies.homeDirectory ?? homedir());
  // Keep the initial selection snapshot separate from the reconciled records.
  // Removing one entry shrinks the persisted list, but must not skip the next
  // selected entry or change its inspection/removal order.
  const selectedInstallations = options.skills || options.unmanagedSkills.length > 0
    ? await operations.listUserGlobalInstallations!()
    : [];
  const removalOptions = userGlobalRemovalOptions(homeDirectory, dependencies.installationOptions);
  const context: UninstallRemovalContext = { operations, homeDirectory, removalOptions };

  output("Uninstall preview (scope: user-global only)");
  const managedPlan = await previewManagedUninstall(options, selectedInstallations, removalOptions, output);
  const inspections = managedPlan.inspections;
  const unmanagedInspections = await previewUnmanagedUninstall(options, homeDirectory, selectedInstallations, output);
  outputDataAndCliUninstallPreview(options, output);

  assertNoOverlappingProjectSkillRemovalTargets(inspections);
  assertNoOverlappingUserGlobalSkillRemovals(unmanagedInspections);
  assertNoManagedUnmanagedOverlap(inspections, unmanagedInspections, (unmanagedPath) =>
    `Cannot remove unmanaged Skill ${JSON.stringify(unmanagedPath)} because it overlaps a selected managed Skill target; no path was changed`);
  if (options.skills || options.unmanagedSkills.length > 0 || options.data) {
    requireConfirmation(options.confirmed, "Uninstall not confirmed; rerun with --yes after reviewing every user-global deletion preview");
  }

  const recheckManaged = () => recheckSkillRemoval(managedPlan, removalOptions);
  const managedRechecked = options.skills ? await progress.run("Rechecking Skills before removal", recheckManaged) : await recheckManaged();
  const rechecked = managedRechecked.inspections;
  const unmanagedRechecked: UserGlobalSkillRemovalInspection[] = [];
  for (const inspection of unmanagedInspections) {
    unmanagedRechecked.push(await inspectUserGlobalSkillRemoval(inspection.path, {
      homeDirectory,
      managedInstallations: selectedInstallations,
    }));
  }
  assertNoOverlappingUserGlobalSkillRemovals(unmanagedRechecked);
  assertNoManagedUnmanagedOverlap(rechecked, unmanagedRechecked, () =>
    "An unmanaged Skill target changed into an overlap with a selected managed Skill; no path was changed");

  const expectedManagedInstallations = options.skills
    ? await progress.run(`Removing ${selectedInstallations.length} managed Skill${selectedInstallations.length === 1 ? "" : "s"}`,
      () => removeSkillsAndRecords(managedPlan, managedRechecked, operations, removalOptions, selectedInstallations))
    : selectedInstallations;
  if (unmanagedInspections.length > 0) {
    await progress.run(`Removing ${unmanagedInspections.length} unmanaged Skill${unmanagedInspections.length === 1 ? "" : "s"}`,
      () => removeInspectedUnmanagedSkills(context, unmanagedInspections, expectedManagedInstallations));
  }

  if (options.data) {
    await progress.run("Removing catalog data", () => operations.removeCatalogData!());
  }
  const forgottenManagedCount = managedRechecked.inspections.filter((inspection) => inspection.recordOnly).length;
  outputUninstallSummary(options, selectedInstallations.length - forgottenManagedCount, forgottenManagedCount, output);
}

interface UpdateOptions {
  readonly action: "check" | "apply";
  readonly scope: "project" | "user-global";
  readonly all: boolean;
  readonly requested: readonly string[];
  readonly requestedApps: readonly string[];
  readonly requestedPackages: readonly string[];
  readonly confirmed: boolean;
  /** Exact relative non-canonical project paths the user confirmed with --confirm-path. */
  readonly confirmedPaths: readonly string[];
  /** The `--project` value, project scope only. */
  readonly project?: string;
}

function selfUpdateOperationsFor(dependencies: CliDependencies): SelfUpdateOperations {
  if (dependencies.selfUpdateOperations !== undefined) return dependencies.selfUpdateOperations;
  if (AGENT_DEPOT_PACKAGE_NAME === undefined || AGENT_DEPOT_PACKAGE_VERSION === undefined) {
    throw new Error("Unable to determine the Agent Depot package name and version");
  }
  return createSelfUpdateOperations({
    packageName: AGENT_DEPOT_PACKAGE_NAME,
    packageVersion: AGENT_DEPOT_PACKAGE_VERSION,
    packageRoot: AGENT_DEPOT_PACKAGE_ROOT,
  });
}

async function runSelfUpdate(
  argv: readonly string[],
  dependencies: CliDependencies,
  output: (line: string) => void,
  progress: Progress,
): Promise<number> {
  if (argv.length > 1 || (argv.length === 1 && argv[0] !== "--yes")) {
    throw new CliUsageError("Usage: agent-depot self update [--yes]");
  }
  const confirmed = argv[0] === "--yes";
  const selfUpdate = selfUpdateOperationsFor(dependencies);
  const status = await progress.run("Checking for Agent Depot updates", () => selfUpdate.check());
  switch (status.kind) {
    case "unsupported":
      output(`Self-update is unavailable: ${status.reason}`);
      if (status.installer === "mise") {
        output("Update it with mise:");
        output(`  mise use --global npm:${AGENT_DEPOT_PACKAGE_NAME ?? "@iseoane/agent-depot"}@latest`);
        output("If mise's minimum_release_age keeps an older version, set minimum_release_age = \"0s\" on this tool's entry in mise's config.");
        return 0;
      }
      output("For a persistent global installation, use the package manager that installed it:");
      output(`  npm install --global ${AGENT_DEPOT_PACKAGE_NAME ?? "@iseoane/agent-depot"}@latest`);
      output(`  pnpm add --global ${AGENT_DEPOT_PACKAGE_NAME ?? "@iseoane/agent-depot"}@latest`);
      output("For a one-off run, use:");
      output(`  npx ${AGENT_DEPOT_PACKAGE_NAME ?? "@iseoane/agent-depot"}@latest tui`);
      return 0;
    case "current":
      output(`Agent Depot ${status.current} is current`);
      return 0;
    case "ahead":
      output(`Agent Depot ${status.current} is newer than npm's latest ${status.latest}; refusing to downgrade`);
      return 0;
    case "available":
      output(`Preview: update Agent Depot from ${status.current} to ${status.latest}`);
      output(`  command: npm install --global --no-audit --no-fund --no-update-notifier --logs-max=0 --ignore-scripts --registry=https://registry.npmjs.org/ ${AGENT_DEPOT_PACKAGE_NAME ?? "@iseoane/agent-depot"}@${status.latest}`);
      output("  npm package scripts will not run; no elevated privileges will be requested");
      requireConfirmation(confirmed, "Self-update not confirmed; rerun with --yes after reviewing the preview");
      await progress.run(`Updating Agent Depot to ${status.latest}`, () => selfUpdate.apply(status.latest));
      output(`Updated Agent Depot to ${status.latest}; restart the CLI to use the new version`);
      return 0;
    default: {
      const _exhaustive: never = status;
      return _exhaustive;
    }
  }
}

async function runUpdate(
  argv: readonly string[],
  operations: SourceOperations,
  dependencies: CliDependencies,
  output: (line: string) => void,
  progress: Progress,
): Promise<number> {
  const options = parseUpdateOptions(argv);
  const projectRoot = options.project === undefined ? dependencies.projectRoot : await resolveProjectRootOption(options.project);
  const apps = dependencies.appOperations ?? createAppOperations({ homeDirectory: dependencies.homeDirectory });
  const packages = packageOperationsFor(dependencies, operations);
  const requestedPackages = options.scope === "user-global" && options.requestedPackages.length > 0
    ? await resolvePackageUpdateSelections(packages, options.requestedPackages)
    : [];
  let appUpdates: readonly AppUpdateCheck[] = [];
  let appCheckFailed = false;
  let packageUpdates: readonly PackageUpdateCheck[] = [];
  let packageCheckFailed = false;
  if (options.scope === "user-global") {
    try {
      appUpdates = await progress.run("Checking App updates", () => checkAppUpdates(apps));
    } catch (error) {
      appCheckFailed = true;
      output(`Error (Apps): ${error instanceof Error ? error.message : String(error)}`);
    }
    try {
      packageUpdates = await progress.run("Checking Package updates",
        () => packages.checkUpdates(requestedPackages.length === 0 ? undefined : requestedPackages), { mayPrompt: true });
    } catch (error) {
      packageCheckFailed = true;
      printEscapedText(`Error (Packages): ${error instanceof Error ? error.message : String(error)}`, output);
    }
  }
  let loaded: Awaited<ReturnType<typeof loadUpdates>> | undefined;
  try {
    loaded = await progress.run(`Checking ${options.scope} Skill updates`, () => loadUpdates({
      scope: options.scope,
      operations,
      ...(dependencies.homeDirectory === undefined ? {} : { homeDirectory: dependencies.homeDirectory }),
      ...(projectRoot === undefined ? {} : { projectRoot }),
      ...(dependencies.sourceAccess === undefined ? {} : { sourceAccess: dependencies.sourceAccess }),
      ...(dependencies.projectManifestStore === undefined ? {} : { projectManifestStore: dependencies.projectManifestStore }),
      ...(dependencies.installationOptions?.fileSystem === undefined ? {} : { installationFileSystem: dependencies.installationOptions.fileSystem }),
    }), { mayPrompt: true });
  } catch (error) {
    output(`Error (Skills, ${options.scope}): ${error instanceof Error ? error.message : String(error)}`);
  }
  if (loaded) {
    const { assessment, installed, context, projectTarget } = loaded;
    for (const line of projectTarget) output(line);
    const userGlobalInventory = options.action === "check" && options.scope === "user-global"
      ? await scanUserGlobalSkillInventory({ homeDirectory: context.projectRoot, managedInstallations: installed, reportWarning: output })
      : undefined;

    outputUpdateAssessment(assessment, options.scope, output, userGlobalInventory);
  }
  for (const item of appUpdates) {
    output(`App ${item.entry.recipe?.name ?? item.entry.file}: ${item.status}; installed ${item.installedVersion ?? "unknown"}; latest ${item.latestVersion ?? "unknown"}${item.reason ? `; ${item.reason}` : ""}`);
  }
  for (const item of packageUpdates) {
    printPackageLine(item.installed.selection, describePackageUpdateCheck(item), output);
  }
  if (!loaded) return 1;
  if (options.action === "check") {
    return appCheckFailed || packageCheckFailed ? 1 : 0;
  }
  const { assessment, context, projectTarget } = loaded;
  const selectedApps = options.all ? appUpdates.filter(item => item.status === "update available")
    : options.requestedApps.map(name => {
      const matches = appUpdates.filter(item => item.entry.recipe?.name === name);
      if (matches.length !== 1 || matches[0]!.status !== "update available") {
        throw new CliUsageError(`App ${JSON.stringify(name)} is unknown or not updateable`);
      }
      return matches[0]!;
    });
  const selectedPackages = options.all
    ? packageUpdates.filter(item => item.status === "update available")
    : selectPackageUpdateChecks(packageUpdates, requestedPackages);
  const appPlans = [];
  const packagePlans = [];
  let appFailed = appCheckFailed ? 1 : 0;
  let packageFailed = packageCheckFailed ? 1 : 0;
  for (const item of selectedApps) {
    try {
      const plan = await apps.planLifecycle(item.entry, "update", undefined, item);
      output(`Preview: update App ${item.entry.recipe!.name}: ${JSON.stringify(plan.argv ?? [])}; executable ${plan.executable ?? "unresolved"}; cwd ${plan.cwd}; environment ${plan.environment}`);
      if (plan.warning) output(plan.warning);
      for (const line of appThenLines(plan)) output(line);
      if (plan.manual) output(`Manual (never executed): ${plan.manual}`);
      appPlans.push(plan);
    } catch (error) {
      appFailed++;
      output(`App ${item.entry.recipe!.name}: preview failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  for (const item of selectedPackages) {
    try {
      const plan = await planWithRefresh(packages, item.installed.selection, "update", progress);
      const approval = await packages.approvalStatus(item.installed.selection, "update");
      describeLifecyclePlan(plan, approval, output);
      if (approval === "approved") {
        packagePlans.push(plan);
      } else {
        packageFailed++;
        printPackageLine(item.installed.selection, "needs approval for update", output);
      }
    } catch (error) {
      packageFailed++;
      printPackageLine(item.installed.selection, `preview failed: ${error instanceof Error ? error.message : String(error)}`, output);
    }
  }

  const selected = selectUpdateCandidates(assessment, options);
  const { plans, failures: previewFailures, nonCanonicalPaths } = selected.length === 0
    ? await previewUpdateCandidates(selected, context)
    : await progress.run("Previewing Skill updates", () => previewUpdateCandidates(selected, context), { mayPrompt: true });
  // The assessment output above can be long, so the previews restate the target.
  if (selected.length > 0) for (const line of projectTarget) output(line);
  // Successes and failures are reported in candidate order, as the preview runs.
  const failedIds = new Set(previewFailures.map(({ item }) => item.id));
  const plansById = new Map(plans.map((plan) => [plan.item.id, plan]));
  for (const item of selected) {
    const plan = plansById.get(item.id);
    if (plan !== undefined) {
      for (const line of describeUpdatePreview(plan, options.scope, context.projectRoot)) output(line);
    } else if (failedIds.has(item.id)) {
      const failure = previewFailures.find((candidate) => candidate.item.id === item.id)!;
      output(`Preview failed for ${JSON.stringify(item.id)}: ${failure.message}`);
    }
  }

  requireConfirmation(options.confirmed, "Update not confirmed; rerun with --yes after reviewing every candidate preview");
  const pathProblem = findPathConfirmationProblem(nonCanonicalPaths, options.confirmedPaths);
  if (pathProblem !== undefined) throw new CliUsageError(pathProblem);
  const result = selected.length === 0
    ? await applyConfirmedUpdates(selected, context, options.confirmedPaths)
    : await progress.run(`Updating ${selected.length} Skill${selected.length === 1 ? "" : "s"}`,
      () => applyConfirmedUpdates(selected, context, options.confirmedPaths), { mayPrompt: true });

  for (const { item } of previewFailures) {
    if (!result.failed.some((failed) => failed.id === item.id)) {
      output(`Preview failure was not selected for application: ${JSON.stringify(item.id)}`);
    }
  }
  for (const item of result.updated) {
    output(`Updated Skill ${JSON.stringify(item.selection.path)} (${item.id})`);
  }
  for (const item of result.failed) {
    output(`Failed Skill ${JSON.stringify(item.selection.path)} (${item.id}): ${item.error ?? "unknown error"}`);
  }
  let appUpdated = 0;
  for (const plan of appPlans) {
    try {
      const outcome = await progress.run(`Updating App ${plan.entry.recipe!.name}`, () => apps.executeLifecycle(plan, true));
      output(`App ${plan.entry.recipe!.name}: ${describeAppResult(outcome)}${outcome.reason ? `: ${outcome.reason}` : ""}`);
      if (outcome.status === "installed") appUpdated++;
      else {
        appFailed++;
        if (outcome.manual) {
          output(`Manual (never executed): ${outcome.manual}`);
          output(describeManualCompletion(plan));
        }
      }
    } catch (error) {
      appFailed++;
      output(`App ${plan.entry.recipe!.name}: failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  let packageUpdated = 0;
  for (const plan of packagePlans) {
    try {
      const outcome = await progress.run(`Updating Package ${formatPackageSelection(plan.selection)}`, () => packages.executeLifecycle(plan, true));
      printPackageLine(plan.selection, describePackageResult(outcome), output);
      if (outcome.status === "updated") {
        packageUpdated++;
      } else {
        packageFailed++;
      }
    } catch (error) {
      packageFailed++;
      printPackageLine(plan.selection, `failed: ${error instanceof Error ? error.message : String(error)}`, output);
    }
  }
  output(`Update summary: ${result.updated.length + appUpdated + packageUpdated} updated, ${result.failed.length + appFailed + packageFailed} failed`);
  return result.failed.length + appFailed + packageFailed === 0 ? 0 : 1;
}

function selectUpdateCandidates(
  assessment: Parameters<typeof selectUpdateBatch>[0],
  options: UpdateOptions,
): readonly UpdateBatchAssessmentItem[] {
  if (!options.all && !options.requested.length) return [];
  const requested = options.all
    ? "all" as const
    : resolveUpdateSelectionIds(assessment, options.requested);
  try {
    return selectUpdateBatch(assessment, requested);
  } catch (error) {
    if (error instanceof UpdateBatchSelectionError) throw new CliUsageError(error.message);
    throw error;
  }
}

async function resolvePackageUpdateSelections(
  packages: PackageOperations,
  requested: readonly string[],
): Promise<readonly PackageSelection[]> {
  const records = await packages.list();
  return Object.freeze(requested.map((value) => {
    const matches = records.filter((record) => packageSelectionMatches(record.selection, value));
    if (matches.length !== 1) {
      throw new CliUsageError(matches.length === 0
        ? `Unknown Package selection ${JSON.stringify(value)}`
        : `Package selection ${JSON.stringify(value)} is ambiguous`);
    }
    return matches[0]!.selection;
  }));
}

function selectPackageUpdateChecks(
  checks: readonly PackageUpdateCheck[],
  selections: readonly PackageSelection[],
): readonly PackageUpdateCheck[] {
  return Object.freeze(selections.map((selection) => {
    const label = formatPackageSelection(selection);
    const matches = checks.filter((check) => selectionKey(check.installed.selection) === selectionKey(selection));
    if (matches.length !== 1) {
      throw new CliUsageError(`Package ${JSON.stringify(label)} is unknown or not updateable`);
    }
    const match = matches[0]!;
    if (match.status === "unknown") {
      throw new CliUsageError(`Package ${JSON.stringify(label)} has unknown version status and is not updateable`);
    }
    if (match.status === "current") {
      throw new CliUsageError(`Package ${JSON.stringify(label)} has no available update`);
    }
    return match;
  }));
}

function parseUpdateOptions(argv: readonly string[]): UpdateOptions {
  const action = argv[0];
  if (action !== "check" && action !== "apply") {
    throw new CliUsageError(USAGE);
  }

  let scope: string | undefined;
  let project: string | undefined;
  let all = false;
  let confirmed = false;
  const requested: string[] = [];
  const requestedApps: string[] = [];
  const requestedPackages: string[] = [];
  const confirmedPaths: string[] = [];
  for (let index = 1; index < argv.length; index += 1) {
    switch (argv[index]) {
      case "--scope":
        scope = requireOptionValue(argv, ++index, "--scope");
        break;
      case "--project":
        project = requireOptionValue(argv, ++index, "--project");
        break;
      case "--confirm-path":
        confirmedPaths.push(normalizeConfirmedPath(requireOptionValue(argv, ++index, "--confirm-path")));
        break;
      case "--all":
        all = true;
        break;
      case "--app":
        requestedApps.push(requireOptionValue(argv, ++index, "--app"));
        break;
      case "--package":
        requestedPackages.push(requireOptionValue(argv, ++index, "--package"));
        break;
      case "--skill":
        requested.push(requireOptionValue(argv, ++index, "--skill"));
        break;
      case "--yes":
        confirmed = true;
        break;
      default:
        throw new CliUsageError(USAGE);
    }
  }

  if (scope !== "project" && scope !== "user-global") {
    throw new CliUsageError("Update scope must be explicit: use --scope project or --scope user-global");
  }
  if (project !== undefined && scope !== "project") throw new CliUsageError("--project only applies to --scope project");
  if (action === "check" && (all || requested.length > 0 || requestedApps.length > 0 || confirmed || confirmedPaths.length > 0)) {
    throw new CliUsageError("update check only accepts --scope and optional --package filters; use update apply to select and apply updates");
  }
  if (action === "apply" && (all === (requested.length + requestedApps.length + requestedPackages.length > 0))) {
    throw new CliUsageError("update apply requires exactly one selection mode: --all or one or more --skill/--app/--package values");
  }
  if (requestedApps.length && scope !== "user-global") throw new CliUsageError("Apps are user-global only");
  if (requestedPackages.length && scope !== "user-global") throw new CliUsageError("Packages are user-global only");
  if (new Set(requestedApps).size !== requestedApps.length) throw new CliUsageError("Duplicate App selection");
  if (new Set(requestedPackages).size !== requestedPackages.length) throw new CliUsageError("Duplicate Package selection");
  if (scope === "user-global" && confirmedPaths.length > 0) {
    throw new CliUsageError("--confirm-path only applies to --scope project");
  }
  return {
    action,
    scope: scope as "project" | "user-global",
    all,
    requested: Object.freeze(requested),
    requestedApps: Object.freeze(requestedApps),
    requestedPackages: Object.freeze(requestedPackages),
    confirmed,
    confirmedPaths: Object.freeze(confirmedPaths),
    ...(project === undefined ? {} : { project }),
  };
}

/** Normalizes a --confirm-path value like the relative path shown in the preview. */
function normalizeConfirmedPath(value: string): string {
  const normalized = path.posix.normalize(value);
  return normalized.length > 1 && normalized.endsWith("/") ? normalized.slice(0, -1) : normalized;
}

function resolveUpdateSelectionIds(
  assessment: UpdateBatchAssessment,
  requested: readonly string[],
): readonly (string | number)[] {
  return requested.map((value) => {
    const numeric = /^\d+$/u.test(value) ? Number(value) : undefined;
    if (numeric !== undefined && Number.isSafeInteger(numeric)) return numeric;
    if (assessment.items.some((item) => item.id === value)) return value;
    const matches = assessment.items.filter((item) => item.selection?.path === value);
    if (matches.length === 1) return matches[0]!.id;
    if (matches.length > 1) {
      throw new CliUsageError(`Skill path ${JSON.stringify(value)} is ambiguous; select its full update ID`);
    }
    throw new CliUsageError(`Unknown update Skill selection ${JSON.stringify(value)}`);
  });
}

function outputUpdateAssessment(
  assessment: UpdateBatchAssessment,
  scope: "project" | "user-global",
  output: (line: string) => void,
  userGlobalInventory?: UserGlobalSkillInventory,
): void {
  output(`Update check (scope: ${scope})`);
  output(`Updateable (${assessment.updateable.length}):`);
  for (const item of assessment.updateable) outputUpdateItem(item, output);
  output(`Current (${assessment.current.length}):`);
  for (const item of assessment.current) outputUpdateItem(item, output);
  output(`Unknown (${assessment.unknown.length}):`);
  for (const item of assessment.unknown) outputUpdateItem(item, output);
  if (userGlobalInventory === undefined) return;

  output(`Unmanaged (${userGlobalInventory.unmanaged.length}):`);
  for (const entry of userGlobalInventory.unmanaged) output(`  ${entry.path}`);
  if (userGlobalInventory.skipped.length === 0) return;

  output(`Skipped/unsafe entries (${userGlobalInventory.skipped.length}):`);
  for (const entry of userGlobalInventory.skipped) {
    output(`  ${entry.path}: ${entry.detail ?? entry.reason}`);
  }
  output("  Skipped/unsafe entries are not Unmanaged entries or removal candidates; inspect them manually.");
}

function outputUpdateItem(item: UpdateBatchAssessmentItem, output: (line: string) => void): void {
  const selection = item.selection as Partial<ProjectSkillSelection> | undefined;
  output(`  [${item.index}] ${item.id}${typeof selection?.path === "string" ? ` path=${selection.path}` : ""}: ${item.reason}`);
}

async function runInstall(
  argv: readonly string[],
  operations: SourceOperations,
  dependencies: CliDependencies,
  output: (line: string) => void,
  progress: Progress,
): Promise<void> {
  const options = parseInstallOptions(argv);
  const sourceAccess = dependencies.sourceAccess ?? defaultProjectSkillTreeAccess();
  if (options.scope === "user-global") {
    await runUserGlobalInstall(options, operations, dependencies, sourceAccess, output, progress);
    return;
  }

  const projectRoot = options.project === undefined
    ? path.resolve(dependencies.projectRoot ?? process.cwd())
    : await resolveProjectRootOption(options.project);
  const manifestStore = dependencies.projectManifestStore ?? new ProjectManifestStore(defaultProjectManifestPath(projectRoot));

  const context: ProjectInstallContext = { options, operations, dependencies, sourceAccess, output, progress, projectRoot, manifestStore };
  if (options.fromManifest) {
    await runManifestInstall(context);
    return;
  }
  await runSingleProjectInstall(context);
}

interface ProjectInstallContext {
  readonly options: InstallOptions;
  readonly operations: SourceOperations;
  readonly dependencies: CliDependencies;
  readonly sourceAccess: ProjectSkillTreeAccess;
  readonly output: (line: string) => void;
  readonly progress: Progress;
  readonly projectRoot: string;
  readonly manifestStore: ProjectManifestStore;
}

async function runManifestInstall(context: ProjectInstallContext): Promise<void> {
  const { options, operations, dependencies, sourceAccess, output, progress, projectRoot, manifestStore } = context;
  const manifest = await manifestStore.load();
  if (manifest.skills.length === 0) {
    throw new CliUsageError("The project manifest contains no selected Skills");
  }
  if (!options.portableV1) {
    throw new CliUsageError("Compatibility is not known for a manifest install; rerun with --portable-v1 after reviewing the Skill");
  }
  // A built-in Skill pinned to another Agent Depot cannot be reproduced here:
  // skip it with its reason and keep installing the others.
  const installable: ProjectSkillSelection[] = [];
  for (const selection of manifest.skills) {
    const mismatch = builtinPinMismatch(selection);
    if (mismatch === undefined) {
      installable.push(selection);
    } else {
      output(`Skipped ${selection.path}: ${mismatch}`);
    }
  }
  if (installable.length === 0) {
    throw new CliUsageError("Nothing to install: every Skill in the manifest is pinned to another Agent Depot version");
  }
  const skipped = manifest.skills.length - installable.length;
  if (skipped > 0) {
    output(`Skipped ${skipped} of ${manifest.skills.length} Skills pinned to another Agent Depot version`);
  }
  const resolved = await progress.run(`Resolving ${installable.length} manifest Skill${installable.length === 1 ? "" : "s"}`,
    () => resolveManifestSelections(installable, operations, sourceAccess, options.confirmed),
    { mayPrompt: installable.some((selection) => selection.source.kind !== "builtin") });
  if (resolved.some((item) => item.method !== undefined) && resolved.length > 1) {
    throw new SourceMetadataError("A batch install containing an external method is refused because command side effects cannot be rolled back safely; install that Skill separately");
  }
  // Inspect every physical destination before printing a confirmation preview.
  // Two different manifest selections can have different Source/path
  // identities while still resolving to the same basename directory.
  const inspections = await inspectManifestInstallations(resolved, projectRoot, sourceAccess, dependencies);
  for (const line of await describeProjectTarget(projectRoot, manifestStore.path)) output(line);
  for (let index = 0; index < resolved.length; index += 1) {
    const item = resolved[index]!;
    outputInstallPreview(item.selection, item.source, projectRoot, output, item.files, item.method, "project", inspections[index], options.overwrite, options.confirmed, dependencies.installationOptions?.platform ?? process.platform);
  }
  requireConfirmation(options.confirmed, "Installation not confirmed; rerun with --yes to continue");
  // The ownership guard reads every manifest record, including one this run
  // skipped, so a selection cannot mutate a path another record still claims.
  const protectedPaths = inspections.map((inspection, index) =>
    assertNoManagedInstallationOverlap(manifest.skills, resolved[index]!.selection, inspection, projectRoot, options.overwrite));
  for (const [index, inspection] of inspections.entries()) {
    rejectInstallationCollision(inspection, resolved[index]!.selection.hosts, options.overwrite);
  }

  const transactions: ProjectSkillInstallationTransaction[] = [];
  const installed: Array<{ readonly item: ResolvedManifestSelection; readonly result: ProjectSkillInstallationResult }> = [];
  let methodFailed = false;
  try {
    for (let index = 0; index < resolved.length; index += 1) {
      const item = resolved[index]!;
      const transaction = await progress.run(`Installing ${item.selection.path}`,
        () => installOne(item.selection, item.source, sourceAccess, projectRoot, dependencies, item.method, options.portableV1, item.files, item.resolvedVersion, options.confirmAdditionalHostExposure, options.overwrite, inspections[index], protectedPaths[index]),
        { mayPrompt: item.selection.source.kind !== "builtin" });
      if (transaction) {
        transactions.push(transaction);
        installed.push({ item, result: transaction.result });
      }
    }
    const nextManifest = parseProjectManifest({
      version: 1,
      skills: manifest.skills.map((selection) => {
        const installedSelection = installed.find(({ item }) =>
          JSON.stringify([item.selection.source, item.selection.path]) === JSON.stringify([selection.source, selection.path]),
        );
        return installedSelection === undefined
          ? selection
          : selectionWithInstallation(installedSelection.item.selection, installedSelection.result, projectRoot);
      }),
    });
    await manifestStore.save(nextManifest);
    for (const { item, result } of installed) {
      outputInstallationResult(result, projectRoot, output);
      try {
        await executeOrRejectMethod(item, operations, projectRoot);
      } catch (error) {
        methodFailed = true;
        throw externalMethodFailure(error);
      }
    }
  } catch (error) {
    if (methodFailed) {
      throw error;
    }
    await rollbackTransactions(transactions, error);
  }
}

async function runSingleProjectInstall(context: ProjectInstallContext): Promise<void> {
  const { options, operations, dependencies, sourceAccess, output, progress, projectRoot, manifestStore } = context;
  if (!options.sourceId || !options.skillPath || !options.version || options.hosts.length === 0) {
    throw new CliUsageError(INSTALL_USAGE);
  }
  const existing = await manifestStore.load();
  const request = { ...options, scope: "project" as const, sourceId: options.sourceId, skillPath: options.skillPath, version: options.version };
  const plan = await progress.run(`Resolving ${options.skillPath}`, () => planSingleInstall(
    request,
    { operations, sourceAccess, environment: dependencies, root: projectRoot, existing: existing.skills, recordedIn: manifestStore.path, manifestPath: manifestStore.path },
  ), { mayPrompt: readsGitSource(options) });
  outputSingleInstallPreview(plan, output);
  requireConfirmation(options.confirmed, "Installation not confirmed; rerun with --yes to continue");
  await progress.run(`Installing ${options.skillPath}`, () => executeSingleInstall(plan, async (record) => {
    await manifestStore.save(parseProjectManifest({ version: 1, skills: [...existing.skills, record] }));
  }, output), { mayPrompt: readsGitSource(options) });
  output(`Saved project manifest: ${manifestStore.path}`);
}

async function runUserGlobalInstall(
  options: InstallOptions,
  operations: SourceOperations,
  dependencies: CliDependencies,
  sourceAccess: ProjectSkillTreeAccess,
  output: (line: string) => void,
  progress: Progress,
): Promise<void> {
  if (options.fromManifest || !options.sourceId || !options.skillPath || !options.version || options.hosts.length === 0) {
    throw new CliUsageError(INSTALL_USAGE);
  }
  const { listUserGlobalInstallations, addUserGlobalInstallation } = operations;
  if (!listUserGlobalInstallations || !addUserGlobalInstallation) {
    throw new Error("Configured Source operations cannot manage user-global installation state");
  }
  const homeDirectory = path.resolve(dependencies.homeDirectory ?? homedir());
  const existing = await listUserGlobalInstallations.call(operations);
  const request = { ...options, scope: "user-global" as const, sourceId: options.sourceId, skillPath: options.skillPath, version: options.version };
  const plan = await progress.run(`Resolving ${options.skillPath}`, () => planSingleInstall(
    request,
    { operations, sourceAccess, environment: dependencies, root: homeDirectory, existing, recordedIn: "user-global state" },
  ), { mayPrompt: readsGitSource(options) });
  outputSingleInstallPreview(plan, output);
  requireConfirmation(options.confirmed, "Installation not confirmed; rerun with --yes to continue");
  await progress.run(`Installing ${options.skillPath}`,
    () => executeSingleInstall(plan, (record) => addUserGlobalInstallation.call(operations, record), output),
    { mayPrompt: readsGitSource(options) });
  output("Saved user-global installation state: shared Source state");
}

/** Refreshing or reading a non-built-in Source runs `git`, which may ask for credentials. */
function readsGitSource(options: InstallOptions): boolean {
  return options.sourceId !== BUILT_IN_SOURCE.id;
}

interface InstallOptions {
  readonly scope: "project" | "user-global";
  readonly fromManifest: boolean;
  readonly sourceId?: string;
  readonly skillPath?: string;
  readonly alias?: string;
  readonly hosts: readonly ProjectHost[];
  readonly version?: VersionPolicy;
  readonly ref?: string;
  readonly method?: unknown;
  readonly portableV1: boolean;
  readonly confirmed: boolean;
  readonly overwrite: boolean;
  readonly confirmAdditionalHostExposure: boolean;
  /** The `--project` value, project scope only. */
  readonly project?: string;
}
interface InstallDraft {
  scope?: string;
  project?: string;
  sourceId?: string;
  skillPath?: string;
  skillPathCount?: number;
  alias?: string;
  versionValue?: string;
  ref?: string;
  method?: unknown;
  fromManifest: boolean;
  portableV1: boolean;
  confirmed: boolean;
  overwrite: boolean;
  confirmAdditionalHostExposure: boolean;
  readonly hosts: ProjectHost[];
}

/** Appends the comma-separated `--host` value, rejecting unknown or repeated Hosts. */
function collectHosts(hosts: ProjectHost[], value: string): void {
  for (const host of value.split(",")) {
    if (!PROJECT_HOSTS.includes(host as ProjectHost) || hosts.includes(host as ProjectHost)) {
      throw new CliUsageError(`Unsupported or duplicate Host ${JSON.stringify(host)}`);
    }
    hosts.push(host as ProjectHost);
  }
}

const INSTALL_VALUE_OPTIONS = new Map<string, (draft: InstallDraft, value: string) => void>([
  ["--scope", (draft, value) => { draft.scope = value; }],
  ["--project", (draft, value) => { draft.project = value; }],
  ["--source", (draft, value) => { draft.sourceId = value; }],
  ["--skill", (draft, value) => { draft.skillPath = value; draft.skillPathCount = (draft.skillPathCount ?? 0) + 1; }],
  ["--as", (draft, value) => { draft.alias = value; }],
  ["--host", (draft, value) => { collectHosts(draft.hosts, value); }],
  ["--version", (draft, value) => { draft.versionValue = value; }],
  ["--ref", (draft, value) => { draft.ref = value; }],
  ["--method", (draft, value) => { draft.method = parseMethodOption(value); }],
]);

const INSTALL_FLAG_OPTIONS = new Map<string, (draft: InstallDraft) => void>([
  ["--manifest", (draft) => { draft.fromManifest = true; }],
  ["--portable-v1", (draft) => { draft.portableV1 = true; }],
  ["--yes", (draft) => { draft.confirmed = true; }],
  ["--overwrite", (draft) => { draft.overwrite = true; }],
  ["--confirm-additional-host", (draft) => { draft.confirmAdditionalHostExposure = true; }],
]);

function parseInstallOptions(argv: readonly string[]): InstallOptions {
  const draft: InstallDraft = {
    fromManifest: false,
    portableV1: false,
    confirmed: false,
    overwrite: false,
    confirmAdditionalHostExposure: false,
    hosts: [],
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    const applyValue = INSTALL_VALUE_OPTIONS.get(argument);
    const applyFlag = INSTALL_FLAG_OPTIONS.get(argument);
    if (applyValue) {
      applyValue(draft, requireOptionValue(argv, ++index, argument));
    } else if (applyFlag) {
      applyFlag(draft);
    } else {
      throw new CliUsageError(INSTALL_USAGE);
    }
  }
  return finalizeInstallOptions(draft);
}

function finalizeInstallOptions(draft: InstallDraft): InstallOptions {
  const { scope, sourceId, skillPath, alias, versionValue, ref, method, fromManifest, hosts, overwrite } = draft;
  if (scope !== "project" && scope !== "user-global") {
    throw new CliUsageError("Installation scope must be explicit: use --scope project or --scope user-global");
  }
  if (draft.project !== undefined && scope !== "project") {
    throw new CliUsageError("--project only applies to --scope project");
  }
  if (alias !== undefined && !isValidSkillAliasName(alias)) {
    throw new CliUsageError("--as must be a lowercase kebab-case name of 1 to 64 characters");
  }
  if (fromManifest && alias !== undefined) {
    throw new CliUsageError("--as cannot be combined with --manifest; install one Skill at a time");
  }
  if (alias !== undefined && skillPath === undefined) {
    throw new CliUsageError("--as requires one --skill selection");
  }
  if (alias !== undefined && (draft.skillPathCount ?? 0) > 1) {
    throw new CliUsageError("--as installs one Skill at a time; pass a single --skill selection");
  }
  const selectsSkill = sourceId !== undefined || skillPath !== undefined || ref !== undefined || hosts.length > 0;
  if (fromManifest) {
    if (scope !== "project") {
      throw new CliUsageError("--manifest is only supported with --scope project");
    }
    if (selectsSkill || versionValue !== undefined || method !== undefined) {
      throw new CliUsageError("--manifest cannot be combined with --source, --skill, --host, --version, --ref, or --method");
    }
  } else if (versionValue === undefined) {
    throw new CliUsageError(selectsSkill ? "--version is required for a selected Skill" : INSTALL_USAGE);
  }
  return {
    scope,
    fromManifest,
    sourceId,
    skillPath,
    ...(alias === undefined ? {} : { alias }),
    hosts: Object.freeze(hosts),
    version: versionValue === undefined ? undefined : parseVersionOption(versionValue),
    ref,
    method,
    portableV1: draft.portableV1,
    confirmed: draft.confirmed,
    overwrite,
    confirmAdditionalHostExposure: draft.confirmAdditionalHostExposure,
    ...(draft.project === undefined ? {} : { project: draft.project }),
  };
}

function parseMethodOption(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch (error) {
    const detail = error instanceof Error ? `: ${error.message}` : "";
    throw new CliUsageError(`--method must be valid JSON${detail}`);
  }
}

function parseVersionOption(value: string): VersionPolicy {
  if (value === "latest") {
    return { policy: "latest" };
  }
  const version = value.startsWith("fixed:") ? value.slice("fixed:".length) : value;
  if (!isValidFixedVersion(version)) {
    throw new CliUsageError("--version fixed:<value> must provide a non-empty version without whitespace or control characters");
  }
  return { policy: "fixed", version };
}

function requireOptionValue(argv: readonly string[], index: number, option: string): string {
  const value = argv[index];
  if (!value || value.startsWith("--")) {
    throw new CliUsageError(`Missing value for ${option}`);
  }
  return value;
}

async function resolveManifestSelections(
  selections: readonly ProjectSkillSelection[],
  operations: SourceOperations,
  sourceAccess: ProjectSkillTreeAccess,
  confirmed: boolean,
): Promise<readonly ResolvedManifestSelection[]> {
  const resolved: ResolvedManifestSelection[] = [];
  // Skills of one Source and ref share its refresh, so they are also read from the same commit.
  const refreshed = new Map<string, Source>();
  for (const selection of selections) {
    const initialSource = operations.resolveProjectSource
      ? await operations.resolveProjectSource(selection.source)
      : resolveProjectSource(selection.source);
    const key = initialSource.kind === "git" ? `${initialSource.url}\0${gitSourceSelection(initialSource)}` : initialSource.id;
    const source = refreshed.get(key) ?? await refreshResolvedSource(operations, selection.source, initialSource, confirmed);
    refreshed.set(key, source);
    resolved.push(await resolveSelection(selection, source, operations, sourceAccess));
  }
  return Object.freeze(resolved);
}

async function inspectManifestInstallations(
  resolved: readonly ResolvedManifestSelection[],
  projectRoot: string,
  sourceAccess: ProjectSkillTreeAccess,
  dependencies: CliDependencies,
): Promise<readonly ProjectSkillInstallationInspection[]> {
  const inspections: ProjectSkillInstallationInspection[] = [];
  const owners = new Map<string, string>();
  for (const item of resolved) {
    const inspection = await inspectProjectSkillInstallation({
      selection: item.selection,
      source: item.source,
      previewTree: item.files,
      portableV1: true,
      resolvedVersion: item.resolvedVersion,
    }, {
      projectRoot,
      sourceAccess,
      ...dependencies.installationOptions,
    });
    // Reserve both known Host paths, not only the currently selected target:
    // a later adoption decision may choose either physical location.
    for (const candidate of [inspection.canonicalPath, inspection.claudePath]) {
      const normalized = path.resolve(candidate);
      const previous = owners.get(normalized);
      if (previous !== undefined) {
        throw new CliUsageError(
          `Manifest selections ${JSON.stringify(previous)} and ${JSON.stringify(item.selection.path)} resolve to the same physical installation target ${JSON.stringify(normalized)}; remove one record before confirmation; no path was changed`,
        );
      }
      owners.set(normalized, item.selection.path);
    }
    inspections.push(inspection);
  }
  return Object.freeze(inspections);
}

function requireConfirmation(confirmed: boolean, message: string): void {
  if (!confirmed) {
    throw new CliUsageError(message);
  }
}

function formatSource(source: Source): string {
  if (source.kind === "builtin") {
    return `${source.id}\tbuiltin\t${source.name}\tread-only`;
  }
  return `${source.id}\tgit\t${source.url}`;
}

function formatCandidate(candidate: SkillCandidate): string {
  const description = candidate.description.replace(/[\r\n]+/gu, "\\n");
  return `Candidate: ${candidate.sourceId}\t${candidate.path}\t${candidate.name}\t${description}`;
}

function formatDiscoveryError(error: unknown): string {
  const message = error instanceof Error ? error.message : "unknown discovery error";
  if (error instanceof SourceNotFoundError) {
    return `${message}. Run \`agent-depot source list\` and pass a registered Source ID`;
  }
  if (message.startsWith("Git Source mirror is not available:")) {
    return `${message}. Refresh the selected Git Source with \`agent-depot source refresh <source-id> --yes\` before discovering`;
  }
  return message;
}

function requireArgumentCount(values: readonly string[], expected: number, usage: string): void {
  if (values.length !== expected) {
    throw new CliUsageError(`Usage: agent-depot ${usage}`);
  }
}

function requireSourceIds(sourceIds: readonly string[]): void {
  if (sourceIds.length === 0) {
    throw new CliUsageError(DISCOVER_USAGE);
  }
}

function isEntrypoint(): boolean {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntrypoint()) {
  // Speeds up the modules loaded from here on, mainly the TUI; a failure is only a returned status.
  enableCompileCache();
  runCli().then((exitCode) => {
    process.exitCode = exitCode;
  });
}
