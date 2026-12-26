import { Box, useWindowSize } from "ink";
import { Text } from "./safe-text.js";
import { useCallback, useEffect, useRef, useState } from "react";

import type { SourceOperations } from "../sources.js";
import type { TuiEnvironment } from "./environment.js";
import { theme } from "./theme.js";
import { usePreviewGeometry } from "./preview-window.js";
import { computeSizedWindow, useListHeight } from "./window.js";
import { BROWSE, type UpdatesMode } from "./updates-mode.js";
import { defaultExpanded, type Expanded } from "./tree.js";
import { useMirrored } from "./view-state.js";
import { useUpdatesFlow } from "./updates-flow.js";
import { handleUpdatesKey, type UpdatesKeyContext } from "./updates-keys.js";
import { entryId, viewOf, type LoadState, type UpdatesMessage } from "./updates-model.js";
import { CheckStatus, EntryLine, entryRows, ModePanel, UpdatesFooter, updatesLayout } from "./updates-panel.js";
import { type UpdateScopeFilter, type UpdatesData } from "./updates.js";
import { lineText } from "./preview-render.js";
import { updateModePreviewChrome, updateModePreviewLines } from "./updates-preview.js";
import { useKeys } from "./keys.js";
import { BorderPanel, Working } from "./panel-parts.js";

export interface UpdatesViewProps {
  readonly operations: SourceOperations;
  readonly environment?: TuiEnvironment;
  /** Reports whether the view is capturing keys, so the shell can suspend global keys. */
  readonly onCapturingChange?: (capturing: boolean) => void;
  /** Rows the list may use; defaults to what the terminal leaves. Injectable for tests. */
  readonly listHeight?: number;
  /** Clock for the age of the check; injectable for tests. */
  readonly now?: () => number;
}

/** Whether the working panel is drawn. A preview owns the screen: its height was computed without the panel, so the two never share it. */
export function showsWorkingPanel(state: LoadState, mode: UpdatesMode): boolean {
  if (mode.kind === "preview" || mode.kind === "manual" || mode.kind === "confirm-paths") return false;
  return state.status === "loading" || mode.kind === "busy";
}

const NO_ENVIRONMENT: TuiEnvironment = {};
/** How often the age of the check is redrawn. */
const CLOCK_TICK_MS = 10_000;

export function UpdatesView({ operations, environment, onCapturingChange, listHeight, now }: UpdatesViewProps) {
  const { columns } = useWindowSize();
  const rows = useListHeight(undefined, 0);
  const env = environment ?? NO_ENVIRONMENT;
  const clock = now ?? Date.now;
  // Scope, cursor, fold and selection are mirrored in refs updated first, so keys delivered in one burst act on the latest state.
  const [scope, scopeRef, setScope] = useMirrored<UpdateScopeFilter>("all");
  const [cursor, cursorRef, setCursor] = useMirrored(0);
  const [showUnknown, showUnknownRef, setShowUnknown] = useMirrored(false);
  const [expanded, expandedRef, setExpanded] = useMirrored<Expanded>(defaultExpanded());
  const [checked, checkedRef, setChecked] = useMirrored<readonly string[]>([]);
  const [mode, setModeState] = useState<UpdatesMode>(BROWSE);
  // Mirrors the mode synchronously so later keystrokes and the shell never see stale state.
  const modeRef = useRef<UpdatesMode>(BROWSE);
  const mounted = useRef(true);
  const [message, setMessage] = useState<UpdatesMessage | undefined>();
  // Only redraws, so "checked 5 min ago" moves on without a key press.
  const [, setTick] = useState(0);

  useEffect(() => {
    mounted.current = true;
    const timer = setInterval(() => setTick((value) => value + 1), CLOCK_TICK_MS);
    // A redraw timer alone must never keep the process alive.
    timer.unref();
    return () => {
      mounted.current = false;
      clearInterval(timer);
    };
  }, []);

  const setMode = useCallback((next: UpdatesMode) => {
    modeRef.current = next;
    onCapturingChange?.(next.kind !== "browse");
    setModeState(next);
  }, [onCapturingChange]);

  const dataRef = useRef<UpdatesData | undefined>(undefined);
  /** The list, the cursor and the fold as of the latest keystroke. */
  const latest = () => {
    const view = viewOf(dataRef.current, scopeRef.current, showUnknownRef.current, expandedRef.current);
    return { ...view, data: dataRef.current, at: Math.min(cursorRef.current, Math.max(view.entries.length - 1, 0)) };
  };

  const changeScope = (next: UpdateScopeFilter) => {
    if (next === scopeRef.current) return;
    // Selected items that the new filter hides would otherwise be applied unseen.
    setChecked([]);
    setCursor(0);
    setMessage(undefined);
    setScope(next);
  };

  const cancel = () => {
    setMessage({ kind: "ok", lines: ["Update cancelled"] });
    setMode(BROWSE);
  };

  const { state, load, startPreview, apply } = useUpdatesFlow({
    operations, env, clock, mounted, checkedRef, latest, setChecked, setCursor, setMode, modeRef, setMessage,
  });

  // Entering the view refreshes the Git sources first, like `r`, but may reuse a recent refresh.
  useEffect(() => {
    void load(true);
  }, [load]);

  const data = state.status === "ready" ? state.data : undefined;
  dataRef.current = data;
  const layout = updatesLayout(data, message, clock(), rows, columns || 80);
  const height = listHeight ?? layout.list;
  const { shown, updatable, unknown, upToDate, entries } = viewOf(data, scope, showUnknown, expanded);
  const index = Math.min(cursor, Math.max(entries.length - 1, 0));

  const geometry = usePreviewGeometry();
  const previewGeometry = (current: UpdatesMode) =>
    geometry(updateModePreviewLines(current).map(lineText), "cursor" in current ? current.cursor : 0, updateModePreviewChrome(current));

  const window = computeSizedWindow(entries.map((entry) => entryRows(entry, unknown, showUnknown, columns || 80)), index, height);
  const keyContext: UpdatesKeyContext = {
    // A page is what the window shows, which is less than its rows when an entry takes several.
    height: window.indicator === undefined ? height : window.end - window.start,
    now: clock,
    previewMetrics: current => {
      const geometry = previewGeometry(current);
      return { length: geometry.total, pageSize: geometry.height };
    },
    previewAtEnd: current => previewGeometry(current).reachedEnd,
    latest,
    checked: () => checkedRef.current,
    setChecked,
    setCursor,
    expanded: () => expandedRef.current,
    setExpanded,
    unknownShown: () => showUnknownRef.current,
    setShowUnknown,
    changeScope,
    recheck: () => {
      setMessage(undefined);
      setShowUnknown(false);
      void load(true, true);
    },
    startPreview: () => void startPreview(),
    setMode,
    cancel,
    apply: (prepared, confirmedPaths) => void apply(prepared, confirmedPaths),
  };

  useKeys((input, key) => handleUpdatesKey(keyContext, modeRef.current, input, key));

  const view = { shown, updatable, unknown, upToDate, entries };
  const hasErrors = data?.appError !== undefined || (data?.results ?? []).some((result) => result.error !== undefined);
  const showingBrowse = mode.kind === "browse";
  // One indicator for the whole operation: a check's own phase label, else the busy mode's.
  const working = !showsWorkingPanel(state, mode) ? undefined : state.status === "loading" ? state : mode.kind === "busy" ? mode : undefined;

  return (
    <Box flexDirection="column">
      {showingBrowse ? <Text color={theme.title} bold wrap="truncate-end">Updates (scope: {scope})  t all · p project · g user-global · u update</Text> : null}
      {working ? <BorderPanel title={state.status === "loading" ? "Update check" : "Updates"}><Working label={working.label} since={working.startedAt} now={clock} /></BorderPanel> : null}
      {showingBrowse && data ? <CheckStatus status={layout.status} lines={layout.check} /> : null}
      {showingBrowse && data && !hasErrors && shown.length === 0 ? <Text>No installations</Text> : null}
      {showingBrowse ? entries.slice(window.start, window.end).map((entry, offset) => (
        <EntryLine
          key={entryId(entry)}
          entry={entry}
          selected={window.start + offset === index}
          checked={checked}
          view={view}
          showUnknown={showUnknown}
        />
      )) : null}
      {showingBrowse ? <UpdatesFooter indicator={window.indicator} upToDate={upToDate} updatableCount={updatable.length} checkedCount={checked.length} result={layout.result} /> : null}
      <ModePanel mode={mode} />
    </Box>
  );
}
