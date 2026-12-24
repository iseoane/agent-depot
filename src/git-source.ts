import { createHash, randomUUID } from "node:crypto";
import { link, lstat, mkdir, readdir, readFile, rename, rm, rmdir, unlink, writeFile } from "node:fs/promises";
import { homedir, hostname } from "node:os";
import path from "node:path";
import { isLockContention } from "./atomic-file.js";
import { assertContainedBelow, assertNoSymlinkPath } from "./path-safety.js";
import { runProcess, type ProcessRunResult } from "./process-runner.js";
import { decodeBatchBlobs, decodeBatchCheck, decodeSnapshotBatch, MAX_SOURCE_FILE_BYTES, assertListedBlobSizes, reuseSourceSnapshot, SOURCE_SNAPSHOT_LIMITS } from "./source-snapshot.js";

export interface GitSource {
  readonly id: string;
  readonly kind: "git";
  readonly url: string;
  /** Optional immutable project selection ref (for example refs/tags/v1.2.3). */
  readonly ref?: string;
}

/** How a refresh runs; a background refresh cannot prompt for credentials and is time-limited. */
export interface GitSourceRefreshOptions {
  readonly background?: boolean;
  /** Git cannot prompt in the terminal; unlike `background`, there is no time limit. */
  readonly noPrompt?: boolean;
}

export interface GitSourceAccess {
  refresh(source: GitSource, options?: GitSourceRefreshOptions): Promise<void>;
}

export interface GitCommandRunnerOptions {
  readonly cwd?: string;
  /** Variables added to the inherited environment. */
  readonly env?: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
}

/** Runs one executable with an argument vector and never invokes a shell. */
export interface GitCommandRunner {
  run(command: string, args: readonly string[], options?: GitCommandRunnerOptions): Promise<void>;
}

export interface GitSnapshotCommandRunnerOptions {
  readonly maxOutputBytes?: number;
  readonly stdin?: Uint8Array;
  /** Variables added to the inherited environment. */
  readonly env?: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
}

export interface GitSnapshotCommandRunner {
  run(command: string, args: readonly string[], options?: GitSnapshotCommandRunnerOptions): Promise<string>;
  runBinary(command: string, args: readonly string[], options?: GitSnapshotCommandRunnerOptions): Promise<Uint8Array>;
}

export interface GitSourceSnapshotFile {
  readonly path: string;
  readonly content: string;
  /** A plugin file that the copy lacks and that could not be downloaded; `content` is empty. */
  readonly unavailable?: true;
}

export interface GitSourceSkillTreeFile {
  readonly path: string;
  readonly content: Uint8Array;
  readonly executable: boolean;
}

/** The immutable commit selected by a Git Source ref or its current HEAD. */
export type GitSourceResolvedVersion = string;

export interface GitSourceSkillTreeSnapshot {
  readonly resolvedVersion: GitSourceResolvedVersion;
  readonly files: readonly GitSourceSkillTreeFile[];
}

export const SKILL_TREE_LIMITS = Object.freeze({
  maxFiles: 1024,
  maxFileBytes: MAX_SOURCE_FILE_BYTES,
  maxTotalBytes: 32 * 1024 * 1024,
  maxPathBytes: 4096,
  maxDepth: 32,
  maxListingBytes: 16 * 1024 * 1024,
});

const EXCLUDED_LIFECYCLE_SEGMENTS = new Set([
  "in-progress",
  "beta",
  "deprecated",
  "retired",
]);

const AGENT_DEFINITION_FILES: readonly { readonly directory: string; readonly extension: string }[] = [
  { directory: ".claude/agents/", extension: ".md" },
  { directory: ".codex/agents/", extension: ".toml" },
  { directory: ".opencode/agents/", extension: ".md" },
];

/** An Agent definition file below a Host-native agents directory at the Source root. */
function isAgentDefinitionFile(relativePath: string, scopeDirectory: string | undefined): boolean {
  const rootRelative = scopeDirectory === undefined || scopeDirectory === ""
    ? relativePath
    : relativePath.startsWith(`${scopeDirectory}/`) ? relativePath.slice(scopeDirectory.length + 1) : undefined;
  return rootRelative !== undefined
    && rootRelative.split("/").length <= SKILL_TREE_LIMITS.maxDepth
    && AGENT_DEFINITION_FILES.some(({ directory, extension }) => rootRelative.startsWith(directory) && rootRelative.endsWith(extension));
}

/**
 * One file a Source snapshot carries: a Skill manifest, the root `.mcp.json` (or the
 * scope directory's) the MCP discovery reads, a bundle manifest the Package
 * discovery pass reads, or an Agent definition. The Pi root `package.json` and the
 * two Claude `.claude-plugin` manifests sit beside the Skill files in the same
 * immutable Source view, so one read feeds every pass.
 */
export function isSourceSnapshotFile(relativePath: string, scopeDirectory?: string): boolean {
  const mcpFile = scopeDirectory === undefined || scopeDirectory === "" ? ".mcp.json" : `${scopeDirectory}/.mcp.json`;
  if (path.posix.basename(relativePath) === "SKILL.md" || relativePath === mcpFile) {
    return true;
  }
  if (isAgentDefinitionFile(relativePath, scopeDirectory)) {
    return true;
  }
  const segments = relativePath.split("/");
  if (segments.at(-2) === ".claude-plugin") {
    const name = segments.at(-1);
    return name === "plugin.json" || name === "marketplace.json";
  }
  const root = scopeDirectory === undefined || scopeDirectory === "" ? "package.json" : `${scopeDirectory}/package.json`;
  return relativePath === root;
}

/** The plugin root of a `.claude-plugin/plugin.json` path ("" for the Source root); undefined for any other path. */
export function pluginRootForPath(filePath: string): string | undefined {
  const marker = ".claude-plugin/plugin.json";
  if (filePath === marker) return "";
  return filePath.endsWith(`/${marker}`) ? filePath.slice(0, -marker.length - 1) : undefined;
}

/** The directories of a listing that hold a Claude plugin manifest. */
export function claudePluginRoots(paths: readonly string[]): readonly string[] {
  return paths.map(pluginRootForPath).filter((root) => root !== undefined);
}

/** A file a snapshot carries because of the plugin it sits in: an agent, `.mcp.json` or `hooks/hooks.json`. */
export function isPluginSnapshotFile(relativePath: string, pluginRoots: readonly string[]): boolean {
  return pluginRoots.some((root) => {
    const prefix = root === "" ? "" : `${root}/`;
    if (!relativePath.startsWith(prefix)) return false;
    const inPlugin = relativePath.slice(prefix.length);
    return (inPlugin.startsWith("agents/") && inPlugin.endsWith(".md")) || inPlugin === ".mcp.json" || inPlugin === "hooks/hooks.json";
  });
}

export class GitSourceAccessError extends Error {
  constructor(source: GitSource, reason: string) {
    super(`Unable to refresh Git Source ${JSON.stringify(source.id)} from ${JSON.stringify(source.url)}: ${reason}`);
    this.name = "GitSourceAccessError";
  }
}

/**
 * Whether one commit precedes another: true, false (it is not in that commit's history),
 * or the reason the history that would tell is not available.
 */
export type CommitAncestry = boolean | { readonly unavailable: string };

/** The cache lacks what an operation needs and it could not be downloaded. */
export class GitSourceDownloadError extends Error {
  constructor(source: GitSource, reason: string, what = "files", options?: ErrorOptions) {
    super(`Unable to download ${what} of Git Source ${JSON.stringify(source.id)} from ${JSON.stringify(source.url)}: ${reason}`, options);
    this.name = "GitSourceDownloadError";
  }
}

/** A listing beyond what discovery accepts; a refresh does not fail for it, because discovery reports it. */
class RefusedListingError extends Error {}

function gitFailureDetail(result: ProcessRunResult): string {
  return result.stderr.trim()
    || (result.signal ? `terminated by ${result.signal}` : `exited with code ${result.code ?? "unknown"}`);
}

/** The first Git with `fetch --stdin` and `--no-write-fetch-head`, which every light copy needs. */
const MINIMUM_GIT = { major: 2, minor: 29 } as const;
/** Git's exit code for a usage error, such as an option it does not know. */
const GIT_USAGE_ERROR = 129;
/** How the error of a Git command that ran out of time starts. */
const GIT_TIMED_OUT = "git command timed out";

/** The error of a failed Git command; an option that Git refuses is explained when its version is too old. */
async function gitCommandError(command: string, result: ProcessRunResult): Promise<Error> {
  const failure = `git command failed: ${gitFailureDetail(result)}`;
  if (result.code !== GIT_USAGE_ERROR) return new Error(failure);
  const answer = await runProcess(command, ["--version"], { captureStdout: true, maxOutputBytes: 1024, timeoutMs: 5_000 }).catch(() => undefined);
  const version = /(\d+)\.(\d+)(?:\.\d+)?/u.exec(answer?.stdout.toString("utf8") ?? "");
  if (version === null) return new Error(failure);
  const [major, minor] = [Number(version[1]), Number(version[2])];
  const supported = major > MINIMUM_GIT.major || (major === MINIMUM_GIT.major && minor >= MINIMUM_GIT.minor);
  return new Error(supported ? failure
    : `Git ${version[0]} is too old: Agent Depot needs Git ${MINIMUM_GIT.major}.${MINIMUM_GIT.minor} or later (${failure})`);
}

class NodeGitCommandRunner implements GitCommandRunner {
  async run(command: string, args: readonly string[], options: GitCommandRunnerOptions = {}): Promise<void> {
    const result = await runProcess(command, args, {
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
      ...(options.env === undefined ? {} : { env: options.env }),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    });
    if (result.timedOut) {
      throw new Error(`${GIT_TIMED_OUT} after ${Math.round((options.timeoutMs ?? 0) / 1000)} s`);
    }
    if (result.code !== 0) {
      throw await gitCommandError(command, result);
    }
  }
}

class NodeGitSnapshotCommandRunner implements GitSnapshotCommandRunner {
  async run(command: string, args: readonly string[], options: GitSnapshotCommandRunnerOptions = {}): Promise<string> {
    return Buffer.from(await this.runBinary(command, args, options)).toString("utf8");
  }

  async runBinary(command: string, args: readonly string[], options: GitSnapshotCommandRunnerOptions = {}): Promise<Uint8Array> {
    const result = await runProcess(command, args, {
      captureStdout: true,
      ...(options.stdin === undefined ? {} : { stdin: options.stdin, timeoutMs: 30_000, maxStderrBytes: 64 * 1024 }),
      ...(options.maxOutputBytes === undefined ? {} : { maxOutputBytes: options.maxOutputBytes }),
      ...(options.env === undefined ? {} : { env: options.env }),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    });
    if (result.outputTooLarge) {
      throw new RefusedListingError("git command output exceeds the safe size limit");
    }
    if (result.timedOut) throw new Error(GIT_TIMED_OUT);
    if (result.code !== 0) {
      throw await gitCommandError(command, result);
    }
    return result.stdout;
  }
}

export interface GitSourceAccessOptions {
  readonly cachePath?: string;
  readonly runner?: GitCommandRunner;
  /** Test seam: lets a test interleave another process at the points where lock races can occur. */
  readonly lockHooks?: SourceLockHooks;
  /** Runs the Git commands whose output or input the refresh needs. */
  readonly snapshotRunner?: GitSnapshotCommandRunner;
  /** Test seam: replaces the directory rename, so a test can fail the swap of an old mirror. */
  readonly renameDirectory?: (from: string, to: string) => Promise<void>;
}

export interface SourceLockHooks {
  /** Runs after a recoverer judged a lock orphaned and before it acts on that judgment. */
  readonly afterJudging?: () => Promise<void>;
  /** Runs after this process created the lock directory and before it publishes its owner record. */
  readonly afterLockCreated?: () => Promise<void>;
  /** Runs once this process holds the lock and before it first uses it. */
  readonly afterLockAcquired?: () => Promise<void>;
  /** Runs after a recoverer confirmed the orphan while holding the recovery mutex, before it removes the lock. */
  readonly beforeOrphanRemoval?: () => Promise<void>;
  /** Replaces the directory removal, so a test can fail it or interleave a successor before a retry. */
  readonly removeDirectory?: (directory: string) => Promise<void>;
}

const SOURCE_LOCK_TIMEOUT_MS = 30_000;
const NO_PROMPT_REFRESH_OPTIONS: GitCommandRunnerOptions = Object.freeze({
  env: Object.freeze({ GIT_TERMINAL_PROMPT: "0" }),
});
/** D2 (I0031): nobody is watching a background refresh, so it must neither prompt nor hang. */
const BACKGROUND_REFRESH_OPTIONS: GitCommandRunnerOptions = Object.freeze({
  ...NO_PROMPT_REFRESH_OPTIONS,
  timeoutMs: 60_000,
});
const SOURCE_LOCK_RETRY_MS = 10;
const SILENT_DOWNLOAD_TIMEOUT_MS = 2 * 60_000;
/** Leaves a person time to type credentials, and still ends an attempt nobody answers. */
const PROMPTING_DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
/** A reader outlasts both attempts of the download it waits for. */
const DOWNLOAD_LOCK_TIMEOUT_MS = SILENT_DOWNLOAD_TIMEOUT_MS + PROMPTING_DOWNLOAD_TIMEOUT_MS + 60_000;
/** Reading a Source waits at most this long for the lock, and as long again for the download, of files it can do without. */
const OPTIONAL_DOWNLOAD_TIMEOUT_MS = 10_000;
const OPTIONAL_DOWNLOAD_PAUSE_MS = 5 * 60_000;
const SOURCE_LOCK_OWNER_FILE = "owner.json";
/** A deletion reports a held copy instead of waiting for its holder. */
const COPY_DELETION_LOCK_TIMEOUT_MS = 1_000;
/** A copy is the directory named by the hexadecimal digits of its Source id. */
const SOURCE_COPY_NAME = /^[0-9a-f]{24}$/u;
const MAX_COPY_CONFIG_BYTES = 64 * 1024;
/** Present in a light copy; a cache without it is a full mirror made by an earlier version. */
const LIGHT_COPY_MARKER = "agent-depot-light";
/** The commits of a Source without trees or contents, kept apart because a light copy cannot hold them. */
const HISTORY_DIRECTORY = "agent-depot-history";
const RETIRED_SUFFIX = ".old.tmp";
/** Where a light copy keeps one commit per selection. */
const SELECTION_REFS = "refs/agent-depot";
/** A selection's ref while its commit is not yet complete. */
const INCOMING_REFS = "refs/agent-depot-incoming";
/** Every ref of a server that cannot send the selected commit alone. */
const ALL_REFS = "refs/agent-depot-all";
const SOURCE_LOCK_OWNER_MAX_BYTES = 4096;
const SOURCE_RECOVERY_MUTEX_ID_FILE = "id";
const LOCK_REMOVAL_ATTEMPTS = 5;
const LOCK_REMOVAL_RETRY_MS = 50;
/** A recovery takes milliseconds, so a mutex this old was left by a process that died mid-recovery. */
const SOURCE_RECOVERY_MUTEX_MAX_AGE_MS = 60_000;
/** Covers locks from versions without an owner record and an acquisition interrupted before writing it. */
const SOURCE_LOCK_OWNERLESS_MAX_AGE_MS = 10 * 60_000;

const contentDownloads = new Set<Promise<unknown>>();
/** Until when each runner skips the downloads of optional files; an injected runner has its own network. */
const optionalDownloadsPausedUntil = new WeakMap<GitSnapshotCommandRunner, number>();
let credentialPromptsForbidden = false;

/**
 * The options every Git command on a copy runs with. Git would otherwise download a missing object inside
 * any command that touches it, one request each, and over dumb HTTP a fetch then starts one nested fetch
 * per missing object, without end, until memory runs out.
 */
function copyOptions<Options extends { readonly env?: Readonly<Record<string, string>> }>(options?: Options) {
  return {
    ...options,
    env: { ...options?.env, GIT_NO_LAZY_FETCH: "1", ...(credentialPromptsForbidden ? { GIT_TERMINAL_PROMPT: "0" } : {}) },
  };
}

/** Stops every later Git command of this module from asking for credentials, until the returned function runs. */
export function forbidCredentialPrompts(): () => void {
  const before = credentialPromptsForbidden;
  credentialPromptsForbidden = true;
  return () => {
    credentialPromptsForbidden = before;
  };
}

/** True while a read is downloading from a Source. */
export function hasRunningContentDownloads(): boolean {
  return contentDownloads.size > 0;
}

/** Resolves once no read is downloading from a Source, whatever the outcomes. */
export async function contentDownloadsSettled(): Promise<void> {
  while (contentDownloads.size > 0) await Promise.allSettled([...contentDownloads]);
}

function trackDownload<T>(work: Promise<T>): Promise<T> {
  contentDownloads.add(work);
  const forget = () => contentDownloads.delete(work);
  work.then(forget, forget);
  return work;
}

interface SnapshotEntry {
  readonly path: string;
  readonly objectId: string;
  readonly optional: boolean;
}

/** Keeps one light copy per Source: the file listing and manifests of each selected commit. */
export class GitSourceAccessAdapter implements GitSourceAccess {
  readonly cachePath: string;
  private readonly runner: GitCommandRunner;
  private readonly lockHooks: SourceLockHooks;
  private readonly copies: GitSourceSnapshotAccess;
  private readonly renameDirectory: (from: string, to: string) => Promise<void>;

  constructor(options: GitSourceAccessOptions = {}) {
    this.lockHooks = options.lockHooks ?? {};
    this.cachePath = options.cachePath ?? defaultGitSourceCachePath();
    this.runner = options.runner ?? new NodeGitCommandRunner();
    this.copies = new GitSourceSnapshotAccess({
      cachePath: this.cachePath,
      ...(options.snapshotRunner === undefined ? {} : { runner: options.snapshotRunner }),
    });
    this.renameDirectory = options.renameDirectory ?? rename;
  }

  async refresh(source: GitSource, options: GitSourceRefreshOptions = {}): Promise<void> {
    const expectedId = sourceIdForUrl(source.url);
    if (source.kind !== "git" || source.id !== expectedId) {
      throw new GitSourceAccessError(source, "the Source identity does not match its registered URL");
    }

    const destination = cachePathForValidatedSource(this.cachePath, source);
    try {
      await assertNoSymlinkPath(this.cachePath, "cache path");
      await mkdir(this.cachePath, { recursive: true });
      await assertNoSymlinkPath(this.cachePath, "cache path");

      const lock = await acquireSourceLock(`${destination}.lock`, this.lockHooks);
      try {
        await this.lockHooks.afterLockAcquired?.();
        await lock.assertHeld();
        const runOptions = options.background ? BACKGROUND_REFRESH_OPTIONS : options.noPrompt ? NO_PROMPT_REFRESH_OPTIONS : undefined;
        await this.refreshLocked(source, destination, lock, runOptions);
      } finally {
        await lock.release();
      }
    } catch (error) {
      if (error instanceof GitSourceAccessError) {
        throw error;
      }
      const reason = error instanceof Error ? error.message : "the Git command failed";
      throw new GitSourceAccessError(source, reason);
    }
  }

  private async refreshLocked(source: GitSource, destination: string, lock: SourceLock, runOptions?: GitCommandRunnerOptions): Promise<void> {
    if ((await pathType(destination)) === "missing") await this.restoreRetired(destination);
    const existing = await pathType(destination);
    if (existing === "symlink") {
      throw new Error("the Source cache path is a symbolic link");
    }
    if (existing === "file") {
      throw new Error("the Source cache path is not a directory");
    }
    const run: GitRun = (args, options) => this.runner.run("git", args, copyOptions(options));
    if (existing === "directory") {
      await assertNoSymlinkPath(destination, "cache path");
      if (await isLightCopy(destination)) {
        await this.copies.updateSelection(source, destination, run, runOptions);
        return;
      }
    }

    // A new copy, or the replacement of a full mirror, is complete before it takes the cache path.
    const temporaryDestination = `${destination}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await createLightCopy(source, temporaryDestination, run, "sha1");
      try {
        await this.copies.updateSelection(source, temporaryDestination, run, runOptions);
      } catch (error) {
        if (!(error instanceof Error && error.message.includes("mismatched algorithms"))) throw error;
        await rm(temporaryDestination, { recursive: true, force: true });
        await createLightCopy(source, temporaryDestination, run, "sha256");
        await this.copies.updateSelection(source, temporaryDestination, run, runOptions);
      }
      await assertNoSymlinkPath(temporaryDestination, "cache path");
      await lock.assertHeld();
      if (existing === "missing") await this.renameDirectory(temporaryDestination, destination);
      else await this.swap(temporaryDestination, destination);
    } finally {
      await rm(temporaryDestination, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** Puts back an old mirror that a swap interrupted between its two renames left aside. */
  private async restoreRetired(destination: string): Promise<void> {
    const prefix = `${path.basename(destination)}.`;
    const names = await readdir(path.dirname(destination)).catch((): string[] => []);
    const retired = names.find((name) => name.startsWith(prefix) && name.endsWith(RETIRED_SUFFIX));
    if (retired === undefined) return;
    const retiredPath = path.join(path.dirname(destination), retired);
    if ((await pathType(retiredPath)) === "directory") await this.renameDirectory(retiredPath, destination);
  }

  /** Puts `replacement` where the old mirror is; the old one is back if that fails. */
  private async swap(replacement: string, destination: string): Promise<void> {
    const retired = `${destination}.${process.pid}.${randomUUID()}${RETIRED_SUFFIX}`;
    await this.renameDirectory(destination, retired);
    try {
      await this.renameDirectory(replacement, destination);
    } catch (error) {
      await this.renameDirectory(retired, destination);
      throw error;
    }
    await rm(retired, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Runs one Git command that changes a copy. */
type GitRun = (args: readonly string[], options?: GitCommandRunnerOptions) => Promise<void>;

/** The ref, branch, tag or commit of a Source that reads and refreshes use. */
export function gitSourceSelection(source: GitSource): string {
  return source.ref ?? gitSourceLocation(source.url).ref ?? "HEAD";
}

/** A digest, so any valid selection text makes a safe ref name; 128 bits, because Windows limits the path length. */
function selectionRef(namespace: string, selection: string): string {
  return `${namespace}/${createHash("sha256").update(selection, "utf8").digest("hex").slice(0, 32)}`;
}

async function isLightCopy(destination: string): Promise<boolean> {
  return (await pathType(path.join(destination, LIGHT_COPY_MARKER))) === "file";
}

/** An empty bare repository whose fetches from `url` leave out what `filter` names. */
async function createPartialRepository(url: string, destination: string, run: GitRun, objectFormat: "sha1" | "sha256", filter: "blob:none" | "tree:0"): Promise<void> {
  await run(["init", "--bare", "-q", `--object-format=${objectFormat}`, destination]);
  for (const [key, value] of [
    ["remote.origin.url", url],
    ["remote.origin.promisor", "true"],
    ["remote.origin.partialclonefilter", filter],
  ] as const) {
    await run(["--git-dir", destination, "config", key, value]);
  }
}

async function createLightCopy(source: GitSource, destination: string, run: GitRun, objectFormat: "sha1" | "sha256"): Promise<void> {
  const location = gitSourceLocation(source.url);
  await createPartialRepository(location.repositoryUrl, destination, run, objectFormat, "blob:none");
  await run(["--git-dir", destination, "symbolic-ref", "HEAD", selectionRef(SELECTION_REFS, location.ref ?? "HEAD")]);
  await writeFile(path.join(destination, LIGHT_COPY_MARKER), "", { flag: "wx" });
}

const isDumbHttpFailure = (error: unknown): boolean =>
  error instanceof Error && error.message.includes("dumb http transport does not support shallow");

/** True for a failure that fetching all refs with their history can avoid. */
function needsAllRefs(selection: string, error: unknown): boolean {
  if (isDumbHttpFailure(error)) return true;
  const message = error instanceof Error ? error.message : "";
  // Git sends neither an abbreviated commit SHA nor, on some servers, a full one.
  return /^(?:[0-9a-f]{4,40}|[0-9a-f]{64})$/iu.test(selection)
    && /couldn't find remote ref|unadvertised object|not our ref/u.test(message);
}

interface SkillTreeRecord {
  readonly relativePath: string;
  readonly objectId: string;
  readonly executable: boolean;
}

/** Validates one `git ls-tree -z` record of a selected Skill directory. */
function parseSkillTreeRecord(record: string, relativeSkillPath: string): SkillTreeRecord {
  const separator = record.indexOf("\t");
  if (separator < 0) {
    throw new Error("Git Source returned a malformed Skill tree entry");
  }
  const [mode, objectType, objectId] = record.slice(0, separator).split(" ");
  const relativePath = record.slice(separator + 1);
  if (!relativePath.startsWith(`${relativeSkillPath}/`) || !isSafeSourcePath(relativePath)) {
    throw new Error("Git Source returned a Skill tree path outside the selected directory");
  }
  if (objectType !== "blob" || (mode !== "100644" && mode !== "100755")) {
    throw new Error(`Selected Skill tree contains an unsupported Git entry: ${relativePath}`);
  }
  if (!objectId || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(objectId)) {
    throw new Error("Git Source returned an unsafe object reference");
  }
  return { relativePath, objectId, executable: mode === "100755" };
}

const defaultSnapshotRunner = new NodeGitSnapshotCommandRunner();

let promptQueue: Promise<unknown> = Promise.resolve();

/** Runs one at a time across the process, so two repositories never ask for credentials at once. */
function queuePrompting<T>(work: () => Promise<T>): Promise<T> {
  const turn = promptQueue.then(work);
  promptQueue = turn.catch(() => undefined);
  return turn;
}

/** Tries without a prompt first, so only what needs credentials waits for the user. */
async function silentThenPrompting<T>(work: (attempt: GitCommandRunnerOptions) => Promise<T>): Promise<T> {
  try {
    return await work({ ...NO_PROMPT_REFRESH_OPTIONS, timeoutMs: SILENT_DOWNLOAD_TIMEOUT_MS });
  } catch (error) {
    return queuePrompting(() => {
      if (credentialPromptsForbidden) throw error;
      return work({ timeoutMs: PROMPTING_DOWNLOAD_TIMEOUT_MS });
    });
  }
}

export class GitSourceSnapshotAccess {
  private readonly cachePath: string;
  private readonly runner: GitSnapshotCommandRunner;
  private readonly historyDownloads = new Map<string, Promise<void>>();

  constructor(options: { readonly cachePath?: string; readonly runner?: GitSnapshotCommandRunner } = {}) {
    this.cachePath = options.cachePath ?? defaultGitSourceCachePath();
    this.runner = options.runner ?? defaultSnapshotRunner;
  }

  private async requireMirror(source: GitSource): Promise<string> {
    const destination = cachePathForSource(this.cachePath, source);
    if ((await pathType(destination)) !== "directory") {
      throw new Error(`Git Source mirror is not available: ${destination}`);
    }
    await assertNoSymlinkPath(destination, "cache path");
    return destination;
  }

  private read(args: readonly string[], options: GitSnapshotCommandRunnerOptions = {}): Promise<string> {
    return this.runner.run("git", args, copyOptions(options));
  }

  private readBinary(args: readonly string[], options: GitSnapshotCommandRunnerOptions = {}): Promise<Uint8Array> {
    return this.runner.runBinary("git", args, copyOptions(options));
  }

  /** Sizes of the requested blobs that the mirror holds; a missing one has no entry. */
  private async localBlobSizes(destination: string, objectIds: readonly string[], gitOptions: readonly string[] = [], attempt?: GitCommandRunnerOptions): Promise<ReadonlyMap<string, number>> {
    const output = await this.readBinary([...gitOptions, "--no-replace-objects", "--git-dir", destination, "cat-file", "--batch-check"], {
      stdin: Buffer.from(objectIds.map((objectId) => `${objectId}\n`).join("")),
      maxOutputBytes: objectIds.length * 130,
      ...attempt,
    });
    return decodeBatchCheck(output, objectIds);
  }

  /** Adds each entry's size, after downloading in one batch the contents the mirror lacks. */
  private async withBlobSizes<Entry extends { readonly objectId: string }>(
    source: GitSource,
    destination: string,
    entries: readonly Entry[],
  ): Promise<readonly (Entry & { readonly size: number })[]> {
    if (entries.length === 0) return [];
    const objectIds = [...new Set(entries.map((entry) => entry.objectId))];
    let sizes = await this.localBlobSizes(destination, objectIds);
    if (sizes.size < objectIds.length) sizes = await this.downloadBlobs(source, destination, objectIds);
    return entries.map((entry) => ({ ...entry, size: sizes.get(entry.objectId)! }));
  }

  private downloadBlobs(source: GitSource, destination: string, objectIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    return this.downloadLocked(source, destination, () => this.ensureBlobs(destination, objectIds));
  }

  /** Runs one download under the Source lock and names the Source in its failure. */
  private downloadLocked<T>(source: GitSource, destination: string, work: () => Promise<T>, what?: string, lockTimeoutMs = DOWNLOAD_LOCK_TIMEOUT_MS): Promise<T> {
    return trackDownload((async () => {
      try {
        const lock = await acquireSourceLock(`${destination}.lock`, {}, lockTimeoutMs);
        try {
          await lock.assertHeld();
          return await work();
        } finally {
          await lock.release();
        }
      } catch (error) {
        throw new GitSourceDownloadError(source, error instanceof Error ? error.message : "the Git command failed", what, { cause: error });
      }
    })());
  }

  /**
   * Downloads in one batch the contents the copy lacks; the caller holds the Source lock.
   * Without `attempt` a download that fails silently is tried again with a prompt.
   */
  private async ensureBlobs(destination: string, objectIds: readonly string[], attempt?: GitCommandRunnerOptions): Promise<ReadonlyMap<string, number>> {
    // Another reader may have downloaded them while this one waited for the lock.
    const held = await this.localBlobSizes(destination, objectIds, [], attempt);
    const missing = objectIds.filter((objectId) => !held.has(objectId));
    if (missing.length === 0) return held;
    await this.fetchBlobs(destination, missing, attempt);
    const sizes = await this.localBlobSizes(destination, objectIds, [], attempt);
    if (sizes.size < objectIds.length) throw new Error("the files are still missing after the download");
    return sizes;
  }

  private async fetchBlobs(destination: string, objectIds: readonly string[], attempt?: GitCommandRunnerOptions): Promise<void> {
    // Without the noop negotiation GitHub rejects the request: "did not send all necessary objects".
    const args = [
      "--git-dir", destination, "-c", "fetch.negotiationAlgorithm=noop", "fetch", "-q", "--no-tags",
      "--no-write-fetch-head", "--recurse-submodules=no", "--filter=blob:none", "--stdin", "origin",
    ];
    const stdin = Buffer.from(objectIds.map((objectId) => `${objectId}\n`).join(""));
    const fetch = async (options: GitCommandRunnerOptions) => {
      await this.runner.runBinary("git", args, copyOptions({ stdin, timeoutMs: SILENT_DOWNLOAD_TIMEOUT_MS, ...options }));
    };
    await (attempt === undefined ? silentThenPrompting(fetch) : fetch(attempt));
  }

  /**
   * Brings the selection of `source` in a light copy up to date; the caller holds the Source lock.
   * The selection's ref moves only once the commit's manifests are held, so a failure keeps the previous one.
   */
  async updateSelection(source: GitSource, destination: string, run: GitRun, attempt?: GitCommandRunnerOptions): Promise<void> {
    const selection = validateGitRef(gitSourceSelection(source));
    const incoming = selectionRef(INCOMING_REFS, selection);
    const fetch = (args: readonly string[]) => run([
      "--git-dir", destination, "fetch", "-q", "--no-tags", "--no-write-fetch-head", "--recurse-submodules=no", ...args,
    ], { ...attempt, env: { ...attempt?.env, LC_ALL: "C" } });
    // The Source lock is held, so this file can only come from a Git that was killed; it would fail every fetch.
    await rm(path.join(destination, "shallow.lock"), { force: true });
    try {
      let commit: string;
      try {
        await fetch(["--filter=blob:none", "--depth=1", "origin", `+${selection}:${incoming}`]);
        commit = await this.revParseCommit(source, destination, incoming);
      } catch (error) {
        if (!needsAllRefs(selection, error)) throw error;
        // Commits already held without their history would otherwise hide it.
        const shallow = (await pathType(path.join(destination, "shallow"))) === "file";
        const dumb = isDumbHttpFailure(error);
        if (dumb) {
          // Such a server cannot filter, so the copy will hold everything. Without a promisor remote no Git
          // version looks for missing objects while it fetches; old versions ignore GIT_NO_LAZY_FETCH.
          for (const key of ["promisor", "partialclonefilter"]) {
            await run(["--git-dir", destination, "config", "--unset-all", `remote.origin.${key}`]).catch(() => undefined);
          }
        }
        await fetch([...(dumb ? [] : ["--filter=blob:none"]), ...(shallow ? ["--unshallow"] : []), "--prune", "origin", `+HEAD:${ALL_REFS}/HEAD`, `+refs/*:${ALL_REFS}/*`]);
        commit = await this.resolveAmongAllRefs(source, destination, selection);
      }
      const listed = await this.listSnapshotEntries(destination, commit, gitSourceLocation(source.url).directory).catch((error: unknown) => {
        // A Skill of such a Source can still be read by its path.
        if (error instanceof RefusedListingError) return [];
        throw error;
      });
      if (listed.length > 0) await this.ensureBlobs(destination, [...new Set(listed.map((entry) => entry.objectId))], attempt);
      await run(["--git-dir", destination, "update-ref", selectionRef(SELECTION_REFS, selection), commit]);
    } finally {
      await run(["--git-dir", destination, "update-ref", "-d", incoming]).catch(() => undefined);
    }
  }

  /** Git's own order for a short name, over the refs fetched from the server. */
  private async resolveAmongAllRefs(source: GitSource, destination: string, selection: string): Promise<string> {
    const name = selection.replace(/^refs\//u, "");
    const candidates = selection === "HEAD" || selection !== name
      ? [`${ALL_REFS}/${name}`]
      : ["", "tags/", "heads/", "remotes/"].map((kind) => `${ALL_REFS}/${kind}${name}`);
    if (/^[0-9a-f]{4,64}$/iu.test(selection)) candidates.push(selection);
    for (const candidate of candidates) {
      const commit = await this.revParseCommit(source, destination, candidate).catch(() => undefined);
      if (commit !== undefined) return commit;
    }
    throw new Error(`the server has no ref or commit named ${JSON.stringify(selection)}`);
  }

  /** Runs the Git commands that change a repository through the runner of the reads. */
  private readonly change: GitRun = async (args, options) => {
    await this.runner.runBinary("git", args, copyOptions(options));
  };

  private async downloadSelection(source: GitSource, destination: string, selection: string): Promise<void> {
    await this.downloadLocked(source, destination, async () => {
      // Another reader may have downloaded it while this one waited for the lock.
      const held = await this.revParseCommit(source, destination, selectionRef(SELECTION_REFS, selection)).catch(() => undefined);
      if (held !== undefined) return;
      await silentThenPrompting((attempt) => this.updateSelection(source, destination, this.change, attempt));
    });
  }

  async readSkillTree(source: GitSource, skillPath: string): Promise<readonly GitSourceSkillTreeFile[]> {
    return (await this.readSkillTreeSnapshot(source, skillPath)).files;
  }

  private async requireSkillDirectory(source: GitSource, skillPath: string): Promise<{ readonly relativeSkillPath: string; readonly destination: string }> {
    const relativeSkillPath = validateSkillDirectoryPath(skillPath);
    const directory = gitSourceLocation(source.url).directory;
    if (directory !== undefined && !relativeSkillPath.startsWith(`${directory}/`) && relativeSkillPath !== directory) {
      throw new Error("Selected Skill path is outside the Git Source directory");
    }
    return { relativeSkillPath, destination: await this.requireMirror(source) };
  }

  /** The validated entries of a Skill directory, from the listing alone. */
  private async listSkillTree(destination: string, commit: string, relativeSkillPath: string): Promise<readonly SkillTreeRecord[]> {
    const tree = await this.read([
      "--git-dir",
      destination,
      "ls-tree",
      "-r",
      "-z",
      commit,
      "--",
      relativeSkillPath,
    ], { maxOutputBytes: SKILL_TREE_LIMITS.maxListingBytes });
    if (Buffer.byteLength(tree, "utf8") > SKILL_TREE_LIMITS.maxListingBytes) {
      throw new Error("Selected Skill tree listing exceeds the safe size limit");
    }

    const entries: SkillTreeRecord[] = [];
    for (const record of tree.split("\0")) {
      if (!record) {
        continue;
      }
      if (entries.length >= SKILL_TREE_LIMITS.maxFiles) {
        throw new Error("Selected Skill tree contains too many files");
      }
      entries.push(parseSkillTreeRecord(record, relativeSkillPath));
    }
    return entries;
  }

  /** Identifies a Skill directory's files by path and object id, without reading their contents. The mode is left out, as in `skillTreeBaseline`. */
  async readSkillTreeIdentity(source: GitSource, skillPath: string): Promise<string> {
    const { relativeSkillPath, destination } = await this.requireSkillDirectory(source, skillPath);
    const entries = await this.listSkillTree(destination, await this.readResolvedCommit(source), relativeSkillPath);
    return JSON.stringify(entries.map((entry) => [entry.relativePath.slice(relativeSkillPath.length + 1), entry.objectId]));
  }

  /**
   * Downloads in one batch the contents of several Skill directories. The result names each path whose
   * contents are still missing and why; a path that cannot be listed is left for its own read to report.
   */
  async ensureSkillContents(source: GitSource, skillPaths: readonly string[]): Promise<ReadonlyMap<string, Error>> {
    const trees = new Map<string, readonly SkillTreeRecord[]>();
    let destination: string;
    let commit: string;
    try {
      destination = await this.requireMirror(source);
      commit = await this.readResolvedCommit(source);
    } catch (error) {
      return new Map(skillPaths.map((skillPath) => [skillPath, asError(error)]));
    }
    for (const skillPath of skillPaths) {
      try {
        const { relativeSkillPath } = await this.requireSkillDirectory(source, skillPath);
        trees.set(skillPath, await this.listSkillTree(destination, commit, relativeSkillPath));
      } catch {
        // The read of this Skill meets the same problem and names it.
      }
    }
    try {
      await this.withBlobSizes(source, destination, [...trees.values()].flat());
      return new Map();
    } catch (error) {
      const objectIds = [...new Set([...trees.values()].flat().map((entry) => entry.objectId))];
      const held = await this.localBlobSizes(destination, objectIds).catch(() => new Map<string, number>());
      return new Map([...trees]
        .filter(([, entries]) => entries.some((entry) => !held.has(entry.objectId)))
        .map(([skillPath]) => [skillPath, asError(error)]));
    }
  }

  /** Reads Skill bytes and the commit they came from as one immutable snapshot. */
  async readSkillTreeSnapshot(source: GitSource, skillPath: string): Promise<GitSourceSkillTreeSnapshot> {
    const { relativeSkillPath, destination } = await this.requireSkillDirectory(source, skillPath);

    const commit = await this.readResolvedCommit(source);
    const entries = await this.withBlobSizes(source, destination, await this.listSkillTree(destination, commit, relativeSkillPath));
    assertListedBlobSizes(
      entries.map((entry) => ({ path: entry.relativePath, size: entry.size })),
      SKILL_TREE_LIMITS,
      { file: "Selected Skill file", total: "Selected Skill tree" },
    );
    const files: GitSourceSkillTreeFile[] = [];
    if (entries.length > 0) {
      const batchEntries = entries.map((entry) => ({ path: entry.relativePath, objectId: entry.objectId }));
      const output = await this.readBinary(["--git-dir", destination, "cat-file", "--batch"], {
        stdin: Buffer.from(batchEntries.map((entry) => `${entry.objectId}\n`).join("")),
        maxOutputBytes: SKILL_TREE_LIMITS.maxTotalBytes + entries.length * 130,
      });
      const contents = decodeBatchBlobs(output, batchEntries, SKILL_TREE_LIMITS);
      entries.forEach((entry, index) => {
        files.push({ path: entry.relativePath, content: contents[index]!, executable: entry.executable });
      });
    }
    const hasSkillManifest = files.some((file) => file.path === `${relativeSkillPath}/SKILL.md`);

    if (!hasSkillManifest) {
      throw new Error(`Selected Skill directory does not contain ${relativeSkillPath}/SKILL.md`);
    }
    return Object.freeze({
      resolvedVersion: commit,
      files: Object.freeze(files),
    });
  }

  /**
   * Whether `olderCommit` precedes `newerCommit`, a commit of the copy. The answer comes from what the
   * cache holds; only with `download` is missing history fetched from the Source.
   */
  async isAncestor(source: GitSource, olderCommit: string, newerCommit: string, options: { readonly download?: boolean } = {}): Promise<CommitAncestry> {
    if (![olderCommit, newerCommit].every((commit) => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/iu.test(commit))) {
      return false;
    }
    try {
      const destination = await this.requireMirror(source);
      const known = await this.localAncestry(destination, olderCommit, newerCommit);
      if (known !== undefined) return known;
      if (options.download !== true) return { unavailable: "the commit history is not in the cache; an update check downloads it" };
      await this.downloadHistory(source, destination, olderCommit, newerCommit);
      const fetched = await this.localAncestry(destination, olderCommit, newerCommit);
      return fetched ?? { unavailable: `the Source no longer sends commit ${newerCommit}; refresh the Source` };
    } catch (error) {
      return { unavailable: asError(error).message };
    }
  }

  /** Checks that need the same history at the same time share one download, and so one failure and one prompt. */
  private downloadHistory(source: GitSource, destination: string, olderCommit: string, newerCommit: string): Promise<void> {
    const key = `${destination}\0${newerCommit}`;
    const running = this.historyDownloads.get(key);
    if (running !== undefined) return running;
    const download = this.downloadLocked(source, destination, async () => {
      // Another process may have downloaded it while this one waited for the lock.
      if ((await this.localAncestry(destination, olderCommit, newerCommit)) !== undefined) return;
      await this.fetchHistory(source, destination, newerCommit.length === 64 ? "sha256" : "sha1");
    }, "the commit history").finally(() => this.historyDownloads.delete(key));
    this.historyDownloads.set(key, download);
    return download;
  }

  /** The answer the cache can give on its own, or undefined when it holds too little history to tell. */
  private async localAncestry(destination: string, olderCommit: string, newerCommit: string): Promise<boolean | undefined> {
    // Without a transport, a Git that ignores GIT_NO_LAZY_FETCH cannot download a missing commit either.
    const ask = (repository: string, args: readonly string[]) =>
      this.read(["-c", "protocol.allow=never", "--git-dir", repository, ...args], { env: { LC_ALL: "C" } });
    const precedes = async (repository: string): Promise<boolean> => {
      try {
        await ask(repository, ["merge-base", "--is-ancestor", olderCommit, newerCommit]);
        return true;
      } catch (error) {
        if (error instanceof Error && (/exited with code 1$/u.test(error.message) || error.message.includes(`Not a valid commit name ${olderCommit}`))) return false;
        throw error;
      }
    };
    if (await precedes(destination)) return true;
    // A copy without shallow commits holds whole histories, so its refusal is final.
    if ((await pathType(path.join(destination, "shallow"))) !== "file") return false;
    const history = path.join(destination, HISTORY_DIRECTORY);
    if ((await pathType(history)) !== "directory") return undefined;
    const holdsNewer = await ask(history, ["cat-file", "-e", `${newerCommit}^{commit}`]).then(() => true, () => false);
    return holdsNewer ? precedes(history) : undefined;
  }

  /** Brings the history of the selection up to date; the caller holds the Source lock. */
  private async fetchHistory(source: GitSource, destination: string, objectFormat: "sha1" | "sha256"): Promise<void> {
    const history = path.join(destination, HISTORY_DIRECTORY);
    if ((await pathType(history)) === "missing") {
      // Renamed into place once configured, so an interrupted creation is never taken for a repository.
      const temporary = `${history}.${process.pid}.${randomUUID()}.tmp`;
      try {
        await createPartialRepository(gitSourceLocation(source.url).repositoryUrl, temporary, this.change, objectFormat, "tree:0");
        await rename(temporary, history);
      } finally {
        await rm(temporary, { recursive: true, force: true }).catch(() => undefined);
      }
    }
    await assertNoSymlinkPath(history, "cache path");
    const selection = validateGitRef(gitSourceSelection(source));
    await silentThenPrompting((attempt) => this.change([
      "--git-dir", history, "fetch", "-q", "--no-tags", "--no-write-fetch-head", "--recurse-submodules=no",
      "--filter=tree:0", "origin", `+${selection}:${selectionRef(SELECTION_REFS, selection)}`,
    ], attempt));
  }

  private async revParseCommit(source: GitSource, destination: string, revision: string): Promise<string> {
    const commit = (await this.read([
      "--git-dir",
      destination,
      "rev-parse",
      "--verify",
      `${revision}^{commit}`,
    ], { maxOutputBytes: 128 })).trim();
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(commit)) {
      throw new Error(`Git Source mirror has no safe HEAD snapshot: ${source.id}`);
    }
    return commit;
  }

  /**
   * Resolves the selected ref to an immutable commit without refreshing. A light copy that lacks the
   * selection downloads it once, unless `download` is false, which fails instead.
   */
  async readResolvedCommit(source: GitSource, options: { readonly download?: boolean } = {}): Promise<GitSourceResolvedVersion> {
    const destination = await this.requireMirror(source);
    const selection = validateGitRef(gitSourceSelection(source));
    if (!(await isLightCopy(destination))) return this.revParseCommit(source, destination, selection);

    const ref = selectionRef(SELECTION_REFS, selection);
    try {
      return await this.revParseCommit(source, destination, ref);
    } catch (error) {
      if (options.download === false) throw error;
    }
    await this.downloadSelection(source, destination, selection);
    return this.revParseCommit(source, destination, ref);
  }

  /**
   * The files a snapshot of `commit` carries, from the listing alone. `optional` marks those carried only
   * for their plugin: a copy made before they were carried lacks them.
   */
  private async listSnapshotEntries(destination: string, commit: string, directory: string | undefined): Promise<readonly SnapshotEntry[]> {
    const tree = await this.read([
      "--no-replace-objects", "--git-dir", destination, "ls-tree", "-r", "-z", commit,
      ...(directory === undefined ? [] : ["--", directory]),
    ], { maxOutputBytes: SKILL_TREE_LIMITS.maxListingBytes });
    if (tree !== "" && !tree.endsWith("\0")) throw new Error("Truncated Git snapshot listing");
    const blobs: { mode: string; path: string; objectId: string }[] = [];
    for (const record of tree.split("\0")) {
      if (!record) continue;
      const separator = record.indexOf("\t");
      if (separator < 0) throw new Error("Malformed Git snapshot listing");
      const [mode, type, objectId] = record.slice(0, separator).split(" ");
      const relativePath = record.slice(separator + 1);
      if (mode === "120000" || type !== "blob" || !relativePath
        || (directory !== undefined && !relativePath.startsWith(`${directory}/`))
        || relativePath.split("/").slice(0, -1).some(segment => EXCLUDED_LIFECYCLE_SEGMENTS.has(segment))) continue;
      blobs.push({ mode, path: relativePath, objectId });
    }
    const pluginRoots = claudePluginRoots(blobs.map((blob) => blob.path));
    const listed: SnapshotEntry[] = [];
    for (const { mode, path: relativePath, objectId } of blobs) {
      const optional = !isSourceSnapshotFile(relativePath, directory);
      if (optional && !isPluginSnapshotFile(relativePath, pluginRoots)) continue;
      if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(objectId)
        || !["100644", "100755"].includes(mode)) throw new RefusedListingError("Unsafe Git snapshot entry");
      listed.push({ path: relativePath, objectId, optional });
      if (listed.length > SOURCE_SNAPSHOT_LIMITS.maxFiles) throw new RefusedListingError("Git snapshot exceeds file count limit");
    }
    return listed;
  }

  /** The listed entries whose contents the copy holds, with their sizes, after downloading the ones it lacks. */
  private async heldSnapshotEntries(source: GitSource, destination: string, listed: readonly SnapshotEntry[]) {
    const required = await this.withBlobSizes(source, destination, listed.filter((entry) => !entry.optional));
    const optional = listed.filter((entry) => entry.optional);
    if (optional.length === 0) return required;
    const sizes = await this.optionalBlobSizes(source, destination, [...new Set(optional.map((entry) => entry.objectId))]);
    return [...required, ...optional.flatMap((entry) => {
      const size = sizes.get(entry.objectId);
      return size === undefined ? [] : [{ ...entry, size }];
    })];
  }

  /**
   * Sizes of the blobs of optional files that the copy holds after one brief download of the ones it lacks.
   * It never prompts or fails. After one that ran out of time, or found the Source lock busy, no Source
   * tries again for a while, so a load of all of them waits once; a refresh still downloads the files.
   */
  private async optionalBlobSizes(source: GitSource, destination: string, objectIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    let held: ReadonlyMap<string, number> = new Map();
    try {
      // Without a transport, a Git that ignores GIT_NO_LAZY_FETCH cannot download a missing blob here.
      held = await this.localBlobSizes(destination, objectIds, ["-c", "protocol.allow=never"]);
    } catch {
      // Such a Git fails on the first missing blob, so the copy lacks at least one.
    }
    if (held.size === objectIds.length || Date.now() < (optionalDownloadsPausedUntil.get(this.runner) ?? 0)) return held;
    const attempt = { ...NO_PROMPT_REFRESH_OPTIONS, timeoutMs: OPTIONAL_DOWNLOAD_TIMEOUT_MS };
    try {
      return await this.downloadLocked(source, destination, () => this.ensureBlobs(destination, objectIds, attempt), undefined, OPTIONAL_DOWNLOAD_TIMEOUT_MS);
    } catch (error) {
      const cause = error instanceof Error ? error.cause : undefined;
      if (cause instanceof SourceLockBusyError || (cause instanceof Error && cause.message.startsWith(GIT_TIMED_OUT))) {
        optionalDownloadsPausedUntil.set(this.runner, Date.now() + OPTIONAL_DOWNLOAD_PAUSE_MS);
      }
      return held;
    }
  }

  async readSnapshot(source: GitSource): Promise<readonly GitSourceSnapshotFile[]> {
    const destination = await this.requireMirror(source);
    // Resolve on every read, even on a cache hit: refs can change outside Agent Depot.
    const commit = await this.readResolvedCommit(source);
    const directory = gitSourceLocation(source.url).directory;
    const key = JSON.stringify([path.resolve(destination), commit, directory]);
    return reuseSourceSnapshot(this.runner, key, async () => {
      const listed = await this.listSnapshotEntries(destination, commit, directory);
      if (listed.length === 0) return Object.freeze([]);
      const entries = await this.heldSnapshotEntries(source, destination, listed);
      assertListedBlobSizes(entries, SOURCE_SNAPSHOT_LIMITS, { file: "Source file", total: "Git snapshot" });
      const output = await this.readBinary(["--no-replace-objects", "--git-dir", destination, "cat-file", "--batch"], {
        stdin: Buffer.from(entries.map(entry => `${entry.objectId}\n`).join("")),
        maxOutputBytes: SOURCE_SNAPSHOT_LIMITS.maxTotalBytes + entries.length * 130,
      });
      const contents = new Map(decodeSnapshotBatch(output, entries).map((file) => [file.path, file]));
      return Object.freeze(listed.map((entry) =>
        contents.get(entry.path) ?? Object.freeze({ path: entry.path, content: "", unavailable: true as const })));
    }, path.resolve(destination));
  }

  /** File paths at or under `root`, from the same immutable commit as the other reads. */
  async listFiles(source: GitSource, root: string): Promise<readonly string[]> {
    const relativeRoot = root === "" ? "" : validateSkillDirectoryPath(root);
    const destination = await this.requireMirror(source);
    const commit = await this.readResolvedCommit(source);
    const tree = await this.read([
      "--git-dir", destination, "ls-tree", "-r", "-z", commit,
      ...(relativeRoot === "" ? [] : ["--", relativeRoot]),
    ], { maxOutputBytes: SKILL_TREE_LIMITS.maxListingBytes });
    if (Buffer.byteLength(tree, "utf8") > SKILL_TREE_LIMITS.maxListingBytes) {
      throw new Error("Source file listing exceeds the safe size limit");
    }
    const files: string[] = [];
    for (const record of tree.split("\0")) {
      if (!record) {
        continue;
      }
      const separator = record.indexOf("\t");
      if (separator < 0) {
        continue;
      }
      const metadata = record.slice(0, separator).split(" ");
      const relativePath = record.slice(separator + 1);
      if (
        metadata[0] === "120000"
        || metadata[1] !== "blob"
        || !relativePath
        || (relativeRoot !== "" && !relativePath.startsWith(`${relativeRoot}/`))
      ) {
        continue;
      }
      files.push(relativePath);
    }
    return Object.freeze(files);
  }

  /** One file's text at `path`, or undefined when the commit has no such blob. */
  async readFile(source: GitSource, path: string): Promise<string | undefined> {
    const safePath = validateSkillDirectoryPath(path);
    const destination = await this.requireMirror(source);
    const commit = await this.readResolvedCommit(source);
    const entry = await this.treeEntry(destination, commit, safePath);
    if (entry === undefined || !isRegularFile(entry)) return undefined;
    const [{ size }] = await this.withBlobSizes(source, destination, [entry]);
    assertListedBlobSizes([{ path: safePath, size }], SKILL_TREE_LIMITS, { file: "Source file", total: "Source file" });
    return await this.read([
      "--git-dir", destination, "cat-file", "blob", entry.objectId,
    ], { maxOutputBytes: SKILL_TREE_LIMITS.maxFileBytes });
  }

  /**
   * One file's exact bytes at `path`, or undefined when the commit has no such file. Fails for a path that
   * exists but is no regular file or reaches through a link or submodule, and for contents it cannot get.
   * With `brief` a missing content is downloaded without a prompt and with a short wait.
   */
  async readFileBytes(source: GitSource, path: string, { brief = false } = {}): Promise<Uint8Array | undefined> {
    const safePath = validateSkillDirectoryPath(path);
    const destination = await this.requireMirror(source);
    const commit = await this.readResolvedCommit(source);
    const segments = safePath.split("/");
    let entry: TreeEntry | undefined;
    for (let depth = 1; depth <= segments.length; depth += 1) {
      const prefix = segments.slice(0, depth).join("/");
      entry = await this.treeEntry(destination, commit, prefix);
      if (entry === undefined) return undefined;
      if (depth === segments.length) break;
      // A Host follows a link or fills a submodule, so what lies below is unknown here.
      if (entry.mode === "120000") throw new Error(`${JSON.stringify(prefix)} is a symbolic link`);
      if (entry.type === "commit") throw new Error(`${JSON.stringify(prefix)} is a submodule`);
      if (entry.type !== "tree") return undefined;
    }
    if (entry === undefined || !isRegularFile(entry)) throw new Error("it is not a regular file");
    let size: number | undefined;
    try {
      size = brief
        ? (await this.optionalBlobSizes(source, destination, [entry.objectId])).get(entry.objectId)
        : (await this.withBlobSizes(source, destination, [entry]))[0]!.size;
    } catch (error) {
      throw new Error(`its contents could not be downloaded (${asError(error).message})`, { cause: error });
    }
    if (size === undefined) throw new Error("its contents could not be downloaded");
    assertListedBlobSizes([{ path: safePath, size }], SKILL_TREE_LIMITS, { file: "Source file", total: "Source file" });
    return await this.readBinary([
      "--no-replace-objects", "--git-dir", destination, "cat-file", "blob", entry.objectId,
    ], { maxOutputBytes: SKILL_TREE_LIMITS.maxFileBytes });
  }

  /** The entry at exactly `path` in `commit`, from the trees alone. */
  private async treeEntry(destination: string, commit: string, path: string): Promise<TreeEntry | undefined> {
    const tree = await this.read([
      "--literal-pathspecs", "--git-dir", destination, "ls-tree", "-z", commit, "--", path,
    ], { maxOutputBytes: SKILL_TREE_LIMITS.maxListingBytes });
    for (const record of tree.split("\0")) {
      const separator = record.indexOf("\t");
      if (separator < 0 || record.slice(separator + 1) !== path) continue;
      const [mode, type, objectId] = record.slice(0, separator).split(" ");
      const entry = { mode: mode!, type: type!, objectId: objectId ?? "" };
      // Only the object of a regular file is read.
      if (isRegularFile(entry) && !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(entry.objectId)) {
        throw new Error("Git Source returned an unsafe object reference");
      }
      return entry;
    }
    return undefined;
  }
}

interface TreeEntry {
  readonly mode: string;
  readonly type: string;
  readonly objectId: string;
}

function isRegularFile({ type, mode }: TreeEntry): boolean {
  return type === "blob" && (mode === "100644" || mode === "100755");
}

export function defaultGitSourceCachePath(
  environment: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  homeDirectory: string = homedir(),
): string {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  if (platform === "win32") {
    const localAppData = environment.LOCALAPPDATA || environment.APPDATA;
    return pathApi.join(localAppData || pathApi.join(homeDirectory, "AppData", "Local"), "Agent Depot", "git-sources");
  }

  const cacheHome = environment.XDG_CACHE_HOME;
  return pathApi.join(
    cacheHome && pathApi.isAbsolute(cacheHome) ? cacheHome : pathApi.join(homeDirectory, ".cache"),
    "agent-depot",
    "git-sources",
  );
}

export function cachePathForSource(cachePath: string, source: GitSource): string {
  const expectedId = sourceIdForUrl(source.url);
  if (source.kind !== "git" || source.id !== expectedId) {
    throw new GitSourceAccessError(source, "the Source identity does not match its registered URL");
  }
  return cachePathForValidatedSource(cachePath, source);
}

function cachePathForValidatedSource(cachePath: string, source: GitSource): string {
  return path.join(cachePath, source.id.slice("git:".length));
}

type PathKind = "directory" | "file" | "missing" | "symlink";

async function pathType(candidate: string): Promise<PathKind> {
  try {
    const information = await lstat(candidate);
    if (information.isSymbolicLink()) {
      return "symlink";
    }
    return information.isDirectory() ? "directory" : "file";
  } catch (error) {
    if (isMissing(error)) {
      return "missing";
    }
    throw error;
  }
}

interface SourceLockOwner {
  readonly pid: number;
  readonly hostname: string;
  readonly startedAt: string;
  /** Random per acquisition, so a recovery can tell the lock it judged from a successor's. */
  readonly id: string;
}

/** `none` is only a missing owner file; a record that exists but cannot be trusted must never justify a removal. */
type LockOwnerRecord =
  | { readonly kind: "owner"; readonly owner: SourceLockOwner }
  | { readonly kind: "none" }
  | { readonly kind: "unreadable" };

interface SourceLock {
  /** Throws unless the lock's owner record is still this acquisition's. */
  assertHeld(): Promise<void>;
  release(): Promise<void>;
}

class SourceLockBusyError extends Error {}

const LOCK_TAKEN_OVER_MESSAGE = "the Source cache lock was taken over by another process; this refresh stopped without touching the cache";

/** Identifies a directory across its lifetime; a recreated path gets a new inode or birth time. */
async function directoryIdentity(directory: string): Promise<string | undefined> {
  try {
    const { dev, ino, birthtimeNs } = await lstat(directory, { bigint: true });
    return `${dev}:${ino}:${birthtimeNs}`;
  } catch (error) {
    if (isMissing(error)) {
      return undefined;
    }
    throw error;
  }
}

/**
 * Removes `directory` if `stillOurs` holds, then retries a failed removal only on that same directory.
 * `rm` deletes the owner record before the directory, so after a partial failure ownership can no longer
 * be re-read; identity stands in for it, and a successor's directory recreated at the path never matches.
 * `rm`'s own retry option would repeat the removal on the path blindly instead. Windows reports EBUSY,
 * EPERM or ENOTEMPTY while another process still holds a handle on something inside, so only those are retried.
 * Residual limit: the checks and the removal are separate calls (the filesystem has no atomic conditional
 * remove), so a successor that takes the path inside that window, microseconds wide, is still removed;
 * two reclaimers of an aged-out recovery mutex can race the same way.
 */
async function removeWhileOurs(directory: string, stillOurs: () => Promise<boolean>, hooks: SourceLockHooks): Promise<void> {
  if (!(await stillOurs())) {
    return;
  }
  const identity = await directoryIdentity(directory);
  for (let attempt = 1; ; attempt += 1) {
    try {
      // rm unlinks links instead of following them, so nothing outside the directory is touched.
      await (hooks.removeDirectory ?? ((target) => rm(target, { recursive: true, force: true })))(directory);
      return;
    } catch (error) {
      const transient = ["EBUSY", "EPERM", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? "");
      if (!transient || attempt >= LOCK_REMOVAL_ATTEMPTS) {
        throw error;
      }
      await new Promise<void>((resolve) => setTimeout(resolve, LOCK_REMOVAL_RETRY_MS));
      if (identity === undefined || (await directoryIdentity(directory)) !== identity) {
        return;
      }
    }
  }
}

async function acquireSourceLock(lockPath: string, hooks: SourceLockHooks, timeoutMs = SOURCE_LOCK_TIMEOUT_MS): Promise<SourceLock> {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try {
      await mkdir(lockPath);
      await hooks.afterLockCreated?.();
      return await publishLockOwner(lockPath, hooks);
    } catch (error) {
      if (!isLockContention(error)) {
        throw error;
      }
      if ((await pathType(lockPath)) === "symlink") {
        throw new Error("the Source cache lock is a symbolic link");
      }
      if (await recoverOrphanedLock(lockPath, hooks)) {
        continue;
      }
      if (Date.now() >= deadline) {
        const record = await readLockOwner(lockPath);
        const holder = record.kind === "owner"
          ? ` (held by process ${record.owner.pid} on host ${record.owner.hostname})`
          : record.kind === "none"
            ? ` (held by an unknown process: it has no owner record and will be recovered once it is ${SOURCE_LOCK_OWNERLESS_MAX_AGE_MS / 60_000} minutes old)`
            : "";
        throw new SourceLockBusyError(
          `the Source cache lock directory is busy: ${lockPath}${holder}; another refresh or download might be active. Wait for it to finish before retrying`,
        );
      }
      await new Promise<void>((resolve) => setTimeout(resolve, SOURCE_LOCK_RETRY_MS));
    }
  }
}

/**
 * Publishes the owner record without ever replacing one: a holder that stalled and lost its lock
 * would otherwise overwrite its successor's record and let both believe they hold it.
 * A hard link fails with EEXIST when the record exists. Where links are unsupported, an exclusive
 * create gives the same no-overwrite guarantee, but a reader can briefly see a partial record,
 * which it treats as unreadable and so never as a reason to remove the lock.
 */
async function publishLockOwner(lockPath: string, hooks: SourceLockHooks): Promise<SourceLock> {
  const owner: SourceLockOwner = { pid: process.pid, hostname: hostname(), startedAt: new Date().toISOString(), id: randomUUID() };
  const ownerPath = path.join(lockPath, SOURCE_LOCK_OWNER_FILE);
  const temporaryPath = `${ownerPath}.${owner.id}.tmp`;
  const contents = JSON.stringify(owner);
  try {
    await writeFile(temporaryPath, contents, { encoding: "utf8", flag: "wx" });
    try {
      await link(temporaryPath, ownerPath);
    } catch (error) {
      if (!["ENOSYS", "ENOTSUP", "EOPNOTSUPP", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? "")) {
        throw error;
      }
      await writeFile(ownerPath, contents, { encoding: "utf8", flag: "wx" });
    }
  } catch (error) {
    await unlink(temporaryPath).catch(() => undefined);
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new Error(LOCK_TAKEN_OVER_MESSAGE);
    }
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      // The directory this call created is gone: the lock was recovered, and a successor may already hold a new one.
      throw new Error(LOCK_TAKEN_OVER_MESSAGE);
    }
    // rmdir only removes an empty directory: ours, or a successor's before it published, whose own write then
    // reports the takeover. A successor with an owner record is never empty.
    await rmdir(lockPath).catch(() => undefined);
    throw new Error(`could not record the Source cache lock owner: ${error instanceof Error ? error.message : String(error)}`);
  }
  await unlink(temporaryPath).catch(() => undefined);
  return {
    async assertHeld() {
      const record = await readLockOwner(lockPath);
      if (record.kind !== "owner" || record.owner.id !== owner.id) {
        throw new Error(LOCK_TAKEN_OVER_MESSAGE);
      }
    },
    async release() {
      await removeWhileOurs(lockPath, async () => {
        const record = await readLockOwner(lockPath);
        return record.kind === "owner" && record.owner.id === owner.id;
      }, hooks);
    },
  };
}

/** Reads the owner record without following links. */
async function readLockOwner(lockPath: string): Promise<LockOwnerRecord> {
  const ownerPath = path.join(lockPath, SOURCE_LOCK_OWNER_FILE);
  try {
    const information = await lstat(ownerPath);
    if (!information.isFile() || information.size > SOURCE_LOCK_OWNER_MAX_BYTES) {
      return { kind: "unreadable" };
    }
    const parsed: unknown = JSON.parse(await readFile(ownerPath, "utf8"));
    if (typeof parsed !== "object" || parsed === null) {
      return { kind: "unreadable" };
    }
    const { pid, hostname: host, startedAt, id } = parsed as Record<string, unknown>;
    return Number.isInteger(pid) && (pid as number) > 0 && typeof host === "string" && typeof startedAt === "string" && typeof id === "string"
      ? { kind: "owner", owner: { pid: pid as number, hostname: host, startedAt, id } }
      : { kind: "unreadable" };
  } catch (error) {
    return isMissing(error) ? { kind: "none" } : { kind: "unreadable" };
  }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

async function isOldLock(lockPath: string, maxAgeMs: number): Promise<boolean> {
  try {
    return Date.now() - (await lstat(lockPath)).mtimeMs > maxAgeMs;
  } catch {
    return false;
  }
}

/** The orphan a recoverer judged: a dead owner on this host (by id) or an old lock with no owner record. */
async function judgeOrphan(lockPath: string): Promise<LockOwnerRecord | undefined> {
  const record = await readLockOwner(lockPath);
  if (record.kind === "owner") {
    return record.owner.hostname === hostname() && !isProcessAlive(record.owner.pid) ? record : undefined;
  }
  return record.kind === "none" && await isOldLock(lockPath, SOURCE_LOCK_OWNERLESS_MAX_AGE_MS) ? record : undefined;
}

/**
 * Removes a lock whose holder is provably gone. Recoverers serialize on a short-lived `.recovering`
 * mutex and re-judge the lock in place while holding it, so a judgment made before another process
 * recovered and re-took the lock can never remove (or move) that live lock: nothing but a recoverer
 * removes a lock whose owner is dead, and acquirers cannot replace a lock that still exists.
 * Returns true when the caller should retry the acquisition at once.
 */
async function recoverOrphanedLock(lockPath: string, hooks: SourceLockHooks): Promise<boolean> {
  const judged = await judgeOrphan(lockPath);
  if (judged === undefined) {
    return false;
  }
  await hooks.afterJudging?.();

  const mutexPath = `${lockPath}.recovering`;
  try {
    await mkdir(mutexPath);
  } catch (error) {
    if (!isLockContention(error)) {
      throw error;
    }
    // A recoverer that died holding the mutex would otherwise block recovery for good.
    if (await isOldLock(mutexPath, SOURCE_RECOVERY_MUTEX_MAX_AGE_MS)) {
      await removeWhileOurs(mutexPath, () => isOldLock(mutexPath, SOURCE_RECOVERY_MUTEX_MAX_AGE_MS), hooks);
      return true;
    }
    return false;
  }

  const mutexId = randomUUID();
  const mutexIdPath = path.join(mutexPath, SOURCE_RECOVERY_MUTEX_ID_FILE);
  const ownsMutex = async (): Promise<boolean> => (await readFile(mutexIdPath, "utf8").catch(() => undefined)) === mutexId;
  try {
    await writeFile(mutexIdPath, mutexId, { encoding: "utf8", flag: "wx" });
  } catch (error) {
    // The mutex was reclaimed before it was identified; give up this recovery attempt.
    if (!["EEXIST", "ENOENT"].includes((error as NodeJS.ErrnoException).code ?? "")) {
      await rmdir(mutexPath).catch(() => undefined);
      throw error;
    }
    return false;
  }
  try {
    const isJudgedOrphan = async (): Promise<boolean> => {
      const current = await judgeOrphan(lockPath);
      return current !== undefined && (current.kind === "owner"
        ? judged.kind === "owner" && judged.owner.id === current.owner.id
        : judged.kind === "none");
    };
    if (await isJudgedOrphan()) {
      await hooks.beforeOrphanRemoval?.();
      // A recoverer paused past the mutex's age limit may have had the mutex reclaimed and the lock re-taken,
      // so the mutex and the orphan are re-checked before every removal attempt.
      await removeWhileOurs(lockPath, async () => await ownsMutex() && await isJudgedOrphan(), hooks);
    }
    return true;
  } finally {
    await removeWhileOurs(mutexPath, ownsMutex, hooks);
  }
}

/** The copies in the cache: real directories with a valid copy name. Links, files and other names are not copies. */
export async function listSourceCopies(cachePath: string): Promise<readonly string[]> {
  await assertNoSymlinkPath(cachePath, "cache path");
  try {
    const entries = await readdir(cachePath, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory() && SOURCE_COPY_NAME.test(entry.name)).map((entry) => entry.name).sort();
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}

/**
 * The URL a copy's own Git configuration names, read without network, or undefined when it names none whose
 * Source id is the copy's. A GitHub directory Source records the repository URL, so it has none.
 */
export async function readSourceCopyUrl(cachePath: string, name: string): Promise<string | undefined> {
  const config = path.join(cachePath, name, "config");
  try {
    const information = await lstat(config);
    if (!information.isFile() || information.size > MAX_COPY_CONFIG_BYTES) return undefined;
    const output = await defaultSnapshotRunner.run("git", ["config", "--file", config, "--null", "--get", "remote.origin.url"],
      copyOptions<GitSnapshotCommandRunnerOptions>({ maxOutputBytes: MAX_COPY_CONFIG_BYTES, timeoutMs: 10_000 }));
    const url = canonicalizeGitSourceUrl(output.replace(/\0$/u, ""));
    return sourceIdForUrl(url) === `git:${name}` ? url : undefined;
  } catch {
    return undefined;
  }
}

/** The copy left the cache path, and this temporary directory could not be removed. */
export class SourceCopyLeftoverError extends Error {
  constructor(readonly leftover: string, reason: string) {
    super(`${reason}; ${JSON.stringify(leftover)} remains, run \`agent-depot doctor --fix\` to delete it`);
    this.name = "SourceCopyLeftoverError";
  }
}

export type SourceCopyDeletion = "deleted" | "missing" | "in-use" | "busy";

/**
 * Deletes one copy under its Source lock, after `stillUnused` confirms it there. The copy first takes a
 * temporary name, so an interrupted deletion leaves only what doctor reports and repairs.
 */
export async function deleteSourceCopy(cachePath: string, name: string, stillUnused: () => Promise<boolean>): Promise<SourceCopyDeletion> {
  if (!SOURCE_COPY_NAME.test(name)) throw new Error(`${JSON.stringify(name)} is not a Source copy name`);
  const destination = path.join(cachePath, name);
  await assertNoSymlinkPath(cachePath, "cache path");
  if ((await pathType(destination)) === "missing") return "missing";
  let lock: SourceLock;
  try {
    lock = await acquireSourceLock(`${destination}.lock`, {}, COPY_DELETION_LOCK_TIMEOUT_MS);
  } catch (error) {
    if (error instanceof SourceLockBusyError) return "busy";
    throw error;
  }
  try {
    if (!(await stillUnused())) return "in-use";
    if ((await pathType(destination)) !== "directory") throw new Error("the Source cache path is no longer a directory");
    await assertContainedBelow(cachePath, destination);
    await lock.assertHeld();
    const doomed = `${destination}.${process.pid}.${randomUUID()}.deleted.tmp`;
    await rename(destination, doomed);
    try {
      await rm(doomed, { recursive: true, force: true });
    } catch (error) {
      throw new SourceCopyLeftoverError(doomed, error instanceof Error ? error.message : String(error));
    }
    return "deleted";
  } finally {
    await lock.release();
  }
}

export function validateGitRef(candidate: string): string {
  if (typeof candidate !== "string" || candidate.length === 0 || candidate.trim() !== candidate ||
    Array.from(candidate).some((character) => (character.codePointAt(0) ?? 0) <= 0x20) ||
    /[~^:?*[\\]/u.test(candidate) || candidate.includes("..") || candidate.includes("@{")) {
    throw new Error("Git Source ref contains unsafe characters");
  }
  const segments = candidate.split("/");
  if (segments.some((segment) => segment.length === 0 || segment === "." || segment.endsWith(".") || segment.startsWith("."))) {
    throw new Error("Git Source ref contains an unsafe path segment");
  }
  return candidate;
}

export function validateSkillDirectoryPath(candidate: string): string {
  if (typeof candidate !== "string" || candidate.length === 0) {
    throw new Error("Selected Skill path must be a non-empty relative POSIX path");
  }
  if (Buffer.byteLength(candidate, "utf8") > SKILL_TREE_LIMITS.maxPathBytes
    || candidate.includes("\\")
    || Array.from(candidate).some((character) => {
      const code = character.codePointAt(0) ?? 0;
      return code <= 0x1f || code === 0x7f;
    })
    || candidate.startsWith("/")
    || candidate.endsWith("/")) {
    throw new Error("Selected Skill path contains unsafe characters");
  }

  const segments = candidate.split("/");
  if (segments.length > SKILL_TREE_LIMITS.maxDepth || segments.some((segment) => segment.length === 0 || segment === "." || segment === "..")) {
    throw new Error("Selected Skill path must not contain traversal segments");
  }
  return candidate;
}

function isSafeSourcePath(candidate: string): boolean {
  try {
    validateSkillDirectoryPath(candidate);
    return true;
  } catch {
    return false;
  }
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

function isMissing(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

const GIT_PROTOCOLS = new Set(["git:", "http:", "https:", "ssh:"]);

export function canonicalizeGitSourceUrl(input: string): string {
  if (typeof input !== "string" || input.length === 0 || input.trim() !== input) {
    throw new Error("Git Source URL must be a non-empty URL without surrounding whitespace");
  }
  if (/\s/u.test(input) || input.includes("\\") || Array.from(input).some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code <= 0x1f || code === 0x7f;
  })) {
    throw new Error("Git Source URL contains unsafe characters");
  }

  let parsed: URL;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error("Git Source URL is invalid");
  }

  if (!GIT_PROTOCOLS.has(parsed.protocol)) {
    throw new Error(`Unsupported Git Source protocol: ${parsed.protocol}`);
  }
  if (!parsed.hostname || parsed.password || parsed.search || parsed.hash) {
    throw new Error("Git Source URL contains unsupported or unsafe components");
  }
  if (parsed.username && parsed.username !== "git") {
    throw new Error("Git Source URL credentials are not allowed");
  }
  if ((parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.username) {
    throw new Error("HTTP Git Source URLs cannot contain credentials");
  }
  parsed.pathname = parsed.pathname.replace(/\/+$/u, "");
  if (parsed.pathname === "/" || parsed.pathname.length < 2) {
    throw new Error("Git Source URL must identify a repository path");
  }

  const canonicalUrl = parsed.toString();
  gitSourceLocation(canonicalUrl);
  return canonicalUrl;
}

/** The GitHub tree/<ref>/<directory> shape, parsed once so the Catalog label cannot describe a different scope than the clone and tree walk use. */
export function githubTreeLocation(url: string): {
  readonly repository: string;
  readonly repositoryUrl: string;
  readonly ref: string;
  readonly directory?: string;
} | undefined {
  const parsed = new URL(url);
  const segments = parsed.pathname.split("/").slice(1);
  if (parsed.hostname !== "github.com" || !["https:", "http:"].includes(parsed.protocol) || segments[2] !== "tree") {
    return undefined;
  }
  if (segments.length < 4 || !segments[0] || !segments[1] || !segments[3]) {
    throw new Error("GitHub directory Source URL must include an owner, repository, and ref");
  }
  const ref = validateGitRef(decodeURIComponent(segments[3]));
  if (ref.startsWith("-")) throw new Error("GitHub directory Source ref must not start with a dash");
  const directory = segments.length > 4
    ? validateSkillDirectoryPath(segments.slice(4).map((segment) => decodeURIComponent(segment)).join("/"))
    : undefined;
  const repository = `${segments[0]}/${segments[1]}`;
  parsed.pathname = `/${repository}`;
  return { repository, repositoryUrl: parsed.toString(), ref, ...(directory === undefined ? {} : { directory }) };
}

/** Keep the registered URL (and identity) while deriving Git transport and discovery scope. */
function gitSourceLocation(url: string): {
  readonly repositoryUrl: string;
  readonly ref?: string;
  readonly directory?: string;
} {
  return githubTreeLocation(url) ?? { repositoryUrl: url };
}

/** The repository directory a Git Source is scoped to, or undefined for a Source covering the whole repository. */
export function gitSourceScopeDirectory(url: string): string | undefined {
  return gitSourceLocation(url).directory;
}

export function sourceIdForUrl(url: string): string {
  const canonicalUrl = canonicalizeGitSourceUrl(url);
  const digest = createHash("sha256").update(canonicalUrl, "utf8").digest("hex").slice(0, 24);
  return `git:${digest}`;
}
