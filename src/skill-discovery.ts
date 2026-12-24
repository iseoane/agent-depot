import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, readdir, readFile } from "node:fs/promises";
import { assertNoSymlinkPath } from "./path-safety.js";
import { fileURLToPath } from "node:url";
import { TextDecoder } from "node:util";
import path from "node:path";

import {
  defaultGitSourceCachePath,
  GitSourceSnapshotAccess,
  claudePluginRoots,
  isPluginSnapshotFile,
  isSourceSnapshotFile,
  SKILL_TREE_LIMITS,
  validateSkillDirectoryPath,
  type CommitAncestry,
  type GitSourceSkillTreeSnapshot,
} from "./git-source.js";
import {
  AGENT_DEPOT_PACKAGE_VERSION,
  type ResolvedVersionEvidence,
  type SkillInstallationBaseline,
} from "./project-manifest.js";
import { oversizedFileMessage } from "./source-snapshot.js";
import type { Source } from "./sources.js";

export const EXCLUDED_LIFECYCLE_SEGMENTS = Object.freeze([
  "in-progress",
  "beta",
  "deprecated",
  "retired",
]);

const excludedLifecycleSegments = new Set(EXCLUDED_LIFECYCLE_SEGMENTS);

/**
 * Directories where other coding agents keep generated copies of a Source's
 * Skills. Agent Depot manages Claude, Codex, Pi and OpenCode only, so a Skill
 * found below one of these is a mirror of the real one, never a candidate.
 * `.claude`, `.agents`, `.codex`, `.pi` and `.opencode` are deliberately absent.
 */
const UNMANAGED_HOST_MIRROR_SEGMENTS = Object.freeze([
  ".cursor", "cursor-plugin", ".windsurf", ".gemini", ".github", ".kiro", ".trae", ".trae-cn", ".devin", ".dsh",
  ".hermes", ".veto", ".cline", ".roo", ".continue", ".augment", ".goose", ".amazonq", ".junie", ".kilocode",
  ".qwen", ".agent", ".factory", ".crush", ".openhands", ".codebuddy", ".qoder", ".zed",
]);

/** Test and fixture trees hold sample Skills; only ancestors count, so a Skill directory may be named `test`. */
const TEST_TREE_SEGMENTS = Object.freeze(["tests", "test", "__tests__", "fixtures", "__fixtures__"]);

const unmanagedMirrorSegments = new Set(UNMANAGED_HOST_MIRROR_SEGMENTS);
const testTreeSegments = new Set(TEST_TREE_SEGMENTS);

/**
 * Whether a directory path falls in a tree discovery never offers from: a
 * lifecycle or unmanaged-mirror segment anywhere, or a test tree among the
 * `testTreeAncestors` (the Skill's own directory may be named `test`).
 */
export function isExcludedDiscoveryTree(segments: readonly string[], testTreeAncestors: readonly string[]): boolean {
  return segments.some((segment) => excludedLifecycleSegments.has(segment) || unmanagedMirrorSegments.has(segment))
    || testTreeAncestors.some((segment) => testTreeSegments.has(segment));
}

export interface SkillCandidate {
  readonly sourceId: string;
  /** POSIX path to the directory containing SKILL.md, relative to the Source root. */
  readonly path: string;
  readonly name: string;
  readonly description: string;
}

export interface SourceContentFile {
  /** POSIX path relative to the Source root. */
  readonly path: string;
  readonly content: string;
  /** A plugin file whose contents could not be downloaded; `content` is empty. */
  readonly unavailable?: true;
}

export interface SkillTreeFile {
  /** POSIX path relative to the Source root. */
  readonly path: string;
  /** Exact file bytes; callers must not decode or normalize supporting files. */
  readonly content: Uint8Array;
  /** Whether the source marked this file executable. */
  readonly executable: boolean;
}

export interface SourceSkillTreeSnapshot {
  readonly files: readonly SkillTreeFile[];
  /** Version evidence captured from the same immutable Source view as files. */
  readonly resolvedVersion?: ResolvedVersionEvidence;
}

/** Reads one immutable view of a Source without refreshing or changing it. */
export interface SourceContentAccess {
  readSnapshot(source: Source): Promise<readonly SourceContentFile[]>;
  /**
   * One file's exact bytes, or undefined when the Source has no such file. It may download the contents;
   * with `brief` that download neither prompts nor waits long.
   */
  readonly readFileBytes?: (source: Source, filePath: string, options?: { readonly brief?: boolean }) => Promise<Uint8Array | undefined>;
  readonly readSkillTree?: (source: Source, skillPath: string) => Promise<readonly SkillTreeFile[]>;
  readonly readSkillTreeSnapshot?: (source: Source, skillPath: string) => Promise<SourceSkillTreeSnapshot>;
  /** Downloads in one batch the contents of several Skill directories; names the paths still missing them. */
  readonly ensureSkillContents?: (source: Source, skillPaths: readonly string[]) => Promise<ReadonlyMap<string, Error>>;
  /**
   * Identifies a Skill directory's files without reading their contents. Equal values mean equal
   * trees; undefined means the access has no such identity for this Source.
   */
  readonly readSkillTreeIdentity?: (source: Source, skillPath: string) => Promise<string | undefined>;
  /** Reads trustworthy version evidence without replacing the immutable Source view. */
  readonly readResolvedVersion?: (source: Source, options?: { readonly download?: boolean }) => Promise<ResolvedVersionEvidence | undefined>;
  /** Proves commit ordering from Git history, fetching it only with `download`. Undefined: the Source has no history. */
  readonly isCommitAncestor?: (source: Source, olderCommit: string, newerCommit: string, options?: { readonly download?: boolean }) => Promise<CommitAncestry | undefined>;
}

export interface SourceContentAccessOptions {
  readonly builtInRoot?: string;
  readonly gitCachePath?: string;
  readonly readFile?: (filePath: string) => Promise<string>;
  readonly readBinaryFile?: (filePath: string) => Promise<Uint8Array>;
}

/**
 * The package-owned root used for built-in skills. A missing root is an empty
 * built-in Source, which lets packages ship no built-in skills yet.
 */
export function defaultBuiltInSkillsRoot(): string {
  return path.join(findPackageRoot(path.dirname(fileURLToPath(import.meta.url))), "skills");
}

/** Walks up from a module directory (src/ or dist/src/) to the nearest package.json. */
function findPackageRoot(startDirectory: string): string {
  let current = startDirectory;
  for (;;) {
    if (existsSync(path.join(current, "package.json"))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return path.resolve(startDirectory, "..");
    }
    current = parent;
  }
}

/** Default read-only Source access used by the application operation. */
export class NodeSourceContentAccess implements SourceContentAccess {
  private readonly builtInRoot: string;
  private readonly readFile: (filePath: string) => Promise<string>;
  private readonly readBinaryFile: (filePath: string) => Promise<Uint8Array>;
  private readonly gitSnapshots: GitSourceSnapshotAccess;

  constructor(options: SourceContentAccessOptions = {}) {
    this.builtInRoot = options.builtInRoot ?? defaultBuiltInSkillsRoot();
    this.readFile = options.readFile ?? ((filePath) => readFile(filePath, "utf8"));
    this.readBinaryFile = options.readBinaryFile ?? ((filePath) => readFile(filePath));
    this.gitSnapshots = new GitSourceSnapshotAccess({
      cachePath: options.gitCachePath ?? defaultGitSourceCachePath(),
    });
  }

  async readSnapshot(source: Source): Promise<readonly SourceContentFile[]> {
    if (source.kind === "builtin") {
      return readDirectorySnapshot(this.builtInRoot, this.readFile);
    }
    return this.gitSnapshots.readSnapshot(source);
  }

  async readFileBytes(source: Source, filePath: string, options?: { readonly brief?: boolean }): Promise<Uint8Array | undefined> {
    if (source.kind === "builtin") return readDirectoryFileBytes(this.builtInRoot, filePath, this.readBinaryFile);
    return this.gitSnapshots.readFileBytes(source, filePath, options);
  }

  async readSkillTree(source: Source, skillPath: string): Promise<readonly SkillTreeFile[]> {
    return (await this.readSkillTreeSnapshot(source, skillPath)).files;
  }

  async readSkillTreeSnapshot(source: Source, skillPath: string): Promise<SourceSkillTreeSnapshot> {
    const selectedPath = validateSkillDirectoryPath(skillPath);
    if (source.kind === "builtin") {
      return Object.freeze({
        files: await readSelectedSkillDirectory(this.builtInRoot, selectedPath, this.readBinaryFile),
        ...(AGENT_DEPOT_PACKAGE_VERSION === undefined
          ? {}
          : { resolvedVersion: Object.freeze({ kind: "builtin-package", version: AGENT_DEPOT_PACKAGE_VERSION }) }),
      });
    }
    const snapshot: GitSourceSkillTreeSnapshot = await this.gitSnapshots.readSkillTreeSnapshot(source, selectedPath);
    return Object.freeze({
      files: snapshot.files,
      resolvedVersion: Object.freeze({ kind: "git-commit", commit: snapshot.resolvedVersion }),
    });
  }

  async ensureSkillContents(source: Source, skillPaths: readonly string[]): Promise<ReadonlyMap<string, Error>> {
    return source.kind === "builtin" ? new Map() : this.gitSnapshots.ensureSkillContents(source, skillPaths);
  }

  async readSkillTreeIdentity(source: Source, skillPath: string): Promise<string | undefined> {
    if (source.kind === "builtin") return undefined;
    return this.gitSnapshots.readSkillTreeIdentity(source, skillPath);
  }

  async isCommitAncestor(source: Source, olderCommit: string, newerCommit: string, options?: { readonly download?: boolean }): Promise<CommitAncestry | undefined> {
    if (source.kind === "builtin") return undefined;
    return this.gitSnapshots.isAncestor(source, olderCommit, newerCommit, options);
  }

  async readResolvedVersion(source: Source, options?: { readonly download?: boolean }): Promise<ResolvedVersionEvidence | undefined> {
    if (source.kind === "builtin") {
      return AGENT_DEPOT_PACKAGE_VERSION === undefined
        ? undefined
        : Object.freeze({ kind: "builtin-package", version: AGENT_DEPOT_PACKAGE_VERSION });
    }
    return Object.freeze({
      kind: "git-commit",
      commit: await this.gitSnapshots.readResolvedCommit(source, options),
    });
  }
}

export function createSourceContentAccess(options: SourceContentAccessOptions = {}): SourceContentAccess {
  return new NodeSourceContentAccess(options);
}

/**
 * Creates a deterministic content baseline for a safely captured Skill tree.
 * Paths and bytes are included; executable mode is intentionally excluded so
 * adoption and update checks use the same content identity across platforms.
 */
export function skillTreeBaseline(files: readonly SkillTreeFile[]): SkillInstallationBaseline {
  const sorted = [...files].sort((left, right) => Buffer.compare(
    Buffer.from(left.path, "utf8"),
    Buffer.from(right.path, "utf8"),
  ));
  const seen = new Set<string>();
  const hash = createHash("sha256");
  hash.update("agent-depot-skill-tree-v1\0", "utf8");
  for (const file of sorted) {
    if (seen.has(file.path)) {
      throw new Error(`Skill tree contains a duplicate path: ${file.path}`);
    }
    seen.add(file.path);
    const pathBytes = Buffer.from(file.path, "utf8");
    hash.update(`${pathBytes.byteLength}:`, "utf8");
    hash.update(pathBytes);
    hash.update(`${file.content.byteLength}:`, "utf8");
    hash.update(file.content);
    hash.update("\0", "utf8");
  }
  return Object.freeze({ algorithm: "sha256", digest: hash.digest("hex") });
}

/** Discovers candidates from explicitly selected Sources in selection order. */
export async function discoverSkillsFromSources(
  sources: readonly Source[],
  contentAccess: SourceContentAccess,
): Promise<readonly SkillCandidate[]> {
  const candidates: SkillCandidate[] = [];
  for (const source of sources) {
    const found: { readonly candidate: SkillCandidate; readonly digest: string }[] = [];
    const files = [...await contentAccess.readSnapshot(source)].sort((left, right) => left.path.localeCompare(right.path));
    for (const file of files) {
      const normalizedPath = normalizeSourcePath(file.path);
      if (!normalizedPath || path.posix.basename(normalizedPath) !== "SKILL.md") {
        continue;
      }

      const directoryPath = path.posix.dirname(normalizedPath);
      const segments = directoryPath === "." ? [] : directoryPath.split("/");
      if (isExcludedDiscoveryTree(segments, segments.slice(0, -1))) {
        continue;
      }

      const metadata = parseSkillFrontmatter(file.content);
      if (!metadata) {
        continue;
      }
      found.push({
        candidate: { sourceId: source.id, path: directoryPath, name: metadata.name, description: metadata.description },
        digest: createHash("sha256").update(file.content, "utf8").digest("hex"),
      });
    }
    candidates.push(...await collapseIdenticalSkills(source, found, files, contentAccess));
  }
  return Object.freeze(candidates);
}

/**
 * One candidate per Skill name and whole-directory digest within a Source,
 * because a repository often repeats the same Skill under several directories.
 * Only candidates already sharing a name and SKILL.md digest are compared by
 * their full tree. The canonical copy is the one outside dot-directories, then
 * the shallowest, then the first by path, so the choice never depends on
 * snapshot order. Same-named Skills with different content all stay. Survivors
 * keep their path order.
 */
async function collapseIdenticalSkills(
  source: Source,
  found: readonly { readonly candidate: SkillCandidate; readonly digest: string }[],
  snapshot: readonly SourceContentFile[],
  contentAccess: SourceContentAccess,
): Promise<readonly SkillCandidate[]> {
  const sameManifest = new Map<string, number>();
  for (const { candidate, digest } of found) {
    const key = `${candidate.name}|${digest}`;
    sameManifest.set(key, (sameManifest.get(key) ?? 0) + 1);
  }
  const best = new Map<string, SkillCandidate>();
  for (const { candidate, digest } of found) {
    const manifestKey = `${candidate.name}|${digest}`;
    const key = sameManifest.get(manifestKey)! > 1
      ? `${manifestKey}|${await skillDirectoryDigest(source, candidate.path, snapshot, contentAccess)}`
      : manifestKey;
    const current = best.get(key);
    if (current === undefined || compareCanonical(candidate.path, current.path) < 0) {
      best.set(key, candidate);
    }
  }
  const survivors = new Set(best.values());
  return found.filter(({ candidate }) => survivors.has(candidate)).map(({ candidate }) => candidate);
}

/**
 * Digest of every file of a Skill directory. Uses the access's content-free
 * identity when it has one; otherwise digests relative paths and bytes, reading
 * the whole tree from the Source when the access supports it and the snapshot
 * files when not. A tree that cannot be read digests to its own path, so it is
 * never collapsed into another.
 */
async function skillDirectoryDigest(
  source: Source,
  directory: string,
  snapshot: readonly SourceContentFile[],
  contentAccess: SourceContentAccess,
): Promise<string> {
  const prefix = `${directory}/`;
  try {
    const identity = await contentAccess.readSkillTreeIdentity?.(source, directory);
    if (identity !== undefined) return identity;
    const files: SkillTreeFile[] = contentAccess.readSkillTree
      ? [...await contentAccess.readSkillTree(source, directory)]
      : snapshot.filter((file) => file.path.startsWith(prefix)).map((file) => ({
        path: file.path,
        content: Buffer.from(file.content, "utf8"),
        executable: false,
      }));
    return skillTreeBaseline(files.map((file) => ({ ...file, path: file.path.startsWith(prefix) ? file.path.slice(prefix.length) : file.path }))).digest;
  } catch {
    return `unreadable:${directory}`;
  }
}

function compareCanonical(left: string, right: string): number {
  const rank = (candidate: string): readonly [number, number] => {
    const segments = candidate.split("/");
    return [segments.some((segment) => segment.startsWith(".")) ? 1 : 0, segments.length];
  };
  const [leftHidden, leftDepth] = rank(left);
  const [rightHidden, rightDepth] = rank(right);
  if (leftHidden !== rightHidden) return leftHidden - rightHidden;
  if (leftDepth !== rightDepth) return leftDepth - rightDepth;
  return left < right ? -1 : left > right ? 1 : 0;
}

/** One top-level `key: value` line; the value is the rest of the line, any comment included. */
const FRONTMATTER_ENTRY = /^(?<key>[A-Za-z][A-Za-z0-9_-]*)\s*:\s*(?<value>.*)$/u;
const FRONTMATTER_ENTRY_PREFIX = /^(?<key>[A-Za-z][A-Za-z0-9_-]*)\s*:\s*/u;
/** A `|` or `>` header, whose scalar continues on the following indented lines. */
const FRONTMATTER_BLOCK_SCALAR = /^[|>][+-]?\d*\s*$/u;
const FRONTMATTER_DELIMITER = /^(?:---|\.\.\.)\s*$/u;

/** Collects scalar frontmatter values up to the closing delimiter; undefined when malformed or unclosed. */
function readFrontmatterValues(lines: readonly string[]): Map<string, string | boolean> | undefined {
  const values = new Map<string, string | boolean>();
  let index = 1;
  while (index < lines.length) {
    const line = lines[index];
    if (FRONTMATTER_DELIMITER.test(line)) {
      return values;
    }
    if (line.trim() === "" || /^\s*#/u.test(line)) {
      index += 1;
      continue;
    }
    const next = readFrontmatterEntry(lines, index, values);
    if (next === undefined) {
      return undefined;
    }
    index = next;
  }
  return undefined;
}

/** Reads one top-level entry starting at index and returns the next index, or undefined when malformed. */
function readFrontmatterEntry(lines: readonly string[], index: number, values: Map<string, string | boolean>): number | undefined {
  const line = lines[index];
  const match = FRONTMATTER_ENTRY.exec(line);
  if (!match || line.startsWith(" ") || line.startsWith("\t")) {
    return undefined;
  }
  const key = match.groups?.key;
  const rawValue = match.groups?.value ?? "";
  if (!key) {
    return undefined;
  }

  if (key === "metadata" && rawValue.trim() === "") {
    return consumeNestedMapping(lines, index + 1);
  }

  if (FRONTMATTER_BLOCK_SCALAR.test(rawValue)) {
    const block: string[] = [];
    let next = index + 1;
    while (next < lines.length) {
      const blockLine = lines[next];
      if (blockLine.trim() !== "" && !/^[ \t]/u.test(blockLine)) {
        break;
      }
      block.push(blockLine);
      next += 1;
    }
    values.set(key, normalizeBlockScalar(block, rawValue.startsWith(">")));
    return next;
  }

  const scalar = parseScalar(rawValue);
  if (scalar === undefined) {
    return undefined;
  }
  values.set(key, scalar);
  return index + 1;
}

/** Reads the top-level scalar frontmatter entries without evaluating arbitrary YAML; undefined when absent or malformed. */
export function parseFrontmatterValues(content: string): ReadonlyMap<string, string | boolean> | undefined {
  const lines = content.replace(/^\uFEFF/u, "").replace(/\r\n?/gu, "\n").split("\n");
  if (!/^---\s*$/u.test(lines[0] ?? "")) {
    return undefined;
  }
  return readFrontmatterValues(lines);
}

/** Parses the required YAML frontmatter fields without evaluating arbitrary YAML. */
export function parseSkillFrontmatter(content: string): { name: string; description: string } | undefined {
  const values = parseFrontmatterValues(content);
  if (!values) {
    return undefined;
  }
  const nameValue = values.get("name");
  const descriptionValue = values.get("description");
  const name = typeof nameValue === "string" ? nameValue.trim() : undefined;
  const description = typeof descriptionValue === "string" ? descriptionValue.trim() : undefined;
  if (!name || !description) {
    return undefined;
  }
  return { name, description };
}

/**
 * Rewrites only the top-level `name:` frontmatter value as a string scalar and
 * leaves every byte outside that value untouched. Returns undefined when the
 * document is not UTF-8 or has no single-line `name:` value to rewrite.
 */
export function rewriteSkillFrontmatterName(content: Uint8Array, name: string): Uint8Array | undefined {
  const text = decodeUtf8(content);
  if (text === undefined) {
    return undefined;
  }
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  // Even indexes are lines, odd indexes are their separators, so byte offsets
  // accumulate over both and the original bytes outside the value survive.
  const parts = text.slice(bom.length).split(/(\r\n|\r|\n)/u);
  if (!/^---\s*$/u.test(parts[0] ?? "")) {
    return undefined;
  }
  let lineStart = Buffer.byteLength(`${bom}${parts[0] ?? ""}${parts[1] ?? ""}`, "utf8");
  let valueStart: number | undefined;
  let valueEnd = 0;
  for (let index = 2; index < parts.length; index += 2) {
    const line = parts[index] ?? "";
    if (FRONTMATTER_DELIMITER.test(line)) {
      break;
    }
    const prefix = FRONTMATTER_ENTRY_PREFIX.exec(line);
    if (prefix?.groups?.key === "name") {
      if (valueStart !== undefined) {
        // A second top-level name entry makes the value ambiguous; refuse rather than guess.
        return undefined;
      }
      const rest = line.slice(prefix[0].length);
      const end = singleLineScalarEnd(rest);
      if (end === undefined) {
        return undefined;
      }
      valueStart = lineStart + Buffer.byteLength(prefix[0], "utf8");
      valueEnd = valueStart + Buffer.byteLength(rest.slice(0, end), "utf8");
    }
    lineStart += Buffer.byteLength(`${line}${parts[index + 1] ?? ""}`, "utf8");
  }
  if (valueStart === undefined) {
    return undefined;
  }
  const bytes = Buffer.from(content.buffer, content.byteOffset, content.byteLength);
  const rewritten = Buffer.concat([
    bytes.subarray(0, valueStart),
    Buffer.from(serializeSkillName(name), "utf8"),
    bytes.subarray(valueEnd),
  ]);
  // The frontmatter reader this output feeds must read back the alias, or the result is refused.
  return parseSkillFrontmatter(rewritten.toString("utf8"))?.name === name ? new Uint8Array(rewritten) : undefined;
}

/** Decodes strict UTF-8, or returns undefined so a non-UTF-8 document is refused rather than re-encoded. */
function decodeUtf8(content: Uint8Array): string | undefined {
  try {
    // ignoreBOM keeps a leading byte-order mark in the text so the offsets match the input.
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(content);
  } catch {
    return undefined;
  }
}

/** The end of the scalar in `rest`, excluding trailing spaces and a comment; undefined for a block or missing value. */
function singleLineScalarEnd(rest: string): number | undefined {
  const start = rest.length - rest.trimStart().length;
  const value = rest.slice(start);
  if (value.startsWith("\"") || value.startsWith("'")) {
    const end = quotedScalarEnd(value);
    if (end === undefined) {
      return undefined;
    }
    const suffix = value.slice(end);
    return suffix.trim() === "" || /^[ \t]+#/u.test(suffix) ? start + end : undefined;
  }
  const bare = value.replace(/[ \t]+#.*$/u, "").replace(/[ \t]+$/u, "");
  if (bare === "" || FRONTMATTER_BLOCK_SCALAR.test(bare)) {
    return undefined;
  }
  return start + bare.length;
}

/** Returns the index just after a closed quoted scalar, or undefined when the quote is unclosed. */
function quotedScalarEnd(rest: string): number | undefined {
  const quote = rest[0];
  let index = 1;
  while (index < rest.length) {
    if (quote === "\"" && rest[index] === "\\") {
      index += 2;
      continue;
    }
    if (rest[index] === quote) {
      if (quote === "'" && rest[index + 1] === "'") {
        index += 2;
        continue;
      }
      return index + 1;
    }
    index += 1;
  }
  return undefined;
}

/** Reserved words and a leading digit make a bare scalar a non-string for YAML consumers. */
const PLAIN_SCALAR_NAME = /^(?!true$|false$|null$|yes$|no$|on$|off$|y$|n$)[a-z][a-z0-9-]*$/u;

function serializeSkillName(name: string): string {
  return PLAIN_SCALAR_NAME.test(name) ? name : JSON.stringify(name);
}

async function readSelectedSkillDirectory(
  root: string,
  selectedPath: string,
  readBinaryFile: (filePath: string) => Promise<Uint8Array>,
): Promise<readonly SkillTreeFile[]> {
  const rootKind = await safePathKind(root);
  if (rootKind !== "directory") {
    throw new Error(`Built-in Source root is not a directory: ${root}`);
  }
  await assertNoSymlinkPath(root, "Selected Skill path");

  const selectedDirectory = path.join(root, ...selectedPath.split("/"));
  if ((await safePathKind(selectedDirectory)) !== "directory") {
    throw new Error(`Selected Skill directory is not available: ${selectedPath}`);
  }
  await assertNoSymlinkPath(selectedDirectory, "Selected Skill path");

  const files: SkillTreeFile[] = [];
  let totalBytes = 0;
  let hasSkillManifest = false;
  await walkSelectedSkillDirectory(
    root,
    selectedDirectory,
    selectedPath,
    files,
    readBinaryFile,
    (byteLength, relativePath) => {
      if (byteLength > SKILL_TREE_LIMITS.maxFileBytes) {
        throw new Error(oversizedFileMessage("Selected Skill file", relativePath, byteLength, SKILL_TREE_LIMITS.maxFileBytes));
      }
    },
    (byteLength) => {
      totalBytes += byteLength;
      if (totalBytes > SKILL_TREE_LIMITS.maxTotalBytes) {
        throw new Error("Selected Skill tree exceeds the safe total size limit");
      }
    },
    () => {
      if (files.length >= SKILL_TREE_LIMITS.maxFiles) {
        throw new Error("Selected Skill tree contains too many files");
      }
    },
    (relativePath) => {
      if (relativePath === `${selectedPath}/SKILL.md`) {
        hasSkillManifest = true;
      }
    },
  );

  if (!hasSkillManifest) {
    throw new Error(`Selected Skill directory does not contain ${selectedPath}/SKILL.md`);
  }
  files.sort((left, right) => left.path.localeCompare(right.path));
  return Object.freeze(files);
}

async function walkSelectedSkillDirectory(
  root: string,
  absoluteDirectory: string,
  relativeDirectory: string,
  files: SkillTreeFile[],
  readBinaryFile: (filePath: string) => Promise<Uint8Array>,
  assertFileSize: (byteLength: number, relativePath: string) => void,
  assertTotalBytes: (byteLength: number) => void,
  assertFileCount: () => void,
  observeFile: (relativePath: string) => void,
): Promise<void> {
  await assertNoSymlinkPath(absoluteDirectory, "Selected Skill path");
  const entries = await readdir(absoluteDirectory, { withFileTypes: true });
  entries.sort((left, right) => left.name.localeCompare(right.name));
  for (const entry of entries) {
    const relativePath = `${relativeDirectory}/${entry.name}`;
    try {
      validateSkillDirectoryPath(relativePath);
    } catch {
      throw new Error(`Selected Skill tree contains an unsafe path: ${relativePath}`);
    }
    const absolutePath = path.join(root, ...relativePath.split("/"));
    if (entry.isSymbolicLink()) {
      throw new Error(`Selected Skill tree contains a symbolic link: ${relativePath}`);
    }
    if (entry.isDirectory()) {
      if ((await safePathKind(absolutePath)) !== "directory") {
        throw new Error(`Selected Skill tree entry changed while reading: ${relativePath}`);
      }
      await walkSelectedSkillDirectory(
        root,
        absolutePath,
        relativePath,
        files,
        readBinaryFile,
        assertFileSize,
        assertTotalBytes,
        assertFileCount,
        observeFile,
      );
      continue;
    }
    if (!entry.isFile()) {
      throw new Error(`Selected Skill tree contains an unsupported file: ${relativePath}`);
    }

    assertFileCount();
    await assertNoSymlinkPath(absolutePath, "Selected Skill path");
    const information = await lstat(absolutePath);
    if (!information.isFile()) {
      throw new Error(`Selected Skill tree entry changed while reading: ${relativePath}`);
    }
    assertFileSize(information.size, relativePath);
    const content = await readBinaryFile(absolutePath);
    const byteLength = content.byteLength;
    assertFileSize(byteLength, relativePath);
    assertTotalBytes(byteLength);
    observeFile(relativePath);
    files.push({ path: relativePath, content, executable: (information.mode & 0o111) !== 0 });
  }
}

async function readDirectorySnapshot(
  root: string,
  readTextFile: (filePath: string) => Promise<string>,
): Promise<readonly SourceContentFile[]> {
  const rootKind = await safePathKind(root);
  if (rootKind === "missing") {
    return Object.freeze([]);
  }
  if (rootKind !== "directory") {
    throw new Error(`Built-in Source root is not a directory: ${root}`);
  }

  const paths: string[] = [];
  await walkDirectory(root, "", paths);
  const pluginRoots = claudePluginRoots(paths);
  const files: SourceContentFile[] = [];
  for (const relativePath of paths) {
    const absolutePath = path.join(root, relativePath);
    if (!(isSourceSnapshotFile(relativePath) || isPluginSnapshotFile(relativePath, pluginRoots))
      || (await safePathKind(absolutePath)) !== "file") continue;
    files.push({ path: relativePath, content: await readTextFile(absolutePath) });
  }
  return Object.freeze(files);
}

/** `readFileBytes` over a directory, with the outcomes of a Git Source. */
async function readDirectoryFileBytes(
  root: string,
  relativePath: string,
  readBinaryFile: (filePath: string) => Promise<Uint8Array>,
): Promise<Uint8Array | undefined> {
  const segments = validateSkillDirectoryPath(relativePath).split("/");
  let current = root;
  for (const [index, segment] of segments.entries()) {
    current = path.join(current, segment);
    const information = await lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (information === undefined) return undefined;
    if (index < segments.length - 1) {
      if (information.isSymbolicLink()) throw new Error(`${JSON.stringify(segments.slice(0, index + 1).join("/"))} is a symbolic link`);
      if (!information.isDirectory()) return undefined;
    } else if (!information.isFile()) {
      throw new Error("it is not a regular file");
    } else if (information.size > SKILL_TREE_LIMITS.maxFileBytes) {
      throw new Error(oversizedFileMessage("Source file", relativePath, information.size, SKILL_TREE_LIMITS.maxFileBytes));
    }
  }
  return readBinaryFile(current);
}

async function walkDirectory(
  root: string,
  relativeDirectory: string,
  paths: string[],
): Promise<void> {
  const absoluteDirectory = relativeDirectory ? path.join(root, relativeDirectory) : root;
  const entries = await readdir(absoluteDirectory, { withFileTypes: true });
  entries.sort((left, right) => left.name.localeCompare(right.name));
  for (const entry of entries) {
    const relativePath = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) {
      continue;
    }
    if (entry.isDirectory()) {
      if (excludedLifecycleSegments.has(entry.name)) {
        continue;
      }
      await walkDirectory(root, relativePath, paths);
      continue;
    }
    if (entry.isFile()) paths.push(relativePath);
  }
}

async function safePathKind(candidate: string): Promise<"directory" | "file" | "missing" | "symlink"> {
  try {
    const information = await lstat(candidate);
    if (information.isSymbolicLink()) {
      return "symlink";
    }
    if (information.isDirectory()) {
      return "directory";
    }
    return "file";
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") {
      return "missing";
    }
    throw error;
  }
}

export function normalizeSourcePath(candidate: string): string | undefined {
  if (typeof candidate !== "string" || candidate.length === 0 || candidate.includes("\\")) {
    return undefined;
  }
  const normalized = path.posix.normalize(candidate);
  if (normalized === "." || normalized.startsWith("../") || normalized.startsWith("/")) {
    return undefined;
  }
  return normalized;
}

const MAX_NESTED_MAPPING_DEPTH = 32;

function consumeNestedMapping(lines: readonly string[], start: number, depth = 0): number | undefined {
  if (depth > MAX_NESTED_MAPPING_DEPTH) {
    return undefined;
  }

  let index = start;
  let indentation: number | undefined;
  let hasEntry = false;

  while (index < lines.length) {
    const line = lines[index];
    if (line.trim() === "" || /^\s*#/u.test(line)) {
      index += 1;
      continue;
    }
    if (FRONTMATTER_DELIMITER.test(line) || !/^\s/u.test(line)) {
      break;
    }
    if (/^\t/u.test(line)) {
      return undefined;
    }

    const lineIndentation = line.match(/^ */u)?.[0].length ?? 0;
    indentation ??= lineIndentation;
    if (lineIndentation !== indentation) {
      return undefined;
    }

    const next = consumeNestedEntry(lines, index, indentation, depth);
    if (next === undefined) {
      return undefined;
    }
    index = next;
    hasEntry = true;
  }

  return hasEntry ? index : undefined;
}

/** Consumes one nested mapping entry (scalar, block scalar or child mapping); undefined when malformed. */
function consumeNestedEntry(lines: readonly string[], index: number, indentation: number, depth: number): number | undefined {
  const match = /^ +(?<key>[A-Za-z][A-Za-z0-9_-]*)\s*:\s*(?<value>.*)$/u.exec(lines[index]);
  if (!match) {
    return undefined;
  }
  const rawValue = match.groups?.value ?? "";
  if (rawValue === "") {
    return consumeNestedMapping(lines, index + 1, depth + 1);
  }
  if (/^[|>][+-]?\d*\s*$/u.test(rawValue)) {
    return consumeNestedBlockScalar(lines, index + 1, indentation);
  }
  return parseScalar(rawValue) === undefined ? undefined : index + 1;
}

function consumeNestedBlockScalar(lines: readonly string[], start: number, indentation: number): number | undefined {
  let index = start;
  while (index < lines.length) {
    const blockLine = lines[index];
    if (blockLine.trim() !== "" && (!/^\s/u.test(blockLine) || (blockLine.match(/^ */u)?.[0].length ?? 0) <= indentation)) {
      break;
    }
    if (/^\t/u.test(blockLine)) {
      return undefined;
    }
    index += 1;
  }
  return index;
}

function parseScalar(rawValue: string): string | boolean | undefined {
  const value = rawValue.trim();
  if (value.startsWith("\"") || value.startsWith("'")) {
    const end = quotedScalarEnd(value);
    if (end === undefined) {
      return undefined;
    }
    const suffix = value.slice(end);
    if (suffix !== "" && !/^[ \t]+#/u.test(suffix)) {
      return undefined;
    }
    const literal = value.slice(0, end);
    if (value.startsWith("\"")) {
      try {
        const parsed: unknown = JSON.parse(literal);
        return typeof parsed === "string" ? parsed : undefined;
      } catch {
        return undefined;
      }
    }
    return literal.slice(1, -1).replace(/''/gu, "'");
  }
  const plain = value.replace(/\s+#.*$/u, "").trim();
  if (!plain || /^(?:null|~|\[|\{|\]|\})$/iu.test(plain)) {
    return undefined;
  }
  if (/^(?:true|false)$/iu.test(plain)) {
    return plain.toLowerCase() === "true";
  }
  return plain;
}

function normalizeBlockScalar(lines: readonly string[], folded: boolean): string {
  const nonEmpty = lines.filter((line) => line.trim() !== "");
  const indentation = nonEmpty.length === 0
    ? 0
    : Math.min(...nonEmpty.map((line) => line.match(/^[ \t]*/u)?.[0].length ?? 0));
  const normalized = lines.map((line) => line.slice(indentation));
  if (!folded) {
    return normalized.join("\n").trim();
  }
  return normalized.join("\n").replace(/\n(?=\S)/gu, " ").trim();
}

