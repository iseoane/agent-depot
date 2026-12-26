import { Box, useWindowSize } from "ink";
import { PreEscapedText, Text } from "./safe-text.js";
import path from "node:path";
import { useCallback, useEffect, useReducer, useRef, useState, useSyncExternalStore } from "react";

import type { GitSource } from "../git-source.js";
import type { SourceCategories } from "../source-categories.js";
import { describeCopyRemovalPlan, planCopyRemoval, settleCopyRemoval, type CopyRemovalPlan } from "../source-cache.js";
import { refreshConcurrently, type SourceRefreshSession, type SourceRefreshState } from "../source-refresh-session.js";
import type { Source, SourceOperations } from "../sources.js";
import { initialMode, modeReducer, type Mode, type ModeEvent } from "./sources-mode.js";
import { rowStyle, theme } from "./theme.js";
import { computeWindow, pageStep, useListHeight } from "./window.js";
import { isYes, useKeys } from "./keys.js";
import type { TuiEnvironment } from "./environment.js";
import { pageToRow, sourceListLayout, type SourceListLine } from "./sources-lines.js";
import { CategoryPicker, categoryPickKey, openCategoryPick, usePickerHeight, type CategoryPick } from "./sources-category-picker.js";
import { escapeControlText } from "../control-text.js";
import { singleLine } from "./catalog-tree.js";
import { wrapText } from "./text-wrap.js";
import { groupRecipeRows, useSourcesRecipes, type RecipeGroup } from "./sources-recipes.js";
import { BorderPanel, PagedPreview, Working } from "./panel-parts.js";
import { usePreviewGeometry, type PreviewChrome, type PreviewGeometry } from "./preview-window.js";
import { movePreviewCursor } from "./mode-keys.js";
import { animationEnabled, formatElapsed } from "./working-model.js";

export interface SourcesViewProps {
  readonly operations: SourceOperations;
  readonly environment?: TuiEnvironment;
  /** Reports whether the view is capturing keys (input, confirmation or busy), so the shell can suspend global keys. */
  readonly onCapturingChange?: (capturing: boolean) => void;
  /** Invoked when the user presses Enter on the highlighted source. */
  readonly onOpenCatalog?: (source: Source) => void;
  /** Rows the list may use; defaults to what the terminal leaves. Injectable for tests. */
  readonly listHeight?: number;
  /** Contextual browse hints for the shell footer. */
  readonly onHintsChange?: (hints: string) => void;
  /** Source of the per-row refresh marks; without it no marks are shown. */
  readonly refreshSession?: SourceRefreshSession;
}

type LoadState =
  | { readonly status: "loading"; readonly startedAt: number }
  | { readonly status: "error"; readonly message: string }
  | ({ readonly status: "ready" } & Loaded);

/** Neither member when the operations have no categories. */
type CategoriesRead = { readonly state?: SourceCategories; readonly error?: string };

interface Loaded {
  readonly sources: readonly Source[];
  readonly categories: CategoriesRead;
}

type SourceRow =
  | { readonly id: string; readonly kind: "skills"; readonly source: GitSource }
  | { readonly id: string; readonly kind: "app"; readonly group: RecipeGroup };

type Selection = { readonly id?: string; readonly index: number };

/** Footer keys for the selected row; App seeds the footer before the view reports a selection. */
export function sourceRowHints(row: { readonly kind: "skills" | "app" } | undefined): string {
  if (row === undefined) return "n add · q quit";
  return row.kind === "app"
    ? "j/k move · Enter preview/approve · n add · r refresh · d remove · q quit"
    : "j/k move · space mark · a all · Enter catalog · c category · n add · r refresh · d remove · q quit";
}

/** The highlighted index: by stable id while that source exists, otherwise the bounded fallback index. */
function resolveIndex(sources: readonly { readonly id: string }[], selection: Selection): number {
  const found = sources.findIndex((source) => source.id === selection.id);
  return found >= 0 ? found : Math.min(selection.index, Math.max(sources.length - 1, 0));
}

interface Message {
  readonly kind: "ok" | "error";
  readonly text: string;
}

/** Refreshes the sources and reports each in the listed order; one failure does not stop the others. */
async function refreshEach(operations: SourceOperations, targets: readonly GitSource[]): Promise<Message> {
  const outcomes = await refreshConcurrently(targets, (source) => source.id,
    (source, options) => operations.refreshSource(source.id, { force: true, ...options }));
  return {
    kind: outcomes.every((outcome) => outcome.ok) ? "ok" : "error",
    text: outcomes.map((outcome) => outcome.ok
      ? `Refreshed Git Source: ${outcome.item.id}`
      : `Failed ${outcome.item.id}: ${errorText(outcome.error)}`).join("\n"),
  };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A failed category read never fails the listing. */
async function readCategories(operations: SourceOperations): Promise<CategoriesRead> {
  if (operations.readSourceCategories === undefined) return {};
  try {
    return { state: await operations.readSourceCategories() };
  } catch (error) {
    return { error: errorText(error) };
  }
}

async function loadSources(operations: SourceOperations): Promise<Loaded> {
  const [sources, categories] = await Promise.all([operations.listSources(), readCategories(operations)]);
  return { sources, categories };
}

/**
 * Flex shrink of the URL or App name of a row, so that its status shrinks only once that is gone. The other parts keep
 * the default of 1, and a smaller difference rounds a column away from them.
 */
const YIELDS_FIRST = 1_000_000;

const NO_REFRESHES: ReadonlyMap<string, SourceRefreshState> = new Map();
const NO_SUBSCRIPTION = () => () => undefined;

/** Re-renders on every session change and, when animation is on, every second so elapsed times move. */
function useRefreshStates(session: SourceRefreshSession | undefined): ReadonlyMap<string, SourceRefreshState> {
  const states = useSyncExternalStore(session?.subscribe ?? NO_SUBSCRIPTION, session?.snapshot ?? (() => NO_REFRESHES));
  const [, setTick] = useState(0);
  useEffect(() => {
    if (session === undefined || !animationEnabled()) return undefined;
    const timer = setInterval(() => setTick((value) => value + 1), 1000);
    // A redraw timer alone must never keep the process alive.
    timer.unref();
    return () => clearInterval(timer);
  }, [session]);
  return states;
}

/** The mark is text first; color only supports it. */
function RefreshMark({ state, now }: { readonly state: SourceRefreshState | undefined; readonly now: number }) {
  switch (state?.status) {
    case undefined:
    case "not-refreshed":
      return <Text color={theme.muted}>· not refreshed</Text>;
    case "refreshing":
      return <Text color={theme.warning}>… refreshing {formatElapsed(now - (state.startedAt ?? now))}</Text>;
    case "refreshed":
      return <Text color={theme.success}>✓ refreshed</Text>;
    case "failed":
      return <Text color={theme.error}>✗ refresh failed</Text>;
  }
}

function refreshPreviewLines(sources: readonly GitSource[]): string[] {
  return sources.map(source => `Source: refresh Git Source ${source.id} from ${source.url}`);
}

function refreshChrome(count: number): PreviewChrome {
  return {
    title: "Refresh Git Sources",
    action: `Refresh ${count} ${count === 1 ? "Source" : "Sources"}`,
    consequence: "Refresh these Sources? y/n",
  };
}

function removeSourcePreviewLines(source: GitSource, copy: CopyRemovalPlan | undefined): string[] {
  return [`Source: remove Git Source ${source.id} from ${source.url}`, ...(copy === undefined ? [] : describeCopyRemovalPlan(copy))];
}

const REMOVE_SOURCE_CHROME: PreviewChrome = {
  title: "Remove Git Source",
  action: "Remove Git Source",
  consequence: "Remove this Source? y/n",
};

/** The lines and chrome of the open confirmation preview, shared by key handling and rendering. */
function confirmPreview(mode: Extract<Mode, { kind: "confirm" }>): { readonly lines: string[]; readonly chrome: PreviewChrome } {
  return mode.action === "refresh"
    ? { lines: refreshPreviewLines(mode.sources), chrome: refreshChrome(mode.sources.length) }
    : { lines: removeSourcePreviewLines(mode.source, mode.copy), chrome: REMOVE_SOURCE_CHROME };
}

export function SourcesView({ operations, onCapturingChange, onOpenCatalog, listHeight, environment, onHintsChange, refreshSession }: SourcesViewProps) {
  const refreshStates = useRefreshStates(refreshSession);
  const { rows: terminalRows, columns } = useWindowSize();
  const previewGeometry = usePreviewGeometry();
  // With a refresh session, one more row is kept for the selected Source's refresh error; below 24 rows
  // the list is already at its minimum, so that line is left out rather than pushing the footer away.
  const height = useListHeight(listHeight, refreshSession === undefined ? 9 : 10);
  const pickerHeight = usePickerHeight(listHeight);
  const [state, setState] = useState<LoadState>(() => ({ status: "loading", startedAt: Date.now() }));
  // The highlight follows the source id; the index is only the fallback once that source is gone.
  // Selection and marks are mirrored in refs updated first, so keys delivered in one burst act on the latest state.
  const [selection, setSelectionState] = useState<Selection>({ index: 0 });
  const selectionRef = useRef<Selection>({ index: 0 });
  const setSelection = (next: Selection) => {
    selectionRef.current = next;
    setSelectionState(next);
  };
  const [mode, dispatchMode] = useReducer(modeReducer, initialMode);
  // Mirrors the mode synchronously so the shell and later keystrokes never see a stale capturing state.
  const modeRef = useRef<Mode>(initialMode);
  const mounted = useRef(true);
  const [message, setMessage] = useState<Message | undefined>();
  // Git sources marked for a combined refresh; the built-in source can never be marked.
  const [marked, setMarkedState] = useState<ReadonlySet<string>>(new Set());
  const markedRef = useRef<ReadonlySet<string>>(new Set());
  const setMarked = (next: ReadonlySet<string>) => {
    markedRef.current = next;
    setMarkedState(next);
  };
  // Mirrors the typed URL synchronously so keystrokes delivered in one burst are not lost to stale closures.
  const typed = useRef("");

  const reload = useCallback(async () => {
    try {
      const loaded = await loadSources(operations);
      if (mounted.current) setState({ status: "ready", ...loaded });
      return loaded;
    } catch (error) {
      if (mounted.current) setState({ status: "error", message: errorText(error) });
    }
  }, [operations]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const dispatch = (event: ModeEvent) => {
    modeRef.current = modeReducer(modeRef.current, event);
    onCapturingChange?.(modeRef.current.kind !== "browse");
    dispatchMode(event);
  };

  useEffect(() => {
    let cancelled = false;
    loadSources(operations).then(
      (loaded) => {
        if (!cancelled) setState({ status: "ready", ...loaded });
      },
      (error: unknown) => {
        if (!cancelled) setState({ status: "error", message: errorText(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [operations]);

  const allSources = state.status === "ready" ? state.sources : [];
  const categories: CategoriesRead = state.status === "ready" ? state.categories : {};
  const builtin = allSources.find((source) => source.kind === "builtin");
  // The built-in source is a fixed row; only Git sources are selectable and navigable.
  const gitSources = allSources.filter((source): source is GitSource => source.kind === "git");
  const sourcesRef = useRef<readonly GitSource[]>(gitSources);
  const rowsRef = useRef<readonly SourceRow[]>([]);
  const linesRef = useRef<readonly SourceListLine[]>([]);
  const recipes = useSourcesRecipes({
    operations, environment, onCapturingChange,
    highlightedFile: () => {
      const rows = rowsRef.current;
      const row = rows[resolveIndex(rows, selectionRef.current)];
      return row?.kind === "app" ? row.group.primary.entry.file : undefined;
    },
  });
  const apps = groupRecipeRows(recipes.rows);
  const layout = sourceListLayout(gitSources, apps.length, categories.state);
  const sources = layout.sources;
  sourcesRef.current = sources;
  const rows: readonly SourceRow[] = [
    ...sources.map((source): SourceRow => ({ id: source.id, kind: "skills", source })),
    ...apps.map((group): SourceRow => ({ id: `recipe:${group.primary.entry.file}`, kind: "app", group })),
  ];
  rowsRef.current = rows;
  linesRef.current = layout.lines;
  // Wrapped here so the list gives up exactly the rows the warning takes.
  const warning = categories.error === undefined
    ? []
    : wrapText(escapeControlText(singleLine(`Categories unavailable: ${categories.error}`)), columns || 80);
  const listRows = Math.max(height - warning.length, 1);
  const selected = resolveIndex(rows, selection);
  const selectedRow = rows[selected];
  const hints = mode.kind === "confirm"
    ? `↑↓/Pg page · y ${mode.action} · n cancel`
    : sourceRowHints(selectedRow);
  useEffect(() => { onHintsChange?.(hints); }, [hints, onHintsChange]);
  const select = (index: number) => {
    setMessage(undefined);
    recipes.clearMessage();
    const listed = rowsRef.current;
    const bounded = Math.min(Math.max(index, 0), Math.max(listed.length - 1, 0));
    setSelection({ id: listed[bounded]?.id, index: bounded });
  };

  /** Holds the highlight by id before a category choice regroups the list, so it stays on the same row. */
  const pinHighlight = () => {
    const index = resolveIndex(rowsRef.current, selectionRef.current);
    setSelection({ id: rowsRef.current[index]?.id, index });
  };

  /** Runs a mutating action in the busy mode, reports its outcome, if it has one, and reloads the list. */
  const run = async (label: string, action: () => Promise<string | Message | undefined>, next: (loaded: Loaded | undefined) => ModeEvent = () => ({ type: "done" })) => {
    dispatch({ type: "busy", label, startedAt: Date.now() });
    setMessage(undefined);
    let outcome: Message | undefined;
    try {
      const result = await action();
      outcome = typeof result === "string" ? { kind: "ok", text: result } : result;
    } catch (error) {
      outcome = { kind: "error", text: `Error: ${errorText(error)}` };
    }
    if (!mounted.current) return;
    setMessage(outcome);
    const loaded = await reload();
    if (mounted.current) dispatch(next(loaded));
  };

  /** Marks the given ids, or unmarks them all when every one is already marked. */
  const toggle = (ids: readonly string[]) => {
    const next = new Set(markedRef.current);
    if (ids.every((id) => next.has(id))) ids.forEach((id) => next.delete(id));
    else ids.forEach((id) => next.add(id));
    setMarked(next);
  };

  const stop = (text: string) => setMessage({ kind: "error", text });

  const startPick = (highlighted: GitSource | undefined) => {
    const { assignSourceCategory, clearSourceCategories } = operations;
    if (categories.error !== undefined) return stop(categories.error);
    if (categories.state === undefined || !assignSourceCategory || !clearSourceCategories) {
      return stop("Source categories are not available with the configured operations");
    }
    const marks = sourcesRef.current.filter((source) => markedRef.current.has(source.id));
    const targets = marks.length > 0 ? marks : highlighted ? [highlighted] : [];
    if (targets.length === 0) return;
    setMessage(undefined);
    recipes.clearMessage();
    pinHighlight();
    dispatch({ type: "category", pick: openCategoryPick(targets, categories.state.categories, categories.state.assignments) });
  };

  /** Registers a Git Source and, when it is new and has no category, asks for one. */
  const addSource = (url: string) => {
    const known = new Set(sourcesRef.current.map((source) => source.id));
    let added: GitSource | undefined;
    let notice = "";
    void run("Adding Git Source…", async () => {
      const source = await operations.addGitSource(url);
      notice = `Added Git Source: ${source.id}`;
      if (!known.has(source.id)) added = source;
      return notice;
    }, (loaded) => {
      const state = loaded?.categories.state;
      if (!added || !state || !operations.assignSourceCategory || !operations.clearSourceCategories || state.assignments.has(added.id)) {
        return { type: "done" };
      }
      pinHighlight();
      return { type: "category", pick: openCategoryPick([added], state.categories, state.assignments, notice) };
    });
  };

  const applyPick = (pick: CategoryPick, category: string | undefined) => {
    const ids = pick.targets.map((source) => source.id);
    let refused: string | undefined;
    void run("Saving category…", async () => {
      try {
        if (category === undefined) await operations.clearSourceCategories?.(ids);
        else await operations.assignSourceCategory?.(category, ids);
      } catch (error) {
        // A typed name goes back to its input, which keeps it for correction.
        if (pick.name === undefined) throw error;
        refused = errorText(error);
        return undefined;
      }
      setMarked(new Set());
      return undefined;
    }, () => refused === undefined ? { type: "done" } : { type: "category", pick: { ...pick, refused } });
  };

  const startRemoval = async (source: GitSource) => {
    if (!operations.listUserGlobalInstallations || !operations.removeGitSource) {
      stop("Removing sources is not supported by the configured operations");
      return;
    }
    dispatch({ type: "busy", label: "Checking dependent Skills…", startedAt: Date.now() });
    setMessage(undefined);
    try {
      const installations = await operations.listUserGlobalInstallations();
      if (!mounted.current) return;
      const dependent = installations.some(
        (selection) => selection.source.kind === "external" && "url" in selection.source && selection.source.url === source.url,
      );
      if (dependent) {
        stop(`Dependent user-global Skills exist; run \`agent-depot source remove ${source.id}\` in the CLI`);
        dispatch({ type: "done" });
      } else {
        const copy = operations.sourceCache === undefined ? undefined : await planCopyRemoval(operations.sourceCache, source.id, []);
        if (!mounted.current) return;
        dispatch({ type: "confirm", action: "remove", source, copy });
      }
    } catch (error) {
      if (!mounted.current) return;
      stop(`Error: ${errorText(error)}`);
      dispatch({ type: "done" });
    }
  };

  useKeys((input, key) => {
    const mode = modeRef.current;
    if (mode.kind === "busy") return;
    if (mode.kind === "category") {
      const outcome = categoryPickKey(mode.pick, input, key, pageStep(pickerHeight));
      if (outcome.kind === "cancel") dispatch({ type: "done" });
      else if (outcome.kind === "update") dispatch({ type: "category", pick: outcome.pick });
      else if (outcome.kind === "apply") applyPick(mode.pick, outcome.category);
      return;
    }
    if (mode.kind === "add-kind") {
      if (key.escape || input === "n") dispatch({ type: "done" });
      else if (input === "1") { typed.current = ""; dispatch({ type: "input" }); }
      else if (input === "2") { dispatch({ type: "done" }); recipes.startAdd(); }
      return;
    }
    if (mode.kind === "input") {
      if (key.escape) dispatch({ type: "done" });
      else if (key.return) {
        const url = typed.current.trim();
        if (url === "") return;
        addSource(url);
      } else if (key.backspace || key.delete) {
        typed.current = typed.current.slice(0, -1);
        dispatch({ type: "edit", value: typed.current });
      } else if (input !== "" && !key.ctrl && !key.meta) {
        typed.current += input;
        dispatch({ type: "edit", value: typed.current });
      }
      return;
    }
    if (mode.kind === "confirm") {
      const { lines, chrome } = confirmPreview(mode);
      const viewport = previewGeometry(lines, mode.cursor, chrome);
      const cursor = movePreviewCursor(mode.cursor, viewport.total, input, key, viewport.height);
      if (cursor !== undefined) { dispatch({ type: "preview-cursor", cursor }); return; }
      const yes = isYes(input, key);
      if (yes && !viewport.reachedEnd) return;
      if (yes) {
        if (mode.action === "refresh") {
          const { sources: targets } = mode;
          void run(targets.length === 1 ? "Refreshing Git Source…" : "Refreshing Git Sources…", async () => {
            const result = await refreshEach(operations, targets);
            setMarked(new Set());
            return result;
          });
        } else {
          const { source, copy } = mode;
          void run("Removing Git Source…", async () => {
            await operations.removeGitSource?.(source.id);
            const settled = copy === undefined || operations.sourceCache === undefined
              ? undefined
              : await settleCopyRemoval(operations.sourceCache, copy);
            return [`Removed Git Source: ${source.id}`, ...(settled === undefined ? [] : [settled])].join("\n");
          });
        }
      } else if (input === "n" || key.escape) dispatch({ type: "done" });
      return;
    }

    if (recipes.handleKey(input, key)) return;

    const rows = rowsRef.current;
    const at = resolveIndex(rows, selectionRef.current);
    const row = rows[at];
    const listed = sourcesRef.current;
    const highlighted = row?.kind === "skills" ? row.source : undefined;
    if (key.downArrow || input === "j") {
      select(at + 1);
    } else if (key.upArrow || input === "k") {
      select(at - 1);
    } else if (key.pageDown) {
      select(pageToRow(linesRef.current, at, pageStep(listRows)));
    } else if (key.pageUp) {
      select(pageToRow(linesRef.current, at, -pageStep(listRows)));
    } else if (key.return && highlighted) {
      onOpenCatalog?.(highlighted);
    } else if (input === "n") {
      setMessage(undefined);
      dispatch({ type: "add-kind" });
    } else if (input === " " && highlighted) {
      setMessage(undefined);
      toggle([highlighted.id]);
    } else if (input === "a" && row?.kind !== "app") {
      if (listed.length === 0) stop("There are no Git sources to select");
      else {
        setMessage(undefined);
        toggle(listed.map((source) => source.id));
      }
    } else if (input === "r" && row?.kind !== "app") {
      const targets = markedRef.current.size > 0
        ? listed.filter((source) => markedRef.current.has(source.id))
        : highlighted ? [highlighted] : [];
      if (targets.length > 0) {
        setMessage(undefined);
        dispatch({ type: "confirm", action: "refresh", sources: targets });
      }
    } else if (input === "c") {
      if (row?.kind === "app") stop("Only Git Sources take a category");
      else startPick(highlighted);
    } else if (input === "d" && highlighted) {
      void startRemoval(highlighted);
    }
  });

  // Sources removed since they were marked no longer count.
  const selectedCount = sources.filter((source) => marked.has(source.id)).length;

  if (state.status === "loading") return <BorderPanel title="Sources"><Working label="Loading sources…" since={state.startedAt} /></BorderPanel>;
  if (state.status === "error") return <BorderPanel title="Source error"><Text color={theme.error}>{state.message}</Text></BorderPanel>;

  const selectedLine = layout.lines.findIndex((line) => line.kind === "row" && line.index === selected);
  const window = computeWindow(layout.lines.length, selectedLine, listRows);
  const now = refreshSession?.now() ?? 0;
  const selectedRefresh = selectedRow?.kind === "skills" ? refreshStates.get(selectedRow.source.id) : undefined;
  if (mode.kind === "confirm") return <Prompt mode={mode} previewGeometry={previewGeometry} />;
  if (mode.kind === "category") return <CategoryPicker operations={operations} pick={mode.pick} height={pickerHeight} />;
  if (recipes.capturing) return <Box flexDirection="column">{recipes.panel}</Box>;

  return (
    <Box flexDirection="column">
      {warning.map((line, position) => <PreEscapedText key={position} color={theme.warning} wrap="truncate-end">{line}</PreEscapedText>)}
      <Text color={theme.muted}>{"      "}ID  KIND  LOCATION / STATUS</Text>
      {builtin ? <Text>{"    "}<Text color={theme.value}>{builtin.id}</Text><Text color={theme.legend}>  </Text><Text color={theme.field}>skills</Text><Text color={theme.legend}>  </Text><Text color={theme.warning}>included</Text></Text> : null}
      {rows.length === 0 && recipes.loadingSince === undefined ? <Text>No sources or App recipes · n to add</Text> : null}
      {layout.lines.slice(window.start, window.end).map((line, offset) => {
        if (line.kind === "header") return <Text key={`header:${window.start + offset}`} color={theme.title} wrap="truncate-end">{line.text}</Text>;
        const index = line.index;
        const row = rows[index]!;
        const style = rowStyle(index === selected);
        return (
          <Box key={row.id}>
            <Box flexShrink={0}><Text {...style}>{index === selected ? "> " : "  "}{row.kind === "skills" ? (marked.has(row.id) ? "[x] " : "[ ] ") : "    "}</Text></Box>
            {row.kind === "skills" ? (
              <>
                <Text {...style} wrap="truncate-end">
                  <Text color={theme.value}>{row.source.id}</Text><Text color={theme.legend}>  </Text><Text color={theme.field}>{row.kind}</Text><Text color={theme.legend}>  </Text>
                </Text>
                {/* A long URL loses its beginning, which every repository of a site shares. */}
                <Box flexShrink={YIELDS_FIRST}><Text {...style} color={theme.value} wrap="truncate-start">{row.source.url}</Text></Box>
                {refreshSession === undefined ? null : (
                  <Text {...style} wrap="truncate-end"><Text color={theme.legend}>  </Text><RefreshMark state={refreshStates.get(row.source.id)} now={now} /></Text>
                )}
              </>
            ) : (
              <>
                <Box flexShrink={row.group.primary.entry.error === undefined ? YIELDS_FIRST : 1}>
                  <Text {...style} color={theme.value} wrap="truncate-end">{recipeName(row.group)}</Text>
                </Box>
                {/* The reason of an invalid recipe can be long, and the file to correct is in the name. */}
                <Box flexShrink={row.group.primary.entry.error === undefined ? 1 : YIELDS_FIRST}>
                  <Text {...style} wrap="truncate-end">
                    <Text color={theme.legend}>  </Text><Text color={theme.field}>{row.kind}</Text><Text color={theme.legend}>  </Text><RecipeStatus group={row.group} />
                  </Text>
                </Box>
              </>
            )}
          </Box>
        );
      })}
      {window.indicator ? <Text color={theme.muted}>{window.indicator}</Text> : null}
      {selectedRefresh?.status === "failed" && (terminalRows || 24) >= 24 ? <Text color={theme.error} wrap="truncate-end">Refresh failed: {singleLine(selectedRefresh.error ?? "")}</Text> : null}
      {selectedCount > 0 ? <Text>{selectedCount} selected</Text> : null}
      {recipes.loadingSince !== undefined && mode.kind !== "busy" && !recipes.capturing
        ? <Working label="Loading App recipes…" since={recipes.loadingSince} /> : null}
      {recipes.panel}
      <Prompt mode={mode} />
      {message ? (
        <BorderPanel title={message.kind === "error" ? "Source action · failed" : "Source action · complete"}>
          <Text color={message.kind === "error" ? theme.error : theme.success}>{message.text}</Text>
        </BorderPanel>
      ) : null}
    </Box>
  );
}

function recipeName({ primary: { entry } }: RecipeGroup): string {
  return singleLine(entry.recipe?.name ?? path.basename(entry.file));
}

/** Status of the recipe that applies here, led by its platform when it names one; other platforms follow, muted. */
function RecipeStatus({ group }: { readonly group: RecipeGroup }) {
  const { primary, members } = group;
  const platform = primary.entry.recipe?.platform;
  return (
    <>
      {platform === undefined ? null : <><Text color={theme.value}>{platform}</Text><Text color={theme.legend}> · </Text></>}
      {primary.entry.error === undefined || primary.entry.recipe === undefined ? null : <><Text color={theme.value}>{path.basename(primary.entry.file)}</Text><Text color={theme.legend}> · </Text></>}
      <Text color={primary.status === "approved" ? theme.success : theme.warning}>{primary.status === "approved" ? "✓ approved" : singleLine(primary.status)}</Text>
      {members.slice(1).map(other => (
        <Text key={other.entry.file} color={theme.muted}>{"    "}{other.entry.recipe?.platform ?? "all platforms"} (other platform)</Text>
      ))}
    </>
  );
}

function Prompt({ mode, previewGeometry }: { readonly mode: Mode; readonly previewGeometry?: PreviewGeometry }) {
  if (mode.kind === "add-kind") return <Text>Add: 1 Git Source (skills + Packages) · 2 App recipe (Esc cancel)</Text>;
  if (mode.kind === "input") return <Text>URL: {mode.value}</Text>;
  if (mode.kind === "busy") return <BorderPanel title="Sources"><Working label={mode.label} since={mode.startedAt} /></BorderPanel>;
  if (mode.kind === "confirm" && previewGeometry !== undefined) {
    const { lines, chrome } = confirmPreview(mode);
    return <PagedPreview lines={lines} viewport={previewGeometry(lines, mode.cursor, chrome)} />;
  }
  return null;
}
