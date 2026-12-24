import type { BundleDescriptor } from "../package-model.js";

/** Compact badge for what a Package brings. */
export function packageOwnerBadge(owner: BundleDescriptor): string {
  return `${owner.host}:${owner.name}`;
}

/** Full reason shown outside the row so the row can stay one physical line. */
export function packageOwnedSkillNotice(owner: BundleDescriptor): string {
  return `Package-owned Skill: provided by the ${owner.host} Package ${owner.name}. Install or update the Package from its Package row.`;
}

/** Actionable refusal for attempts to install a Package-owned Skill as loose. */
export function packageOwnedSkillAction(owner: BundleDescriptor): string {
  return `Install or update the ${owner.host} Package ${owner.name} from its Package row.`;
}

const namedPackages = (owners: readonly BundleDescriptor[], joint: string): string =>
  owners.map((owner) => `the ${owner.host} Package ${owner.name}`).join(joint);

/** Help for an agent or MCP server that Packages bring; a loose one can also be installed without them. */
export function packageMemberNotice(owners: readonly BundleDescriptor[], loose: boolean): string {
  return loose
    ? `Also comes with ${namedPackages(owners, " and ")}.`
    : `Comes with ${namedPackages(owners, " and ")}. It is installed only with it.`;
}

/** Why `i` cannot install an agent or MCP server that only Packages bring. */
export function packageMemberAction(owners: readonly BundleDescriptor[], installed: readonly BundleDescriptor[]): string {
  return installed.length > 0
    ? `Already installed with ${namedPackages(installed, " and ")}.`
    : `Install ${namedPackages(owners, " or ")} from its Package row.`;
}
