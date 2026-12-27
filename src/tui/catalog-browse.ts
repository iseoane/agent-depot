import type { Key } from "ink";

import type { SkillCandidate } from "../skill-discovery.js";
import { type ActionMode } from "./catalog-actions.js";
import { selectionKey } from "../package-model.js";
import { packageMemberAction, packageOwnedSkillAction } from "./catalog-ownership.js";
import { looseLeavesOf, singleLine, skillKey, type NodeData } from "./catalog-tree.js";
import type { CatalogFilterControls } from "./catalog-state.js";
import type { PackageTarget } from "./package-actions.js";
import type { AppEntry } from "../app-flow.js";
import { navigateTree, type TreeNavigation } from "./tree-navigation.js";
import { toggleNode, type VisibleRow } from "./tree.js";
import { toggledMark, type Marks, type ViewMessage } from "./view-state.js";

/** What browsing the Catalog needs from the view. */
export interface CatalogBrowseContext {
  readonly navigation: TreeNavigation<NodeData>;
  readonly height: number;
  readonly marks: Marks;
  readonly filter: CatalogFilterControls;
  /** The Catalog is scoped to one Source, so `s` can widen it to all of them. */
  readonly canWiden: boolean;
  /** Skills are loaded, so installing is possible. */
  readonly ready: boolean;
  /** Selection keys of the Packages a Host has installed. */
  readonly installedPackages: ReadonlySet<string>;
  readonly toggleAll: () => void;
  /** Starts the shared Package lifecycle for the highlighted bundle. */
  readonly startPackage: (target: PackageTarget) => void;
  /** Starts the install of a loose agent, as the Agents view does. */
  readonly startAgent: (sourceId: string, agent: { readonly name: string; readonly path: string }) => void;
  /** Starts the install of a loose MCP server. */
  readonly startMcp: (sourceId: string, name: string) => void;
  /** Starts the shared App lifecycle for an approved, verified-absent recipe. */
  readonly startApp: (entry: AppEntry) => void;
  setMessage(message: ViewMessage | undefined): void;
  setAction(mode: ActionMode): void;
}

type Row = VisibleRow<NodeData>;

/** What a key that needs a row below says on a category row. */
function categoryKeyHint(context: CatalogBrowseContext, key: string, target: string): void {
  context.setMessage({ kind: "error", text: `Open this category and press ${key} on ${target}` });
}

/** Space: marks the highlighted Skill for a batch install. */
function markRow(context: CatalogBrowseContext, row: Row): void {
  if (row.node.data.kind === "category") {
    categoryKeyHint(context, "space", "a Skill");
    return;
  }
  if (row.node.data.kind !== "skill") {
    const member = row.node.data.kind === "agent" || row.node.data.kind === "mcp";
    context.setMessage({ kind: "error", text: member ? "Only Skills can be marked, not agents or MCP servers" : "Mark skills, not source rows" });
    return;
  }
  if (row.node.data.ownedBy !== undefined) {
    context.setMessage({ kind: "error", text: `Package-owned Skills cannot be marked. ${packageOwnedSkillAction(row.node.data.ownedBy)}` });
    return;
  }
  context.setMessage(undefined);
  context.marks.setMarked(toggledMark(context.marks.markedRef.current, row.node.id));
}

/** `a`: marks the visible loose Skills in the highlighted Source, or clears those marks. */
function markRepository(context: CatalogBrowseContext, row: Row | undefined, visible: readonly Row[]): void {
  if (row?.node.data.kind === "category") {
    categoryKeyHint(context, "a", "one of its Sources");
    return;
  }
  const byId = new Map(visible.map((candidate) => [candidate.node.id, candidate]));
  let ancestor = row;
  while (ancestor !== undefined && ancestor.node.data.kind !== "source") {
    ancestor = ancestor.parentId === undefined ? undefined : byId.get(ancestor.parentId);
  }
  if (ancestor?.node.data.kind !== "source") {
    context.setMessage({ kind: "error", text: "Move to a Source, group, Package, or Skill row to select repository Skills" });
    return;
  }

  const sourceId = ancestor.node.data.sourceId;
  const keys = looseLeavesOf(context.navigation.latestRoots())
    .filter((skill) => skill.sourceId === sourceId)
    .map(skillKey);
  if (keys.length === 0) {
    context.setMessage({ kind: "error", text: "There are no visible loose skills in this repository" });
    return;
  }
  context.setMessage(undefined);
  const { markedRef, setMarked } = context.marks;
  const next = new Set(markedRef.current);
  if (keys.every((key) => next.has(key))) keys.forEach((key) => next.delete(key));
  else keys.forEach((key) => next.add(key));
  setMarked(next);
}

/** `i` on an agent or MCP server: a loose one is installed; one only Packages bring says which Package installs it. */
function installMember(context: CatalogBrowseContext, data: Extract<NodeData, { kind: "agent" | "mcp" }>): void {
  context.setMessage(undefined);
  if (data.kind === "agent" && data.row.loose !== undefined) {
    context.startAgent(data.row.sourceId, { name: data.row.name, path: data.row.loose.path });
  } else if (data.kind === "mcp" && data.row.transport !== undefined) {
    context.startMcp(data.row.sourceId, data.row.name);
  } else {
    const { packages } = data.row;
    const installed = packages.filter((entry) => context.installedPackages.has(selectionKey(entry.selection)));
    context.setMessage({ kind: "error", text: singleLine(packageMemberAction(packages.map((entry) => entry.descriptor), installed.map((entry) => entry.descriptor))) });
  }
}

/** `i`: installs the highlighted bundle, or the marked Skills that are listed, or the highlighted one. */
function chooseHosts(context: CatalogBrowseContext, row: Row): void {
  const data = row.node.data;
  if (data.kind === "app") {
    context.setMessage(undefined);
    context.startApp(data.row.entry);
    return;
  }
  // A bundle row is not markable, so it acts on itself and never picks up a Skill mark.
  if (data.kind === "bundle") {
    context.setMessage(undefined);
    context.startPackage({ selection: data.entry.selection, name: data.entry.descriptor.name });
    return;
  }
  if (data.kind === "agent" || data.kind === "mcp") {
    installMember(context, data);
    return;
  }
  // Only what is listed installs: marks on Skills hidden by the filter are ignored.
  const marked = looseLeavesOf(context.navigation.latestRoots())
    .filter((skill) => context.marks.markedRef.current.has(skillKey(skill)));
  if (marked.length === 0 && data.kind === "skill" && data.ownedBy !== undefined) {
    context.setMessage({ kind: "error", text: packageOwnedSkillAction(data.ownedBy) });
    return;
  }
  const highlighted: readonly SkillCandidate[] = data.kind === "skill" ? [data.skill] : [];
  const chosen = marked.length > 0 ? marked : highlighted;
  if (chosen.length === 0) {
    if (data.kind === "category") {
      categoryKeyHint(context, "i", "a Skill or a Package");
      return;
    }
    context.setMessage({ kind: "error", text: "Install is not available for source rows; highlight a skill or a Package bundle, or mark some skills with space" });
    return;
  }
  context.setMessage(undefined);
  context.setAction({ kind: "host", skills: chosen, cursor: 0, selected: [] });
}

/** Keys while browsing the Catalog: navigation, filter, marks and starting an install. */
export function handleCatalogBrowseKey(context: CatalogBrowseContext, input: string, key: Key): void {
  const snapshot = context.navigation.latest();
  if (navigateTree(context.navigation, snapshot, context.height, input, key)) return;
  const row = snapshot.visible[snapshot.at];
  if (key.return && row) context.navigation.setExpanded(toggleNode(snapshot.open, row));
  else if (input === "/") context.filter.open();
  else if (key.escape && context.filter.filterRef.current.query !== "") context.filter.clear(context.navigation.restart);
  else if (input === "s" && context.canWiden) context.toggleAll();
  else if (input === " " && row) markRow(context, row);
  else if (input === "a") markRepository(context, row, snapshot.visible);
  else if (input === "i" && row && (context.ready || row.node.data.kind === "app")) chooseHosts(context, row);
}

