import { assessUpdate, type UpdateAssessment } from "../package-host-plans.js";
import { quoteText } from "../preview-model.js";
import {
  displayPackageCoordinates,
  displayPackageSelection,
  type InstalledBundleEvidence,
  type InstalledPackage,
  type PackageComponent,
  type PackageInspection,
  type PackageLifecyclePlan,
  type PackageSelection,
  type PackageUpdateCheck,
  type PackageVersionEvidence,
  componentMemberList,
} from "../package-model.js";
import type { PackageApprovalStatus } from "../package-state.js";

/** Version evidence as a short label; `unknown` when the host or the bundle states none. */
export function packageVersionLabel(evidence: PackageVersionEvidence | undefined, commit?: string): string {
  if (evidence === undefined) return "unknown";
  return evidence.kind === "manifest-version" ? versionWithCommit(evidence.version, commit) : `commit ${evidence.commit.slice(0, 7)}`;
}

function versionWithCommit(version: string, commit?: string): string {
  return `${version}${commit === undefined ? "" : ` (${commit.slice(0, 7)})`}`;
}

/** What the host reports about an install, as one phrase. Never a guess. */
export function installedEvidenceLabel(evidence: InstalledBundleEvidence): string {
  switch (evidence.kind) {
    case "installed": {
      if (evidence.version !== undefined) {
        const qualifier = evidence.reason === undefined ? "" : " (HEAD; local changes)";
        return `installed ${versionWithCommit(evidence.version, evidence.commit)}${qualifier}`;
      }
      if (evidence.reason !== undefined) {
        const reason = evidence.reason.includes("local modifications") ? "local changes" : evidence.reason;
        return `installed (version unavailable: ${reason})`;
      }
      if (evidence.commit !== undefined) return `installed at ${evidence.commit.slice(0, 7)}`;
      return "installed with no version evidence";
    }
    case "absent": {
      return "not installed";
    }
    case "unknown": {
      return `unknown (${evidence.reason})`;
    }
  }
}

/** The shared update vocabulary; the Updates list prints `up to date`, not `current`. */
export function packageStatusLabel(status: "unknown" | "current" | "update available"): "cannot assess" | "up to date" | "update available" {
  if (status === "current") return "up to date";
  if (status === "unknown") return "cannot assess";
  return status;
}

/** What a selection record itself remembers, for lists that do not read host evidence. */
export function recordedVersionLabel(record: InstalledPackage): string {
  if (record.verified !== undefined) return packageVersionLabel(record.verified);
  if (record.lastDelegatedCommit !== undefined) return `commit ${record.lastDelegatedCommit.slice(0, 7)}`;
  return "unknown";
}

/** The version the host reports when it states one, else what the selection record remembers. */
export function installedVersionLabel({ installed, observed }: Pick<PackageUpdateCheck, "installed" | "observed">): string {
  return observed?.kind === "installed" && observed.version !== undefined ? observed.version : recordedVersionLabel(installed);
}

export type PackageRowStatus =
  | { readonly kind: "unknown"; readonly reason: "local changes" | "not checked" | "unknown" }
  | { readonly kind: "current" }
  | { readonly kind: "update available" };

/** One recorded Package selection plus its inspection, as the Installations view shows it. */
export interface PackageRow {
  readonly selection: PackageSelection;
  /** The bundle's manifest name, or its coordinate label while the bundle does not resolve. */
  readonly name: string;
  readonly installed: string;
  readonly installedVersion?: string;
  readonly available: string;
  readonly updateReason?: string;
  readonly status: PackageRowStatus;
  readonly drift?: string;
  /** Already escaped. */
  readonly approvalReason?: string;
}

export function packageRow(record: InstalledPackage, inspection: PackageInspection): PackageRow {
  const assessment = assessUpdate(
    inspection.installed,
    inspection.available,
    inspection.availableCommit,
    inspection.installedCommitIsAncestor,
    record.selection.host,
  );
  const updateReason = assessment.fallbackReason ?? inspection.updateReason;
  return {
    selection: record.selection,
    name: inspection.descriptor?.name ?? displayPackageSelection(record.selection),
    installed: installedEvidenceLabel(inspection.installed),
    ...(inspection.installed.kind === "installed" && inspection.installed.version !== undefined
      ? { installedVersion: versionWithCommit(inspection.installed.version, inspection.installed.commit) }
      : inspection.installed.kind === "installed" && inspection.installed.commit !== undefined
        ? { installedVersion: `commit ${inspection.installed.commit.slice(0, 7)}` }
        : {}),
    available: packageVersionLabel(inspection.available, inspection.availableCommit),
    status: packageRowStatus(assessment.status, inspection),
    ...(updateReason === undefined ? {} : { updateReason }),
    ...(inspection.drift === undefined ? {} : { drift: inspection.drift }),
    ...(inspection.approvalReason === undefined ? {} : { approvalReason: inspection.approvalReason }),
  };
}

function packageRowStatus(status: UpdateAssessment["status"], inspection: PackageInspection): PackageRowStatus {
  if (status === "unknown") {
    return {
      kind: "unknown",
      reason: inspection.installed.kind === "installed" && /local modifications|local changes/iu.test(inspection.installed.reason ?? "")
        ? "local changes"
        : typeof inspection.installedCommitIsAncestor === "object" ? "not checked" : "unknown",
    };
  }
  return { kind: status };
}

/** One component of the inventory; the executable effect and a host-only owner are called out. */
export function describePackageComponent(component: PackageComponent): string {
  const risk = component.effect === "executable" ? "  runs a host process" : "";
  const ownership = component.ownership === "host-only" ? "  host-only: Agent Depot never manages it" : "";
  const paths = component.paths.length === 0 ? "" : `  ${component.paths.join(", ")}`;
  const list = componentMemberList(component);
  const members = list === undefined ? "" : `  ${list}`;
  return `${component.kind}  ${component.ownership}  ${component.effect}${risk}${ownership}${members}${paths}`;
}

/** The preview lines of one frozen plan: origin, inventory, argv, blast radius and approval state. */
export function packagePlanLines(plan: PackageLifecyclePlan, approval: PackageApprovalStatus): string[] {
  const { descriptor, selection } = plan;
  return [
    `Environment: ${plan.environment}`,
    `Package: ${descriptor.name} (${selection.host}) ${plan.action}`,
    `Coordinates: ${displayPackageSelection(selection)}`,
    `Origin: manifest ${plan.origin.manifestDigest.slice(0, 12)}${plan.origin.resolvedCommit === undefined ? "" : `  commit ${plan.origin.resolvedCommit.slice(0, 7)}`}`,
    `Available: ${packageVersionLabel(descriptor.version)}`,
    `Components (${descriptor.components.length}):`,
    ...descriptor.components.map((component) => `  ${describePackageComponent(component)}`),
    ...(plan.mcpHookFiles === undefined
      ? []
      : ["Also covered by the approval, MCP and hook files:", ...plan.mcpHookFiles.map((file) => `  ${file}`)]),
    ...(plan.commands.length === 0
      ? ["This action runs no host command."]
      : plan.commands.flatMap((command, position) => [
          `Step ${position + 1} (${command.purpose}): [${[command.executable, ...command.args].map(quoteText).join(",")}]`,
          `Executable: ${command.resolvedPath ?? command.executable}`,
        ])),
    `Blast radius: ${plan.affects.map((coordinates) => displayPackageCoordinates(selection.source, coordinates)).join(", ")}`,
    `Working directory: ${plan.cwd}`,
    `Approval: ${approval === "approved" ? "approved" : "needs approval"}`,
    ...plan.warnings.map((warning) => `Warning: ${warning}`),
  ];
}
