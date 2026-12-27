import type { SkillCandidate } from "../skill-discovery.js";
import type { CatalogAppRow } from "./catalog-state.js";
import { matchesPackage } from "./catalog-filter.js";
import { NO_MEMBERS, type AgentRow, type CatalogMembers, type McpRow } from "./catalog-members.js";
import { packageOwnerBadge } from "./catalog-ownership.js";
import { BUILT_IN_SOURCE, type Source } from "../sources.js";
import { groupSourcesByCategory, UNCATEGORIZED, type SourceCategories } from "../source-categories.js";
import { githubTreeLocation } from "../git-source.js";
import { selectionKey, type BundleDescriptor, type PackageSelection } from "../package-model.js";
import { packageOwnedSkillMatcher } from "../package-owned-skills.js";
import { packageVersionLabel } from "./package-rows.js";
import { defaultExpanded, type Expanded, type TreeNode, type VisibleRow } from "./tree.js";

const DESCRIPTION_LIMIT = 60;

/** A bundle of one Source, as the Catalog groups it under that Source. */
export interface BundleEntry {
  readonly sourceId: string;
  /** The portable selection the Package lifecycle takes: the descriptor's coordinates, `latest`, and the registered Source. */
  readonly selection: PackageSelection;
  readonly descriptor: BundleDescriptor;
}

/** A category, a Source, a group, a bundle, an installable Skill, an agent, an MCP server or an App. */
export type NodeData =
  | { readonly kind: "category"; readonly label: string; /** Sources shown under it. */ readonly count: number }
  | { readonly kind: "source"; readonly sourceId: string; readonly label: string; readonly count: number }
  | { readonly kind: "group"; readonly label: string }
  | { readonly kind: "bundle"; readonly entry: BundleEntry }
  | { readonly kind: "skill"; readonly skill: SkillCandidate; readonly ownedBy?: BundleDescriptor; /** A variant of a same-named group, so the row names its path. */ readonly variant?: boolean }
  | { readonly kind: "agent"; readonly row: AgentRow }
  | { readonly kind: "mcp"; readonly row: McpRow }
  | { readonly kind: "app"; readonly row: CatalogAppRow };

export type CatalogNode = TreeNode<NodeData>;

export const UNMANAGED_MARKER = "on disk, unmanaged · adopt it from Installations";

export const skillKey = (skill: SkillCandidate): string => `skill:${skill.sourceId}:${skill.path}`;

/** Keyed on the full selection, so two plugins of one marketplace root stay distinct nodes. */
export const bundleKey = (entry: BundleEntry): string => `bundle:${entry.sourceId}:${selectionKey(entry.selection)}`;

/** A Skill's name or description on one row; a line break from a remote SKILL.md would add rows to the list window. */
export function singleLine(text: string): string {
  return text.replace(/[\r\n]+/gu, " ");
}

export function truncateDescription(text: string): string {
  const line = singleLine(text);
  return line.length > DESCRIPTION_LIMIT ? `${line.slice(0, DESCRIPTION_LIMIT - 3)}...` : line;
}

/** A repository name, with directory and ref for scoped GitHub Sources. */
export function sourceLabel(source: Source): string {
  if (source.kind === "builtin") return source.id;
  const location = githubTreeLocation(source.url);
  if (location !== undefined) {
    return `${location.repository}${location.directory === undefined ? "" : ` · ${location.directory}`} @ ${location.ref}`;
  }
  const url = new URL(source.url);
  const repository = url.pathname.replace(/^\/+|\/+$/gu, "").replace(/\.git$/u, "");
  return url.hostname === "github.com" ? repository : `${url.host}/${repository}`;
}

export interface CatalogTreeOptions {
  readonly categories?: SourceCategories;
  /** The Catalog filter, for the Package rows; Skills, members and Apps arrive already filtered. */
  readonly packageQuery?: string;
}

/**
 * Each Source's Packages, Skills, agents and MCP servers, Sources in first-seen order; a Source with none never appears.
 * The Sources are grouped under their categories once one of `sources` has one, also when it has no row left.
 */
export function buildTree(
  skills: readonly SkillCandidate[],
  sources: readonly Source[] = [],
  bundles: readonly BundleEntry[] = [],
  activeDescriptors: readonly BundleDescriptor[] = [],
  apps: readonly CatalogAppRow[] = [],
  { agents, mcpServers }: CatalogMembers = NO_MEMBERS,
  { categories, packageQuery = "" }: CatalogTreeOptions = {},
): readonly CatalogNode[] {
  const labels = new Map(sources.map((source) => [source.id, sourceLabel(source)]));
  const active = new Set(activeDescriptors);
  const bySource = new Map<string, SkillCandidate[]>();
  for (const skill of skills) bySource.set(skill.sourceId, [...(bySource.get(skill.sourceId) ?? []), skill]);
  const bundlesBySource = new Map<string, BundleEntry[]>();
  const seenBundles = new Set<string>();
  for (const bundle of bundles) {
    // Descriptors with identical coordinates are one Package; a duplicate node id would corrupt the rows.
    if (seenBundles.has(bundleKey(bundle))) continue;
    seenBundles.add(bundleKey(bundle));
    bundlesBySource.set(bundle.sourceId, [...(bundlesBySource.get(bundle.sourceId) ?? []), bundle]);
  }
  const sourceIds = new Set([...bySource.keys(), ...bundlesBySource.keys(), ...[...agents, ...mcpServers].map((row) => row.sourceId)]);
  const sourceNodes = [...sourceIds].map((sourceId) => {
    const members = bySource.get(sourceId) ?? [];
    const sourceBundles = bundlesBySource.get(sourceId) ?? [];
    const agentNodes = agents.filter((row) => row.sourceId === sourceId).map((row): CatalogNode => ({
      id: `agent:${sourceId}:${row.host}:${row.loose === undefined ? `package:${row.name}` : `file:${row.loose.path}`}`,
      data: { kind: "agent", row },
    }));
    const serverNodes = mcpServers.filter((row) => row.sourceId === sourceId)
      .map((row): CatalogNode => ({ id: `mcp:${sourceId}:${row.name}`, data: { kind: "mcp", row } }));
    const variants = new Map<string, SkillCandidate[]>();
    for (const skill of members) variants.set(skill.name, [...(variants.get(skill.name) ?? []), skill]);
    const owned = packageOwnedSkillMatcher(sourceBundles.map((entry) => entry.descriptor).filter((descriptor) => active.has(descriptor)));
    // A Package the filter leaves out still owns its Skills.
    const shownBundles = sourceBundles.filter((entry) => matchesPackage(entry.descriptor.name, packageQuery));
    const node: CatalogNode & { readonly children: readonly CatalogNode[] } = {
      id: `source:${sourceId}`,
      data: { kind: "source", sourceId, label: labels.get(sourceId) ?? sourceId, count: members.length + agentNodes.length + serverNodes.length },
      children: [
        ...(shownBundles.length === 0 ? [] : [{
          id: `packages:${sourceId}`,
          data: { kind: "group" as const, label: `Packages (${shownBundles.length})` },
          children: shownBundles.map((entry): CatalogNode => ({ id: bundleKey(entry), data: { kind: "bundle", entry } })),
        }]),
        ...(members.length === 0 ? [] : [{
          id: `skills:${sourceId}`,
          data: { kind: "group" as const, label: `Skills (${members.length})` },
          children: [...variants.values()].map((group): CatalogNode => {
            const variant = group.length > 1;
            const nodes = group.map((skill): CatalogNode => {
              const ownedBy = owned(skill.path);
              return { id: skillKey(skill), data: { kind: "skill", skill, ...(ownedBy === undefined ? {} : { ownedBy }), ...(variant ? { variant } : {}) } };
            });
            // Same-named Skills of one Source differ in content, so each stays its own installable row under one group.
            return variant
              ? { id: `variants:${sourceId}:${group[0]!.name}`, data: { kind: "group", label: `${group[0]!.name} (${group.length} variants)` }, children: nodes }
              : nodes[0]!;
          }),
        }]),
        ...memberGroup(`agents:${sourceId}`, "Agents", agentNodes),
        ...memberGroup(`mcp-servers:${sourceId}`, "MCP servers", serverNodes),
      ],
    };
    return { id: sourceId, node };
  }).filter(({ node }) => node.children.length > 0);
  const sourcesTree = categoryLevel(sourceNodes, sources, categories);
  return apps.length === 0 ? sourcesTree : [...sourcesTree, {
    id: "apps:user-global",
    data: { kind: "group", label: `Apps (user-global) (${apps.length})` },
    children: apps.map((row): CatalogNode => ({ id: `app:${row.entry.file}`, data: { kind: "app", row } })),
  }];
}

/** The Source nodes under their category nodes, or as they are when no Source of the Catalog has a category. */
function categoryLevel(
  nodes: readonly { readonly id: string; readonly node: CatalogNode }[],
  sources: readonly Source[],
  categories: SourceCategories | undefined,
): readonly CatalogNode[] {
  const assignments = new Map(categories?.assignments);
  // The built-in Source takes no category, whatever the file says.
  assignments.delete(BUILT_IN_SOURCE.id);
  if (categories === undefined || !sources.some((source) => assignments.has(source.id))) return nodes.map(({ node }) => node);
  const groups = groupSourcesByCategory(nodes, { categories: categories.categories, assignments });
  return groups.map((group) => {
    const label = group.category ?? UNCATEGORIZED;
    return { id: `category:${label}`, data: { kind: "category", label, count: group.sources.length }, children: group.sources.map((source) => source.node) };
  });
}

/** A group of a Source's rows, absent when it has none. */
function memberGroup(id: string, title: string, children: readonly CatalogNode[]): readonly CatalogNode[] {
  return children.length === 0 ? [] : [{ id, data: { kind: "group", label: `${title} (${children.length})` }, children }];
}

/**
 * The parts of an agent or MCP server row, each on one line. A Package's badge
 * sits between them; a server's command, URL and variables are never part of it.
 */
export function memberRowParts(data: Extract<NodeData, { kind: "agent" | "mcp" }>): { readonly name: string; readonly badge: string; readonly detail: string } {
  const { packages } = data.row;
  const badge = packages.length === 0 ? "" : `[${singleLine(packages.map((entry) => packageOwnerBadge(entry.descriptor)).join(", "))}]`;
  const detail = data.kind === "mcp"
    ? [data.row.transport]
    : [data.row.host, data.row.loose && truncateDescription(data.row.loose.description), data.row.showPath === true && data.row.loose ? `(${singleLine(data.row.loose.path)})` : undefined];
  return { name: singleLine(data.row.name), badge, detail: detail.filter((part) => typeof part === "string").join("  ") };
}

function allExpandableIds(roots: readonly CatalogNode[]): Expanded {
  const ids = new Set<string>();
  const visit = (nodes: readonly CatalogNode[]) => {
    for (const node of nodes) {
      if ((node.children?.length ?? 0) === 0) continue;
      ids.add(node.id);
      visit(node.children!);
    }
  };
  visit(roots);
  return ids;
}

/** Filtering opens matching Sources; otherwise all groups start collapsed. */
export function openByDefault(nodes: readonly CatalogNode[], query: string): Expanded {
  return query === "" ? defaultExpanded() : allExpandableIds(nodes);
}

export function describeRow(row: VisibleRow<NodeData>): string {
  const { data } = row.node;
  if (data.kind === "category" || data.kind === "source") return `${row.expanded ? "▾" : "▸"} ${singleLine(data.label)} (${data.count})`;
  if (data.kind === "group") return `${row.expanded ? "▾" : "▸"} ${data.label}`;
  if (data.kind === "bundle") {
    return `Package ${data.entry.descriptor.name} (${data.entry.descriptor.host})  ${packageVersionLabel(data.entry.descriptor.version)}`;
  }
  if (data.kind === "agent" || data.kind === "mcp") {
    const { name, badge, detail } = memberRowParts(data);
    return [name, badge, detail].filter((part) => part !== "").join("  ");
  }
  if (data.kind === "app") return `App ${data.row.entry.recipe?.name ?? data.row.entry.file}  ${data.row.inspection.status}`;
  return `${singleLine(data.skill.name)}  ${truncateDescription(data.skill.description)}${data.variant === true ? `  (${data.skill.path})` : ""}`;
}

/** Skill nodes inside a Source's Skills group, directly or within one of its variant groups. */
function skillNodesOf(roots: readonly CatalogNode[]): readonly (CatalogNode & { readonly data: Extract<NodeData, { kind: "skill" }> })[] {
  const found: (CatalogNode & { readonly data: Extract<NodeData, { kind: "skill" }> })[] = [];
  const visit = (node: CatalogNode) => {
    if (node.data.kind === "skill") found.push(node as CatalogNode & { readonly data: Extract<NodeData, { kind: "skill" }> });
    else if (node.id.startsWith("variants:")) node.children?.forEach(visit);
  };
  for (const root of roots.flatMap((node) => node.data.kind === "category" ? node.children ?? [] : [node])) {
    for (const group of root.children ?? []) if (group.id.startsWith("skills:")) group.children?.forEach(visit);
  }
  return found;
}

/** The Skills under the tree's Sources, in display order. */
export function leavesOf(roots: readonly CatalogNode[]): readonly SkillCandidate[] {
  return skillNodesOf(roots).map((node) => node.data.skill);
}

/** Skills that can still be installed as loose Skills, excluding active Package-owned rows. */
export function looseLeavesOf(roots: readonly CatalogNode[]): readonly SkillCandidate[] {
  return skillNodesOf(roots).filter((node) => node.data.ownedBy === undefined).map((node) => node.data.skill);
}
