import { Box, useWindowSize } from "ink";
import { PreEscapedText, Text } from "./safe-text.js";

import { escapeControlText } from "../control-text.js";
import { rowStyle, theme } from "./theme.js";
import { BorderPanel, PagedPreview, MINIMUM_RESULT_ROWS, PANEL_CHROME_COLUMNS, RESULT_CHROME_ROWS } from "./panel-parts.js";
import { usePreviewGeometry } from "./preview-window.js";
import { describeRefresh, describeUnknownReasons, type Entry, type UpdatesListView, type UpdatesMessage } from "./updates-model.js";
import type { UpdatesMode } from "./updates-mode.js";
import { formatAgo, type UpdatesData } from "./updates.js";
import { lineText } from "./preview-render.js";
import { groupCheckState, packageLeafLabel, type CheckState } from "./updates-tree.js";
import { elideMiddle, textRows } from "./text-wrap.js";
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

/** A line as the rows to draw; the first one starts with its tag and field name. */
export interface PanelRows {
  readonly tag?: PanelLine["tag"];
  readonly label?: string;
  readonly rows: readonly string[];
}

const prefixOf = ({ tag, label }: Pick<PanelLine, "tag" | "label">) =>
  ({ tag: tag === undefined ? "" : `[${tag}] `, label: label === undefined ? "" : escapeControlText(label) });

function wrapLine({ tag, label, value }: PanelLine, width: number): PanelRows {
  return { ...(tag === undefined ? {} : { tag }), ...(label === undefined ? {} : { label }),
    rows: textRows([...(tag === undefined ? [] : [`[${tag}]`]), ...(label === undefined ? [] : [label]), value].join(" "), width) };
}

const rowCount = (lines: readonly PanelRows[]) => lines.reduce((total, { rows }) => total + rows.length, 0);

/** What stays when not everything fits: the summary, then what failed, then the rest. */
const priority = ({ tag, label }: PanelRows) => label === SUMMARY_LABEL ? 0 : tag === "FAIL" ? 1 : 2;

/**
 * Rows for each line, at most `maxRows` in all: by `priority`, every line of a class gets one row before any of them gets more.
 * A line without rows is left out.
 */
function shareRows(lines: readonly PanelRows[], maxRows: number): ReadonlyMap<PanelRows, number> {
  const shares = new Map<PanelRows, number>();
  let free = maxRows;
  for (const level of [0, 1, 2]) {
    const alike = lines.filter((line) => priority(line) === level).slice(0, Math.max(free, 0));
    free -= alike.length;
    for (const line of alike) {
      const more = Math.min(line.rows.length - 1, free);
      shares.set(line, 1 + more);
      free -= more;
    }
  }
  return shares;
}

/** Lines that fit in `maxRows`, in their order. A long one loses its middle; a last row counts those left out. */
function fitPanelLines(lines: readonly PanelLine[], maxRows: number, width: number): readonly PanelRows[] {
  const wrapped = lines.map((line) => wrapLine(line, width));
  let shares = shareRows(wrapped, maxRows);
  if (shares.size < wrapped.length) shares = shareRows(wrapped, maxRows - 1);
  const kept = wrapped.flatMap((line) => {
    const share = shares.get(line);
    return share === undefined ? [] : [{ ...line, rows: elideMiddle(line.rows, share, width) }];
  });
  return kept.length === wrapped.length ? kept : [...kept, { rows: [`… ${wrapped.length - kept.length} more`] }];
}

/** The rows of the panels while browsing, and what they leave to the list. */
export interface UpdatesLayout {
  /** Whether the check has its own panel. A very short terminal has no rows for its borders and title. */
  readonly framed: boolean;
  /** When the check ran and how the sources were refreshed. */
  readonly status: readonly string[];
  readonly check: readonly PanelRows[];
  readonly result: readonly PanelRows[];
  readonly list: number;
}

/** The title, the window indicator, the up-to-date count and the selected count. */
const FIXED_ROWS = 4;
/** The borders and the title of the check. */
const CHECK_CHROME_ROWS = 3;
/** The reasons why Sources could not be refreshed can be long. */
const MAX_STATUS_ROWS = 3;

export function updatesLayout(data: UpdatesData | undefined, message: UpdatesMessage | undefined, now: number, rows: number, columns: number): UpdatesLayout {
  const width = columns - PANEL_CHROME_COLUMNS;
  const fullStatus = data === undefined ? []
    : elideMiddle(textRows(`${CHECKED}${formatAgo(now - data.checkedAt)} · ${describeRefresh(data)}`, width), MAX_STATUS_ROWS, width);
  const framed = rows - FIXED_ROWS - CHECK_CHROME_ROWS - fullStatus.length >= DEFAULT_MINIMUM_ROWS;
  const status = framed ? fullStatus : elideMiddle(fullStatus, 1, width);
  // While a check runs its own panel takes the row of the status.
  const free = rows - FIXED_ROWS - (framed ? CHECK_CHROME_ROWS : 0) - Math.max(status.length, 1);
  const spare = Math.max(free - DEFAULT_MINIMUM_ROWS, 0);
  const checks = data === undefined ? [] : checkLines(data);
  // The result of what the user just did goes before the check, which keeps one row.
  const result = message === undefined ? []
    : fitPanelLines(resultLines(message), Math.max(spare - RESULT_CHROME_ROWS - (checks.length > 0 ? 1 : 0), MINIMUM_RESULT_ROWS), width);
  const resultRows = message === undefined ? 0 : RESULT_CHROME_ROWS + rowCount(result);
  const check = fitPanelLines(checks, Math.max(spare - resultRows, 1), width);
  return { framed, status, check, result, list: Math.max(free - resultRows - rowCount(check), DEFAULT_MINIMUM_ROWS) };
}

const CHECKED = "checked ";

function PanelLines({ lines }: { readonly lines: readonly PanelRows[] }) {
  return <>{lines.flatMap((line, position) => {
    const { tag, label } = prefixOf(line);
    const plain = line.label === undefined && line.tag === undefined ? theme.warning : theme.value;
    return line.rows.map((row, index) => {
      // A very narrow terminal can break the prefix itself; then the row has one colour.
      const whole = index === 0 && row.startsWith(tag + label);
      return (
        <PreEscapedText key={`${position}:${index}`} color={plain}>
          {whole && line.tag !== undefined ? <PreEscapedText color={TAG_COLOR[line.tag]}>{tag}</PreEscapedText> : null}
          {whole && label !== "" ? <PreEscapedText color={theme.field}>{label}</PreEscapedText> : null}
          <PreEscapedText color={plain}>{whole ? row.slice(tag.length + label.length) : row}</PreEscapedText>
        </PreEscapedText>
      );
    });
  })}</>;
}

/** What the last check found out: its age, how the sources were refreshed, and what failed. */
export function CheckStatus({ layout: { framed, status, check } }: { readonly layout: Pick<UpdatesLayout, "framed" | "status" | "check"> }) {
  const content = (
    <>
      {status.map((row, position) => position === 0 && row.startsWith(CHECKED)
        ? <PreEscapedText key={position} color={theme.field}>{CHECKED}<PreEscapedText color={theme.value}>{row.slice(CHECKED.length)}</PreEscapedText></PreEscapedText>
        : <PreEscapedText key={position} color={theme.value}>{row}</PreEscapedText>)}
      <PanelLines lines={check} />
    </>
  );
  return framed ? <BorderPanel title="Update check">{content}</BorderPanel> : <Box flexDirection="column">{content}</Box>;
}

const BOX: Record<CheckState, string> = { all: "[x]", some: "[-]", none: "[ ]" };

const UNKNOWN_INDENT = "        ";

/** Why an item cannot be checked, wrapped under its row. */
function unknownReasonRows({ row }: Extract<Entry, { readonly kind: "unknown" }>, columns: number): readonly string[] {
  const reason = row.kind === "package" && /local modifications|local changes/i.test(row.reason)
    ? `Update comparison unavailable: ${row.reason}`
    : row.reason;
  return textRows(reason, columns - UNKNOWN_INDENT.length).map((text) => `${UNKNOWN_INDENT}${text}`);
}

/** The fold of the items that cannot be checked, with their reasons, wrapped beside the cursor. */
const summaryRows = (unknown: UpdatesListView["unknown"], unfolded: boolean, columns: number) =>
  textRows(`${unknown.length} cannot be checked ${unfolded ? "▾" : "▸"}${describeUnknownReasons(unknown)}`, columns - 2);

/** An update beside its box. One too long for the terminal takes several rows: its name and its versions say what it does. */
const updateRows = ({ row, line }: Extract<Entry, { readonly kind: "update" }>, columns: number) =>
  textRows(`${packageLeafLabel(row)}  ${row.scope}  ${row.policy}  ${row.installed} -> ${row.available}`, columns - 2 - 2 * line.depth - BOX.all.length - 1);

/** Terminal rows `EntryLine` takes. */
export function entryRows(entry: Entry, unknown: UpdatesListView["unknown"], unfolded: boolean, columns: number): number {
  if (entry.kind === "summary") return summaryRows(unknown, unfolded, columns).length;
  if (entry.kind === "unknown") return 1 + unknownReasonRows(entry, columns).length;
  return entry.kind === "update" ? updateRows(entry, columns).length : 1;
}

/** One line of the list: an update, the fold of unassessable items, or one of those when unfolded. */
export function EntryLine({ entry, selected, checked, view, showUnknown }: {
  readonly entry: Entry;
  readonly selected: boolean;
  /** The selected row keys. */
  readonly checked: readonly string[];
  readonly view: UpdatesListView;
  readonly showUnknown: boolean;
}) {
  const columns = useWindowSize().columns || 80;
  const cursor = selected ? "> " : "  ";
  if (entry.kind === "summary") {
    return (
      <Box flexDirection="column">
        {summaryRows(view.unknown, showUnknown, columns).map((text, position) => (
          <PreEscapedText key={position} {...rowStyle(selected)} color={theme.inactive}>{position === 0 ? cursor : "  "}{text}</PreEscapedText>
        ))}
      </Box>
    );
  }
  if (entry.kind === "group") {
    const state = groupCheckState(entry.leafKeys, checked);
    return (
      <Text {...rowStyle(selected)} wrap="truncate-end">
        {cursor}{"  ".repeat(entry.line.depth)}{BOX[state]} <Text color={theme.field}>{entry.line.expanded ? "▾" : "▸"} {entry.label}</Text>
      </Text>
    );
  }
  const { row } = entry;
  if (entry.kind === "unknown") {
    return (
      <Box flexDirection="column">
        <Text {...rowStyle(selected)} wrap="truncate-end">{cursor}    <Text color={theme.field}>{row.path}</Text><Text color={theme.legend}>  </Text><Text color={theme.field}>{row.scope}</Text></Text>
        {unknownReasonRows(entry, columns).map((text, position) => <PreEscapedText key={position} color={theme.muted}>{text}</PreEscapedText>)}
      </Box>
    );
  }
  const style = rowStyle(selected);
  const indent = "  ".repeat(entry.line.depth);
  const box = BOX[checked.includes(row.key) ? "all" : "none"];
  const wrapped = updateRows(entry, columns);
  if (wrapped.length > 1) {
    return (
      <Box flexDirection="column">
        {wrapped.map((text, position) => (
          <PreEscapedText key={position} {...style} color={theme.field}>{position === 0 ? `${cursor}${indent}${box} ` : `  ${indent}    `}{text}</PreEscapedText>
        ))}
      </Box>
    );
  }
  return (
    <Text {...style}>
      {cursor}{indent}{box} <Text color={theme.field}>{packageLeafLabel(row)}</Text><Text color={theme.legend}>  </Text><Text color={theme.field}>{row.scope}</Text><Text color={theme.legend}>  </Text><Text color={theme.field}>{row.policy}</Text><Text color={theme.legend}>  </Text><Text color={theme.value}>{row.installed}</Text><Text color={theme.legend}> -&gt; </Text><Text color={theme.value}>{row.available}</Text>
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
