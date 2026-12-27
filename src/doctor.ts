import { access, constants, lstat, readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

import { createAppOperations } from "./app-flow.js";
import { cachePathForSource, defaultGitSourceCachePath } from "./git-source.js";
import { defaultPackageStateDirectory, PackageStateError, PackageStateStore, readPackageStateFile } from "./package-state.js";
import { PACKAGE_HOSTS } from "./package-model.js";
import { AGENT_DEPOT_PACKAGE_NAME, AGENT_DEPOT_PACKAGE_ROOT, HOST_PROJECT_DIRECTORIES } from "./project-manifest.js";
import { readSourceCategoriesFile, sourceCategoriesPath, SourceCategoryStateError } from "./source-categories.js";
import { defaultSourceStatePath, readSourceStateFile, SourceStateError } from "./source-state.js";

export type DoctorArea = "install" | "sources" | "packages" | "cache" | "skills" | "apps" | "hosts";
export type DoctorSeverity = "error" | "warning";

export interface DoctorFinding {
  readonly area: DoctorArea;
  readonly id: string;
  readonly severity: DoctorSeverity;
  readonly message: string;
  /** The concrete next step the user can take. */
  readonly action: string;
  /** Set when `doctor --fix` can repair this finding by removing one path; absent from the JSON report. */
  readonly repair?: DoctorRepairTarget;
}

/** A path to remove and the directory it was found under, which bounds the removal. */
export interface DoctorRepairTarget {
  readonly root: string;
  readonly path: string;
  /** The path is a link whose target is gone; a link that resolves again is left alone. */
  readonly requireDangling?: true;
}

export interface DoctorReport {
  /** False when any finding is an error; warnings alone keep it true. */
  readonly ok: boolean;
  readonly findings: readonly DoctorFinding[];
}

/** Everything the checks read; every location is injectable so tests never touch real user state. */
export interface DoctorOptions {
  readonly homeDirectory?: string;
  readonly environment?: NodeJS.ProcessEnv;
  readonly platform?: NodeJS.Platform;
  readonly packageName?: string;
  /** Root directory of the running Agent Depot package. */
  readonly packageRoot?: string;
  readonly sourceStatePath?: string;
  readonly packageStateDirectory?: string;
  readonly sourceCachePath?: string;
  readonly recipesDirectory?: string;
}

interface DoctorContext {
  readonly homeDirectory: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly packageName: string;
  readonly packageRoot: string;
  readonly sourceStatePath: string;
  readonly packageStateDirectory: string;
  readonly sourceCachePath: string;
  readonly recipesDirectory: string;
}

interface DoctorCheck {
  readonly area: DoctorArea;
  readonly run: (context: DoctorContext) => Promise<readonly DoctorFinding[]>;
}

function finding(area: DoctorArea, id: string, severity: DoctorSeverity, message: string, action: string, repair?: DoctorRepairTarget): DoctorFinding {
  return repair === undefined ? { area, id, severity, message, action } : { area, id, severity, message, action, repair };
}

function checkFailedFinding(area: DoctorArea, error: unknown): DoctorFinding {
  return finding(area, `${area}.check-failed`, "error",
    `The ${area} check could not complete: ${error instanceof Error ? error.message : String(error)}`,
    "Fix the cause named above and run `agent-depot doctor` again.");
}

async function exists(candidate: string): Promise<boolean> {
  return lstat(candidate).then(() => true, () => false);
}

/** The state-file lock is a directory; one left behind by a crashed process blocks writers until it is removed. */
async function staleLockFindings(area: DoctorArea, statePath: string): Promise<readonly DoctorFinding[]> {
  const lockPath = `${statePath}.lock`;
  if (!(await exists(lockPath))) return [];
  return [finding(area, `${area}.stale-lock`, "warning",
    `The lock ${JSON.stringify(lockPath)} exists; another Agent Depot process may be running, or one stopped without releasing it.`,
    `If no other agent-depot process is running, remove the directory ${JSON.stringify(lockPath)}.`,
    { root: path.dirname(statePath), path: lockPath })];
}

async function checkSources(context: DoctorContext): Promise<readonly DoctorFinding[]> {
  return [...await checkSourceState(context), ...await checkSourceCategories(context)];
}

async function checkSourceState(context: DoctorContext): Promise<readonly DoctorFinding[]> {
  const locks = await staleLockFindings("sources", context.sourceStatePath);
  try {
    await readSourceStateFile(context.sourceStatePath);
  } catch (error) {
    if (!(error instanceof SourceStateError)) return [...locks, checkFailedFinding("sources", error)];
    return [finding("sources", "sources.invalid-state", "error", error.message,
      `Repair or delete ${JSON.stringify(context.sourceStatePath)}, then re-add your Sources with \`agent-depot source add <url>\`.`), ...locks];
  }
  return locks;
}

async function checkSourceCategories(context: DoctorContext): Promise<readonly DoctorFinding[]> {
  const statePath = sourceCategoriesPath(context.sourceStatePath);
  const locks = await staleLockFindings("sources", statePath);
  try {
    await readSourceCategoriesFile(statePath);
  } catch (error) {
    if (!(error instanceof SourceCategoryStateError)) return [...locks, checkFailedFinding("sources", error)];
    return [finding("sources", "sources.invalid-categories", "error", error.message,
      `Repair or delete ${JSON.stringify(statePath)}; deleting it brings back the starter categories with no Source in them.`), ...locks];
  }
  return locks;
}

async function checkPackages(context: DoctorContext): Promise<readonly DoctorFinding[]> {
  const statePath = new PackageStateStore(context.packageStateDirectory).path;
  const locks = await staleLockFindings("packages", statePath);
  try {
    await readPackageStateFile(statePath);
  } catch (error) {
    if (!(error instanceof PackageStateError)) return [...locks, checkFailedFinding("packages", error)];
    return [finding("packages", "packages.invalid-state", "error", error.message,
      `Repair or delete ${JSON.stringify(statePath)}; Packages already installed in their Hosts are not changed by removing it.`), ...locks];
  }
  return locks;
}

/** A complete bare repository: a light copy, or a full mirror made by an earlier version. */
async function isGitMirror(cachePath: string): Promise<boolean> {
  const entries = await readdir(cachePath).catch((): string[] => []);
  return ["HEAD", "objects", "refs"].every((name) => entries.includes(name));
}

async function checkCache(context: DoctorContext): Promise<readonly DoctorFinding[]> {
  const findings: DoctorFinding[] = [];
  // An unreadable Source state is the sources check's finding; there is nothing to match caches against.
  const state = await readSourceStateFile(context.sourceStatePath).catch(() => undefined);
  for (const source of state?.gitSources ?? []) {
    const cachePath = cachePathForSource(context.sourceCachePath, source);
    const stat = await lstat(cachePath).catch(() => undefined);
    if (stat === undefined) continue;
    if (!stat.isDirectory() || !(await isGitMirror(cachePath))) {
      findings.push(finding("cache", "cache.corrupt-mirror", "error",
        `The cache of Source ${source.id} at ${JSON.stringify(cachePath)} is not a complete Git repository.`,
        `Delete ${JSON.stringify(cachePath)} and run \`agent-depot source refresh ${source.id}\` to clone it again.`,
        { root: context.sourceCachePath, path: cachePath }));
    }
  }
  const names = await readdir(context.sourceCachePath).catch((): string[] => []);
  for (const name of names.filter((candidate) => candidate.endsWith(".tmp") || candidate.endsWith(".lock"))) {
    const leftover = path.join(context.sourceCachePath, name);
    findings.push(finding("cache", "cache.leftover", "warning",
      `${JSON.stringify(leftover)} was left by a refresh or download that did not finish, or is still running.`,
      `If no agent-depot process is running, delete ${JSON.stringify(leftover)}.`,
      { root: context.sourceCachePath, path: leftover }));
  }
  return findings;
}

/** The user-global Skill directories Hosts read: the shared `.agents` root and Claude's own. */
const GLOBAL_SKILL_DIRECTORIES = [[".agents", "skills"], [HOST_PROJECT_DIRECTORIES.claude, "skills"]] as const;

async function checkSkillLinks(context: DoctorContext): Promise<readonly DoctorFinding[]> {
  const findings: DoctorFinding[] = [];
  for (const segments of GLOBAL_SKILL_DIRECTORIES) {
    const directory = path.join(context.homeDirectory, ...segments);
    const names = await readdir(directory).catch((): string[] => []);
    for (const name of names.sort()) {
      const entry = path.join(directory, name);
      const isLink = (await lstat(entry).catch(() => undefined))?.isSymbolicLink() === true;
      if (!isLink || (await stat(entry).catch(() => undefined)) !== undefined) continue;
      findings.push(finding("skills", "skills.broken-link", "warning",
        `The Skill link ${JSON.stringify(entry)} points to a path that no longer exists.`,
        `Remove the link ${JSON.stringify(entry)}, or restore its target and install the Skill again.`,
        { root: directory, path: entry, requireDangling: true }));
    }
  }
  return findings;
}

async function checkAppRecipes(context: DoctorContext): Promise<readonly DoctorFinding[]> {
  const apps = createAppOperations({
    homeDirectory: context.homeDirectory,
    platform: context.platform,
    recipesDirectory: context.recipesDirectory,
  });
  return (await apps.load()).flatMap((entry) => entry.error === undefined ? [] : [
    finding("apps", "apps.invalid-recipe", "error",
      `The App recipe ${JSON.stringify(entry.file)} is invalid: ${entry.error}`,
      `Fix the recipe and check it with \`agent-depot app validate ${entry.file}\`, or delete the file.`),
  ]);
}

/** Every distinct executable called `name` on the injected PATH, in PATH order. */
async function findOnPath(name: string, context: DoctorContext): Promise<readonly string[]> {
  const windows = context.platform === "win32";
  const suffixes = windows ? [".cmd", ".exe", ""] : [""];
  const found: string[] = [];
  const seen = new Set<string>();
  for (const directory of (context.environment.PATH ?? "").split(path.delimiter)) {
    if (!path.isAbsolute(directory)) continue;
    for (const suffix of suffixes) {
      const candidate = path.join(directory, name + suffix);
      if (!(await stat(candidate).then((entry) => entry.isFile(), () => false))) continue;
      if (!windows && await access(candidate, constants.X_OK).then(() => false, () => true)) continue;
      const identity = await realpath(candidate).catch(() => candidate);
      if (!seen.has(identity)) {
        seen.add(identity);
        found.push(candidate);
      }
      break;
    }
  }
  return found;
}

async function checkInstall(context: DoctorContext): Promise<readonly DoctorFinding[]> {
  const findings: DoctorFinding[] = [];
  const [scope = "", name = ""] = context.packageName.split("/");
  const scopeDirectory = path.dirname(context.packageRoot);
  const nodeModules = path.dirname(scopeDirectory);
  const windows = context.platform === "win32";
  const libDirectory = path.dirname(nodeModules);
  const isGlobalInstall = path.basename(context.packageRoot) === name && path.basename(scopeDirectory) === scope
    && path.basename(nodeModules) === "node_modules" && (windows || path.basename(libDirectory) === "lib");
  if (isGlobalInstall) {
    const reinstall = `npm install --global ${context.packageName}@latest`;
    const shim = windows ? path.join(libDirectory, "agent-depot.cmd") : path.join(path.dirname(libDirectory), "bin", "agent-depot");
    if (!(await exists(shim))) {
      findings.push(finding("install", "install.missing-shim", "error",
        `The global install has no \`agent-depot\` command: ${JSON.stringify(shim)} is missing.`,
        `Run \`${reinstall}\` (or \`npx ${context.packageName}@latest doctor\` if this command is not available).`));
    }
    // npm parks the previous copy in a dot-prefixed sibling while it replaces a package, and an interrupted run leaves it.
    for (const entry of (await readdir(scopeDirectory).catch((): string[] => [])).filter((candidate) => candidate.startsWith(`.${name}-`))) {
      const leftover = path.join(scopeDirectory, entry);
      findings.push(finding("install", "install.staging-dir", "warning",
        `npm left the staging directory ${JSON.stringify(leftover)} from an interrupted install.`,
        `Delete ${JSON.stringify(leftover)}, then run \`${reinstall}\` if the command misbehaves.`,
        { root: scopeDirectory, path: leftover }));
    }
  }
  const onPath = await findOnPath("agent-depot", context);
  if (onPath.length > 1) {
    findings.push(finding("install", "install.multiple-on-path", "warning",
      `Several different \`agent-depot\` executables are on PATH: ${onPath.join(", ")}. The first one wins.`,
      "Uninstall the copies you do not use, or reorder PATH so the one you want comes first."));
  }
  return findings;
}

async function checkHostClis(context: DoctorContext): Promise<readonly DoctorFinding[]> {
  const recorded = await readPackageStateFile(new PackageStateStore(context.packageStateDirectory).path).catch(() => undefined);
  const findings: DoctorFinding[] = [];
  for (const host of PACKAGE_HOSTS) {
    const directory = HOST_PROJECT_DIRECTORIES[host];
    const inUse = recorded?.packages.some((record) => record.selection.host === host) === true
      || await exists(path.join(context.homeDirectory, directory));
    if (!inUse || (await findOnPath(host, context)).length > 0) continue;
    findings.push(finding("hosts", "hosts.cli-missing", "warning",
      `The Host CLI ${JSON.stringify(host)} is not on PATH, but this machine uses that Host.`,
      `Install the ${host} CLI or add its directory to PATH; Package operations for ${host} need it.`));
  }
  return findings;
}

const CHECKS: readonly DoctorCheck[] = [
  { area: "install", run: checkInstall },
  { area: "sources", run: checkSources },
  { area: "packages", run: checkPackages },
  { area: "cache", run: checkCache },
  { area: "skills", run: checkSkillLinks },
  { area: "apps", run: checkAppRecipes },
  { area: "hosts", run: checkHostClis },
];

function resolveContext(options: DoctorOptions): DoctorContext {
  const homeDirectory = path.resolve(options.homeDirectory ?? homedir());
  const environment = options.environment ?? process.env;
  const platform = options.platform ?? process.platform;
  const sourceStatePath = options.sourceStatePath ?? defaultSourceStatePath(environment, platform, homeDirectory);
  return {
    homeDirectory,
    environment,
    platform,
    packageName: options.packageName ?? AGENT_DEPOT_PACKAGE_NAME ?? "",
    packageRoot: options.packageRoot ?? AGENT_DEPOT_PACKAGE_ROOT,
    sourceStatePath,
    packageStateDirectory: options.packageStateDirectory ?? defaultPackageStateDirectory(environment, platform, homeDirectory),
    sourceCachePath: options.sourceCachePath ?? defaultGitSourceCachePath(environment, platform, homeDirectory),
    recipesDirectory: options.recipesDirectory ?? path.join(path.dirname(sourceStatePath), "apps"),
  };
}

/**
 * Runs every check against local state only: no network, no Source refresh, no Host CLI spawn
 * and no filesystem write. A check that throws becomes an error finding so it cannot hide the others.
 */
export async function runDoctor(options: DoctorOptions = {}): Promise<DoctorReport> {
  const context = resolveContext(options);
  const results = await Promise.all(CHECKS.map(async (check): Promise<readonly DoctorFinding[]> => {
    try {
      return await check.run(context);
    } catch (error) {
      return [checkFailedFinding(check.area, error)];
    }
  }));
  const findings = results.flat();
  return { ok: findings.every((finding) => finding.severity !== "error"), findings };
}
