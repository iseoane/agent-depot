import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, rmdir, stat, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

import { discoverAgentsFromSources, HOST_DIRECTORIES, UNSUPPORTED_HOSTS, type AgentCandidate, type AgentDiscovery, type AgentHost } from "./agent-discovery.js";
import { AgentStateStore, type ManagedAgent } from "./agent-state.js";
import { writeFileAtomically } from "./atomic-file.js";
import { defaultPackageStateDirectory } from "./package-state.js";
import { assertContainedBelow } from "./path-safety.js";
import { createSourceContentAccess, normalizeSourcePath, type SourceContentAccess } from "./skill-discovery.js";
import type { Source } from "./sources.js";

export interface AgentEnvironment {
  /** Home directory holding the Host directories; defaults to the user's home. */
  readonly homeDirectory?: string;
  /** Directory of `agents.json`; defaults to the Package state directory. */
  readonly stateDirectory?: string;
  readonly sourceContentAccess?: SourceContentAccess;
}

/**
 * What an install would do. `create` writes a new file, `adopt` records an identical existing file
 * without a write, `unchanged` is already managed and current, and `conflict` replaces a file with
 * different content, which needs an explicit overwrite. `update` replaces Agent Depot's own copy, still unmodified since its
 * install, with a newer Source version and needs only the normal confirmation.
 */
export type AgentInstallOutcome = "create" | "adopt" | "unchanged" | "update" | "conflict";

export interface AgentInstallPlan {
  readonly source: Source;
  readonly candidate: AgentCandidate;
  readonly hostRoot: string;
  readonly destination: string;
  readonly content: string;
  readonly outcome: AgentInstallOutcome;
  /** The Source that installed the existing file, when a conflict is an unmodified copy installed for another Source. */
  readonly managedBySource?: string;
  /** Directories below the Host agents directory that the install would create, outermost first. */
  readonly createdDirectories: readonly string[];
}

export interface AgentInstallResult {
  readonly status: "installed" | "adopted" | "unchanged" | "refused";
  readonly reason?: string;
}

/** `remove` deletes the file, `modified` means it no longer matches what was installed, `missing` means it is gone. */
export type AgentRemovalOutcome = "remove" | "modified" | "missing";

export interface AgentRemovalPlan {
  readonly record: ManagedAgent;
  readonly hostRoot: string;
  readonly outcome: AgentRemovalOutcome;
}

export interface AgentRemovalResult {
  readonly status: "removed" | "forgotten" | "refused";
  readonly reason?: string;
}

export interface AgentInstallation extends ManagedAgent {
  readonly status: "ok" | "modified" | "missing";
}

export interface AgentOperations {
  discover(sources: readonly Source[]): Promise<AgentDiscovery>;
  /** Reads the Source and the destination; writes nothing. */
  planInstall(source: Source, candidate: AgentCandidate): Promise<AgentInstallPlan>;
  /** The confirmed write. A conflict is refused unless `overwrite` is true. */
  install(plan: AgentInstallPlan, options: { readonly overwrite: boolean }): Promise<AgentInstallResult>;
  list(): Promise<readonly AgentInstallation[]>;
  /** Selects one managed record by name, destination or path below the Host directory. */
  planRemoval(host: AgentHost, selector: string): Promise<AgentRemovalPlan>;
  /** The confirmed deletion. A modified file is refused unless `overwrite` is true. */
  remove(plan: AgentRemovalPlan, options: { readonly overwrite: boolean }): Promise<AgentRemovalResult>;
}

const HOST_ROOTS: Readonly<Record<AgentHost, readonly string[]>> = {
  claude: [".claude", "agents"],
  codex: [".codex", "agents"],
  opencode: [".config", "opencode", "agents"],
};

/** Throws the Host's unsupported reason for Pi, so no path is ever derived for it. */
export function requireAgentHost(host: string): AgentHost {
  const unsupported = UNSUPPORTED_HOSTS.find((entry) => entry.host === host);
  if (unsupported) throw new Error(`Agent definitions are unsupported for ${host}: ${unsupported.reason}`);
  if (!Object.hasOwn(HOST_ROOTS, host)) throw new Error(`Unknown Agent definition host ${JSON.stringify(host)}; expected claude, codex or opencode`);
  return host as AgentHost;
}

export function createAgentOperations(environment: AgentEnvironment = {}): AgentOperations {
  const home = environment.homeDirectory ?? homedir();
  const store = new AgentStateStore(environment.stateDirectory ?? defaultPackageStateDirectory(process.env, process.platform, home));
  const contentAccess = environment.sourceContentAccess ?? createSourceContentAccess();
  const hostRootOf = (host: AgentHost): string => path.join(home, ...HOST_ROOTS[host]);

  async function planInstall(source: Source, candidate: AgentCandidate): Promise<AgentInstallPlan> {
    const host = requireAgentHost(candidate.host);
    const hostRoot = hostRootOf(host);
    const segments = destinationSegments(candidate);
    const destination = path.join(hostRoot, ...segments);
    const file = (await contentAccess.readSnapshot(source)).find((entry) => normalizeSourcePath(entry.path) === candidate.path);
    if (file === undefined || sha256(file.content) !== candidate.digest) {
      throw new Error(`${candidate.path} in Source ${source.id} changed since discovery; refresh the Source and discover again. No file was changed`);
    }
    const { createdDirectories, parentExists } = await missingDirectories(hostRoot, segments.slice(0, -1));
    let outcome: AgentInstallOutcome = "create";
    let managedBySource: string | undefined;
    if (parentExists) {
      await assertInside(hostRoot, destination);
      const existing = await readRegularFile(destination);
      if (existing !== undefined) {
        const record = (await store.list()).find((entry) => entry.host === host && entry.destination === destination);
        const existingDigest = sha256(existing);
        if (existingDigest !== candidate.digest) {
          const sameOrigin = record?.sourceId === source.id && record.sourcePath === candidate.path;
          outcome = record?.digest === existingDigest && sameOrigin ? "update" : "conflict";
          if (record?.digest === existingDigest && !sameOrigin) managedBySource = record.sourceId;
        }
        else outcome = record?.sourceId === source.id && record.sourcePath === candidate.path && record.digest === candidate.digest ? "unchanged" : "adopt";
      }
    }
    return { source, candidate, hostRoot, destination, content: file.content, outcome, createdDirectories, ...(managedBySource === undefined ? {} : { managedBySource }) };
  }

  async function install(plan: AgentInstallPlan, options: { readonly overwrite: boolean }): Promise<AgentInstallResult> {
    const current = await planInstall(plan.source, plan.candidate);
    if (current.outcome !== plan.outcome || current.destination !== plan.destination) {
      throw new Error(`${plan.destination} changed since the preview; no file was changed. Preview again before confirming`);
    }
    if (current.outcome === "unchanged") return { status: "unchanged" };
    if (current.outcome === "conflict" && !options.overwrite) {
      return { status: "refused", reason: `${current.destination} exists with different content; confirm the overwrite to replace it` };
    }
    const previous = (await store.list()).find((entry) => entry.host === current.candidate.host && entry.destination === current.destination);
    if (current.outcome !== "adopt") {
      await mkdir(path.dirname(current.destination), { recursive: true });
      await assertInside(current.hostRoot, current.destination);
      await writeFileAtomically(current.destination, current.content);
    }
    // A failed record write leaves an identical unmanaged file, which a retry adopts.
    await store.upsert({
      sourceId: current.source.id,
      sourcePath: current.candidate.path,
      host: current.candidate.host,
      name: current.candidate.name,
      destination: current.destination,
      digest: current.candidate.digest,
      createdDirectories: [...(previous?.createdDirectories ?? []), ...current.createdDirectories],
    });
    return { status: current.outcome === "adopt" ? "adopted" : "installed" };
  }

  async function inspect(record: ManagedAgent): Promise<AgentRemovalOutcome> {
    const hostRoot = hostRootOf(record.host);
    if (await pathExists(path.dirname(record.destination))) await assertInside(hostRoot, record.destination);
    else assertLexicallyInside(hostRoot, record.destination);
    const contents = await readRegularFile(record.destination);
    if (contents === undefined) return "missing";
    return sha256(contents) === record.digest ? "remove" : "modified";
  }

  async function list(): Promise<readonly AgentInstallation[]> {
    const installations: AgentInstallation[] = [];
    for (const record of await store.list()) {
      const outcome = await inspect(record).catch(() => "modified" as const);
      installations.push({ ...record, status: outcome === "remove" ? "ok" : outcome });
    }
    return installations;
  }

  async function planRemoval(host: string, selector: string): Promise<AgentRemovalPlan> {
    const supported = requireAgentHost(host);
    const hostRoot = hostRootOf(supported);
    const resolved = path.resolve(hostRoot, selector);
    const matches = (await store.list()).filter((record) => record.host === supported && (record.name === selector || record.destination === resolved));
    if (matches.length === 0) {
      throw new Error(`${JSON.stringify(selector)} is not managed by Agent Depot for ${supported}; an unmanaged file is never removed`);
    }
    if (matches.length > 1) {
      throw new Error(`Cannot choose: more than one managed ${supported} Agent definition matches ${JSON.stringify(selector)}; pass its destination path: ${matches.map((record) => record.destination).join(", ")}`);
    }
    const record = matches[0]!;
    return { record, hostRoot, outcome: await inspect(record) };
  }

  async function remove(plan: AgentRemovalPlan, options: { readonly overwrite: boolean }): Promise<AgentRemovalResult> {
    const { record } = plan;
    const current = await planRemoval(record.host, record.destination);
    if (current.outcome !== plan.outcome) {
      throw new Error(`${record.destination} changed since the preview; no file was changed. Preview again before confirming`);
    }
    if (current.outcome === "modified" && !options.overwrite) {
      return { status: "refused", reason: `${record.destination} no longer matches the installed content; confirm the overwrite to remove it anyway` };
    }
    if (current.outcome !== "missing") await unlink(record.destination);
    await store.drop(record.host, record.destination);
    for (const directory of [...record.createdDirectories].reverse()) {
      if (isStrictlyInside(current.hostRoot, directory)) await rmdir(directory).catch(() => undefined);
    }
    return current.outcome === "missing"
      ? { status: "forgotten", reason: "the file was already gone" }
      : { status: "removed" };
  }

  return {
    discover: (sources) => discoverAgentsFromSources(sources, contentAccess),
    planInstall,
    install,
    list,
    planRemoval,
    remove,
  };
}

/** Preview lines for an install, shared by the CLI and the TUI. */
export function describeAgentInstallPlan(plan: AgentInstallPlan): readonly string[] {
  const effect: Readonly<Record<AgentInstallOutcome, string>> = {
    create: "Create the file, copied byte for byte from the Source with no conversion",
    adopt: "The file already exists with identical content; it becomes managed without a write",
    unchanged: "Already installed and unchanged; nothing to do",
    update: "Replaces the earlier managed version: Agent Depot installed the existing file and it is unmodified, so it is replaced with the Source's content",
    conflict: "A file with different content exists, not an unmodified copy installed by Agent Depot; it is replaced only with the overwrite confirmation",
  };
  return [
    `Agent definition: ${plan.candidate.name} (${plan.candidate.host})`,
    `Source: ${plan.source.id} ${plan.candidate.path}`,
    `Destination: ${plan.destination}`,
    effect[plan.outcome],
    ...(plan.managedBySource === undefined ? [] : [`The existing file was installed from Source ${plan.managedBySource}; replacing it needs the overwrite confirmation`]),
    ...plan.createdDirectories.map((directory) => `Create directory: ${directory}`),
  ];
}

/** Preview lines for a removal, shared by the CLI and the TUI. */
export function describeAgentRemovalPlan(plan: AgentRemovalPlan): readonly string[] {
  const effect: Readonly<Record<AgentRemovalOutcome, string>> = {
    remove: "Delete the file; the content is unchanged since the install",
    modified: "The file no longer matches the installed content; it is deleted only with the overwrite confirmation",
    missing: "The file is already gone; only the Agent Depot record is dropped",
  };
  const { record } = plan;
  return [
    `Agent definition: ${record.name} (${record.host})`,
    `Source: ${record.sourceId} ${record.sourcePath}`,
    `Destination: ${record.destination}`,
    effect[plan.outcome],
    ...[...record.createdDirectories].reverse().map((directory) => `Remove directory if empty: ${directory}`),
  ];
}

/** The path below the Host agents directory, validated as plain segments because the Source path is untrusted. */
function destinationSegments(candidate: AgentCandidate): readonly string[] {
  const directory = HOST_DIRECTORIES.find((entry) => entry.host === candidate.host)!.directory;
  const marker = candidate.path.startsWith(directory) ? 0 : candidate.path.indexOf(`/${directory}`) + 1;
  const hasMarker = marker > 0 || candidate.path.startsWith(directory);
  const segments = hasMarker ? candidate.path.slice(marker + directory.length).split("/") : [];
  if (segments.length === 0 || segments.some((segment) => segment === "" || segment === "." || segment === ".." || /[\\\0:]/u.test(segment))) {
    throw new Error(`Agent definition path ${JSON.stringify(candidate.path)} is invalid: it must be a plain path below the ${candidate.host} agents directory`);
  }
  return segments;
}

/** The directories of `segments` below `hostRoot` that do not exist yet; an existing link or non-directory is refused. */
async function missingDirectories(
  hostRoot: string,
  segments: readonly string[],
): Promise<{ readonly createdDirectories: readonly string[]; readonly parentExists: boolean }> {
  let rootExists = true;
  try {
    if (!(await stat(hostRoot)).isDirectory()) throw new Error(`${hostRoot} is not a directory`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    rootExists = false;
  }
  const missing: string[] = [];
  let current = hostRoot;
  let exists = rootExists;
  for (const segment of segments) {
    current = path.join(current, segment);
    if (exists) {
      try {
        const information = await lstat(current);
        if (information.isSymbolicLink()) throw new Error(`${current} is a symbolic link; Agent definitions are never written through links`);
        if (!information.isDirectory()) throw new Error(`${current} is not a directory`);
        continue;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        exists = false;
      }
    }
    missing.push(current);
  }
  return { createdDirectories: missing, parentExists: exists };
}

/** Content of a regular file, undefined when absent; a link or other entry is refused. */
async function readRegularFile(file: string): Promise<Buffer | undefined> {
  try {
    const information = await lstat(file);
    if (!information.isFile()) throw new Error(`${file} is a symbolic link or not a regular file; it is never read, written or removed`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  return readFile(file);
}

async function pathExists(target: string): Promise<boolean> {
  return stat(target).then(() => true, () => false);
}

function isStrictlyInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

function assertLexicallyInside(hostRoot: string, target: string): void {
  if (!isStrictlyInside(hostRoot, target)) {
    throw new Error(`${target} is not inside the Host agents directory ${hostRoot}; nothing outside it is read, written or removed`);
  }
}

async function assertInside(hostRoot: string, target: string): Promise<void> {
  assertLexicallyInside(hostRoot, target);
  await assertContainedBelow(hostRoot, target).catch((error: unknown) => {
    throw new Error(`${target} is not inside the Host agents directory ${hostRoot}: ${error instanceof Error ? error.message : String(error)}`);
  });
}

function sha256(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}
