import { lstat, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createAppOperations } from "./app-flow.js";
import { cachePathForSource, defaultGitSourceCachePath } from "./git-source.js";
import { defaultPackageStateDirectory, PackageStateError, PackageStateStore, readPackageStateFile } from "./package-state.js";
import { AGENT_DEPOT_PACKAGE_NAME } from "./project-manifest.js";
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

function finding(area: DoctorArea, id: string, severity: DoctorSeverity, message: string, action: string): DoctorFinding {
  return { area, id, severity, message, action };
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
    `If no other agent-depot process is running, remove the directory ${JSON.stringify(lockPath)}.`)];
}

async function checkSources(context: DoctorContext): Promise<readonly DoctorFinding[]> {
  const locks = await staleLockFindings("sources", context.sourceStatePath);
  try {
    await readSourceStateFile(context.sourceStatePath);
  } catch (error) {
    if (!(error instanceof SourceStateError)) throw error;
    return [finding("sources", "sources.invalid-state", "error", error.message,
      `Repair or delete ${JSON.stringify(context.sourceStatePath)}, then re-add your Sources with \`agent-depot source add <url>\`.`), ...locks];
  }
  return locks;
}

async function checkPackages(context: DoctorContext): Promise<readonly DoctorFinding[]> {
  const statePath = new PackageStateStore(context.packageStateDirectory).path;
  const locks = await staleLockFindings("packages", statePath);
  try {
    await readPackageStateFile(statePath);
  } catch (error) {
    if (!(error instanceof PackageStateError)) throw error;
    return [finding("packages", "packages.invalid-state", "error", error.message,
      `Repair or delete ${JSON.stringify(statePath)}; Packages already installed in their Hosts are not changed by removing it.`), ...locks];
  }
  return locks;
}

/** A complete bare mirror, as `git clone --mirror` leaves it. */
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
        `The cache of Source ${source.id} at ${JSON.stringify(cachePath)} is not a complete Git mirror.`,
        `Delete ${JSON.stringify(cachePath)} and run \`agent-depot source refresh ${source.id}\` to clone it again.`));
    }
  }
  const names = await readdir(context.sourceCachePath).catch((): string[] => []);
  for (const name of names.filter((candidate) => candidate.endsWith(".tmp") || candidate.endsWith(".lock"))) {
    const leftover = path.join(context.sourceCachePath, name);
    findings.push(finding("cache", "cache.leftover", "warning",
      `${JSON.stringify(leftover)} was left by a refresh that did not finish, or is still running.`,
      `If no agent-depot process is running, delete ${JSON.stringify(leftover)}.`));
  }
  return findings;
}

/** The user-global Skill directories Hosts read: the shared `.agents` root and Claude's own. */
const GLOBAL_SKILL_DIRECTORIES = [[".agents", "skills"], [".claude", "skills"]] as const;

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
        `Remove the link ${JSON.stringify(entry)}, or restore its target and install the Skill again.`));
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

const CHECKS: readonly DoctorCheck[] = [
  { area: "sources", run: checkSources },
  { area: "packages", run: checkPackages },
  { area: "cache", run: checkCache },
  { area: "skills", run: checkSkillLinks },
  { area: "apps", run: checkAppRecipes },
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
    packageName: options.packageName ?? AGENT_DEPOT_PACKAGE_NAME ?? "@iseoane/agent-depot",
    packageRoot: options.packageRoot ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."),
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
      return [{
        area: check.area,
        id: `${check.area}.check-failed`,
        severity: "error",
        message: `The ${check.area} check could not complete: ${error instanceof Error ? error.message : String(error)}`,
        action: "Fix the cause named above and run `agent-depot doctor` again.",
      }];
    }
  }));
  const findings = results.flat();
  return { ok: findings.every((finding) => finding.severity !== "error"), findings };
}
