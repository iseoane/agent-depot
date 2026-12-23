import path from "node:path";

import { assertSkillNotAppOwned, type AppOwnedSkillOptions } from "./app-owned-skills.js";
import {
  assertSkillNotPackageOwned,
  loadPackageOwnedSkillFilter,
  type PackageOwnedSkillOptions,
} from "./package-owned-skills.js";

import { pathsOverlap } from "./path-safety.js";
import { describeProjectTarget } from "./project-target.js";
import {
  claudeLinkTypeName,
  inspectProjectSkillInstallation,
  installName,
  installProjectSkillTransaction,
  existingLinkTypeName,
  isValidSkillAliasName,
  planProjectSkillOverwrite,
  ProjectInstallationError,
  validateProjectSkillInstallationPreview,
  type ProjectInstallationOptions,
  type ProjectSkillInstallationInspection,
  type ProjectSkillInstallationResult,
  type ProjectSkillInstallationTransaction,
  type ProjectSkillOverwriteAction,
  type ProjectSkillOverwritePlan,
  type ProjectSkillTreeAccess,
} from "./project-installation.js";
import {
  AGENT_DEPOT_PACKAGE_VERSION,
  defaultProjectManifestPath,
  parseProjectManifest,
  type ProjectHost,
  type ProjectSkillSelection,
  type ProjectSource,
  type ResolvedVersionEvidence,
  type VersionPolicy,
} from "./project-manifest.js";
import { createSourceContentAccess, type SkillTreeFile } from "./skill-discovery.js";
import { relativeProjectPath, selectionWithInstallation } from "./skill-update.js";
import {
  executeSourceInstallationMethod,
  parseSourceInstallationMethod,
  resolveProjectSource,
  SourceNotFoundError,
  type Source,
  type SourceInstallationMethod,
  type SourceOperations,
} from "./sources.js";
import { CliUsageError } from "./usage-error.js";

/**
 * Shared install flow for one Skill selection (project or user-global):
 * resolve, inspect, preview, then execute. Used by the CLI and the TUI.
 */

const INSTALL_USAGE = "Usage: agent-depot install --scope <project|user-global> --source <id> --skill <path> [--as <name>] --host <host>... --version <latest|version> [--ref <git-ref>] [--method <json>] --portable-v1 [--overwrite --yes] [--confirm-additional-host] [--project <path>]";

/** Installation options that are not part of the Skill selection. */
export interface InstallOptionsSubset {
  readonly hosts: readonly ProjectHost[];
  readonly ref?: string;
  readonly method?: unknown;
  readonly portableV1: boolean;
  readonly confirmed: boolean;
  readonly overwrite: boolean;
  readonly confirmAdditionalHostExposure: boolean;
}

/** The part of the CLI dependencies the install flow needs. */
export interface InstallEnvironment extends AppOwnedSkillOptions, PackageOwnedSkillOptions {
  readonly installationOptions?: Omit<ProjectInstallationOptions, "projectRoot" | "sourceAccess">;
}


export type InstallSelectionOptions = InstallOptionsSubset & {
  readonly sourceId: string;
  readonly skillPath: string;
  readonly version: VersionPolicy;
  readonly alias?: string;
};

export async function selectInstallSource(
  options: InstallSelectionOptions,
  operations: SourceOperations,
): Promise<{ source: Source; projectSource: ProjectSource; selection: ProjectSkillSelection }> {
  if (options.alias !== undefined && !isValidSkillAliasName(options.alias)) {
    throw new CliUsageError("--as must be a lowercase kebab-case name of 1 to 64 characters");
  }
  const source = await findSource(operations, options.sourceId);
  const projectSource = projectSourceFromSource(source, options.ref, options.version);
  if (projectSource.kind === "builtin" && options.version.policy === "fixed" &&
    AGENT_DEPOT_PACKAGE_VERSION !== undefined && options.version.version !== AGENT_DEPOT_PACKAGE_VERSION) {
    throw new CliUsageError(
      `--version fixed:${options.version.version} must equal the current Agent Depot package version ${JSON.stringify(AGENT_DEPOT_PACKAGE_VERSION)}; ${JSON.stringify(options.version.version)} cannot be reproduced by this package`,
    );
  }
  const selection = parseProjectManifest({
    version: 1,
    skills: [{
      source: projectSource,
      path: options.skillPath,
      version: options.version,
      hosts: options.hosts,
      ...(options.alias === undefined ? {} : { alias: options.alias }),
      ...(options.method === undefined ? {} : { methods: { install: options.method } }),
    }],
  }).skills[0];
  if (!selection) {
    throw new CliUsageError(INSTALL_USAGE);
  }
  if (!options.portableV1) {
    throw new CliUsageError("Compatibility is not known; rerun with --portable-v1 after reviewing the Skill");
  }
  return { source, projectSource, selection };
}

export async function resolveInstallInspection(
  selection: ProjectSkillSelection,
  source: Source,
  projectSource: ProjectSource,
  installationRoot: string,
  options: InstallOptionsSubset,
  operations: SourceOperations,
  dependencies: InstallEnvironment,
  sourceAccess: ProjectSkillTreeAccess,
) {
  const initialResolvedSource = projectSource.kind === "builtin"
    ? source
    : operations.resolveProjectSource
      ? await operations.resolveProjectSource(projectSource)
      : resolveProjectSource(projectSource);
  const resolvedSource = await refreshResolvedSource(operations, projectSource, initialResolvedSource, options.confirmed);
  const resolved = await resolveSelection(selection, resolvedSource, operations, sourceAccess);
  const installationInspection = await inspectProjectSkillInstallation({
    selection,
    source: resolvedSource,
    previewTree: resolved.files,
    portableV1: options.portableV1,
    confirmAdditionalHostExposure: options.confirmAdditionalHostExposure,
    resolvedVersion: resolved.resolvedVersion,
  }, {
    projectRoot: installationRoot,
    sourceAccess,
    ...dependencies.installationOptions,
  });
  return { resolvedSource, resolved, installationInspection };
}

export interface ResolvedManifestSelection {
  readonly selection: ProjectSkillSelection;
  readonly source: Source;
  readonly files: readonly SkillTreeFile[];
  readonly resolvedVersion?: ResolvedVersionEvidence;
  readonly method?: SourceInstallationMethod;
}

export async function resolveSelection(
  selection: ProjectSkillSelection,
  source: Source,
  operations: SourceOperations,
  sourceAccess: ProjectSkillTreeAccess,
): Promise<ResolvedManifestSelection> {
  const preview = await readPreviewTree(sourceAccess, source, selection);
  await validateProjectSkillInstallationPreview({
    selection,
    source,
    previewTree: preview.files,
    portableV1: true,
  }, sourceAccess);
  // An explicitly configured method is authoritative. Avoid reading source metadata
  // when it is present so an invalid fallback cannot override user intent.
  const method = selection.methods?.install ?? await readStructuredMethod(operations, source, selection.path, preview.files);
  // The default Source access returns this evidence with the immutable tree. The
  // resolver fallback preserves compatibility for embedders with the older seam.
  const resolvedVersion = preview.resolvedVersion
    ?? await operations.resolveSourceVersion?.(source)
    ?? (source.kind === "builtin" && AGENT_DEPOT_PACKAGE_VERSION !== undefined
      ? Object.freeze({ kind: "builtin-package", version: AGENT_DEPOT_PACKAGE_VERSION })
      : undefined);
  return Object.freeze({ selection, source, files: preview.files, resolvedVersion, method });
}

export interface PreviewTree {
  readonly files: readonly SkillTreeFile[];
  readonly resolvedVersion?: ResolvedVersionEvidence;
}

export async function refreshResolvedSource(
  operations: SourceOperations,
  projectSource: ProjectSource,
  source: Source,
  confirmed: boolean,
): Promise<Source> {
  if (!confirmed || source.kind === "builtin" || !operations.refreshProjectSource) {
    return source;
  }
  const refreshed = await operations.refreshProjectSource(projectSource);
  if (refreshed.kind !== source.kind || refreshed.id !== source.id ||
    (refreshed.kind === "git" && source.kind === "git" && refreshed.url !== source.url)) {
    throw new Error(`Refreshed Source identity changed from ${JSON.stringify(source.id)} to ${JSON.stringify(refreshed.id)}; no installation was attempted`);
  }
  return refreshed;
}

export async function readPreviewTree(
  sourceAccess: ProjectSkillTreeAccess,
  source: Source,
  selection: ProjectSkillSelection,
): Promise<PreviewTree> {
  const captured = sourceAccess.readSkillTreeSnapshot
    ? await sourceAccess.readSkillTreeSnapshot(source, selection.path)
    : { files: await sourceAccess.readSkillTree(source, selection.path) };
  const prefix = `${selection.path}/`;
  const files = captured.files;
  if (!files.some((file) => file.path === `${selection.path}/SKILL.md`)) {
    throw new Error(`Selected Skill ${JSON.stringify(selection.path)} does not contain SKILL.md`);
  }
  const seen = new Set<string>();
  const snapshot = files.map((file) => {
    const relativePath = file.path.slice(prefix.length);
    if (!file.path.startsWith(prefix) || !isSafePreviewPath(relativePath) || seen.has(relativePath)) {
      throw new Error(`Selected Skill returned an unsafe or duplicate file path: ${JSON.stringify(file.path)}`);
    }
    seen.add(relativePath);
    return Object.freeze({
      path: file.path,
      content: Uint8Array.from(file.content),
      executable: file.executable,
    });
  });
  return Object.freeze({ files: Object.freeze(snapshot), resolvedVersion: captured.resolvedVersion });
}

export function isSafePreviewPath(value: string): boolean {
  if (!value || value.includes("\\") || path.posix.isAbsolute(value)) {
    return false;
  }
  const normalized = path.posix.normalize(value);
  return normalized === value && normalized !== "." && normalized !== ".." && !normalized.startsWith("../") &&
    normalized.split("/").every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

export async function readStructuredMethod(
  operations: SourceOperations,
  source: Source,
  skillPath: string,
  previewTree: readonly SkillTreeFile[],
): Promise<SourceInstallationMethod | undefined> {
  if (!operations.readInstallationMethod) {
    return undefined;
  }
  const metadata = await operations.readInstallationMethod(source, skillPath, previewTree);
  return metadata === undefined ? undefined : parseSourceInstallationMethod(metadata);
}

export function outputInstallPreview(
  selection: ProjectSkillSelection,
  source: Source,
  projectRoot: string,
  output: (line: string) => void,
  files: readonly SkillTreeFile[],
  method: SourceInstallationMethod | undefined,
  scope: "project" | "user-global",
  inspection: ProjectSkillInstallationInspection | undefined,
  overwrite: boolean,
  confirmed: boolean,
  platform: NodeJS.Platform,
  managedRefusal?: string,
): void {
  const linkName = claudeLinkTypeName(platform);
  const skillName = installName(selection);
  const canonicalPath = path.join(projectRoot, ".agents", "skills", skillName);
  const claudePath = path.join(projectRoot, ".claude", "skills", skillName);
  const overwriteOutcome = inspection?.collision === undefined ? undefined : overwriteOutcomeFor(inspection, selection.hosts);
  const refusal = managedRefusal ?? (overwriteOutcome !== undefined && "refusal" in overwriteOutcome ? overwriteOutcome.refusal : undefined);
  const writePlan = overwrite && refusal === undefined && overwriteOutcome !== undefined && "plan" in overwriteOutcome ? overwriteOutcome.plan : undefined;
  const canonicalInstalled = writePlan?.actions.some((action) =>
    action.path === canonicalPath && (action.kind === "install" || action.kind === "replace-with-backup")) === true;
  output(`Preview: reconcile Skill ${JSON.stringify(skillName)} from ${source.id} (destination determined by safe inspection)`);
  if (selection.alias !== undefined) {
    output(`  alias: ${JSON.stringify(selection.alias)} -> folder ${path.posix.join(".agents", "skills", skillName)}${selection.hosts.includes("claude") ? `; Claude link ${path.posix.join(".claude", "skills", skillName)}` : ""}`);
    output(`  name rewrite: SKILL.md frontmatter name -> ${JSON.stringify(selection.alias)}; other bytes are unchanged`);
  }
  output(`  scope: ${scope}; hosts: ${selection.hosts.join(",")}; version policy: ${formatVersionPolicy(selection.version)}`);
  if (inspection) {
    output(`  target: ${inspection.targetPath}`);
    if (inspection.collision) {
      output(`  COLLISION: ${inspection.collision.path} (${inspection.collision.reason})`);
      if (refusal !== undefined) {
        output(`  overwrite: refused; ${refusal}`);
        output("  collision handling: fail-closed; the refusal above stands and no path will be changed");
      } else if (writePlan !== undefined) {
        const replaced = writePlan.actions.filter((action) => action.kind === "replace-with-backup");
        const singleTarget = writePlan.actions.length === 1 && replaced.length === 1 && replaced[0]?.path === inspection.targetPath;
        if (singleTarget) {
          output(`  overwrite backup: old Skill will be moved to a retained backup at ${backupPreviewPath(inspection.targetPath)} (generated at transaction time; never pruned automatically)`);
        } else {
          output("  overwrite plan:");
          for (const action of writePlan.actions) output(`    ${describeOverwriteAction(action, inspection, linkName)}`);
        }
        if (confirmed) {
          output("  collision handling: target will be replaced because --overwrite --yes was supplied");
        } else {
          output("  collision handling: fail-closed; no path will be changed without --yes; rerun with --overwrite --yes to apply the overwrite plan");
          output(singleTarget
            ? `  if confirmed: old Skill would be moved to a retained backup at ${backupPreviewPath(inspection.targetPath)}`
            : "  if confirmed: every path listed above would change as described");
        }
      } else {
        output("  collision handling: fail-closed; no path will be changed; explicit overwrite requires --overwrite --yes");
      }
    } else if (inspection.locations.some((location) => location.status === "identical")) {
      output("  collision status: existing content is identical and can be adopted without replacement");
    } else {
      output("  collision status: target is absent and will be created");
    }
  }
  output(confirmed
    ? "  confirmation: --yes supplied; changes remain subject to final safety checks"
    : "  confirmation: no --yes supplied; zero files or installation state will be changed");
  output("  intended filesystem changes:");
  const singleReplacement = writePlan?.actions.length === 1 && writePlan.actions[0]?.kind === "replace-with-backup" &&
    writePlan.actions[0].path === inspection?.targetPath;
  if (writePlan !== undefined && inspection !== undefined && singleReplacement) {
    output(`    replace the colliding target at ${inspection.targetPath}, retain a backup of the existing Skill at ${backupPreviewPath(inspection.targetPath)}, and install the selected source files`);
  } else if (writePlan !== undefined) {
    output("    apply the overwrite plan above in order; no other path changes");
  } else if (refusal !== undefined) {
    output("    nothing; the overwrite is refused");
  } else {
    output("    reconcile the selected source files below: adopt identical files, create missing files, and refuse conflicts");
  }
  output("  selected source files:");
  const fileAction = refusal !== undefined
    ? "not written; the overwrite is refused"
    : canonicalInstalled ? "install into the replacement target"
      : writePlan !== undefined ? "kept in the identical canonical tree; only the Claude location changes" : "adopt if identical, create if missing";
  for (const file of files) {
    output(`    ${file.path} (${file.content.byteLength} bytes${file.executable ? ", executable" : ""}; ${fileAction})`);
  }
  output(`  possible ${scope} locations:`);
  output(`    ${canonicalPath} (canonical Host location; safe inspection determines whether this is used)`);
  if (selection.hosts.includes("claude")) {
    output(`    ${claudePath} (Claude Host location; fresh install exposes the canonical location by ${linkName} with --yes)`);
  }
  if (method) {
    const cwd = path.resolve(projectRoot, method.cwd ?? ".");
    output(`  run external method: argv=${JSON.stringify(method.argv)} executable=${JSON.stringify(method.argv[0])} args=${JSON.stringify(method.argv.slice(1))} cwd=${JSON.stringify(cwd)}`);
  }
}

/** The overwrite plan the core accepts for a colliding inspection, or the refusal that blocks it. */
export function overwriteOutcomeFor(
  inspection: ProjectSkillInstallationInspection,
  hosts: readonly ProjectHost[],
): { readonly plan: ProjectSkillOverwritePlan } | { readonly refusal: string } {
  try {
    return { plan: planProjectSkillOverwrite(inspection, hosts) };
  } catch (error) {
    if (!(error instanceof ProjectInstallationError)) throw error;
    return { refusal: error.message };
  }
}

function describeOverwriteAction(
  action: ProjectSkillOverwriteAction,
  inspection: ProjectSkillInstallationInspection,
  linkName: "directory junction" | "directory symlink",
): string {
  switch (action.kind) {
    case "install":
      return `install the selected source files at ${action.path}`;
    case "replace-with-backup":
      return action.path === inspection.canonicalPath
        ? `replace the colliding target at ${action.path}, retain a backup of the existing Skill at ${backupPreviewPath(action.path)}, and install the selected source files`
        : `replace the Claude Skill directory at ${action.path} with a ${linkName} to ${inspection.canonicalPath}, retain a backup of the existing Skill at ${backupPreviewPath(action.path)}`;
    case "replace-link":
      return `replace the Claude ${existingLinkTypeName(action.linkType)} at ${action.path} (current target: ${action.linkTarget}) with a ${linkName} to ${inspection.canonicalPath}; the old link holds no data and is not backed up`;
    case "keep-link":
      return `keep the Claude ${existingLinkTypeName(action.linkType)} at ${action.path} (already points to ${inspection.canonicalPath})`;
    case "create-link":
      return `create the Claude ${linkName} at ${action.path} -> ${inspection.canonicalPath}`;
  }
}

export function backupPreviewPath(targetPath: string): string {
  return path.join(path.dirname(targetPath), ".agent-depot-backup-<generated-suffix>");
}

export function assertNoManagedInstallationOverlap(
  managed: readonly ProjectSkillSelection[],
  selection: ProjectSkillSelection,
  inspection: ProjectSkillInstallationInspection,
  projectRoot: string,
  overwrite: boolean,
): readonly string[] {
  const protectedPaths = managed
    .filter((candidate) => !sameSelectionIdentity(candidate, selection))
    .flatMap((candidate) => candidate.installation?.path === undefined
      ? []
      : [path.resolve(projectRoot, ...candidate.installation.path.split("/"))]);
  if (!overwrite) return Object.freeze(protectedPaths);
  const mutatedPaths = inspection.locations
    .filter((location) => location.status !== "missing" || location.path === inspection.canonicalPath)
    .map((location) => location.path);
  const conflicting = protectedPaths.find((candidate) =>
    mutatedPaths.some((mutated) => pathsOverlap(path.resolve(candidate), path.resolve(mutated))));
  if (conflicting !== undefined) {
    throw new CliUsageError(
      `Cannot overwrite ${JSON.stringify(inspection.targetPath)} because it overlaps the managed installation ${JSON.stringify(conflicting)} belonging to another Source/Skill selection; no path was changed.`,
    );
  }
  return Object.freeze(protectedPaths);
}

export function sameSelectionIdentity(left: ProjectSkillSelection, right: ProjectSkillSelection): boolean {
  return JSON.stringify([left.source, left.path]) === JSON.stringify([right.source, right.path]);
}

/** Why an overwrite is refused because its target overlaps a path another managed selection owns, or undefined when it may proceed. */
export function managedOverlapRefusal(
  existing: readonly ProjectSkillSelection[],
  selection: ProjectSkillSelection,
  inspection: ProjectSkillInstallationInspection,
  root: string,
): string | undefined {
  try {
    assertNoManagedInstallationOverlap(existing, selection, inspection, root, true);
    return undefined;
  } catch (error) {
    if (error instanceof CliUsageError) return error.message;
    throw error;
  }
}

export function rejectInstallationCollision(
  inspection: ProjectSkillInstallationInspection,
  hosts: readonly ProjectHost[],
  overwrite: boolean,
): void {
  if (!inspection.collision) return;
  if (overwrite) {
    // The plan decides every overwrite: accepting here exactly what the
    // transaction executes keeps a link replacement or a kept link from being
    // refused as an unsafe target.
    try {
      planProjectSkillOverwrite(inspection, hosts);
      return;
    } catch (error) {
      if (!(error instanceof ProjectInstallationError)) throw error;
      throw new CliUsageError(error.message);
    }
  }
  const detail = `Cannot install because ${JSON.stringify(inspection.collision.path)} has a ${inspection.collision.reason} collision; no path was changed.`;
  if (inspection.collision.reason !== "missing-file" && inspection.collision.reason !== "extra-file" && inspection.collision.reason !== "content-mismatch") {
    throw new CliUsageError(`${detail} Unsafe targets cannot be overwritten.`);
  }
  throw new CliUsageError(`${detail} Explicit overwrite requires --overwrite --yes.`);
}

export function formatVersionPolicy(version: VersionPolicy): string {
  return version.policy === "latest" ? "latest" : `fixed:${version.version}`;
}

export function outputInstallationResult(
  result: ProjectSkillInstallationResult,
  projectRoot: string,
  output: (line: string) => void,
): void {
  const locations = result.adopted
    ? result.adoptedPaths
    : [result.canonicalPath];
  const rendered = locations.map((location) => relativeProjectPath(projectRoot, location)).join(", ");
  output(`${result.adopted ? "Adopted" : "Installed"} Skill ${JSON.stringify(result.skillName)} at ${rendered}`);
  for (const backupPath of result.backupPaths) {
    output(`  Persistent backup retained at ${backupPath}`);
  }
}

export async function installOne(
  selection: ProjectSkillSelection,
  source: Source,
  sourceAccess: ProjectSkillTreeAccess,
  projectRoot: string,
  dependencies: InstallEnvironment,
  method: SourceInstallationMethod | undefined,
  portableV1: boolean,
  files: readonly SkillTreeFile[],
  resolvedVersion: ResolvedVersionEvidence | undefined,
  confirmAdditionalHostExposure: boolean,
  overwrite: boolean,
  inspection?: ProjectSkillInstallationInspection,
  protectedPaths: readonly string[] = [],
): Promise<ProjectSkillInstallationTransaction> {
  return installProjectSkillTransaction({
    selection,
    source,
    previewTree: files,
    portableV1,
    resolvedVersion,
    confirmAdditionalHostExposure,
    overwrite,
    ...(inspection === undefined ? {} : { inspection }),
    protectedPaths,
  }, {
    projectRoot,
    sourceAccess,
    ...dependencies.installationOptions,
  });
}

export async function executeOrRejectMethod(
  item: ResolvedManifestSelection,
  operations: SourceOperations,
  projectRoot: string,
): Promise<void> {
  if (!item.method) {
    return;
  }
  const context = { source: item.source, skillPath: item.selection.path, projectRoot };
  if (operations.executeInstallationMethod) await operations.executeInstallationMethod(item.method, context);
  else await executeSourceInstallationMethod(item.method, context);
}

export function externalMethodFailure(error: unknown): Error {
  const detail = error instanceof Error ? error.message : String(error);
  return new Error(
    `External installation method failed after installation and manifest persistence; ` +
    `installed files were retained because method side effects cannot be rolled back: ${detail}`,
  );
}

export async function rollbackTransactions(
  transactions: readonly ProjectSkillInstallationTransaction[],
  original: unknown,
): Promise<never> {
  const rollbackErrors: string[] = [];
  for (const transaction of [...transactions].reverse()) {
    try {
      await transaction.rollback();
    } catch (error) {
      rollbackErrors.push(error instanceof Error ? error.message : String(error));
    }
  }
  if (rollbackErrors.length > 0) {
    const message = original instanceof Error ? original.message : String(original);
    throw new Error(`${message}; batch rollback failed: ${rollbackErrors.join("; ")}`);
  }
  throw original;
}

export function defaultProjectSkillTreeAccess(): ProjectSkillTreeAccess {
  const access = createSourceContentAccess();
  if (!access.readSkillTree) {
    throw new Error("Configured Source content access cannot read complete Skill trees");
  }
  return {
    readSkillTree: (source, skillPath) => access.readSkillTree!(source, skillPath),
    ...(access.readSkillTreeSnapshot === undefined
      ? {}
      : { readSkillTreeSnapshot: (source: Source, skillPath: string) => access.readSkillTreeSnapshot!(source, skillPath) }),
    ...(access.ensureSkillContents === undefined
      ? {}
      : { ensureSkillContents: (source: Source, skillPaths: readonly string[]) => access.ensureSkillContents!(source, skillPaths) }),
  };
}

export function projectSourceFromSource(source: Source, ref: string | undefined, version: VersionPolicy): ProjectSource {
  if (source.kind === "builtin") {
    if (ref !== undefined) {
      throw new CliUsageError("The built-in Source does not support --ref; its version follows the Agent Depot package");
    }
    return { kind: "builtin", id: source.id };
  }
  const selectedRef = ref ?? (version.policy === "fixed" ? version.version : source.ref);
  return { kind: "external", url: source.url, ...(selectedRef === undefined ? {} : { ref: selectedRef }) };
}

export async function findSource(operations: SourceOperations, sourceId: string): Promise<Source> {
  const source = (await operations.listSources()).find((candidate) => candidate.id === sourceId);
  if (!source) {
    throw new SourceNotFoundError(sourceId);
  }
  return source;
}

/** One Skill install request; the scope decides where the installation root is. */
export interface SingleInstallRequest extends InstallOptionsSubset {
  readonly scope: "project" | "user-global";
  readonly sourceId: string;
  readonly skillPath: string;
  readonly version: VersionPolicy;
  readonly alias?: string;
}

export interface SingleInstallContext {
  readonly operations: SourceOperations;
  readonly sourceAccess: ProjectSkillTreeAccess;
  readonly environment: InstallEnvironment;
  /** Project root or home directory the Skill is installed under. */
  readonly root: string;
  /** Selections already recorded for this scope; a duplicate is rejected. */
  readonly existing: readonly ProjectSkillSelection[];
  /** Where those records live, used in the duplicate error message. */
  readonly recordedIn: string;
  /** Project manifest checked for the project-root warnings; project scope only, defaults to the root's own. */
  readonly manifestPath?: string;
}

export interface SingleInstallPlan {
  readonly request: SingleInstallRequest;
  readonly context: SingleInstallContext;
  readonly selection: ProjectSkillSelection;
  readonly source: Source;
  readonly resolvedSource: Source;
  readonly resolved: ResolvedManifestSelection;
  readonly inspection: ProjectSkillInstallationInspection;
  /** Project root and warnings the preview starts with; empty for user-global. */
  readonly projectTarget: readonly string[];
}

/** Plan step: select, reject duplicates, resolve and inspect. Changes nothing. */
export async function planSingleInstall(
  request: SingleInstallRequest,
  context: SingleInstallContext,
): Promise<SingleInstallPlan> {
  const { source, projectSource, selection } = await selectInstallSource(request, context.operations);
  if (context.existing.some((candidate) => JSON.stringify([candidate.source, candidate.path]) === JSON.stringify([selection.source, selection.path]))) {
    throw new CliUsageError(`Skill selection ${JSON.stringify(selection.path)} is already recorded in ${context.recordedIn}; already managed Skills must be changed with update apply`);
  }
  const { resolvedSource, resolved, installationInspection } = await resolveInstallInspection(
    selection, source, projectSource, context.root, request, context.operations, context.environment, context.sourceAccess,
  );
  assertAliasAvailable(selection, installationInspection, context);
  await assertInstallNotAppOwned(request, selection, context, installationInspection);
  await assertInstallNotPackageOwned(request, selection, resolvedSource, context);
  const projectTarget = request.scope === "project"
    ? await describeProjectTarget(context.root, context.manifestPath ?? defaultProjectManifestPath(context.root))
    : [];
  return { request, context, selection, source, resolvedSource, resolved, inspection: installationInspection, projectTarget };
}

/** Prints the preview the user confirms before {@link executeSingleInstall}. */
export function outputSingleInstallPreview(plan: SingleInstallPlan, output: (line: string) => void): void {
  const { request, context, selection, source, resolved, inspection, projectTarget } = plan;
  const managedRefusal = inspection?.collision === undefined
    ? undefined
    : managedOverlapRefusal(context.existing, selection, inspection, context.root);
  for (const line of projectTarget) output(line);
  const platform = context.environment.installationOptions?.platform ?? process.platform;
  outputInstallPreview(selection, source, context.root, output, resolved.files, resolved.method, request.scope, inspection, request.overwrite, request.confirmed, platform, managedRefusal);
}

/**
 * Execute step: collision checks, install, persist the record (rolling the
 * files back if persisting fails), then run the external method if any.
 */
export async function executeSingleInstall(
  plan: SingleInstallPlan,
  persist: (record: ProjectSkillSelection) => Promise<void>,
  output: (line: string) => void,
): Promise<void> {
  const { request, context, selection, resolvedSource, resolved, inspection } = plan;
  await assertInstallNotAppOwned(request, selection, context, inspection);
  await assertInstallNotPackageOwned(request, selection, resolvedSource, context);
  const protectedPaths = assertNoManagedInstallationOverlap(context.existing, selection, inspection, context.root, request.overwrite);
  rejectInstallationCollision(inspection, selection.hosts, request.overwrite);
  const transaction = await installOne(
    selection,
    resolvedSource,
    context.sourceAccess,
    context.root,
    context.environment,
    resolved.method,
    request.portableV1,
    resolved.files,
    resolved.resolvedVersion,
    request.confirmAdditionalHostExposure,
    request.overwrite,
    inspection,
    protectedPaths,
  );
  try {
    await persist(selectionWithInstallation(selection, transaction.result, context.root));
  } catch (error) {
    await rollbackTransactions([transaction], error);
  }
  outputInstallationResult(transaction.result, context.root, output);
  try {
    await executeOrRejectMethod(resolved, context.operations, context.root);
  } catch (error) {
    throw externalMethodFailure(error);
  }
}

/** A fixed version must be non-empty with no whitespace or control characters. */
export function isValidFixedVersion(version: string): boolean {
  return version.length > 0 && !/\s/u.test(version) && !Array.from(version).some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code <= 0x1f || code === 0x7f;
  });
}

/**
 * True when the install would adopt an identical existing Skill but a selected
 * Host location is missing, which the CLI only allows with --confirm-additional-host.
 */
export function needsAdditionalHostExposure(
  inspection: ProjectSkillInstallationInspection,
  hosts: readonly ProjectHost[],
): boolean {
  const identical = inspection.locations.filter((location) => location.status === "identical").map((location) => location.path);
  if (identical.length === 0) return false;
  const missingClaude = hosts.includes("claude") && !identical.includes(inspection.claudePath);
  const missingCanonical = hosts.some((host) => host !== "claude") && !identical.includes(inspection.canonicalPath);
  return missingClaude || missingCanonical;
}

async function assertInstallNotAppOwned(
  request: SingleInstallRequest, selection: ProjectSkillSelection, context: SingleInstallContext,
  inspection: ProjectSkillInstallationInspection,
): Promise<void> {
  if (request.scope !== "user-global") return;
  const options = { ...context.environment, homeDirectory: context.root };
  const names = new Set([path.posix.basename(selection.path)]);
  if (selection.alias !== undefined) names.add(selection.alias);
  for (const name of names) {
    await assertSkillNotAppOwned(name, options);
  }
  for (const location of inspection.locations) {
    if (location.status === "missing") continue;
    await assertSkillNotAppOwned(path.basename(location.path), options);
  }
}

/**
 * An alias names a new folder: it may not reuse a folder that already exists or
 * that another managed record owns, even with --overwrite.
 */
function assertAliasAvailable(
  selection: ProjectSkillSelection,
  inspection: ProjectSkillInstallationInspection,
  context: SingleInstallContext,
): void {
  const alias = selection.alias;
  if (alias === undefined) return;
  const existing = inspection.locations.find((location) => location.status !== "missing");
  if (existing !== undefined) {
    throw new CliUsageError(`Cannot install Skill ${JSON.stringify(selection.path)} as ${JSON.stringify(alias)} because ${JSON.stringify(existing.path)} already exists; choose another name; no path was changed`);
  }
  const managed = context.existing.find((record) => record.installation !== undefined &&
    path.posix.basename(record.installation.path).toLowerCase() === alias.toLowerCase());
  if (managed !== undefined) {
    throw new CliUsageError(`Cannot install Skill ${JSON.stringify(selection.path)} as ${JSON.stringify(alias)} because the alias is already managed by Skill ${JSON.stringify(managed.path)}; choose another name; no path was changed`);
  }
}

/**
 * Reloads bundle ownership from the selected Source and refuses its own Skill paths.
 * Package state lives under the user's home, so a project install has nothing to
 * check and must not read or lock state derived from the project root.
 */
async function assertInstallNotPackageOwned(
  request: SingleInstallRequest, selection: ProjectSkillSelection, source: Source, context: SingleInstallContext,
): Promise<void> {
  if (request.scope !== "user-global") return;
  const owned = await loadPackageOwnedSkillFilter({
    sources: [source],
    homeDirectory: context.root,
    ...(context.environment.sourceContentAccess === undefined ? {} : { sourceContentAccess: context.environment.sourceContentAccess }),
    ...(context.environment.selections === undefined ? {} : { selections: context.environment.selections }),
    ...(context.environment.hostView === undefined ? {} : { hostView: context.environment.hostView }),
    ...(context.environment.stateDirectory === undefined ? {} : { stateDirectory: context.environment.stateDirectory }),
    ...(context.environment.reportWarning === undefined ? {} : { reportWarning: context.environment.reportWarning }),
  });
  assertSkillNotPackageOwned(selection.path, owned);
}
