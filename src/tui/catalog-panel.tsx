import { Box } from "ink";
import { Text } from "./safe-text.js";

import { describeSkills, collisionNotice, HOST_CHOICES, installPreview, nextCollision, SCOPE_CHOICES, type ActionMode, type BatchItem } from "./catalog-actions.js";
import { packageMemberNotice, packageOwnedSkillNotice, packageOwnerBadge } from "./catalog-ownership.js";
import { hasUnmanagedCopy, type InstalledSkills } from "./catalog-installs.js";
import type { FilterState } from "./catalog-filter.js";
import { describeRow, memberRowParts, singleLine, skillKey, truncateDescription, UNMANAGED_MARKER, type NodeData } from "./catalog-tree.js";
import { MemberPreviewPanel } from "./member-install.js";
import { isPackageMode, PackagePanel } from "./package-actions.js";
import { BorderPanel, DecisionPrompt, HostChecklist, PagedPreview, Working } from "./panel-parts.js";
import { usePreviewGeometry } from "./preview-window.js";
import { rowStyle } from "./theme.js";
import type { VisibleRow } from "./tree.js";
import { theme } from "./theme.js";

/** Scope and counts, the filter line, and why the list may be empty. */
export function CatalogHeader({ scope, listed, installable, total, membersListed, appCount, filter }: {
  readonly scope: string;
  readonly listed: number;
  readonly installable: number;
  readonly total: number;
  /** Agents and MCP servers listed, so an empty Skill list does not read as an empty Catalog. */
  readonly membersListed: number;
  readonly appCount: number;
  readonly filter: FilterState;
}) {
  return (
    <>
      <Text color={theme.muted}>
        Scope: {scope}  {listed} of {installable} Skills  ·  {appCount} Apps
      </Text>
      {filter.editing || filter.query !== "" ? (
        <Text>Filter: {filter.query}{filter.editing ? "_" : ""}</Text>
      ) : null}
      {total === 0 && membersListed === 0 ? <Text>No skills</Text> : null}
      {total > 0 && installable === 0 ? <Text>All skills are installed</Text> : null}
      {installable > 0 && listed === 0 && membersListed === 0 ? <Text>No matching skills</Text> : null}
    </>
  );
}

/** One line of the Catalog tree: cursor, indent, mark box, label and the ownership markers. */
export function CatalogRowLine({ row, selected, marked, installed }: {
  readonly row: VisibleRow<NodeData>;
  readonly selected: boolean;
  readonly marked: boolean;
  readonly installed: InstalledSkills;
}) {
  const { data } = row.node;
  const isGroup = data.kind === "category" || data.kind === "source" || data.kind === "group";
  const ownedBy = data.kind === "skill" ? data.ownedBy : undefined;
  return (
    <Text {...rowStyle(selected)} color={isGroup ? theme.group : undefined} wrap="truncate-end">
      {selected ? "> " : "  "}{"  ".repeat(row.depth)}{data.kind === "skill" ? marked ? "[x] " : "[ ] " : ""}
      {data.kind === "skill" && ownedBy !== undefined
        ? <>{singleLine(data.skill.name)}<Text color={theme.marker}>{"  "}[{packageOwnerBadge(ownedBy)}]</Text>{"  "}{truncateDescription(data.skill.description)}{data.variant === true ? `  (${data.skill.path})` : ""}</>
        : data.kind === "agent" || data.kind === "mcp" ? memberLabel(data)
        : data.kind === "app" ? `App ${data.row.entry.recipe?.name ?? data.row.entry.file}` : describeRow(row)}
      {data.kind === "app" ? (
        <><Text color={theme.legend}>{"  "}</Text><Text color={data.row.inspection.status === "not installed" ? theme.warning : theme.value}>{data.row.inspection.status}</Text></>
      ) : null}
      {data.kind === "skill" && hasUnmanagedCopy(data.skill, installed)
        ? <Text color={theme.marker}>{"  "}{UNMANAGED_MARKER}</Text>
        : null}
    </Text>
  );
}

/** A function, not a component: the row's `Text` escapes the strings of a fragment, not those a child component renders. */
function memberLabel(data: Extract<NodeData, { kind: "agent" | "mcp" }>) {
  const { name, badge, detail } = memberRowParts(data);
  return <>{name}{badge === "" ? null : <Text color={theme.marker}>{"  "}{badge}</Text>}{detail === "" ? "" : `  ${detail}`}</>;
}

/** The Package reason shown below the list for a highlighted row, on one logical line, or undefined. */
export function selectionHelpText(data: NodeData): string | undefined {
  if (data.kind === "skill") return data.ownedBy === undefined ? undefined : singleLine(packageOwnedSkillNotice(data.ownedBy));
  if ((data.kind !== "agent" && data.kind !== "mcp") || data.row.packages.length === 0) return undefined;
  const loose = data.kind === "agent" ? data.row.loose !== undefined : data.row.transport !== undefined;
  return singleLine(packageMemberNotice(data.row.packages.map((entry) => entry.descriptor), loose));
}

/** Full Package reason for the highlighted row, outside the one-line row. */
export function CatalogSelectionHelp({ row, height }: {
  readonly row: VisibleRow<NodeData> | undefined;
  readonly height: number;
}) {
  const help = row === undefined ? undefined : selectionHelpText(row.node.data);
  return (
    <Box flexDirection="column" minHeight={height}>
      {help === undefined ? null : <Text color={theme.marker}>{help}</Text>}
    </Box>
  );
}

/** The install confirmation with the shared footer; the view shows it alone so no tree rows count against its height. */
export function InstallConfirmPanel({ mode }: { readonly mode: { readonly items: readonly BatchItem[]; readonly cursor: number } }) {
  const { lines, chrome } = installPreview(mode.items);
  return <PagedPreview lines={lines} viewport={usePreviewGeometry()(lines, mode.cursor, chrome)} />;
}

/** The prompt of the install flow; browsing shows nothing. */
export function ActionPanel({ mode }: { readonly mode: ActionMode }) {
  if (isPackageMode(mode)) return <PackagePanel mode={mode} />;
  switch (mode.kind) {
    case "browse":
      return null;
    case "member-preview":
      return <MemberPreviewPanel mode={mode} />;
    case "host":
      return (
        <BorderPanel title={`Skill selection · ${mode.skills.length} selected`}>
          <Text>Install {describeSkills(mode.skills)}. Host (space/1-4 toggle · j/k move · Enter continue · Esc cancel)</Text>
          <HostChecklist choices={HOST_CHOICES} cursor={mode.cursor} selected={mode.selected} />
        </BorderPanel>
      );
    case "scope":
      return <BorderPanel title="Skill installation scope"><Text>{SCOPE_CHOICES.map((scope, i) => `${i + 1} ${scope}`).join("  ")}  (Esc cancel)</Text></BorderPanel>;
    case "version":
      return <BorderPanel title="Skill version policy"><Text>1 latest  2 fixed  (Esc cancel)</Text></BorderPanel>;
    case "fixed":
      return <BorderPanel title="Fixed Skill version"><Text>{mode.value}_  (Enter confirm, Esc cancel)</Text></BorderPanel>;
    case "confirm-install":
    case "alias-preview":
      return <InstallConfirmPanel mode={mode} />;
    case "alias-name":
      return (
        <BorderPanel title={`Install ${mode.skill.name} under another name \u00b7 ${mode.skill.sourceId} (${mode.skill.path})`}>
          <Text>Name: {mode.value}_  (lowercase kebab-case, 1 to 64 characters \u00b7 Enter confirm \u00b7 Esc back)</Text>
          {mode.error === undefined ? null : <Text color={theme.error}>{mode.error}</Text>}
        </BorderPanel>
      );
    case "collision": {
      const item = nextCollision(mode.items, mode.decisions);
      const notice = item === undefined ? undefined : collisionNotice(item);
      return notice === undefined || item === undefined
        ? null
        : (
          <BorderPanel title={`Skill collision \u00b7 ${item.skill.name} (${item.skill.sourceId} \u00b7 ${item.skill.path})`}>
            <Text color={theme.warning}>{notice.warning}</Text>
            <Text color={theme.muted}>{notice.keys}</Text>
          </BorderPanel>
        );
    }
    case "confirm-exposure": {
      const skipped = new Set(mode.decisions.filter((decision) => !decision.overwrite).map((decision) => decision.key));
      const names = mode.items
        .filter((item) => item.prepared?.additionalHostExposure === true && !skipped.has(skillKey(item.skill)))
        .map((item) => item.skill.name);
      return (
        <BorderPanel title={`Skill Host exposure · ${names.length} confirmation`}>
          <Text color={theme.warning}>
            {names.length === 1 ? `An identical ${names[0]} already exists` : `Identical copies of ${names.join(", ")} already exist`}; adding the missing Host location needs separate confirmation. <DecisionPrompt>Confirm?</DecisionPrompt>
          </Text>
        </BorderPanel>
      );
    }
    case "busy":
      return (
        <BorderPanel title={mode.title ?? "Skill install"}>
          <Working label={mode.label} since={mode.startedAt} />
          {(mode.done ?? []).length > 0 ? <Text color={theme.muted}>{mode.done!.length} finished</Text> : null}
        </BorderPanel>
      );
  }
}
