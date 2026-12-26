import type { Key } from "ink";
import type { AppEntry, AppInspection, AppOperations } from "../app-flow.js";
import { useCallback, useEffect, useReducer, useRef, useState, type MutableRefObject } from "react";

import { packageSelectionFor, selectionKey, type BundleDescriptor } from "../package-model.js";
import type { DiscoveredBundle } from "../package-owned-skills.js";
import type { SkillCandidate } from "../skill-discovery.js";
import { projectSourceOf, type Source, type SourceOperations } from "../sources.js";
import type { ActionMode } from "./catalog-actions.js";
import { filterReducer, initialFilter, type FilterEvent, type FilterState } from "./catalog-filter.js";
import { discoverMembers } from "./catalog-member-discovery.js";
import { mergeMembers, type CatalogMembers } from "./catalog-members.js";
import { loadInstalledSkills, NO_INSTALLED, type InstalledSkills } from "./catalog-installs.js";
import { sourceLabel, type BundleEntry } from "./catalog-tree.js";
import { packageOperationsOf, type TuiEnvironment } from "./environment.js";
import { readCategories, type CategoriesRead } from "./source-categories-read.js";
import type { ViewRetention } from "./view-retention.js";

export type LoadState =
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly message: string }
  | { readonly status: "ready"; readonly skills: readonly SkillCandidate[]; readonly bundles: readonly BundleEntry[]; readonly activeBundles: readonly BundleDescriptor[]; readonly warnings: readonly string[]; readonly sources: readonly Source[]; readonly members: CatalogMembers; /** Selection keys of the Packages a Host has installed. */ readonly installedPackages: ReadonlySet<string>; /** Kept from an earlier visit and being reloaded. */ readonly stale?: boolean };

export interface CatalogAppRow {
  readonly entry: AppEntry;
  readonly inspection: AppInspection;
}

export type CatalogAppsState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly rows: readonly CatalogAppRow[]; readonly error?: string };

/** What discovering the Source content found; Package ownership is computed over it and can be computed again alone. */
export interface Discovery {
  readonly skills: readonly SkillCandidate[];
  readonly bundles: readonly BundleEntry[];
  readonly discovered: readonly DiscoveredBundle[];
  readonly warnings: readonly string[];
  readonly sources: readonly Source[];
  /** The agents and MCP servers of the Sources, loose and brought by any installable Package. */
  readonly members: CatalogMembers;
}

export interface CatalogSkills {
  readonly state: LoadState;
  /** Reads which Packages own Skills again over the Source content already discovered. */
  readonly reloadOwnership: () => Promise<void>;
  /**
   * Discovers again, behind the list shown, when a Source refresh moved a commit since the Source
   * content shown was read, as an action's preview does. Returns whether it started.
   */
  readonly rediscoverIfMoved: () => boolean;
}

/**
 * Discovers the Skills of one Source, or of all of them, and again whenever those inputs change.
 * Source content kept from an earlier visit is used as it is, unless a Source refresh moved a commit since.
 * A Package action cannot change Source content, so it calls `reloadOwnership` instead.
 */
export function useCatalogSkills(operations: SourceOperations, sourceId: string | undefined, all: boolean, env: TuiEnvironment, retention?: ViewRetention): CatalogSkills {
  const key = `${sourceId ?? ""}|${all}`;
  const discovery = useRef<Discovery | undefined>(undefined);
  // Set while no discovery is done to compute ownership over, so the discovery that ends later does it again.
  const ownershipStale = useRef(false);
  const epoch = useRef(0);
  /** The `sourceVersion` the Source content shown was read at. */
  const discoveredAt = useRef<number | undefined>(undefined);
  /** Set by `rediscoverIfMoved`, so the discovery it starts keeps the list shown instead of replacing it. */
  const keepShown = useRef(false);
  const [rediscoveries, setRediscoveries] = useState(0);
  /** The Source content kept for this scope, unless a Source refresh moved a commit since it was read. */
  const keptDiscovery = (): Discovery | undefined =>
    retention?.catalogKey === key && retention.catalogSourceVersion === retention.sourceVersion ? retention.catalogDiscovery : undefined;
  /** The last result of this scope: final when its Source content is current, otherwise shown while discovering again. */
  const retained = (): LoadState => {
    const kept = retention?.catalogKey === key ? retention.catalogSkills : undefined;
    if (!kept) return { status: "loading" };
    return keptDiscovery() ? kept : { ...kept, stale: true };
  };
  const [state, setState] = useState<LoadState>(retained);

  /** Ownership is selection- or host-gated, so a loose Skill stays normal until its Package is active. */
  const ready = async (found: Discovery): Promise<Extract<LoadState, { status: "ready" }>> => {
    let bundles = [...found.bundles];
    let activeBundles: readonly BundleDescriptor[] = [];
    const warnings = [...found.warnings];
    let installedPackages: ReadonlySet<string> = new Set();
    try {
      const active = await packageOperationsOf(env).activeBundles(found.discovered);
      const installedKeys = new Set(active
        .filter(bundle => bundle.reason === "installed" || bundle.reason === "selected-and-installed")
        .map(bundle => selectionKey(bundle.selection)));
      installedPackages = installedKeys;
      bundles = bundles.filter(entry => !installedKeys.has(selectionKey(entry.selection)));
      activeBundles = active.map(bundle => bundle.descriptor);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      warnings.push(`Package ownership unavailable: ${detail}`);
    }
    return { status: "ready", skills: found.skills, bundles, activeBundles, warnings, sources: found.sources, members: found.members, installedPackages };
  };

  const discover = async (): Promise<Discovery> => {
    const sources = await operations.listSources();
    const ids = all || sourceId === undefined
      ? sources.map((source) => source.id)
      : [sourceId];
    const labels = new Map(sources.map((source) => [source.id, sourceLabel(source)]));
    const skills: SkillCandidate[] = [];
    const bundles: BundleEntry[] = [];
    const discovered: DiscoveredBundle[] = [];
    const warnings: string[] = [];
    // What the Skills and Packages warnings of each Source already say.
    const reported = new Map<string, Set<string>>();
    const report = (id: string, detail: string) => reported.set(id, (reported.get(id) ?? new Set()).add(detail));
    // Started first, so agents and MCP servers are read while Skills and Packages are.
    const membersRead = discoverMembers(env, operations, ids.flatMap((id) => sources.filter((source) => source.id === id)));
    try {
      skills.push(...await operations.discoverSkills!(ids));
    } catch {
      // Discovery is read-only: isolate failures without silently refreshing Sources.
      for (const id of ids) {
        try {
          skills.push(...await operations.discoverSkills!([id]));
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          report(id, detail);
          warnings.push(`Source ${labels.get(id) ?? id} unavailable: ${detail}. Go to Sources (1) and refresh it with r.`);
        }
      }
    }
    // Bundles read the same snapshots and group under their Source; one failure never hides the Skills.
    const packages = packageOperationsOf(env);
    for (const id of ids) {
      const source = sources.find((candidate) => candidate.id === id);
      if (source === undefined) continue;
      try {
        const projectSource = projectSourceOf(source);
        for (const descriptor of await packages.discover([id])) {
          // A Package Agent Depot cannot install is not a choice; its warning stays in `package inspect`.
          if (!descriptor.installable) continue;
          bundles.push({ sourceId: id, selection: packageSelectionFor(descriptor, projectSource), descriptor });
          discovered.push({ source: projectSource, descriptor });
        }
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        report(id, detail);
        warnings.push(`Source ${labels.get(id) ?? id} Packages unavailable: ${detail}`);
      }
    }
    const read = await membersRead;
    for (const { sourceId: id, what, detail } of read.failures) {
      // The same missing copy fails every read of a Source; one warning says it.
      if (reported.get(id)?.has(detail)) continue;
      warnings.push(`Source ${labels.get(id) ?? id} ${what} unavailable: ${detail}`);
    }
    return { skills, bundles, discovered, warnings, sources, members: mergeMembers(read.agents, read.servers, bundles) };
  };

  useEffect(() => {
    let cancelled = false;
    const generation = retention?.generation;
    const version = retention?.sourceVersion;
    const keepingShown = keepShown.current;
    keepShown.current = false;
    discovery.current = undefined;
    ownershipStale.current = false;
    epoch.current += 1;
    discoveredAt.current = version;
    if (!operations.discoverSkills) {
      setState({ status: "error", message: "Discovery is not supported by the configured operations" });
      return;
    }
    const kept = keptDiscovery();
    if (kept !== undefined && retention?.catalogSkills !== undefined) {
      discovery.current = kept;
      setState(retained());
      return;
    }
    setState(previous => keepingShown && previous.status === "ready" ? { ...previous, stale: true } : retained());
    void (async () => {
      try {
        const found = kept ?? await discover();
        let result = await ready(found);
        // Ownership asked for again while discovering may predate what that discovery read.
        while (ownershipStale.current && !cancelled) {
          ownershipStale.current = false;
          result = await ready(found);
        }
        // A result that began before an invalidation may predate the change, so it is not kept.
        if (!cancelled && retention && retention.generation === generation) {
          retention.catalogKey = key;
          retention.catalogDiscovery = found;
          retention.catalogSourceVersion = version;
          retention.catalogSkills = result;
        }
        if (!cancelled) {
          discovery.current = found;
          setState(result);
        }
      } catch (error) {
        if (!cancelled) setState({ status: "error", message: error instanceof Error ? error.message : String(error) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [operations, sourceId, all, env, rediscoveries]);

  const reloadOwnership = useCallback(async () => {
    const found = discovery.current;
    if (found === undefined) {
      ownershipStale.current = true;
      return;
    }
    const current = epoch.current;
    const generation = retention?.generation;
    const result = await ready(found);
    if (epoch.current !== current) return;
    if (retention && retention.generation === generation) {
      retention.catalogKey = key;
      retention.catalogSkills = result;
    }
    setState(result);
  }, [operations, sourceId, all, env, retention]);

  const rediscoverIfMoved = useCallback((): boolean => {
    if (retention === undefined || discoveredAt.current === retention.sourceVersion) return false;
    keepShown.current = true;
    setRediscoveries(count => count + 1);
    return true;
  }, [retention]);
  return { state, reloadOwnership, rediscoverIfMoved };
}

const NO_CATEGORIES: CategoriesRead = {};

/**
 * The Source categories, read again on each visit. A revisit starts with the ones kept, so its kept list shows at once.
 * Undefined while there are none yet; operations without categories have nothing to wait for.
 */
export function useCatalogCategories(operations: SourceOperations, retention?: ViewRetention): CategoriesRead | undefined {
  const [read, setRead] = useState<CategoriesRead | undefined>(retention?.catalogCategories);
  useEffect(() => {
    let cancelled = false;
    void readCategories(operations).then((loaded) => {
      if (cancelled) return;
      if (retention) retention.catalogCategories = loaded;
      setRead(loaded);
    });
    return () => { cancelled = true; };
  }, [operations, retention]);
  return operations.readSourceCategories === undefined ? NO_CATEGORIES : read;
}

export function useCatalogApps(apps: AppOperations, retention?: ViewRetention): { readonly state: CatalogAppsState; readonly reload: () => Promise<void> } {
  const [state, setState] = useState<CatalogAppsState>(() => retention?.catalogApps ?? { status: "loading" });
  const generation = useRef(0);
  const reload = useCallback(async () => {
    const current = ++generation.current;
    const retained = retention?.generation;
    setState({ status: "loading" });
    try {
      const rows = await Promise.all((await apps.load()).filter(entry => entry.applicable).map(async (entry) => ({
        entry,
        inspection: await apps.inspect(entry),
      })));
      if (generation.current === current) {
        const ready = { status: "ready", rows: rows.filter(row => row.inspection.status === "not installed") } as const;
        if (retention && retention.generation === retained) retention.catalogApps = ready;
        setState(ready);
      }
    } catch (error) {
      if (generation.current === current) setState({ status: "ready", rows: [], error: error instanceof Error ? error.message : String(error) });
    }
  }, [apps, retention]);
  useEffect(() => {
    if (retention?.catalogApps === undefined) void reload();
    return () => { generation.current += 1; };
  }, [reload, retention]);
  return { state, reload };
}

export interface InstalledState {
  readonly installed: InstalledSkills;
  readonly installedReady: boolean;
  readonly reloadInstalled: () => Promise<void>;
}

/** The Skills already installed, loaded on mount unless kept from an earlier visit, and on demand. */
export function useInstalledSkills(operations: SourceOperations, env: TuiEnvironment, mounted: MutableRefObject<boolean>, retention?: ViewRetention): InstalledState {
  const [installed, setInstalled] = useState<InstalledSkills>(retention?.installed ?? NO_INSTALLED);
  const [installedReady, setInstalledReady] = useState(retention?.installed !== undefined);
  const reloadInstalled = useCallback(async () => {
    const generation = retention?.generation;
    const loaded = await loadInstalledSkills(operations, env);
    if (retention && retention.generation === generation) retention.installed = loaded;
    if (!mounted.current) return;
    setInstalled(loaded);
    setInstalledReady(true);
  }, [operations, env, mounted, retention]);
  useEffect(() => {
    if (retention?.installed === undefined) void reloadInstalled();
  }, [reloadInstalled]);
  return { installed, installedReady, reloadInstalled };
}

export interface CatalogFilterControls {
  readonly filter: FilterState;
  readonly filterRef: MutableRefObject<FilterState>;
  /** The query as of the latest keystroke. */
  readonly queryRef: MutableRefObject<string>;
  /** `/`: starts editing the current query. */
  readonly open: () => void;
  /** Drops the query and starts the list over through `restartList`. */
  readonly clear: (restartList: () => void) => void;
  /** Keys while the filter box is open; every change starts the list over through `restartList`. */
  readonly handleEditKey: (input: string, key: Key, restartList: () => void) => void;
}

/**
 * The filter box. Its state is mirrored in refs, updated first, so the shell
 * never sees a stale capturing state and keystrokes delivered in one burst are not lost.
 */
export function useCatalogFilter(
  actionRef: MutableRefObject<ActionMode>,
  onCapturingChange: ((capturing: boolean) => void) | undefined,
): CatalogFilterControls {
  const [filter, dispatchFilter] = useReducer(filterReducer, initialFilter);
  const filterRef = useRef<FilterState>(initialFilter);
  // The typed query, so keystrokes delivered in one burst are not lost to stale closures.
  const typed = useRef("");
  const queryRef = useRef(filter.query);
  queryRef.current = filter.query;

  const dispatch = (event: FilterEvent) => {
    filterRef.current = filterReducer(filterRef.current, event);
    onCapturingChange?.(filterRef.current.editing || actionRef.current.kind !== "browse");
    dispatchFilter(event);
  };
  const edit = (query: string, restartList: () => void) => {
    typed.current = query;
    restartList();
    dispatch({ type: "edit", query });
  };
  const clear = (restartList: () => void) => {
    typed.current = "";
    queryRef.current = "";
    restartList();
    dispatch({ type: "clear" });
  };
  const open = () => {
    typed.current = filterRef.current.query;
    dispatch({ type: "open" });
  };
  const handleEditKey = (input: string, key: Key, restartList: () => void) => {
    if (key.escape) clear(restartList);
    else if (key.return) dispatch({ type: "keep" });
    else if (key.backspace || key.delete) edit(typed.current.slice(0, -1), restartList);
    else if (input !== "" && !key.ctrl && !key.meta) edit(typed.current + input, restartList);
  };
  return { filter, filterRef, queryRef, open, clear, handleEditKey };
}
