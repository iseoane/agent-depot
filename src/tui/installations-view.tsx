import { Box, useWindowSize } from "ink";
import { PreEscapedText, Text } from "./safe-text.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { createAppOperations } from "../app-flow.js";
import { AppPanel, handleAppKey, isAppMode, startAppAction } from "./app-actions.js";
import { handlePackageKey, isPackageMode, PackagePanel } from "./package-actions.js";
import type { SourceOperations } from "../sources.js";
import type { InstalledSkills } from "./catalog-installs.js";
import { packageOperationsOf, type TuiEnvironment } from "./environment.js";
import { loadInstallations, type InstallationsData } from "./installations.js";
import { BROWSE, type InstallationsMode } from "./installations-mode.js";
import { errorText } from "./batch.js";
import { handleAdoptionKey, startAdoption, type AdoptionContext } from "./adoption-actions.js";
import { handleBrowseKey, type BrowseContext } from "./installations-browse.js";
import { handleManageKey, isPagedConfirmMode, type ManageContext, type ManageMessage } from "./manage-actions.js";
import { PagedConfirmPanel } from "./manage-panel.js";
import { ModePanel } from "./installations-panel.js";
import { TreeRowLine } from "./installations-rows.js";
import { buildTree, leavesOf, markersOf, type NodeData } from "./installations-tree.js";
import { ListFooter, StepPanel, useResultFit, Working } from "./panel-parts.js";
import { useTreeNavigation } from "./tree-navigation.js";
import { defaultExpanded } from "./tree.js";
import { textRows } from "./text-wrap.js";
import { theme } from "./theme.js";
import { busy } from "./working-model.js";
import { useLoadingSince, useMarks, useMounted, type ViewMessage } from "./view-state.js";
import { computeWindow, useListHeight } from "./window.js";
import { useKeys } from "./keys.js";
import { installedChangedBy, type ActionKind, type DataKind } from "./reload-scope.js";
import { invalidateRetention, type ViewRetention } from "./view-retention.js";
import { usePreviewGeometry } from "./preview-window.js";

export interface InstallationsViewProps {
  readonly operations: SourceOperations;
  readonly environment?: TuiEnvironment;
  /** Reports whether the view is capturing keys, so the shell can suspend global keys. */
  readonly onCapturingChange?: (capturing: boolean) => void;
  /** Rows the tree may use; defaults to what the terminal leaves. Injectable for tests. */
  readonly listHeight?: number;
  /** Last loaded data kept above the view; a revisit shows it while the list reloads. */
  readonly retention?: ViewRetention;
}

const NO_ENVIRONMENT: TuiEnvironment = {};

const LEGEND = "adopted: tracked in place · modified: changed on disk";

type LoadState =
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly message: string }
  | { readonly status: "ready"; readonly data: InstallationsData };

export function InstallationsView({ operations, environment, onCapturingChange, listHeight, retention }: InstallationsViewProps) {
  const previewGeometry = usePreviewGeometry();
  const env = environment ?? NO_ENVIRONMENT;
  const apps = useMemo(() => createAppOperations({ homeDirectory: env.homeDirectory, ...env.appEnvironment }), [env]);
  const packages = useMemo(() => packageOperationsOf(env), [env]);
  // Kept data is current unless a Source refresh moved a commit since it was read.
  const keptInstallations = () => retention?.installationsSourceVersion === retention?.sourceVersion ? retention?.installations : undefined;
  const [state, setState] = useState<LoadState>(() => {
    const kept = keptInstallations();
    return kept ? { status: "ready", data: kept } : { status: "loading" };
  });
  // The `sourceVersion` the data shown was read at; a partial reload cannot keep Package rows older than the current one.
  const shownVersion = useRef(keptInstallations() === undefined ? undefined : retention?.installationsSourceVersion);
  const [mode, setModeState] = useState<InstallationsMode>(BROWSE);
  // Mirrors the mode synchronously so later keystrokes and the shell never see stale state.
  const modeRef = useRef<InstallationsMode>(BROWSE);
  const marks = useMarks();
  const mounted = useMounted();
  const [message, setMessage] = useState<ViewMessage | undefined>();
  // Below the list: the window indicator, the marks, the marked Apps and the legend; above or below it, one status line.
  const { columns } = useWindowSize();
  const notices = state.status !== "ready" ? [] : [
    ...(state.data.global === undefined ? [{ text: "User-global installations are not supported by the configured operations", color: undefined }] : []),
    ...(state.data.projectError === undefined ? [] : [{ text: `Error: ${state.data.projectError}`, color: theme.error }]),
  ].flatMap(({ text, color }) => textRows(text, columns || 80).map((row) => ({ row, color })));
  const { height, maxMessageRows } = useResultFit(message?.text, useListHeight(listHeight, 5 + notices.length));

  const setMode = (next: InstallationsMode) => {
    modeRef.current = next;
    // A message is about the step it was given in: the next one can be a paged preview, which takes every row.
    if (next.kind !== "browse") setMessage(undefined);
    onCapturingChange?.(next.kind !== "browse");
    setModeState(next);
  };

  // Reloads and App checks can overlap, so counts decide when each indicator ends.
  const [refreshingSince, setRefreshingSince] = useState<number | undefined>();
  const reloads = useRef(0);
  const [checkingSince, setCheckingSince] = useState<number | undefined>();
  const checks = useRef(0);

  const loadGeneration = useRef(0);
  // The data shown as of the latest render, which a reload of some kinds keeps for the others.
  const shown = useRef<InstallationsData | undefined>(undefined);
  shown.current = state.status === "ready" ? state.data : undefined;
  /** Reads the given data kinds again, or everything when none are given. */
  const reload = useCallback(async (kinds?: ReadonlySet<DataKind>) => {
    const generation = ++loadGeneration.current;
    const retained = retention?.generation;
    const version = retention?.sourceVersion;
    // Kept sections predate a moved commit, so only a full read describes the Packages now.
    const partial = kinds !== undefined && shownVersion.current === version ? kinds : undefined;
    if (reloads.current++ === 0 && mounted.current) setRefreshingSince(Date.now());
    try {
      const data = await loadInstallations(operations, env, apps, packages, partial && { kinds: partial, previous: () => shown.current });
      // A result that began before an invalidation may predate the change, so it is not kept.
      if (retention && retention.generation === retained) {
        retention.installations = data;
        retention.installationsSourceVersion = version;
      }
      if (mounted.current && generation === loadGeneration.current) {
        setState({ status: "ready", data });
        shownVersion.current = version;
      }
    } catch (error) {
      if (mounted.current && generation === loadGeneration.current) {
        setState({ status: "error", message: errorText(error) });
      }
    } finally {
      if (--reloads.current === 0 && mounted.current) setRefreshingSince(undefined);
    }
  }, [operations, env, apps, packages, mounted, retention]);

  // What an earlier visit kept is current: every change since then dropped it, and a moved Source commit stamps it out of date.
  useEffect(() => {
    if (keptInstallations() === undefined) void reload();
  }, [reload]);

  const data = state.status === "ready" ? state.data : undefined;
  const roots = useMemo(() => (data ? buildTree(data) : []), [data]);
  const navigation = useTreeNavigation<NodeData>(roots, defaultExpanded);
  const { rows, index } = navigation;
  const checked = useRef(new Set<string>());
  const highlighted = rows[index]?.node.data;
  // The entry is kept when the tree is rebuilt with a check's result, and replaced only by a reload,
  // so the effect below does not re-run for the node objects `buildTree` makes anew.
  const highlightedEntry = highlighted?.kind === "app" ? highlighted.row.entry : undefined;
  useEffect(() => {
    if (highlightedEntry === undefined) return;
    const entry = highlightedEntry;
    const identity = `${entry.file}:${entry.hash}`;
    if (checked.current.has(identity)) return;
    checked.current.add(identity);
    const generation = loadGeneration.current;
    if (checks.current++ === 0) setCheckingSince(Date.now());
    void apps.approvalStatus(entry).then(approval => {
      if (approval.status !== "approved") return undefined;
      return apps.inspect(entry);
    }).then(inspection => {
      if (!inspection || !mounted.current || generation !== loadGeneration.current) return;
      // An unknown result is asked again only when focus returns to the App, never by the rebuilt tree.
      if (inspection.status === "unknown") checked.current.delete(identity);
      setState(previous => previous.status !== "ready" ? previous : {
        ...previous,
        data: {
          ...previous.data,
          apps: previous.data.apps?.map(row => row.entry.file === entry.file && row.entry.hash === entry.hash
            ? { entry, inspection } : row),
        },
      });
    }).catch(error => {
      if (!mounted.current || generation !== loadGeneration.current) return;
      checked.current.delete(identity);
      setMessage({ kind: "error", text: errorText(error) });
    }).finally(() => {
      if (--checks.current === 0 && mounted.current) setCheckingSince(undefined);
    });
  }, [highlightedEntry, apps, mounted]);

  const installed = useMemo<InstalledSkills>(
    () => ({
      global: (data?.global ?? []).map((row) => row.selection),
      project: (data?.project ?? []).map((row) => row.selection),
      sources: data?.sources ?? [],
      unmanagedNames: new Set<string>(),
    }),
    [data],
  );

  const loadingSince = useLoadingSince(state.status === "loading");
  /** Reloads after an action: the busy panel, which keeps the action's clock, says what is now running. */
  const refresh = async (action: ActionKind) => {
    const current = modeRef.current;
    if ("startedAt" in current && mounted.current) setMode(busy("Refreshing installations…", current));
    // The action changed some data kinds, so what was kept for them no longer describes it.
    const kinds = installedChangedBy([action]);
    invalidateRetention(retention, kinds);
    await reload(kinds);
  };
  const finishAfter = (action: ActionKind) => async (result: ManageMessage) => {
    // A reloaded App list is a new list of entries, each checked again when focused.
    if (action === "app") checked.current.clear();
    await refresh(action);
    if (!mounted.current) return;
    setMessage(result);
    setMode(BROWSE);
  };
  const manage: ManageContext = {
    operations,
    env,
    installed,
    previewGeometry,
    setMode,
    browse: () => setMode(BROWSE),
    setMessage,
    isMounted: () => mounted.current,
    unmark: (ids) => marks.setMarked(new Set([...marks.markedRef.current].filter((id) => !ids.includes(id)))),
    finish: finishAfter("skill"),
  };
  // Hosts of the App and Package flows differ from the Skill flows only in what their actions change.
  const appManage: ManageContext = { ...manage, finish: finishAfter("app") };
  const packageManage: ManageContext = { ...manage, finish: finishAfter("package") };

  const adoption: AdoptionContext = {
    operations,
    env,
    previewGeometry,
    setMode,
    browse: manage.browse,
    setMessage,
    isMounted: manage.isMounted,
    reload: () => refresh("skill"),
  };

  const browse: BrowseContext = {
    navigation,
    height,
    marks,
    data,
    manage,
    packageManage,
    packages,
    startAdoption: (group) => void startAdoption(adoption, group),
    setMessage,
    startApps: (entries, input) => void startAppAction({ apps, manage: appManage, previewGeometry }, entries, input),
  };

  useKeys((input, key) => {
    const current = modeRef.current;
    if (current.kind === "browse") handleBrowseKey(browse, input, key);
    else if (isPackageMode(current)) handlePackageKey({ packages, manage: packageManage, previewGeometry }, current, input, key);
    else if (isAppMode(current)) handleAppKey({ apps, manage: appManage, previewGeometry }, current, input, key);
    else if (!handleManageKey(manage, current, input, key)) handleAdoptionKey(adoption, current, input, key);
  });

  if (state.status === "loading") return <Working label="Loading installations…" since={loadingSince} />;
  if (state.status === "error") return <Text color={theme.error}>Error: {state.message}</Text>;
  if (isAppMode(mode)) return <AppPanel mode={mode} />;
  // The panel of an action owns the view: rows of the tree above it would push its choices off a short terminal.
  if (isPackageMode(mode)) return <PackagePanel mode={mode} />;
  if (isPagedConfirmMode(mode)) return <PagedConfirmPanel mode={mode} />;
  if (mode.kind !== "browse") return <StepPanel message={message}><ModePanel mode={mode} /></StepPanel>;
  const window = computeWindow(rows.length, index, height);
  const listed = rows.slice(window.start, window.end);
  const markedLeaves = leavesOf(roots).filter(node => marks.marked.has(node.id));
  const selectedCount = markedLeaves.length;
  const markedApps = markedLeaves.filter(node => node.data.kind === "app").length;
  // The legend explains the markers, so it shows only while a rendered row carries one.
  const legendNeeded = listed.some((row) => row.node.data.kind === "installation" && markersOf(row.node.data.row) !== "");

  return (
    <Box flexDirection="column">
      {refreshingSince !== undefined ? <Working label="Refreshing installations…" since={refreshingSince} /> : null}
      {notices.map(({ row, color }, position) => <PreEscapedText key={position} color={color}>{row}</PreEscapedText>)}
      {listed.map((row, offset) => (
        <TreeRowLine key={row.node.id} row={row} selected={window.start + offset === index} marked={marks.marked.has(row.node.id)} />
      ))}
      <ListFooter indicator={window.indicator} selectedCount={selectedCount} message={message} maxMessageRows={maxMessageRows} />
      {markedApps > 0 ? <Text color={theme.muted}>{markedApps} Apps marked</Text> : null}
      {legendNeeded ? <Text color={theme.muted}>{LEGEND}</Text> : null}
      {checkingSince !== undefined && refreshingSince === undefined
        ? <Working label="Checking App status…" since={checkingSince} /> : null}
    </Box>
  );
}
