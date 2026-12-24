import type { CommitAncestry } from "./git-source.js";
import { quoteText } from "./preview-model.js";
import type { ProjectHost, ProjectSource, VersionPolicy } from "./project-manifest.js";

/** V1 bundle hosts. Codex and OpenCode packaging stays recognized but deferred. */
export const PACKAGE_HOSTS = Object.freeze(["pi", "claude"] as const satisfies readonly ProjectHost[]);
export type PackageHost = (typeof PACKAGE_HOSTS)[number];

/** Where a bundle is. Stable while its manifest changes, so a rename is drift, not identity. */
export type PackageCoordinates =
  | { readonly host: "pi"; readonly root: string }
  | { readonly host: "claude"; readonly marketplaceRoot: string; readonly pluginName: string };

export type PackageSelection = PackageCoordinates & {
  readonly source: ProjectSource;
  readonly version: VersionPolicy;
};

/** Modeled for a later wave. V1 ships only the `git` and `marketplace` kinds. */
export type PackageSourceKind =
  | { readonly kind: "git"; readonly url: string; readonly ref?: string }
  | { readonly kind: "marketplace"; readonly url: string; readonly plugin: string }
  | { readonly kind: "npm"; readonly package: string; readonly version?: string };

export type PackageComponentKind =
  | "skills" | "extensions" | "prompts" | "themes"
  | "agents" | "commands" | "hooks" | "mcp-servers" | "lsp-servers"
  | "output-styles" | "workflows" | "monitors";

/** Who owns a component once the host CLI has it. */
export type PackageComponentOwnership = "skill-category" | "host-only";

/** What the host does with it. Drives the risk line in the preview. */
export type PackageComponentEffect = "executable" | "instruction" | "data";

export interface PackageComponent {
  readonly kind: PackageComponentKind;
  readonly ownership: PackageComponentOwnership;
  readonly effect: PackageComponentEffect;
  readonly paths: readonly string[];
  readonly skillNames?: readonly string[];
  /** The names a Claude plugin brings in this kind: agents, MCP servers or hook events. */
  readonly memberNames?: readonly string[];
}

const MEMBER_LABELS: Partial<Record<PackageComponentKind, string>> = {
  agents: "agents",
  "mcp-servers": "servers",
  hooks: "events",
};

/** `agents=a, b` for a component whose members are named, or undefined. The names are untrusted text. */
export function componentMemberList(component: PackageComponent): string | undefined {
  const label = MEMBER_LABELS[component.kind];
  return label === undefined || component.memberNames === undefined ? undefined : `${label}=${component.memberNames.join(", ")}`;
}

/** The single list of categories Agent Depot reports but never manages. */
export const DEFERRED_COMPONENT_KINDS = Object.freeze(["agents", "mcp-servers"] as const);

export interface BundleDescriptor {
  readonly host: PackageHost;
  readonly coordinates: PackageCoordinates;
  readonly name: string;
  readonly version?: PackageVersionEvidence;
  readonly components: readonly PackageComponent[];
  readonly warnings: readonly string[];
  /**
   * Whether Agent Depot can delegate this bundle's lifecycle. A scoped-out Pi
   * package, an unbound Claude plugin, and a marketplace entry Agent Depot will
   * not run are reported but never installed, so they never own their Skills.
   */
  readonly installable: boolean;
  /** Keys the approval receipt. sha256 over the bundle's raw manifest bytes, sorted by path. */
  readonly manifestDigest: string;
  /** Where an installable Claude Package may keep MCP or hook files, relative to the Source root. */
  readonly mcpHookFileCandidates?: readonly string[];
}

/** A version Agent Depot can state about the available bundle. */
export type PackageVersionEvidence =
  | { readonly kind: "manifest-version"; readonly version: string; readonly declaredBy: "bundle" | "marketplace-entry" }
  | { readonly kind: "git-commit"; readonly commit: string };

/** What the host reports about an install. Read-only evidence, never written. */
export type InstalledBundleEvidence =
  | { readonly kind: "installed"; readonly version?: string; readonly commit?: string; readonly reason?: string }
  | { readonly kind: "absent" }
  | { readonly kind: "unknown"; readonly reason: string };

/** What Agent Depot owns. The presence of the record is the selection, not the install. */
export interface InstalledPackage {
  readonly selection: PackageSelection;
  readonly installId: string;
  readonly lastDelegatedCommit?: string;
  readonly verified?: PackageVersionEvidence;
  readonly verifiedAt: string;
}

export interface PersistedPackageState {
  readonly version: 1;
  readonly packages: readonly InstalledPackage[];
}

export interface PackageInspection {
  readonly descriptor?: BundleDescriptor;
  readonly installed: InstalledBundleEvidence;
  readonly available?: PackageVersionEvidence;
  readonly availableCommit?: string;
  /**
   * Proven from the Source's Git history, never inferred from different commit IDs.
   * Absent when the order of the two commits cannot change the assessment.
   */
  readonly installedCommitIsAncestor?: CommitAncestry;
  readonly approval: "approved" | "needs approval";
  /** Why the current declaration cannot be approved. */
  readonly approvalReason?: string;
  readonly updateReason?: string;
  readonly drift?: string;
}

export interface PackageCommand {
  readonly purpose: "register" | "apply" | "remove";
  readonly executable: string;
  readonly resolvedPath?: string;
  readonly args: readonly string[];
  readonly summary: string;
}

export interface PackagePlanOrigin {
  readonly manifestDigest: string;
  readonly installId: string;
  readonly resolvedCommit?: string;
  readonly mcpHookFilesDigest?: string;
}

export interface PackageLifecyclePlan {
  readonly selection: PackageSelection;
  readonly action: PackageAction;
  readonly descriptor: BundleDescriptor;
  readonly commands: readonly PackageCommand[];
  /** Every recorded coordinate this action may change. V1 actions are all scoped. */
  readonly affects: readonly PackageCoordinates[];
  readonly warnings: readonly string[];
  readonly cwd: string;
  readonly environment: string;
  readonly origin: PackagePlanOrigin;
  /** The MCP and hook files the approval covers besides the manifests. */
  readonly mcpHookFiles?: readonly string[];
  /** Host state already satisfies the action. The plan runs nothing. */
  readonly skipExecution?: boolean;
}

export type PackageAction = "install" | "update" | "uninstall" | "select" | "forget";

export type PackageLifecycleResult =
  | { readonly status: "installed"; readonly verified: InstalledBundleEvidence }
  | { readonly status: "updated"; readonly previous: InstalledBundleEvidence; readonly verified: InstalledBundleEvidence }
  | { readonly status: "removed" }
  | { readonly status: "selected" }
  | { readonly status: "forgotten" }
  | { readonly status: "not confirmed" }
  | { readonly status: "stale plan"; readonly reason: string }
  | { readonly status: "manual required"; readonly reason: string }
  | { readonly status: "failed"; readonly reason: string; readonly output?: string };

export interface PackageUpdateCheck {
  readonly installed: InstalledPackage;
  /** Current host evidence, never the remembered selection receipt. */
  readonly observed?: InstalledBundleEvidence;
  readonly status: "unknown" | "current" | "update available";
  readonly available?: PackageVersionEvidence;
  readonly availableCommit?: string;
  readonly reason?: string;
}

/** What the receipt covers. Digest = sha256 of a canonical JSON serialization. */
export interface PackageDeclaration {
  readonly sourceUrl: string;
  readonly ref?: string;
  readonly coordinates: PackageCoordinates;
  readonly manifestDigest: string;
  /** Absent for a plan that runs no Host command and for a Package without these files. */
  readonly mcpHookFilesDigest?: string;
  readonly argv: readonly (readonly string[])[];
}

/** A host install token that has already passed a host-identity validator. */
export type HostInstallSpec = string & { readonly __hostInstallSpec: unique symbol };

/** The portable selection a discovered bundle stands for: its coordinates, `latest`, and the Source it came from. */
export function packageSelectionFor(descriptor: BundleDescriptor, source: ProjectSource): PackageSelection {
  const coordinates = descriptor.coordinates;
  return coordinates.host === "pi"
    ? { host: "pi", root: coordinates.root, source, version: { policy: "latest" } }
    : { host: "claude", marketplaceRoot: coordinates.marketplaceRoot, pluginName: coordinates.pluginName, source, version: { policy: "latest" } };
}

/** The POSIX directory identifying where a bundle lives within its Source. */
export function bundleRoot(coordinates: PackageCoordinates): string {
  return coordinates.host === "pi" ? coordinates.root : coordinates.marketplaceRoot;
}

/** A human-readable one-line label for a bundle's coordinates. */
export function describeCoordinates(coordinates: PackageCoordinates): string {
  const at = (pathValue: string): string => (pathValue === "" ? "." : pathValue);
  return coordinates.host === "pi"
    ? `pi ${at(coordinates.root)}`
    : `claude ${coordinates.pluginName}@${at(coordinates.marketplaceRoot)}`;
}

/**
 * Like `describeCoordinates` for text that already names the Source: a bundle at the Source root
 * omits its root instead of showing `.`. Display only; `--package` filters keep `describeCoordinates`.
 */
export function describeBundleInSource(coordinates: PackageCoordinates): string {
  return coordinates.host === "pi"
    ? `pi${coordinates.root === "" ? "" : ` ${coordinates.root}`}`
    : `claude ${coordinates.pluginName}${coordinates.marketplaceRoot === "" ? "" : `@${coordinates.marketplaceRoot}`}`;
}

/** `text` with a line break written as `\n`: a name inside text that may span lines must not start one. */
export function onOneLine(text: string): string {
  return text.replace(/\r?\n/gu, "\\n");
}

/**
 * `text` in double quotes on one line, for a message or an argv. Other control characters stay raw for the view that prints it, which
 * escapes them once; `JSON.stringify` would write them out here and the view would then show them as typed text.
 */
export function quoteName(text: string): string {
  return onOneLine(quoteText(text));
}

/** Host, root and Source in prose. Unlike `formatPackageSelection` it cannot be mistaken for a CLI token. */
export function describePackageInSource(selection: PackageSelection): string {
  return onOneLine(`${describeBundleInSource(selection)} from ${sourceToken(selection.source)}`);
}

/** The token the CLI prints for a Source: the built-in id, the URL or the local path. */
export function sourceToken(source: ProjectSource): string {
  if (source.kind === "builtin") {
    return source.id;
  }
  return "url" in source ? source.url : source.path;
}

/** A root-level bundle shows its root as `.`. */
export function displayRoot(root: string): string {
  return root === "" ? "." : root;
}

/** `pi:<root>` or `claude:<root>#<plugin>`. */
export function describeSelectionCoordinate(coordinates: PackageCoordinates): string {
  return coordinates.host === "pi"
    ? `pi:${displayRoot(coordinates.root)}`
    : `claude:${displayRoot(coordinates.marketplaceRoot)}#${coordinates.pluginName}`;
}

/** Coordinates qualified by the Source they live in, so equal roots of different Sources stay apart. */
export function formatPackageCoordinates(source: ProjectSource, coordinates: PackageCoordinates): string {
  return `${sourceToken(source)}::${describeSelectionCoordinate(coordinates)}`;
}

/**
 * The TUI spelling of coordinates: like the CLI's, but a bundle at the Source root omits its root
 * segment instead of showing `.`. Display only; the CLI keeps `formatPackageCoordinates`.
 */
export function displayPackageCoordinates(source: ProjectSource, coordinates: PackageCoordinates): string {
  const root = bundleRoot(coordinates);
  const at = root === "" ? "" : `:${root}`;
  return `${sourceToken(source)}::${coordinates.host === "pi" ? `pi${at}` : `claude${at}#${coordinates.pluginName}`}`;
}

/** The TUI spelling of a selection. */
export function displayPackageSelection(selection: PackageSelection): string {
  return displayPackageCoordinates(selection.source, selection);
}

/** The CLI spelling of a selection. */
export function formatPackageSelection(selection: PackageSelection): string {
  return formatPackageCoordinates(selection.source, selection);
}

/**
 * The stable selection identity. Derived from the Source and the coordinates
 * only, so a bundle rename (its manifest name or version) does not move the
 * key, while a Source or coordinate change does.
 */
export function selectionKey(selection: PackageSelection): string {
  const coordinates: PackageCoordinates = selection.host === "pi"
    ? { host: selection.host, root: selection.root }
    : { host: selection.host, marketplaceRoot: selection.marketplaceRoot, pluginName: selection.pluginName };
  return JSON.stringify([selection.source, coordinates]);
}
