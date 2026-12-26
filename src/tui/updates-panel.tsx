import { Box } from "ink";
import { Text } from "./safe-text.js";

import { rowStyle, theme } from "./theme.js";
import { BorderPanel, FieldLine, PagedPreview, MINIMUM_RESULT_ROWS, PANEL_CHROME_COLUMNS, RESULT_CHROME_ROWS } from "./panel-parts.js";
import { usePreviewGeometry } from "./preview-window.js";
import { describeRefresh, describeUnknownReasons, type Entry, type UpdatesListView, type UpdatesMessage } from "./updates-model.js";
import type { UpdatesMode } from "./updates-mode.js";
import { formatAgo, type UpdatesData } from "./updates.js";
import { lineText } from "./preview-render.js";
import { groupCheckState, packageLeafLabel, type CheckState } from "./updates-tree.js";
import { textRows } from "./text-wrap.js";
import { DEFAULT_MINIMUM_ROWS } from "./window.js";
import { updateModePreviewChrome, updateModePreviewLines } from "./updates-preview.js";

const SUMMARY_LABEL = "Update summary:";

function updateResultField(line: string, defaultOk: boolean): { readonly ok: boolean; readonly label: string | undefined; readonly value: string } {
  if (line.startsWith("Update summary: ")) {
    const successful = /^Update summary: \d+ updated, 0 failed$/.test(line);
    return { ok: successful, label: SUMMARY_LABEL, value: line.slice("Update summary: ".length) };
  }
  if (line.startsWith("Updated ")) return { ok: true, label: "Updated", value: line.slice("Updated ".length) };
  if (line.startsWith("Failed ")) return { ok: false, label: "Failed", value: line.slice("Failed ".length) };
  if (line.startsWith("Cancelled ")) return { ok: false, label: "Cancelled", value: line.slice("Cancelled ".length) };
  if (line === "Update cancelled") return { ok: true, label: undefined, value: line };
  return { ok: defaultOk, label: undefined, value: line };
}

/** One line of a panel: its tag, a field name and the text. */
interface PanelLine {
  readonly tag?: "OK" | "WARN" | "FAIL";
  readonly label?: string;
  readonly value: string;
}

const TAG_COLOR = { OK: theme.success, WARN: theme.warning, FAIL: theme.error } as const;

/** What a check could not do or wants to be seen. */
function checkLines(data: UpdatesData): readonly PanelLine[] {
  return [
    ...data.refresh.failed.map((failure): PanelLine => ({ tag: "WARN", label: "Refresh failed for", value: `${failure.source}: ${failure.reason}` })),
    ...(data.appError ? [{ tag: "FAIL", label: "Error (Apps):", value: data.appError } as const] : []),
    ...data.rows.filter((row) => row.kind === "package" && row.check.status === "current" && row.check.reason !== undefined)
      .map((row): PanelLine => ({ value: `${row.path}: ${row.reason}` })),
    ...(data.packageError ? [{ tag: "FAIL", label: "Error (Packages):", value: data.packageError } as const] : []),
    ...data.results.filter((result) => result.error !== undefined)
      .map((result): PanelLine => ({ tag: "FAIL", label: `Error (${result.scope}):`, value: result.error ?? "" })),
  ];
}

function resultLines(message: UpdatesMessage): readonly PanelLine[] {
  return message.lines.map((line) => {
    const { ok, label, value } = updateResultField(line, message.kind === "ok");
    return { tag: ok ? "OK" : "FAIL", ...(label === undefined ? {} : { label }), value };
  });
}

const rowsOf = ({ tag, label, value }: PanelLine, width: number) =>
  textRows([...(tag === undefined ? [] : [`[${tag}]`]), ...(label === undefined ? [] : [label]), value].join(" "), width).length;
const sum = (counts: readonly number[]) => counts.reduce((total, count) => total + count, 0);

/** What stays when not everything fits: the summary, then what failed. */
const priority = ({ tag, label }: PanelLine) => label === SUMMARY_LABEL ? 0 : tag === "FAIL" ? 1 : 2;

/** Lines that fit in `maxRows`, chosen by `priority` and drawn in their order; the last row counts the others. */
function fitPanelLines(lines: readonly PanelLine[], maxRows: number, width: number): { readonly lines: readonly PanelLine[]; readonly rows: number } {
  const total = sum(lines.map((line) => rowsOf(line, width)));
  if (total <= maxRows) return { lines, rows: total };
  const kept = new Set<PanelLine>();
  let rows = 1;
  for (const line of [...lines].sort((a, b) => priority(a) - priority(b))) {
    const taken = rowsOf(line, width);
    if (rows + taken > maxRows) continue;
    kept.add(line);
    rows += taken;
  }
  return { lines: [...lines.filter((line) => kept.has(line)), { value: `… ${lines.length - kept.size} more` }], rows };
}

/** The rows of the panels while browsing, and what they leave to the list. */
export interface UpdatesLayout {
  readonly check: readonly PanelLine[];
  readonly result: readonly PanelLine[];
  readonly list: number;
}

/** The title, the panel of the check with its first line, the window indicator, the up-to-date count and the selected count. */
const FIXED_ROWS = 8;

export function updatesLayout(data: UpdatesData | undefined, message: UpdatesMessage | undefined, rows: number, columns: number): UpdatesLayout {
  const width = columns - PANEL_CHROME_COLUMNS;
  const spare = Math.max(rows - FIXED_ROWS - DEFAULT_MINIMUM_ROWS, 0);
  const checks = data === undefined ? [] : checkLines(data);
  // The result of what the user just did goes before the check, which keeps one row.
  const result = message === undefined ? undefined
    : fitPanelLines(resultLines(message), Math.max(spare - RESULT_CHROME_ROWS - (checks.length > 0 ? 1 : 0), MINIMUM_RESULT_ROWS), width);
  const resultRows = result === undefined ? 0 : RESULT_CHROME_ROWS + result.rows;
  const check = fitPanelLines(checks, Math.max(spare - resultRows, 1), width);
  return { check: check.lines, result: result?.lines ?? [], list: Math.max(rows - FIXED_ROWS - resultRows - check.rows, DEFAULT_MINIMUM_ROWS) };
}

function PanelLines({ lines }: { readonly lines: readonly PanelLine[] }) {
  return <>{lines.map(({ tag, label, value }, position) => (
    <Text key={position}>
      {tag === undefined ? null : <Text color={TAG_COLOR[tag]}>[{tag}] </Text>}
      {label === undefined ? <Text color={tag === undefined ? theme.warning : theme.value}>{value}</Text> : <FieldLine label={label} value={value} />}
    </Text>
  ))}</>;
}

/** What the last check found out: its age, how the sources were refreshed, and what failed. */
export function CheckStatus({ data, lines, now }: { readonly data: UpdatesData; readonly lines: UpdatesLayout["check"]; readonly now: number }) {
  return (
    <BorderPanel title="Update check">
      <Text color={theme.field}>checked <Text color={theme.value}>{formatAgo(now - data.checkedAt)}</Text>
        <Text color={theme.legend}> · </Text><Text color={theme.value}>{describeRefresh(data)}</Text>
      </Text>
      <PanelLines lines={lines} />
    </BorderPanel>
  );
}

const BOX: Record<CheckState, string> = { all: "[x]", some: "[-]", none: "[ ]" };

/** One line of the list: an update, the fold of unassessable items, or one of those when unfolded. */
export function EntryLine({ entry, selected, checked, view, showUnknown }: {
  readonly entry: Entry;
  readonly selected: boolean;
  /** The selected row keys. */
  readonly checked: readonly string[];
  readonly view: UpdatesListView;
  readonly showUnknown: boolean;
}) {
  const cursor = selected ? "> " : "  ";
  if (entry.kind === "summary") {
    return (
      <Text {...rowStyle(selected)} color={theme.inactive}>
        {cursor}{view.unknown.length} cannot be checked {showUnknown ? "▾" : "▸"}{describeUnknownReasons(view.unknown)}
      </Text>
    );
  }
  if (entry.kind === "group") {
    const state = groupCheckState(entry.leafKeys, checked);
    return (
      <Text {...rowStyle(selected)}>
        {cursor}{"  ".repeat(entry.line.depth)}{BOX[state]} <Text color={theme.field}>{entry.line.expanded ? "▾" : "▸"} {entry.label}</Text>
      </Text>
    );
  }
  const { row } = entry;
  if (entry.kind === "unknown") {
    return (
      <Box flexDirection="column">
        <Text {...rowStyle(selected)}>{cursor}    <Text color={theme.field}>{row.path}</Text><Text color={theme.legend}>  </Text><Text color={theme.field}>{row.scope}</Text></Text>
        <Text color={theme.muted}>{"        "}{row.kind === "package" && /local modifications|local changes/i.test(row.reason)
          ? `Update comparison unavailable: ${row.reason}`
          : row.reason}</Text>
      </Box>
    );
  }
  return (
    <Text {...rowStyle(selected)}>
      {cursor}{"  ".repeat(entry.line.depth)}{BOX[checked.includes(row.key) ? "all" : "none"]} <Text color={theme.field}>{packageLeafLabel(row)}</Text><Text color={theme.legend}>  </Text><Text color={theme.field}>{row.scope}</Text><Text color={theme.legend}>  </Text><Text color={theme.field}>{row.policy}</Text><Text color={theme.legend}>  </Text><Text color={theme.value}>{row.installed}</Text><Text color={theme.legend}> -&gt; </Text><Text color={theme.value}>{row.available}</Text>
    </Text>
  );
}

/** Under the list: the window indicator, what is up to date or selected, and the last result. */
export function UpdatesFooter({ indicator, upToDate, updatableCount, checkedCount, result }: {
  readonly indicator: string | undefined;
  readonly upToDate: number;
  readonly updatableCount: number;
  readonly checkedCount: number;
  readonly result: UpdatesLayout["result"];
}) {
  return (
    <>
      {indicator ? <Text color={theme.muted}>{indicator}</Text> : null}
      {upToDate > 0 ? <Text color={theme.muted}>{upToDate} up to date</Text> : null}
      {updatableCount > 0 ? <Text color={theme.muted}>{checkedCount} selected</Text> : null}
      {result.length > 0 ? <BorderPanel title="Update result"><PanelLines lines={result} /></BorderPanel> : null}
    </>
  );
}

/** The prompt of the preview and confirmation modes; browsing and the check itself show nothing. */
type CapturedUpdateMode = Extract<UpdatesMode, { readonly kind: "manual" | "preview" | "confirm-paths" }>;

function CapturedUpdatePreview({ mode }: { readonly mode: CapturedUpdateMode }) {
  const styled = updateModePreviewLines(mode);
  const lines = styled.map(lineText);
  const chrome = updateModePreviewChrome(mode);
  return <PagedPreview lines={lines} styled={styled} viewport={usePreviewGeometry()(lines, mode.cursor, chrome)} />;
}

export function ModePanel({ mode }: { readonly mode: UpdatesMode }) {
  switch (mode.kind) {
    case "manual":
      return <CapturedUpdatePreview mode={mode} />;
    case "browse":
      return null;
    case "busy":
      // The view renders the one indicator of a busy mode, so a check never shows two.
      return null;
    case "preview":
    case "confirm-paths":
      return <CapturedUpdatePreview mode={mode} />;
  }
}
