import { Box, useWindowSize } from "ink";
import { PreEscapedText, Text } from "./safe-text.js";
import { useEffect, useMemo, useRef, useState } from "react";

import type { SourceOperations } from "../sources.js";
import { createAppOperations, type AppEntry } from "../app-flow.js";
import { BROWSE, type ActionMode } from "./catalog-actions.js";
import { handleCatalogBrowseKey, type CatalogBrowseContext } from "./catalog-browse.js";
import { filterMembers, filterSkills } from "./catalog-filter.js";
import { NO_MEMBERS, withoutInstalledAgents } from "./catalog-members.js";
import { handleCatalogActionKey, type CatalogFlowContext } from "./catalog-flow.js";
import { isInstalled } from "./catalog-installs.js";
import { AppPanel, handleAppKey, startAppAction, type AppActionHost, type AppMode } from "./app-actions.js";
import { ActionPanel, CatalogHeader, InstallConfirmPanel, CatalogRowLine, CatalogSelectionHelp, selectionHelpText } from "./catalog-panel.js";
import { escapeControlText } from "../control-text.js";
import { packageOwnedSkillNotice } from "./catalog-ownership.js";
import { agentOperationsOf, mcpOperationsOf, packageOperationsOf, type TuiEnvironment } from "./environment.js";
import { handleMemberPreviewKey, MemberPreviewPanel, startAgentInstall, startMcpInstall, type MemberInstallHost } from "./member-install.js";
import { handlePackageKey, isPackageMode, PackagePanel, startPackageAction, type PackageActionHost, type PackageContext } from "./package-actions.js";
import { ListFooter, Working } from "./panel-parts.js";
import { useCatalogApps, useCatalogCategories, useCatalogFilter, useCatalogSkills, useInstalledSkills } from "./catalog-state.js";
import { buildTree, leavesOf, openByDefault, singleLine, skillKey, type NodeData } from "./catalog-tree.js";
import { theme } from "./theme.js";
import { useTreeNavigation } from "./tree-navigation.js";
import { categoriesWarning } from "./source-categories-read.js";
import { installedChangedBy, type ActionKind } from "./reload-scope.js";
import { invalidateRetention, type ViewRetention } from "./view-retention.js";
import { useLoadingSince, useMarks, useMounted, type ViewMessage } from "./view-state.js";
import { computeWindow, useListHeight } from "./window.js";
import { useKeys } from "./keys.js";
import { usePreviewGeometry } from "./preview-window.js";

const NO_ENVIRONMENT: TuiEnvironment = {};

function wrappedLineCount(text: string, columns: number): number {
  let lines = 1;
  let used = 0;
  for (const word of text.split(" ")) {
    const width = [...word].reduce((total, character) => total + ((character.codePointAt(0) ?? 0) > 0xff ? 2 : 1), 0);
    if (used > 0 && used + 1 + width <= columns) {
      used += 1 + width;
      continue;
    }
    if (used > 0) {
      lines += 1;
      used = 0;
    }
    lines += Math.floor((width - 1) / columns);
    used = ((width - 1) % columns) + 1;
  }
  return lines;
}

export interface CatalogViewProps {
  readonly operations: SourceOperations;
  /** Source whose skills are listed; when absent the catalog covers all sources. */
  readonly sourceId?: string;
  /** Reports whether the view is capturing keys (filter input), so the shell can suspend global keys. */
  readonly onCapturingChange?: (capturing: boolean) => void;
  /** Where installs happen; defaults to the real home and working directory. */
  readonly environment?: TuiEnvironment;
  /** Rows the list may use; defaults to what the terminal leaves. Injectable for tests. */
  readonly listHeight?: number;
  /** Last loaded data kept above the view; a revisit shows it while the catalog reloads. */
  readonly retention?: ViewRetention;
}

export function CatalogView({ operations, sourceId, onCapturingChange, environment, listHeight, retention }: CatalogViewProps) {
  const { columns } = useWindowSize();
  const previewGeometry = usePreviewGeometry();
  const env = environment ?? NO_ENVIRONMENT;
  const [all, setAll] = useState(sourceId === undefined);
  const mounted = useMounted();
  const marks = useMarks();
  const [message, setMessage] = useState<ViewMessage | undefined>();
  const [action, setActionState] = useState<ActionMode>(BROWSE);
  // Mirrors the action mode synchronously, like the filter, so later keystrokes and the shell never see stale state.
  const actionRef = useRef<ActionMode>(BROWSE);
  const filter = useCatalogFilter(actionRef, onCapturingChange);
  const { state, reloadOwnership, rediscoverIfMoved } = useCatalogSkills(operations, sourceId, all, env, retention);
  const packages = useMemo(() => packageOperationsOf(env), [env]);
  const apps = useMemo(() => createAppOperations({ homeDirectory: env.homeDirectory, ...env.appEnvironment }), [env]);
  const appCatalogState = useCatalogApps(apps, retention);
  const appCatalog = appCatalogState.state;
  const { installed, installedReady, reloadInstalled } = useInstalledSkills(operations, env, mounted, retention);
  const [appMode, setAppMode] = useState<AppMode>();
  const appModeRef = useRef<AppMode | undefined>(undefined);
  const setAppAction = (mode: AppMode | undefined) => {
    appModeRef.current = mode;
    onCapturingChange?.(mode !== undefined || filter.filterRef.current.editing || actionRef.current.kind !== "browse");
    setAppMode(mode);
  };

  const setAction = (next: ActionMode) => {
    actionRef.current = next;
    onCapturingChange?.(filter.filterRef.current.editing || next.kind !== "browse");
    setActionState(next);
  };

  const categories = useCatalogCategories(operations, retention);
  // A Catalog of one Source has no category level; `s` widens it to one that does.
  const grouping = all ? categories?.state : undefined;

  const skills = state.status === "ready" ? state.skills : [];
  const installable = useMemo(() => skills.filter((skill) => !isInstalled(skill, installed)), [state, installed]);
  const visible = useMemo(() => filterSkills(installable, filter.filter.query), [installable, filter.filter.query]);
  const members = state.status === "ready" ? state.members : NO_MEMBERS;
  const visibleMembers = useMemo(() => filterMembers(withoutInstalledAgents(members, installed.agents ?? []), filter.filter.query), [members, installed, filter.filter.query]);
  const visibleApps = useMemo(() => {
    if (appCatalog.status !== "ready") return [];
    const query = filter.filter.query.trim().toLowerCase();
    return query === "" ? appCatalog.rows : appCatalog.rows.filter(row => (row.entry.recipe?.name ?? row.entry.file).toLowerCase().includes(query));
  }, [appCatalog, filter.filter.query]);
  const roots = useMemo(() => buildTree(
    visible,
    state.status === "ready" ? state.sources : [],
    state.status === "ready" ? state.bundles : [],
    state.status === "ready" ? state.activeBundles : [],
    visibleApps,
    visibleMembers,
    { categories: grouping, packageQuery: filter.filter.query },
  ), [visible, state, visibleApps, visibleMembers, grouping, filter.filter.query]);
  const navigation = useTreeNavigation<NodeData>(roots, (nodes) => openByDefault(nodes, filter.queryRef.current));
  // Discovering again starts the list over.
  const { restart } = navigation;
  useEffect(restart, [operations, sourceId, all, restart]);
  const { rows, index } = navigation;
  // Every help text a row can show, so the list keeps its height as the selection moves.
  const helpTexts = state.status === "ready" ? [
    ...state.activeBundles.map((owner) => singleLine(packageOwnedSkillNotice(owner))),
    ...members.agents.map((row) => selectionHelpText({ kind: "agent", row }) ?? ""),
    ...members.mcpServers.map((row) => selectionHelpText({ kind: "mcp", row }) ?? ""),
  ] : [];
  const helpLines = Math.max(1, ...helpTexts.map((text) => wrappedLineCount(escapeControlText(text), Math.max(columns, 1))));
  // Wrapped here so the list gives up exactly the rows the warning takes.
  const categoryWarning = categoriesWarning(all ? categories?.error : undefined, columns);
  const height = Math.max(useListHeight(listHeight, 6 + helpLines) - categoryWarning.length, 1);

  // A reload that ends an action continues that action's clock.
  const runningSince = appMode?.kind === "app-busy" ? appMode.startedAt : action.kind === "busy" ? action.startedAt : undefined;
  const loading = state.status === "loading" || categories === undefined || appCatalog.status === "loading" || (state.status === "ready" && !installedReady);
  const loadingSince = useLoadingSince(loading, runningSince);
  const refreshing = !loading && state.status === "ready" && state.stale === true;
  const refreshingSince = useLoadingSince(refreshing);

  /**
   * Reloads what an action of this kind can have changed, all together. Source content is read
   * again, behind the list shown, only when a Source refresh moved a commit meanwhile.
   */
  const reloadAfter = async (action: ActionKind) => {
    const kinds = installedChangedBy([action]);
    invalidateRetention(retention, kinds);
    const rediscovering = rediscoverIfMoved();
    await Promise.all([
      kinds.has("skills") ? reloadInstalled() : undefined,
      kinds.has("apps") ? appCatalogState.reload() : undefined,
      kinds.has("packages") && !rediscovering ? reloadOwnership() : undefined,
    ]);
  };

  const flow: CatalogFlowContext = {
    operations,
    env,
    previewGeometry,
    setAction,
    setMessage,
    isMounted: () => mounted.current,
    keepMarked: marks.setMarked,
    finish: async (result) => {
      await reloadAfter("skill");
      if (!mounted.current) return;
      setMessage(result);
      setAction(BROWSE);
    },
  };
  const appManage: AppActionHost = {
    setMode: setAppAction,
    browse: () => setAppAction(undefined),
    setMessage,
    isMounted: () => mounted.current,
    unmark: ids => marks.setMarked(new Set([...marks.markedRef.current].filter(id => !ids.includes(id)))),
    finish: async result => {
      await reloadAfter("app");
      if (!mounted.current) return;
      setMessage(result);
      setAppAction(undefined);
    },
  };
  const packageHost: PackageActionHost = {
    setMode: setAction,
    browse: () => setAction(BROWSE),
    setMessage,
    isMounted: () => mounted.current,
    finish: async (result) => {
      await reloadAfter("package");
      if (!mounted.current) return;
      setMessage(result);
      setAction(BROWSE);
    },
  };
  const packageContext: PackageContext = { packages, manage: packageHost, previewGeometry };
  /** A preview refreshes its Source, so leaving it in any way reads the content again if the commit moved. */
  const memberHost = (kind: "agent" | "mcp"): MemberInstallHost => ({
    setMode: (mode) => setAction(mode.kind === "busy" ? { ...mode, title: kind === "agent" ? "Agent definition install" : "MCP server install" } : mode),
    browse: () => {
      setAction(BROWSE);
      rediscoverIfMoved();
    },
    setMessage,
    isMounted: () => mounted.current,
    finish: async (result) => {
      // An MCP server install changes nothing the Catalog keeps: its state needs a Host command.
      if (kind === "agent") await reloadAfter("agent");
      else rediscoverIfMoved();
      if (!mounted.current) return;
      setMessage(result);
      setAction(BROWSE);
    },
  });
  // A row comes from the discovery held in `state`, so its Source is there.
  const sourceOf = (id: string) => (state.status === "ready" ? state.sources : []).find((source) => source.id === id)!;
  const browse: CatalogBrowseContext = {
    navigation,
    height,
    marks,
    filter,
    canWiden: sourceId !== undefined,
    ready: state.status === "ready" && appCatalog.status === "ready",
    installedPackages: state.status === "ready" ? state.installedPackages : new Set<string>(),
    toggleAll: () => setAll((value) => !value),
    startPackage: (target) => void startPackageAction(packageContext, target, "i"),
    startAgent: (id, agent) => void startAgentInstall(memberHost("agent"), { operations, agents: agentOperationsOf(env) }, sourceOf(id), agent),
    startMcp: (id, name) => void startMcpInstall(memberHost("mcp"), { operations, mcp: mcpOperationsOf(env, operations) }, sourceOf(id), name),
    startApp: (entry: AppEntry) => void startAppAction({ apps, manage: appManage, previewGeometry }, [entry], "i"),
    setMessage,
    setAction,
  };

  useKeys((input, key) => {
    const runningAppMode = appModeRef.current;
    if (runningAppMode !== undefined) handleAppKey({ apps, manage: appManage, previewGeometry }, runningAppMode, input, key);
    else {
      const mode = actionRef.current;
      if (isPackageMode(mode)) handlePackageKey(packageContext, mode, input, key);
      // The busy mode takes no key, so only the preview needs the host of its kind.
      else if (mode.kind === "member-preview") handleMemberPreviewKey(memberHost(mode.member), previewGeometry, mode, input, key);
      else if (mode.kind !== "browse") handleCatalogActionKey(flow, mode, input, key);
      else if (filter.filterRef.current.editing) filter.handleEditKey(input, key, navigation.restart);
      else handleCatalogBrowseKey(browse, input, key);
    }
  });

  const scope = all || sourceId === undefined ? "all sources" : sourceId;
  if (loading) return <Working label="Loading catalog…" since={loadingSince} />;
  if (state.status === "error") return <Text color={theme.error}>Error: {state.message}</Text>;
  const window = computeWindow(rows.length, index, height);
  const selectedCount = leavesOf(roots).filter((skill) => marks.marked.has(skillKey(skill))).length;

  if (appMode !== undefined) return <AppPanel mode={appMode} />;
  // A paged declaration owns the view: rows of the tree above it would not be counted in its height.
  if (isPackageMode(action)) return <PackagePanel mode={action} />;
  if (action.kind === "member-preview") return <MemberPreviewPanel mode={action} />;
  if (action.kind === "confirm-install" || action.kind === "alias-preview") return <InstallConfirmPanel mode={action} />;

  return (
    <Box flexDirection="column">
      {refreshing ? <Working label="Refreshing catalog (last data shown)…" since={refreshingSince} /> : null}
      {state.warnings.map((warning) => <Text key={warning} color={theme.warning}>{warning}</Text>)}
      {categoryWarning.map((line, position) => <PreEscapedText key={position} color={theme.warning} wrap="truncate-end">{line}</PreEscapedText>)}
      {appCatalog.status === "ready" && appCatalog.error ? <Text color={theme.error}>Apps unavailable: {appCatalog.error}</Text> : null}
      <CatalogHeader scope={scope} listed={visible.length} installable={installable.length} total={skills.length} membersListed={visibleMembers.agents.length + visibleMembers.mcpServers.length} appCount={visibleApps.length} filter={filter.filter} />
      {rows.slice(window.start, window.end).map((row, offset) => (
        <CatalogRowLine key={row.node.id} row={row} selected={window.start + offset === index} marked={marks.marked.has(row.node.id)} installed={installed} />
      ))}
      <CatalogSelectionHelp row={rows[index]} height={helpLines} />
      <ListFooter indicator={window.indicator} selectedCount={selectedCount} message={message} />
      {appMode ? <AppPanel mode={appMode} /> : <ActionPanel mode={action} />}
    </Box>
  );
}
