import type { CommitAncestry } from "./git-source.js";
import { createHash } from "node:crypto";

import { compareAppVersions, sameAppVersion } from "./app-version.js";
import {
  claudeMarketplaceNamesForSource,
  piSourceIdentity,
  type HostInstallView,
} from "./package-host-state.js";
import type {
  BundleDescriptor,
  InstalledBundleEvidence,
  PackageAction,
  PackageCoordinates,
  PackageDeclaration,
  PackageHost,
  PackageSelection,
  PackageVersionEvidence,
} from "./package-model.js";
import { quoteName } from "./package-model.js";
import { parsePortableInstallationMethod } from "./project-manifest.js";

/** A plan that cannot be derived safely fails closed with its reason. */
export class PackagePlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PackagePlanError";
  }
}

/**
 * Everything one host grammar template may read. `source` and `installSpec` are
 * already host-facing: never a local mirror path. `marketplaceName` is the name
 * the host registers for the Source, resolved from host state or the snapshot.
 */
export interface StepTemplateInput {
  readonly descriptor: BundleDescriptor;
  readonly selection: PackageSelection;
  /** The unpinned install source, e.g. `git:github.com/owner/repo`. */
  readonly source: string;
  /** The install spec: `source`, pinned with `@<version>` when the selection is fixed. */
  readonly installSpec: string;
  /** The registered marketplace name, required once a Claude plan must name it. */
  readonly marketplaceName?: string;
  /** The host already knows this marketplace, so `add` is omitted. */
  readonly marketplaceKnown: boolean;
}

export type HostStepTemplate = (input: StepTemplateInput) => readonly (readonly string[])[];

export type HostStepTemplates = Readonly<Record<PackageHost, Readonly<Record<PackageAction, HostStepTemplate>>>>;

const NO_STEPS: readonly (readonly string[])[] = Object.freeze([]);

/**
 * The one place that knows each host CLI's grammar, verified against the
 * installed host CLIs. V1 uses the scoped verb for every action. Select and forget run nothing.
 */
export const HOST_STEP_TEMPLATES: HostStepTemplates = Object.freeze({
  pi: Object.freeze({
    install: (input: StepTemplateInput) => Object.freeze([
      Object.freeze(["pi", "install", input.installSpec]),
    ]),
    update: (input: StepTemplateInput) => Object.freeze([
      Object.freeze(["pi", "update", input.source]),
    ]),
    uninstall: (input: StepTemplateInput) => Object.freeze([
      Object.freeze(["pi", "remove", input.source]),
    ]),
    select: () => NO_STEPS,
    forget: () => NO_STEPS,
  }),
  claude: Object.freeze({
    install: (input: StepTemplateInput) => Object.freeze([
      ...(input.marketplaceKnown
        ? []
        : [Object.freeze(["claude", "plugin", "marketplace", "add", input.source])]),
      Object.freeze(["claude", "plugin", "install", claudeInstallId(input)]),
    ]),
    update: (input: StepTemplateInput) => Object.freeze([
      Object.freeze(["claude", "plugin", "marketplace", "update", claudeMarketplaceName(input)]),
      Object.freeze(["claude", "plugin", "update", claudeInstallId(input)]),
    ]),
    uninstall: (input: StepTemplateInput) => Object.freeze([
      Object.freeze(["claude", "plugin", "uninstall", claudeInstallId(input)]),
    ]),
    select: () => NO_STEPS,
    forget: () => NO_STEPS,
  }),
});

export interface HostPlanResolution {
  /**
   * The marketplace name declared in the Source's `.claude-plugin/marketplace.json`.
   * Required for Claude plans that must name a marketplace the host does not
   * already know; without it those plans fail closed rather than guess.
   */
  readonly marketplaceName?: string;
}

/**
 * The exact host argv for one action. Pure. Every produced argv is re-validated
 * through `parsePortableInstallationMethod`, so the recipe safety rules apply to
 * host commands too.
 *
 * The synthesized design's four arguments cannot carry the Claude marketplace
 * name, which lives in the Source snapshot's `marketplace.json` and never in the
 * host state before the first `marketplace add`. `resolution` supplies it; a
 * Claude plan that must name the marketplace and has no resolution fails closed.
 */
export function planHostSteps(
  action: PackageAction,
  descriptor: BundleDescriptor,
  selection: PackageSelection,
  state: HostInstallView,
  resolution: HostPlanResolution = {},
): readonly (readonly string[])[] {
  assertHostCommand(action, descriptor, selection);
  const input = stepTemplateInput(descriptor, selection, state, resolution);

  const steps = HOST_STEP_TEMPLATES[descriptor.host][action](input);
  return Object.freeze(steps.map((argv, index) =>
    assertValidHostArgv(argv, `${descriptor.host} ${action} step ${index + 1}`),
  ));
}

/**
 * The host's own identity for one selection: `<plugin>@<marketplace>` for Claude
 * and the Pi Source identity for Pi. The same value the argv templates carry, so
 * a record can never name an identity the host was not given.
 */
export function hostInstallId(
  descriptor: BundleDescriptor,
  selection: PackageSelection,
  state: HostInstallView,
  resolution: HostPlanResolution = {},
): string {
  const input = stepTemplateInput(descriptor, selection, state, resolution);
  return descriptor.host === "claude" ? claudeInstallId(input) : input.source;
}

function assertHostCommand(action: PackageAction, descriptor: BundleDescriptor, selection: PackageSelection): void {
  if (descriptor.host !== selection.host) {
    throw new PackagePlanError(
      `The bundle descriptor host ${JSON.stringify(descriptor.host)} does not match the selection host ${JSON.stringify(selection.host)}`,
    );
  }
  if (!runsHostCommand(action)) {
    return;
  }
  if (!isInstallable(descriptor)) {
    throw new PackagePlanError(
      `The bundle ${quoteName(descriptor.name)} is not installable (${descriptor.warnings.join("; ")})`,
    );
  }
  if (descriptor.host === "claude" && action !== "uninstall" && selection.version.policy === "fixed") {
    throw new PackagePlanError(
      `A fixed-version Claude selection cannot be delegated: claude plugin install takes <plugin>@<marketplace> and cannot carry the pin ${JSON.stringify(selection.version.version)}`,
    );
  }
}

function stepTemplateInput(
  descriptor: BundleDescriptor,
  selection: PackageSelection,
  state: HostInstallView,
  resolution: HostPlanResolution,
): StepTemplateInput {
  const source = hostSource(selection);
  const marketplace = descriptor.host === "claude" ? resolveClaudeMarketplace(state, selection) : undefined;
  const marketplaceName = resolution.marketplaceName ?? marketplace?.name;
  return Object.freeze({
    descriptor,
    selection,
    source,
    installSpec: installSpec(source, selection),
    ...(marketplaceName === undefined ? {} : { marketplaceName }),
    marketplaceKnown: marketplace?.known === true,
  });
}

/**
 * Every recorded coordinate an action may change. V1 uses the scoped verb for
 * every action, verified against the installed host CLIs, so that is the
 * selection's own coordinates. Flip `HOST_WIDE_UPDATE` for a host when a
 * host-wide verb like `pi update --extensions` is chosen; this function then
 * returns every recorded coordinate of that host.
 */
export function affectedBy(
  action: PackageAction,
  selection: PackageSelection,
  recorded: readonly PackageSelection[],
): readonly PackageCoordinates[] {
  if (action === "update" && HOST_WIDE_UPDATE[selection.host]) {
    return Object.freeze(recorded
      .filter((candidate) => candidate.host === selection.host)
      .map((candidate) => coordinatesOf(candidate)));
  }
  return Object.freeze([coordinatesOf(selection)]);
}

const HOST_WIDE_UPDATE: Readonly<Record<PackageHost, boolean>> = Object.freeze({
  pi: false,
  claude: false,
});

/** sha256 over the canonical serialization of the declaration. Exact argv order included. */
export function packageApprovalDigest(declaration: PackageDeclaration): string {
  return createHash("sha256").update(canonicalJson(declaration), "utf8").digest("hex");
}

/**
 * Compares installed evidence with available evidence. Manifest versions compare
 * through `sameAppVersion` and `compareAppVersions` for Pi. Claude's explicit
 * plugin version keys its cache: only a different version installs a new copy.
 * Unversioned bundles compare commits only with proven Source ancestry; when
 * the installed commit is not a proven ancestor the manifest versions decide,
 * and when the history that would tell is not available only they can prove an update.
 */
export function classifyUpdate(...args: Parameters<typeof assessUpdate>): UpdateAssessment["status"] {
  return assessUpdate(...args).status;
}

/** Update status plus the caveat to show: why the version fallback decided it, or why it is unknown. */
export interface UpdateAssessment {
  readonly status: "unknown" | "current" | "update available";
  readonly fallbackReason?: string;
}

const VERSION_FALLBACK_REASON = "installed commit not found in Source history; compared by manifest version";

/** `classifyUpdate` with the reason a caller must show when the manifest versions replaced unproven commit ancestry. */
export function assessUpdate(
  installed: InstalledBundleEvidence,
  available: PackageVersionEvidence | undefined,
  availableCommit?: string,
  installedCommitIsAncestor?: CommitAncestry,
  host: PackageHost = "pi",
): UpdateAssessment {
  if (installed.kind !== "installed" || installed.reason !== undefined || available === undefined) {
    return { status: "unknown" };
  }
  if (host === "claude" && available.kind === "manifest-version") {
    if (installed.version === undefined) return { status: "unknown" };
    return { status: installed.version === available.version ? "current" : "update available" };
  }
  if (installed.commit !== undefined) {
    const sourceCommit = availableCommit ?? (available.kind === "git-commit" ? available.commit : undefined);
    if (sourceCommit === undefined) return { status: "unknown" };
    if (normalizeCommit(installed.commit) === normalizeCommit(sourceCommit)) return { status: "current" };
    if (installedCommitIsAncestor === true) return { status: "update available" };
    const status = classifyByVersion(installed, available);
    if (typeof installedCommitIsAncestor === "object") {
      return status === "update available" ? { status } : { status: "unknown", fallbackReason: installedCommitIsAncestor.unavailable };
    }
    // The installed commit may be gone from the Source (rewritten history): the manifest versions are the remaining evidence.
    return installedCommitIsAncestor === false && status !== "unknown" ? { status, fallbackReason: VERSION_FALLBACK_REASON } : { status };
  }
  return { status: classifyByVersion(installed, available) };
}

/** The two commits whose order would change the assessment, or undefined when history cannot change it. */
export function commitsToOrder(
  installed: InstalledBundleEvidence,
  available: PackageVersionEvidence | undefined,
  availableCommit: string | undefined,
  host: PackageHost,
): { readonly older: string; readonly newer: string } | undefined {
  if (installed.kind !== "installed" || installed.reason !== undefined || installed.commit === undefined
    || available === undefined || availableCommit === undefined
    || (host === "claude" && available.kind === "manifest-version")
    || normalizeCommit(installed.commit) === normalizeCommit(availableCommit)
    || classifyByVersion(installed, available) === "update available") return undefined;
  return { older: installed.commit, newer: availableCommit };
}

function classifyByVersion(
  installed: Extract<InstalledBundleEvidence, { kind: "installed" }>,
  available: PackageVersionEvidence,
): UpdateAssessment["status"] {
  if (installed.version === undefined || available.kind !== "manifest-version") return "unknown";
  if (sameAppVersion(installed.version, available.version)) return "current";
  const order = compareAppVersions(installed.version, available.version);
  if (order === undefined) return "unknown";
  return order < 0 ? "update available" : "current";
}

/** A different Source commit is not a deliverable update to Claude's versioned cache. */
export function claudeVersionUpdateNotice(
  host: PackageHost,
  installed: InstalledBundleEvidence,
  available: PackageVersionEvidence | undefined,
  availableCommit?: string,
): string | undefined {
  if (host !== "claude" || installed.kind !== "installed" || installed.reason !== undefined
    || available?.kind !== "manifest-version" || installed.version !== available.version
    || installed.commit === undefined || availableCommit === undefined
    || normalizeCommit(installed.commit) === normalizeCommit(availableCommit)) return undefined;
  return `The Source commit differs, but Claude caches plugin version ${available.version}; the publisher must change the declared plugin version to deliver those changes.`;
}

/** Validates one host argv with the shared portable-command rules. */
export function assertValidHostArgv(argv: readonly string[], label: string): readonly string[] {
  try {
    return parsePortableInstallationMethod({ kind: "command", argv }, { label }).argv;
  } catch (error) {
    const reason = error instanceof Error ? error.message : "the argv is not a portable no-shell command";
    throw new PackagePlanError(`Refused host command (${label}): ${reason}`);
  }
}

function claudeInstallId(input: StepTemplateInput): string {
  return `${claudePluginName(input)}@${claudeMarketplaceName(input)}`;
}

function claudePluginName(input: StepTemplateInput): string {
  return input.selection.host === "claude" ? input.selection.pluginName : input.descriptor.name;
}

function claudeMarketplaceName(input: StepTemplateInput): string {
  if (input.marketplaceName === undefined || input.marketplaceName === "") {
    throw new PackagePlanError(
      `Naming the marketplace for ${quoteName(claudePluginName(input))} requires the name declared in the Source's .claude-plugin/marketplace.json`,
    );
  }
  return input.marketplaceName;
}

function resolveClaudeMarketplace(
  state: HostInstallView,
  selection: PackageSelection,
): { readonly name: string; readonly known: boolean } | undefined {
  if (selection.host !== "claude") {
    return undefined;
  }
  const known = claudeMarketplaceNamesForSource(state.claudeMarketplaces, selection.source)[0];
  if (known !== undefined) {
    return { name: known, known: true };
  }
  const installed = state.claudePlugins.records.find((record) =>
    !record.drifted && record.scope === "user" && record.pluginName === selection.pluginName && record.marketplace !== "");
  return installed === undefined ? undefined : { name: installed.marketplace, known: false };
}

function isInstallable(descriptor: BundleDescriptor): boolean {
  return descriptor.installable;
}

function runsHostCommand(action: PackageAction): boolean {
  return action === "install" || action === "update" || action === "uninstall";
}

function hostSource(selection: PackageSelection): string {
  if (selection.host === "pi") {
    const identity = piSourceIdentity(selection.source);
    if (identity === undefined) {
      throw new PackagePlanError("Pi cannot install a built-in or local path Source");
    }
    return identity;
  }
  if (selection.source.kind === "builtin" || "path" in selection.source) {
    throw new PackagePlanError("Claude Code cannot install a built-in or local path Source");
  }
  return selection.source.url;
}

function installSpec(source: string, selection: PackageSelection): string {
  return selection.version.policy === "fixed" && selection.version.version !== ""
    ? `${source}@${selection.version.version}`
    : source;
}

function normalizeCommit(commit: string): string {
  return commit.trim().toLowerCase();
}

function coordinatesOf(selection: PackageSelection): PackageCoordinates {
  return selection.host === "pi"
    ? Object.freeze({ host: selection.host, root: selection.root })
    : Object.freeze({ host: selection.host, marketplaceRoot: selection.marketplaceRoot, pluginName: selection.pluginName });
}

function canonicalJson(value: unknown): string {
  if (value === null) {
    return "null";
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  }
  if (isRecord(value)) {
    const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  throw new PackagePlanError("The package declaration contains a value that cannot be canonicalized");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
