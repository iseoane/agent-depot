import { lstat, readdir } from "node:fs/promises";
import path from "node:path";

import { AgentStateStore, readAgentStateFile } from "./agent-state.js";
import {
  deleteSourceCopy,
  listSourceCopies,
  readSourceCopyUrl,
  SourceCopyLeftoverError,
  sourceIdForUrl,
  type SourceCopyDeletion,
} from "./git-source.js";
import { formatPackageSelection } from "./package-model.js";
import { PackageStateStore, readPackageStateFile } from "./package-state.js";
import type { ProjectSource } from "./project-manifest.js";
import { readSourceStateFile, type UserGlobalSkillInstallation } from "./source-state.js";

/** The cache and every record that can use a copy in it. */
export interface SourceCacheLocations {
  readonly cachePath: string;
  readonly sourceStatePath: string;
  readonly packageStatePath: string;
  readonly agentStatePath: string;
}

/** The Package and Agent records are kept beside the Source state. */
export function sourceCacheLocations(sourceStatePath: string, cachePath: string): SourceCacheLocations {
  const stateDirectory = path.dirname(sourceStatePath);
  return Object.freeze({
    cachePath,
    sourceStatePath,
    packageStatePath: new PackageStateStore(stateDirectory).path,
    agentStatePath: new AgentStateStore(stateDirectory).path,
  });
}

export interface UnusedSourceCopy {
  /** Directory name in the cache: the hexadecimal digits of the Source id. */
  readonly name: string;
  /** Absent when the copy's configuration does not name a URL with this Source id. */
  readonly url?: string;
  /** Absent when the copy cannot be read through. */
  readonly size?: number;
}

export interface SourcePruneOutcome {
  readonly copy: UnusedSourceCopy;
  readonly status: SourceCopyDeletion | "failed";
  /** What uses the copy now, or why the deletion failed. */
  readonly detail?: string;
}

const PROJECT_NOTE = "Projects cannot be found: a project that uses a deleted copy must refresh its Source again.";

/** Records a Source removal is about to drop, so that they no longer count. */
interface RemovedRecords {
  readonly sourceId: string;
  readonly installations: readonly UserGlobalSkillInstallation[];
}

const identityOf = (installation: UserGlobalSkillInstallation): string => JSON.stringify([installation.source, installation.path]);

/** Copy name to the records that use it. Takes no lock and writes nothing; an unreadable file throws and is named. */
async function readCopyUsers(locations: SourceCacheLocations, removed?: RemovedRecords): Promise<ReadonlyMap<string, readonly string[]>> {
  const users = new Map<string, string[]>();
  const add = (sourceId: string, user: string): void => {
    if (!sourceId.startsWith("git:")) return;
    const name = sourceId.slice("git:".length);
    users.set(name, [...users.get(name) ?? [], user]);
  };
  const addProjectSource = (source: ProjectSource, user: string): void => {
    if (source.kind === "external" && "url" in source) add(sourceIdForUrl(source.url), user);
  };
  const reading = async (file: string, read: () => Promise<void>): Promise<void> => {
    try {
      await read();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Cannot tell which Source copies are used, because ${JSON.stringify(file)} is unreadable: ${reason}`);
    }
  };

  await reading(locations.sourceStatePath, async () => {
    const state = await readSourceStateFile(locations.sourceStatePath);
    const dropped = new Set(removed?.installations.map(identityOf));
    for (const source of state.gitSources) {
      if (source.id !== removed?.sourceId) add(source.id, "a registered Source");
    }
    for (const installation of state.userGlobalInstallations) {
      if (!dropped.has(identityOf(installation))) addProjectSource(installation.source, `user-global Skill ${installation.path}`);
    }
  });
  await reading(locations.packageStatePath, async () => {
    for (const { selection } of (await readPackageStateFile(locations.packageStatePath)).packages) {
      addProjectSource(selection.source, `Package ${formatPackageSelection(selection)}`);
    }
  });
  await reading(locations.agentStatePath, async () => {
    for (const agent of await readAgentStateFile(locations.agentStatePath)) {
      add(agent.sourceId, `Agent definition ${agent.name} (${agent.host})`);
    }
  });
  return users;
}

/** Bytes of the files below a directory; links are counted as links and never followed. */
async function directorySize(directory: string): Promise<number | undefined> {
  try {
    let total = 0;
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const child = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        const size = await directorySize(child);
        if (size === undefined) return undefined;
        total += size;
      } else {
        total += (await lstat(child)).size;
      }
    }
    return total;
  } catch {
    return undefined;
  }
}

function formatSize(bytes: number | undefined): string {
  if (bytes === undefined) return "unknown size";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KiB", "MiB", "GiB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

/** The copies nothing uses. Reads only. */
export async function planSourcePrune(locations: SourceCacheLocations): Promise<readonly UnusedSourceCopy[]> {
  const users = await readCopyUsers(locations);
  const unused = (await listSourceCopies(locations.cachePath)).filter((name) => !users.has(name));
  return Promise.all(unused.map(async (name) => {
    const url = await readSourceCopyUrl(locations.cachePath, name);
    const size = await directorySize(path.join(locations.cachePath, name));
    return { name, ...(url === undefined ? {} : { url }), ...(size === undefined ? {} : { size }) };
  }));
}

/** Usage is read again under the copy's lock, so a record made since the preview saves its copy. */
async function deleteUnusedCopy(locations: SourceCacheLocations, name: string): Promise<{ readonly status: SourceCopyDeletion; readonly detail?: string }> {
  let users: readonly string[] = [];
  const status = await deleteSourceCopy(locations.cachePath, name, async () => {
    users = (await readCopyUsers(locations)).get(name) ?? [];
    return users.length === 0;
  });
  return { status, ...(status === "in-use" ? { detail: users.join(", ") } : {}) };
}

/** Deletes each previewed copy; one failure does not stop the others. */
export async function applySourcePrune(locations: SourceCacheLocations, copies: readonly UnusedSourceCopy[]): Promise<readonly SourcePruneOutcome[]> {
  const outcomes: SourcePruneOutcome[] = [];
  for (const copy of copies) {
    try {
      outcomes.push({ copy, ...await deleteUnusedCopy(locations, copy.name) });
    } catch (error) {
      outcomes.push({ copy, status: "failed", detail: error instanceof Error ? error.message : String(error) });
    }
  }
  return outcomes;
}

/** Lines are raw: the caller escapes them for its terminal. */
export function describeSourcePrunePlan(locations: SourceCacheLocations, copies: readonly UnusedSourceCopy[]): readonly string[] {
  if (copies.length === 0) return [`No unused Source copies in ${locations.cachePath}`];
  const total = copies.reduce((sum, copy) => sum + (copy.size ?? 0), 0);
  return [
    `Preview: delete unused Source copies in ${locations.cachePath}`,
    ...copies.map((copy) => `  ${copy.name}  ${copy.url ?? "unknown"}  ${formatSize(copy.size)}`),
    `Total: ${copies.length} ${copies.length === 1 ? "copy" : "copies"}, ${formatSize(total)}`,
    PROJECT_NOTE,
  ];
}

export function describePruneOutcome({ copy, status, detail }: SourcePruneOutcome): string {
  switch (status) {
    case "deleted": return `Deleted ${copy.name} (${formatSize(copy.size)})`;
    case "missing": return `Skipped ${copy.name}: it no longer exists`;
    case "in-use": return `Kept ${copy.name}: now used by ${detail}`;
    case "busy": return `Kept ${copy.name}: busy, a refresh or download holds it`;
    case "failed": return `Failed ${copy.name}: ${detail}`;
  }
}

/** What removing a Source does with its cached copy. */
export type CopyRemovalPlan =
  | { readonly kind: "none" }
  | { readonly kind: "delete"; readonly name: string; readonly path: string; readonly size?: number }
  | { readonly kind: "keep"; readonly reason: string };

/** Never throws: whatever cannot be established keeps the copy, and the Source is removed all the same. */
export async function planCopyRemoval(
  locations: SourceCacheLocations,
  sourceId: string,
  installations: readonly UserGlobalSkillInstallation[],
): Promise<CopyRemovalPlan> {
  const name = sourceId.slice("git:".length);
  const copy = path.join(locations.cachePath, name);
  try {
    if (!(await listSourceCopies(locations.cachePath)).includes(name)) return { kind: "none" };
    const size = await directorySize(copy);
    const users = (await readCopyUsers(locations, { sourceId, installations })).get(name);
    if (users !== undefined) return { kind: "keep", reason: ` (${formatSize(size)}), used by ${users.join(", ")}` };
    return { kind: "delete", name, path: copy, ...(size === undefined ? {} : { size }) };
  } catch (error) {
    return { kind: "keep", reason: `; ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** Lines are raw: the caller escapes them for its terminal. */
export function describeCopyRemovalPlan(plan: CopyRemovalPlan): readonly string[] {
  switch (plan.kind) {
    case "none": return [];
    case "keep": return [`Cached copy: kept${plan.reason}`];
    case "delete": return [`Cached copy: will be deleted (${formatSize(plan.size)}): ${plan.path}`, PROJECT_NOTE];
  }
}

/**
 * Carries out the previewed decision once the records are saved, and says what happened; a copy previewed as kept
 * is never deleted. Never throws, because the Source is already removed.
 */
export async function settleCopyRemoval(locations: SourceCacheLocations, plan: CopyRemovalPlan): Promise<string | undefined> {
  if (plan.kind === "none") return undefined;
  if (plan.kind === "keep") return "Kept the cached copy";
  try {
    const { status, detail } = await deleteUnusedCopy(locations, plan.name);
    switch (status) {
      case "deleted": return `Deleted the cached copy (${formatSize(plan.size)})`;
      case "missing": return "The cached copy no longer exists";
      case "in-use": return `Kept the cached copy, now used by ${detail}`;
      case "busy": return "The cached copy remains: a refresh or download holds it. Run `agent-depot source prune` later";
    }
  } catch (error) {
    if (error instanceof SourceCopyLeftoverError) return `Part of the cached copy remains: ${error.message}`;
    const reason = error instanceof Error ? error.message : String(error);
    return `The cached copy remains: ${reason}. Run \`agent-depot source prune\` to delete it`;
  }
}
