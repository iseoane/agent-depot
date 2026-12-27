import type { SourceRefreshSession, SourceRefreshState } from "../source-refresh-session.js";
import type { InstallationsData } from "./installations.js";
import type { CatalogAppsState, Discovery, LoadState } from "./catalog-state.js";
import type { InstalledSkills } from "./catalog-installs.js";
import type { CategoriesRead } from "./source-categories-read.js";
import { ALL_DATA_KINDS, type DataKind } from "./reload-scope.js";

/**
 * The last data the Catalog and Installations views loaded, kept above the views because they
 * unmount on every tab change. A revisit shows what is kept without loading it again, until a
 * change drops it (see `invalidateRetention`) or, for the Source content, a Source refresh moved
 * a commit. It is display-only: no mutation preview or confirmation ever reads it.
 */
export interface ViewRetention {
  installations?: InstallationsData;
  /** The `sourceVersion` the Installations list was read at: its Package rows derive from Source commits. */
  installationsSourceVersion?: number;
  /** Skills of one Catalog scope; `catalogKey` says which. */
  catalogKey?: string;
  /** What discovering the Source content found, as of `catalogSourceVersion`. */
  catalogDiscovery?: Discovery;
  catalogSourceVersion?: number;
  catalogSkills?: Extract<LoadState, { status: "ready" }>;
  catalogApps?: Extract<CatalogAppsState, { status: "ready" }>;
  installed?: InstalledSkills;
  /** Kept apart from the discovery: a category groups what was discovered and changes none of it. */
  catalogCategories?: CategoriesRead;
  /** Changes with every invalidation, so a load that began earlier is not kept. */
  generation: number;
  /** Moves when a Source refresh finished at another commit, so Source content read earlier may be out of date. */
  sourceVersion: number;
}

export function createViewRetention(): ViewRetention {
  return { generation: 0, sourceVersion: 0 };
}

/**
 * Drops what was kept for the data kinds that changed, or all of it, Source content included,
 * when none are named. Call after any change to Sources, recipes, approvals or installed state,
 * so a loaded-before-the-change result that finishes later is not kept either.
 *
 * The Installations list mixes every kind, so any changed kind drops it. The Catalog list keeps
 * the Source content, which only a Source change invalidates, and the Package ownership computed
 * over it, which only Package state changes.
 */
export function invalidateRetention(retention: ViewRetention | undefined, kinds?: ReadonlySet<DataKind>): void {
  if (!retention) return;
  const changed = kinds ?? ALL_DATA_KINDS;
  retention.generation += 1;
  retention.installations = undefined;
  if (kinds === undefined) {
    retention.catalogKey = undefined;
    retention.catalogDiscovery = undefined;
    retention.catalogCategories = undefined;
  }
  if (changed.has("packages")) retention.catalogSkills = undefined;
  if (changed.has("apps")) retention.catalogApps = undefined;
  if (changed.has("skills")) retention.installed = undefined;
}

/**
 * Moves `sourceVersion` whenever a Source refresh finishes at another commit, or at one that
 * could not be compared. Returns the unsubscribe.
 */
export function watchSourceRefreshes(retention: ViewRetention, session: SourceRefreshSession): () => void {
  const seen = new Map<string, SourceRefreshState>(session.snapshot());
  return session.subscribe(() => {
    for (const [sourceId, state] of session.snapshot()) {
      if (seen.get(sourceId) === state) continue;
      seen.set(sourceId, state);
      if (state.status === "refreshed" && state.changed !== false) retention.sourceVersion += 1;
    }
  });
}
