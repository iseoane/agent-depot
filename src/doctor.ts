import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { defaultGitSourceCachePath } from "./git-source.js";
import { defaultPackageStateDirectory } from "./package-state.js";
import { AGENT_DEPOT_PACKAGE_NAME } from "./project-manifest.js";
import { defaultSourceStatePath } from "./source-state.js";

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

const CHECKS: readonly DoctorCheck[] = [];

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
