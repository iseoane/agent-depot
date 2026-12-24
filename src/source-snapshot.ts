import type { GitSourceSnapshotFile } from "./git-source.js";

/** Per-file limit shared by Skill trees and Source snapshots; large vendored bundles of real Skills exceed 2 MiB. */
export const MAX_SOURCE_FILE_BYTES = 16 * 1024 * 1024;

export const SOURCE_SNAPSHOT_LIMITS = Object.freeze({
  maxFiles: 4096, maxFileBytes: MAX_SOURCE_FILE_BYTES, maxTotalBytes: 32 * 1024 * 1024,
});

const MIB = 1024 * 1024;

/** Reason for a file above `limit`: names the file, its size and the limit. */
export function oversizedFileMessage(subject: string, filePath: string, size: number, limit: number): string {
  return `${subject} exceeds the safe size limit: ${filePath} is ${size} bytes; the limit is ${limit} bytes (${limit / MIB} MiB)`;
}

/** Reason for content above the total `limit`: names the size and the limit. */
export function oversizedTotalMessage(subject: string, total: number, limit: number): string {
  return `${subject} exceeds the safe total size limit: ${total} bytes; the limit is ${limit} bytes (${limit / MIB} MiB)`;
}

/**
 * Refuses blobs from their sizes, before `git cat-file --batch` runs: a batch output above the
 * runner's cap is cut with a generic error that cannot name the file.
 */
export function assertListedBlobSizes(
  blobs: readonly { readonly path: string; readonly size: number }[],
  limits: { readonly maxFileBytes: number; readonly maxTotalBytes: number },
  subjects: { readonly file: string; readonly total: string },
): void {
  let total = 0;
  for (const blob of blobs) {
    if (blob.size > limits.maxFileBytes) throw new Error(oversizedFileMessage(subjects.file, blob.path, blob.size, limits.maxFileBytes));
    total += blob.size;
  }
  if (total > limits.maxTotalBytes) throw new Error(oversizedTotalMessage(subjects.total, total, limits.maxTotalBytes));
}

export interface BatchLimits {
  readonly maxFileBytes: number;
  readonly maxTotalBytes: number;
}

/** Git batch payloads are byte framed: contents may themselves contain newlines or NULs. */
export function decodeBatchBlobs<Entry extends { path: string; objectId: string }>(
  output: Uint8Array,
  entries: readonly Entry[],
  limits: BatchLimits = SOURCE_SNAPSHOT_LIMITS,
): readonly Uint8Array[] {
  const bytes = Buffer.from(output);
  let offset = 0;
  let total = 0;
  const blobs = entries.map(entry => {
    const end = bytes.indexOf(10, offset);
    if (end < offset || end - offset > 128) throw new Error("Malformed Git batch header");
    const header = bytes.subarray(offset, end).toString("utf8").split(" ");
    const size = Number(header[2]);
    if (header.length !== 3 || header[0] !== entry.objectId || header[1] !== "blob"
      || !/^\d+$/u.test(header[2]) || !Number.isSafeInteger(size)) {
      throw new Error("Invalid Git batch object or size limit");
    }
    if (size > limits.maxFileBytes) throw new Error(oversizedFileMessage("Source file", entry.path, size, limits.maxFileBytes));
    total += size;
    if (total > limits.maxTotalBytes) throw new Error(oversizedTotalMessage("Git snapshot", total, limits.maxTotalBytes));
    offset = end + 1;
    if (offset + size >= bytes.length || bytes[offset + size] !== 10) throw new Error("Truncated Git batch object");
    const content = bytes.subarray(offset, offset + size);
    offset += size + 1;
    return content;
  });
  if (offset !== bytes.length) throw new Error("Unexpected trailing Git batch output");
  return blobs;
}

/** Sizes from `git cat-file --batch-check`, one reply line per requested id; a missing object gets no entry. */
export function decodeBatchCheck(output: Uint8Array, objectIds: readonly string[]): ReadonlyMap<string, number> {
  const lines = Buffer.from(output).toString("utf8").split("\n");
  if (lines.length !== objectIds.length + 1 || lines.at(-1) !== "") throw new Error("Malformed Git batch check");
  const sizes = new Map<string, number>();
  objectIds.forEach((objectId, index) => {
    const line = lines[index]!;
    if (line === `${objectId} missing`) return;
    const [id, type, size, ...rest] = line.split(" ");
    if (id !== objectId || type !== "blob" || rest.length > 0
      || !/^\d+$/u.test(size ?? "") || !Number.isSafeInteger(Number(size))) {
      throw new Error("Invalid Git batch check object");
    }
    sizes.set(objectId, Number(size));
  });
  return sizes;
}

export function decodeSnapshotBatch(output: Uint8Array, entries: readonly { path: string; objectId: string }[]): readonly GitSourceSnapshotFile[] {
  const blobs = decodeBatchBlobs(output, entries);
  return Object.freeze(entries.map((entry, index) => Object.freeze({ path: entry.path, content: Buffer.from(blobs[index]!).toString("utf8") })));
}

// Default readers share immutable work; injected runners have separate cache domains.
// A result that lacks contents is not retained, so the next read tries to download them.
// Only small results are retained (4 MiB of UTF-8 data each), at least eight entries per runner and
// one per Source it has read, up to sixteen: a scan of all Sources would otherwise evict its own entries.
export const MIN_SNAPSHOT_ENTRIES = 8;
export const MAX_SNAPSHOT_ENTRIES = 16;
interface SnapshotCache {
  readonly entries: Map<string, Promise<readonly GitSourceSnapshotFile[]>>;
  readonly sources: Set<string>;
}
const caches = new WeakMap<object, SnapshotCache>();
export function reuseSourceSnapshot(owner: object, key: string, load: () => Promise<readonly GitSourceSnapshotFile[]>, source?: string): Promise<readonly GitSourceSnapshotFile[]> {
  let snapshots = caches.get(owner);
  if (!snapshots) { snapshots = { entries: new Map(), sources: new Set() }; caches.set(owner, snapshots); }
  const { entries: cache, sources } = snapshots;
  if (source !== undefined) sources.add(source);
  const hit = cache.get(key);
  if (hit) { cache.delete(key); cache.set(key, hit); return hit; }
  const pending = load();
  const remove = () => { if (cache.get(key) === pending) cache.delete(key); };
  cache.set(key, pending);
  const capacity = Math.min(Math.max(sources.size, MIN_SNAPSHOT_ENTRIES), MAX_SNAPSHOT_ENTRIES);
  while (cache.size > capacity) cache.delete(cache.keys().next().value!);
  void pending.then(files => {
    if (files.some((file) => file.unavailable)
      || files.reduce((size, file) => size + Buffer.byteLength(file.content, "utf8"), 0) > 4 * 1024 * 1024) remove();
  }, remove);
  return pending;
}
