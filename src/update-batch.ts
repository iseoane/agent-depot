import {
  builtinPinMismatch,
  sourceContentBaseline,
  parseProjectManifest,
  type ProjectManifest,
  type ProjectSkillSelection,
  type ProjectSource,
  type ResolvedVersionEvidence,
} from "./project-manifest.js";
import {
  resolveProjectSource,
  type Source,
} from "./sources.js";
import {
  skillTreeBaseline,
  type SkillTreeFile,
  type SourceSkillTreeSnapshot,
} from "./skill-discovery.js";

export type UpdateBatchAssessmentStatus = "updateable" | "current" | "unknown";

/** A read-only snapshot seam for batch assessment; it never executes update methods. */
export interface UpdateBatchSnapshotAccess {
  readonly readSkillTreeSnapshot?: (source: Source, skillPath: string) => Promise<SourceSkillTreeSnapshot>;
  readonly readSkillTree?: (source: Source, skillPath: string) => Promise<readonly SkillTreeFile[]>;
  /** Downloads the contents of one Source's Skills at once; names the paths still missing them. */
  readonly ensureSkillContents?: (source: Source, skillPaths: readonly string[]) => Promise<ReadonlyMap<string, Error>>;
}

export interface UpdateBatchAssessmentOptions {
  /** Resolves manifest identity without refreshing or mutating a Source. */
  readonly resolveSource?: (source: ProjectSource) => Source | Promise<Source>;
  /** Reads the current Source tree. Prefer the combined snapshot method. */
  readonly sourceAccess: UpdateBatchSnapshotAccess;
}

export interface UpdateBatchAssessmentItem {
  /** Stable Source/path identity used for subset selection. */
  readonly id: string;
  readonly index: number;
  readonly selection: ProjectSkillSelection;
  readonly source?: Source;
  readonly status: UpdateBatchAssessmentStatus;
  readonly reason: string;
  /** Immutable Source tree captured for the eventual update; never reread during apply. */
  readonly currentSnapshot?: SourceSkillTreeSnapshot;
  /** Current content identity captured from the same snapshot as currentVersion. */
  readonly currentBaseline?: ReturnType<typeof skillTreeBaseline>;
  /** Current trustworthy Source version captured from the same snapshot as the tree. */
  readonly currentVersion?: ResolvedVersionEvidence;
}

/** Each group downloads from one repository. */
const CONCURRENT_DOWNLOAD_GROUPS = 4;

const immutableAssessmentSnapshots = new WeakMap<UpdateBatchAssessmentItem, SourceSkillTreeSnapshot>();

export interface UpdateBatchAssessment {
  readonly items: readonly UpdateBatchAssessmentItem[];
  readonly updateable: readonly UpdateBatchAssessmentItem[];
  readonly current: readonly UpdateBatchAssessmentItem[];
  readonly unknown: readonly UpdateBatchAssessmentItem[];
}

export type UpdateBatchSelection =
  | "all"
  | readonly (string | number)[]
  | { readonly mode: "all" }
  | { readonly mode: "subset"; readonly ids: readonly (string | number)[] };

export class UpdateBatchSelectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UpdateBatchSelectionError";
  }
}

/**
 * Assesses every installed selection against a separately captured current
 * Source snapshot. A missing or untrusted version is never promoted to an
 * updateable result.
 */
export async function assessUpdateBatch(
  value: ProjectManifest | readonly ProjectSkillSelection[],
  options: UpdateBatchAssessmentOptions,
): Promise<UpdateBatchAssessment> {
  const rawSelections: readonly unknown[] = Array.isArray(value)
    ? value
    : parseProjectManifest(value).skills;
  const resolveSource = options.resolveSource ?? resolveProjectSource;
  const { sourceAccess } = options;
  const items: UpdateBatchAssessmentItem[] = [];
  /** Git selections that share a repository and a ref, whose contents one download can bring. */
  const groups = new Map<string, ResolvedSelection[]>();
  await Promise.all(rawSelections.map(async (rawSelection, index) => {
    const parsed = parseRuntimeSelection(rawSelection);
    if (!parsed.selection) {
      items[index] = malformedSelectionAssessment(rawSelection, index, parsed.reason);
      return;
    }
    const resolved = await resolveSelection(parsed.selection, index, resolveSource);
    if ("status" in resolved) {
      items[index] = resolved;
    } else if (resolved.source.kind === "git" && sourceAccess.ensureSkillContents) {
      const key = JSON.stringify([resolved.source.id, resolved.source.ref ?? null]);
      groups.set(key, [...(groups.get(key) ?? []), resolved]);
    } else {
      items[index] = await assessSelection(resolved, sourceAccess);
    }
  }));
  const pending = [...groups.values()];
  await Promise.all(Array.from({ length: Math.min(CONCURRENT_DOWNLOAD_GROUPS, pending.length) }, async () => {
    for (let group = pending.shift(); group !== undefined; group = pending.shift()) {
      const missing = await sourceAccess.ensureSkillContents!(group[0]!.source, group.map((entry) => entry.selection.path));
      await Promise.all(group.map(async (entry) => {
        const failure = missing.get(entry.selection.path);
        items[entry.index] = failure === undefined ? await assessSelection(entry, sourceAccess) : unreadableAssessment(entry, failure);
      }));
    }
  }));
  const frozenItems = Object.freeze(items);
  return Object.freeze({
    items: frozenItems,
    updateable: Object.freeze(items.filter((item) => item.status === "updateable")),
    current: Object.freeze(items.filter((item) => item.status === "current")),
    unknown: Object.freeze(items.filter((item) => item.status === "unknown")),
  });
}

/** Selects all updateable entries or validates an explicit updateable subset. */
export function selectUpdateBatch(
  assessment: UpdateBatchAssessment,
  request: UpdateBatchSelection,
): readonly UpdateBatchAssessmentItem[] {
  let ids: readonly (string | number)[];
  if (request === "all") {
    return assessment.updateable;
  }
  if (Array.isArray(request)) {
    ids = request;
  } else if (!isModeSelection(request)) {
    throw new UpdateBatchSelectionError("Update batch selection must specify mode 'all' or a subset of ids");
  } else {
    const candidate = request as unknown as { readonly mode?: unknown; readonly ids?: unknown };
    if (candidate.mode === "all") {
      return assessment.updateable;
    }
    if (candidate.mode === "subset" && Array.isArray(candidate.ids)) {
      ids = candidate.ids;
    } else {
      throw new UpdateBatchSelectionError("Update batch selection must specify mode 'all' or a subset of ids");
    }
  }

  if (ids.length === 0) {
    throw new UpdateBatchSelectionError("An update subset must contain at least one Skill");
  }

  const updateable = new Map(assessment.updateable.map((item) => [item.id, item]));
  const byIndex = new Map(assessment.updateable.map((item) => [item.index, item]));
  const selected: UpdateBatchAssessmentItem[] = [];
  const seen = new Set<string>();
  for (const requested of ids) {
    const item = typeof requested === "number"
      ? byIndex.get(requested)
      : updateable.get(requested);
    if (!item) {
      const known = assessment.items.find((candidate) => candidate.id === requested || candidate.index === requested);
      if (known?.status === "unknown") {
        throw new UpdateBatchSelectionError(`Skill ${JSON.stringify(requested)} has unknown version status and is not updateable`);
      }
      if (known?.status === "current") {
        throw new UpdateBatchSelectionError(`Skill ${JSON.stringify(requested)} has no available update`);
      }
      throw new UpdateBatchSelectionError(`Unknown update batch selection ${JSON.stringify(requested)}`);
    }
    if (seen.has(item.id)) {
      throw new UpdateBatchSelectionError(`Update batch selection contains duplicate Skill ${JSON.stringify(requested)}`);
    }
    seen.add(item.id);
    selected.push(item);
  }
  return Object.freeze(selected);
}

/** Alias that makes the assessment operation discoverable to embedders. */
export const assessAvailableUpdates = assessUpdateBatch;

interface ResolvedSelection {
  readonly id: string;
  readonly index: number;
  readonly selection: ProjectSkillSelection;
  readonly installation: NonNullable<ProjectSkillSelection["installation"]>;
  readonly source: Source;
}

/** The selection with its Source, or the assessment of one that cannot be compared. */
async function resolveSelection(
  selection: ProjectSkillSelection,
  index: number,
  resolveSource: (source: ProjectSource) => Source | Promise<Source>,
): Promise<ResolvedSelection | UpdateBatchAssessmentItem> {
  const id = updateBatchItemId(selection);
  const base = { id, index, selection };
  const { installation } = selection;
  if (!installation) {
    return Object.freeze({
      ...base,
      status: "unknown" as const,
      reason: "The Skill has no installed baseline or resolved version evidence",
    });
  }

  try {
    return { ...base, installation, source: await resolveSource(selection.source) };
  } catch (error) {
    return Object.freeze({
      ...base,
      status: "unknown" as const,
      reason: `The current Source could not be resolved: ${errorMessage(error)}`,
    });
  }
}

function unreadableAssessment({ id, index, selection, source }: ResolvedSelection, error: unknown): UpdateBatchAssessmentItem {
  return Object.freeze({
    id,
    index,
    selection,
    source,
    status: "unknown" as const,
    reason: `The current Source snapshot could not be assessed: ${errorMessage(error)}`,
  });
}

async function assessSelection(
  resolved: ResolvedSelection,
  sourceAccess: UpdateBatchSnapshotAccess,
): Promise<UpdateBatchAssessmentItem> {
  const { id, index, selection, installation, source } = resolved;
  const base = { id, index, selection };
  let snapshot: SourceSkillTreeSnapshot;
  try {
    snapshot = await readCurrentSnapshot(sourceAccess, source, selection.path);
    assertValidSnapshot(snapshot);
    const currentBaseline = skillTreeBaseline(snapshot.files);
    const currentVersion = trustworthyVersion(source, snapshot.resolvedVersion);
    const installedVersion = trustworthyVersionForSelection(source, installation.resolvedVersion);
    const evidence = assessEvidence(selection, installedVersion, currentVersion, currentBaseline);
    const item = Object.freeze({
      ...base,
      source,
      status: evidence.status,
      reason: evidence.reason,
      currentSnapshot: freezeSnapshot(snapshot),
      currentBaseline,
      ...(currentVersion === undefined ? {} : { currentVersion }),
    });
    // Keep a second private copy because Uint8Array contents remain mutable
    // even when their containing object is frozen.
    immutableAssessmentSnapshots.set(item, freezeSnapshot(snapshot));
    return item;
  } catch (error) {
    return unreadableAssessment(resolved, error);
  }
}

function isModeSelection(
  value: unknown,
): value is { readonly mode?: unknown; readonly ids?: unknown } {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function readCurrentSnapshot(
  sourceAccess: UpdateBatchSnapshotAccess,
  source: Source,
  skillPath: string,
): Promise<SourceSkillTreeSnapshot> {
  if (sourceAccess.readSkillTreeSnapshot) {
    return sourceAccess.readSkillTreeSnapshot(source, skillPath);
  }
  if (sourceAccess.readSkillTree) {
    return { files: await sourceAccess.readSkillTree(source, skillPath) };
  }
  throw new Error("the configured Source access does not provide a Skill tree snapshot reader");
}

function assessEvidence(
  selection: ProjectSkillSelection,
  installedVersion: ResolvedVersionEvidence | undefined,
  currentVersion: ResolvedVersionEvidence | undefined,
  currentBaseline: ReturnType<typeof skillTreeBaseline>,
): { readonly status: UpdateBatchAssessmentStatus; readonly reason: string } {
  if (currentVersion === undefined) {
    return {
      status: "unknown",
      reason: "The current Source snapshot has no trustworthy resolved version evidence",
    };
  }
  if (installedVersion === undefined) {
    return {
      status: "unknown",
      reason: "The installed Skill has no trustworthy resolved version evidence",
    };
  }

  const pinMismatch = builtinPinMismatch(
    selection,
    currentVersion.kind === "builtin-package" ? currentVersion.version : undefined,
  );
  if (pinMismatch !== undefined) {
    return { status: "unknown", reason: `${pinMismatch.charAt(0).toUpperCase()}${pinMismatch.slice(1)}` };
  }
  if (selection.version.policy === "fixed") {
    const currentTarget = versionValue(currentVersion);
    if (currentTarget !== selection.version.version) {
      return {
        status: "unknown",
        reason: `The current Source resolved to ${JSON.stringify(currentTarget)}, not the fixed target ${JSON.stringify(selection.version.version)}`,
      };
    }
    if (versionValue(installedVersion) !== selection.version.version) {
      return {
        status: "updateable",
        reason: "The installed Skill is behind its fixed version target",
      };
    }
  } else if (
    installedVersion.kind === "builtin-package" && currentVersion.kind === "builtin-package" &&
    compareSemver(installedVersion.version, currentVersion.version) > 0
  ) {
    return {
      status: "unknown",
      reason: `Installed by a newer Agent Depot (${installedVersion.version}); running ${currentVersion.version} — update Agent Depot`,
    };
  } else if (!sameVersion(installedVersion, currentVersion)) {
    return {
      status: "updateable",
      reason: "A newer resolved version is available for the latest policy",
    };
  }

  const sourceBaseline = selection.installation === undefined
    ? undefined
    : sourceContentBaseline(selection.installation);
  if (!sourceBaseline) {
    return {
      status: "unknown",
      reason: "The installed Skill has no trustworthy content baseline",
    };
  }
  if (sourceBaseline.digest !== currentBaseline.digest) {
    return {
      status: "updateable",
      reason: "The current Source snapshot differs from the Source baseline recorded at installation",
    };
  }
  return {
    status: "current",
    reason: selection.version.policy === "fixed"
      ? "The installed Skill matches its fixed version and content baseline"
      : "The installed Skill matches the current latest version and content baseline",
  };
}

function parseRuntimeSelection(
  value: unknown,
): { readonly selection?: ProjectSkillSelection; readonly reason: string } {
  try {
    if (!isPlainRecord(value)) {
      throw new Error("the selection must be an object");
    }
    const candidate = value;
    const source = candidate.source;
    if (!isPlainRecord(source)) {
      throw new Error("the selection Source must be an object");
    }
    const projectSource = runtimeProjectSource(source);
    const version = candidate.version;
    const validationSource = source.kind === "external" && typeof source.url === "string" &&
      isPlainRecord(version) && version.policy === "fixed" && source.ref === undefined
      ? { ...projectSource, ref: version.version }
      : projectSource;
    const parsed = parseProjectManifest({
      version: 1,
      skills: [{ ...candidate, source: validationSource }],
    }).skills[0];
    if (!parsed) {
      return { reason: "the selection is missing" };
    }
    return { selection: parsed, reason: "" };
  } catch (error) {
    return { reason: errorMessage(error) };
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function runtimeProjectSource(source: Record<string, unknown>): Record<string, unknown> {
  if (source.kind === "builtin") {
    return { kind: "builtin", id: source.id };
  }
  if (source.kind !== "external") {
    return source;
  }
  return {
    kind: "external",
    ...(typeof source.url === "string" ? { url: source.url } : {}),
    ...(typeof source.path === "string" ? { path: source.path } : {}),
    ...(source.ref === undefined ? {} : { ref: source.ref }),
  };
}

function malformedSelectionAssessment(
  value: unknown,
  index: number,
  reason: string,
): UpdateBatchAssessmentItem {
  return Object.freeze({
    id: runtimeSelectionId(value, index),
    index,
    selection: value as ProjectSkillSelection,
    status: "unknown" as const,
    reason: `The Skill selection is malformed: ${reason}`,
  });
}

function runtimeSelectionId(value: unknown, index: number): string {
  if (value !== null && typeof value === "object") {
    try {
      const candidate = value as { readonly source?: unknown; readonly path?: unknown };
      return JSON.stringify([candidate.source, candidate.path]);
    } catch {
      // Fall through to an index-based identity for cyclic or otherwise unserializable input.
    }
  }
  return `malformed:${index}`;
}

function assertValidSnapshot(value: unknown): asserts value is SourceSkillTreeSnapshot {
  if (value === null || typeof value !== "object" || !Array.isArray((value as { readonly files?: unknown }).files)) {
    throw new Error("the Source snapshot must contain a files array");
  }
  for (const file of (value as { readonly files: readonly unknown[] }).files) {
    if (file === null || typeof file !== "object") {
      throw new Error("the Source snapshot contains a malformed Skill tree file");
    }
    const candidate = file as { readonly path?: unknown; readonly content?: unknown; readonly executable?: unknown };
    if (typeof candidate.path !== "string" || !(candidate.content instanceof Uint8Array) || typeof candidate.executable !== "boolean") {
      throw new Error("the Source snapshot contains a malformed Skill tree file");
    }
  }
}

function trustworthyVersion(source: Source, version: ResolvedVersionEvidence | undefined): ResolvedVersionEvidence | undefined {
  if (!version) return undefined;
  if (source.kind === "builtin" && version.kind === "builtin-package" && version.version.length > 0) return version;
  if (source.kind === "git" && version.kind === "git-commit" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(version.commit)) return version;
  return undefined;
}

function trustworthyVersionForSelection(source: Source, version: ResolvedVersionEvidence | undefined): ResolvedVersionEvidence | undefined {
  return trustworthyVersion(source, version);
}

function versionValue(version: ResolvedVersionEvidence): string {
  return version.kind === "builtin-package" ? version.version : version.commit;
}

/** Compares two semver strings (prerelease aware); an unparsable input compares as 0 so it never blocks an update. */
function compareSemver(left: string, right: string): number {
  const a = parseSemver(left);
  const b = parseSemver(right);
  if (a === undefined || b === undefined) return 0;
  for (let index = 0; index < 3; index += 1) {
    const difference = a.core[index]! - b.core[index]!;
    if (difference !== 0) return Math.sign(difference);
  }
  if (a.pre.length === 0 || b.pre.length === 0) return Math.sign(b.pre.length - a.pre.length);
  for (let index = 0; index < Math.max(a.pre.length, b.pre.length); index += 1) {
    const x = a.pre[index];
    const y = b.pre[index];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const xNumeric = /^\d+$/u.test(x);
    const yNumeric = /^\d+$/u.test(y);
    if (xNumeric && yNumeric) return Math.sign(Number(x) - Number(y));
    if (xNumeric !== yNumeric) return xNumeric ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

function parseSemver(value: string): { readonly core: readonly number[]; readonly pre: readonly string[] } | undefined {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u.exec(value);
  if (!match) return undefined;
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] === undefined ? [] : match[4].split(".") };
}

function sameVersion(left: ResolvedVersionEvidence, right: ResolvedVersionEvidence): boolean {
  return left.kind === right.kind && versionValue(left) === versionValue(right);
}

export function updateBatchItemId(selection: Pick<ProjectSkillSelection, "source" | "path">): string {
  return JSON.stringify([selection.source, selection.path]);
}

export function immutableUpdateSnapshot(item: UpdateBatchAssessmentItem): SourceSkillTreeSnapshot | undefined {
  const snapshot = immutableAssessmentSnapshots.get(item);
  return snapshot === undefined ? undefined : freezeSnapshot(snapshot);
}

export function freezeSnapshot(snapshot: SourceSkillTreeSnapshot): SourceSkillTreeSnapshot {
  return Object.freeze({
    files: Object.freeze(snapshot.files.map((file) => Object.freeze({
      path: file.path,
      content: Uint8Array.from(file.content),
      executable: file.executable,
    }))),
    ...(snapshot.resolvedVersion === undefined ? {} : { resolvedVersion: Object.freeze({ ...snapshot.resolvedVersion }) }),
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
