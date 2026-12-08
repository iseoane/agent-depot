import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";

import { compareAppVersions } from "./app-version.js";
import { createPortableExecutableResolver, type PortableExecutableResolver } from "./executable-resolution.js";
import { runProcess, type ProcessRunResult } from "./process-runner.js";

const REGISTRY_URL = "https://registry.npmjs.org";
const MAX_REGISTRY_RESPONSE_BYTES = 8 * 1024;
const MAX_NPM_STDERR_BYTES = 16 * 1024;
const COMMAND_TIMEOUT_MS = 30_000;
// A global install takes over 30 s on slow disks; killing npm mid-reify leaves a half-applied install.
const INSTALL_TIMEOUT_MS = 10 * 60_000;

export type SelfUpdateStatus =
  | { readonly kind: "unsupported"; readonly reason: string; readonly installer?: "mise" }
  | { readonly kind: "current"; readonly current: string; readonly latest: string }
  | { readonly kind: "ahead"; readonly current: string; readonly latest: string }
  | { readonly kind: "available"; readonly current: string; readonly latest: string };

export interface SelfUpdateOperations {
  check(): Promise<SelfUpdateStatus>;
  apply(version: string): Promise<void>;
}

export interface SelfUpdateOptions {
  readonly packageName: string;
  readonly packageVersion: string;
  readonly packageRoot: string;
  readonly platform?: NodeJS.Platform;
  /** Environment read for `MISE_DATA_DIR`; defaults to `process.env`. */
  readonly env?: NodeJS.ProcessEnv;
  readonly resolveExecutable?: PortableExecutableResolver;
  readonly run?: (executable: string, args: readonly string[], options?: {
    readonly captureStdout?: boolean;
    readonly maxOutputBytes?: number;
    readonly maxStderrBytes?: number;
    readonly timeoutMs?: number;
  }) => Promise<ProcessRunResult>;
  readonly fetch?: typeof globalThis.fetch;
}

function compareVersions(left: string, right: string): number {
  const comparison = compareAppVersions(left, right);
  if (comparison === undefined) throw new Error(`Invalid semantic version comparison ${JSON.stringify(left)} and ${JSON.stringify(right)}`);
  return comparison;
}

async function latestVersion(fetcher: typeof globalThis.fetch, packageName: string): Promise<string> {
  const encodedName = encodeURIComponent(packageName).replace(/^%40/u, "@");
  const response = await fetcher(`${REGISTRY_URL}/${encodedName}/latest`, {
    signal: AbortSignal.timeout(10_000),
    credentials: "omit",
    redirect: "error",
  });
  if (!response.ok) throw new Error(`npm registry returned HTTP ${response.status}`);
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REGISTRY_RESPONSE_BYTES) {
    throw new Error("npm registry response exceeded the size limit");
  }
  if (!response.body) throw new Error("npm registry response did not include a body");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let responseBytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      responseBytes += chunk.value.byteLength;
      if (responseBytes > MAX_REGISTRY_RESPONSE_BYTES) {
        await reader.cancel();
        throw new Error("npm registry response exceeded the size limit");
      }
      chunks.push(chunk.value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = Buffer.concat(chunks).toString("utf8");
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    throw new Error("npm registry returned invalid JSON");
  }
  if (typeof payload !== "object" || payload === null || !("version" in payload) || typeof payload.version !== "string") {
    throw new Error("npm registry response did not contain a version");
  }
  compareVersions(payload.version, payload.version);
  return payload.version;
}

function successfulStdout(result: ProcessRunResult): string | undefined {
  if (result.code !== 0 || result.signal !== null || result.timedOut || result.outputTooLarge) return undefined;
  return result.stdout.toString("utf8").trim();
}

function isNpmCli(target: string | undefined): target is string {
  return target !== undefined && path.basename(target) === "npm-cli.js" && path.basename(path.dirname(target)) === "bin" && path.basename(path.dirname(path.dirname(target))) === "npm";
}

interface NpmGlobalInstallation {
  readonly npm: string;
  readonly globalRoot: string;
  readonly installedPackagePath: string;
}

const NOT_NPM_GLOBAL = "this CLI is not verified in npm's global package directory";
const MISE_INSTALL = "this CLI was installed by mise, not in npm's global package directory";

/**
 * True when `realRoot` sits in mise's npm backend, `<data dir>/installs/npm-<name>/<version>/...`, where the data directory is
 * `MISE_DATA_DIR` or any directory named `mise` (its default on every platform ends in `mise`).
 */
function isMiseInstall(realRoot: string, miseDataDir: string | undefined, platform: NodeJS.Platform): boolean {
  const pathApi = platform === "win32" ? path.win32 : path.posix;
  const segments = realRoot.split(/[\\/]+/u);
  const dataDir = miseDataDir === undefined || miseDataDir === "" ? undefined : pathApi.resolve(miseDataDir);
  const same = (left: string, right: string) => platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
  return segments.some((segment, index) => {
    if (segment !== "installs" || index === 0 || !(segments[index + 1] ?? "").startsWith("npm-")) return false;
    const parent = segments.slice(0, index).join(pathApi.sep) || pathApi.sep;
    return same(segments[index - 1] ?? "", "mise") || (dataDir !== undefined && same(pathApi.resolve(parent), dataDir));
  });
}

function installRecovery(packageName: string, version: string): string {
  return `the global install may be incomplete; recover with: npm install -g ${packageName}@${version}`;
}

export function createSelfUpdateOperations(options: SelfUpdateOptions): SelfUpdateOperations {
  const resolveExecutable = options.resolveExecutable ?? createPortableExecutableResolver();
  const platform = options.platform ?? process.platform;
  const run = options.run ?? runProcess;
  const fetcher = options.fetch ?? globalThis.fetch;
  const env = options.env ?? process.env;

  async function unsupportedReason(): Promise<SelfUpdateStatus & { readonly kind: "unsupported" }> {
    const realRoot = await realpath(options.packageRoot).catch(() => undefined);
    // Canonicalize MISE_DATA_DIR like the package root, so links and Windows short names compare equal.
    const dataDir = env.MISE_DATA_DIR ? await realpath(env.MISE_DATA_DIR).catch(() => env.MISE_DATA_DIR) : undefined;
    return realRoot !== undefined && isMiseInstall(realRoot, dataDir, platform)
      ? { kind: "unsupported", reason: MISE_INSTALL, installer: "mise" }
      : { kind: "unsupported", reason: NOT_NPM_GLOBAL };
  }

  async function npmGlobalInstallation(): Promise<NpmGlobalInstallation | undefined> {
    const npm = await resolveExecutable("npm");
    if (npm.blocked || npm.executable === undefined) return undefined;
    // On Windows npm resolves to an `npm.cmd` shim; verify the npm-cli.js that ships next to it instead.
    const verifiedFile = platform === "win32" && path.basename(npm.executable).toLowerCase() === "npm.cmd"
      ? path.join(path.dirname(npm.executable), "node_modules", "npm", "bin", "npm-cli.js")
      : npm.executable;
    let target = await realpath(verifiedFile).catch(() => undefined);
    // mise replaces `<prefix>/bin/npm` with a script that runs `<prefix>/lib/node_modules/npm/bin/npm-cli.js`.
    if (!isNpmCli(target) && platform !== "win32" && target !== undefined && path.basename(npm.executable) === "npm") {
      target = await realpath(path.join(path.dirname(target), "..", "lib", "node_modules", "npm", "bin", "npm-cli.js")).catch(() => undefined);
    }
    if (!isNpmCli(target)) return undefined;
    let rootResult: ProcessRunResult;
    try {
      rootResult = await run(npm.executable, ["root", "--global", "--silent", "--logs-max=0", "--no-update-notifier"], {
        captureStdout: true,
        maxOutputBytes: 4096,
        maxStderrBytes: MAX_NPM_STDERR_BYTES,
        timeoutMs: COMMAND_TIMEOUT_MS,
      });
    } catch {
      return undefined;
    }
    const globalRoot = successfulStdout(rootResult);
    if (globalRoot === undefined || !path.isAbsolute(globalRoot)) return undefined;
    const installedPackagePath = path.join(globalRoot, ...options.packageName.split("/"));
    const installedPackage = await lstat(installedPackagePath).catch(() => undefined);
    if (installedPackage === undefined || !installedPackage.isDirectory()) return undefined;
    const actualRoot = await realpath(options.packageRoot).catch(() => undefined);
    const reportedRoot = await realpath(installedPackagePath).catch(() => undefined);
    return actualRoot !== undefined && actualRoot === reportedRoot ? { npm: npm.executable, globalRoot, installedPackagePath } : undefined;
  }

  /** npm's global bin directory is `<prefix>` on Windows and `<prefix>/bin` elsewhere; the global root sits one or two levels below the prefix. */
  function globalBinDirectory(globalRoot: string): string {
    return platform === "win32" ? path.dirname(globalRoot) : path.join(path.dirname(path.dirname(globalRoot)), "bin");
  }

  /** Names what a finished install failed to leave behind, or undefined when the installed package and its bin shims match `version`. */
  async function installProblem(installation: NpmGlobalInstallation, version: string): Promise<string | undefined> {
    const problems: string[] = [];
    const manifest = await readFile(path.join(installation.installedPackagePath, "package.json"), "utf8").catch(() => undefined);
    let installedVersion: unknown;
    try {
      installedVersion = manifest === undefined ? undefined : (JSON.parse(manifest) as { version?: unknown }).version;
    } catch {
      installedVersion = undefined;
    }
    if (installedVersion !== version) problems.push(`installed version is ${typeof installedVersion === "string" ? installedVersion : "unreadable"}, expected ${version}`);
    const binDirectory = globalBinDirectory(installation.globalRoot);
    const shims = platform === "win32" ? ["agent-depot", "agent-depot.cmd", "agent-depot.ps1"] : ["agent-depot"];
    const missing: string[] = [];
    for (const shim of shims) {
      if (await lstat(path.join(binDirectory, shim)).then(() => false, () => true)) missing.push(shim);
    }
    if (missing.length > 0) problems.push(`missing bin shims in ${binDirectory}: ${missing.join(", ")}`);
    return problems.length === 0 ? undefined : problems.join("; ");
  }

  /** Leftover npm staging directories (`.agent-depot-*`) next to the installed package. */
  async function stagingDirectories(installedPackagePath: string): Promise<string[]> {
    const parent = path.dirname(installedPackagePath);
    const prefix = `.${path.basename(installedPackagePath)}-`;
    const entries = await readdir(parent).catch(() => [] as string[]);
    return entries.filter((entry) => entry.startsWith(prefix)).map((entry) => path.join(parent, entry));
  }


  return {
    async check(): Promise<SelfUpdateStatus> {
      compareVersions(options.packageVersion, options.packageVersion);
      const installation = await npmGlobalInstallation();
      if (installation === undefined) return unsupportedReason();
      const latest = await latestVersion(fetcher, options.packageName);
      const comparison = compareVersions(latest, options.packageVersion);
      if (comparison === 0) return { kind: "current", current: options.packageVersion, latest };
      if (comparison < 0) return { kind: "ahead", current: options.packageVersion, latest };
      return { kind: "available", current: options.packageVersion, latest };
    },
    async apply(version: string): Promise<void> {
      let comparison: number;
      try {
        comparison = compareVersions(version, options.packageVersion);
      } catch {
        throw new Error(`Refusing invalid Agent Depot version ${JSON.stringify(version)}`);
      }
      if (comparison <= 0) throw new Error(`Refusing to downgrade Agent Depot from ${options.packageVersion} to ${version}`);
      const installation = await npmGlobalInstallation();
      if (installation === undefined) throw new Error((await unsupportedReason()).reason);
      const result = await run(installation.npm, [
        "install", "--global", "--no-audit", "--no-fund", "--no-update-notifier", "--logs-max=0", "--ignore-scripts", "--prefer-online",
        "--registry=https://registry.npmjs.org/", `${options.packageName}@${version}`,
      ], { maxStderrBytes: MAX_NPM_STDERR_BYTES, timeoutMs: INSTALL_TIMEOUT_MS });
      let failure: string | undefined;
      if (result.code !== 0 || result.signal !== null || result.timedOut || result.outputTooLarge) {
        const detail = result.timedOut ? "timed out" : result.outputTooLarge ? "produced too much output" : result.signal ? `stopped by ${result.signal}` : `exited with code ${result.code ?? "unknown"}`;
        failure = `npm global update ${detail}${result.stderr ? `: ${result.stderr.trim()}` : ""}`;
      } else {
        const problem = await installProblem(installation, version);
        if (problem !== undefined) failure = `npm global update finished but ${problem}`;
      }
      if (failure === undefined) return;
      const leftovers = await stagingDirectories(installation.installedPackagePath);
      const staging = leftovers.length > 0 ? `\nLeftover npm staging directories (remove them after recovering): ${leftovers.join(", ")}` : "";
      throw new Error(`${failure}\n${installRecovery(options.packageName, version)}${staging}`);
    },
  };
}
