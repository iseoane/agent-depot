import { mkdir, readFile, rmdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";

import type { AgentHost } from "./agent-discovery.js";
import { isLockContention, writeFileAtomically } from "./atomic-file.js";

/** One Agent definition file that Agent Depot wrote and may remove. */
export interface ManagedAgent {
  readonly sourceId: string;
  /** POSIX path of the definition file in the Source snapshot. */
  readonly sourcePath: string;
  readonly host: AgentHost;
  readonly name: string;
  /** Absolute path of the installed file. */
  readonly destination: string;
  /** sha256 hex of the content Agent Depot installed. */
  readonly digest: string;
  /** Directories below the Host agents directory that the install created, outermost first. */
  readonly createdDirectories: readonly string[];
}

export class AgentStateError extends Error {
  constructor(statePath: string, reason: string) {
    super(`Agent state at ${JSON.stringify(statePath)} is invalid: ${reason}. The file was not modified; inspect or repair it before retrying.`);
    this.name = "AgentStateError";
  }
}

const LOCK_TIMEOUT_MS = 5_000;
const LOCK_RETRY_MS = 10;
const HOSTS: readonly string[] = ["claude", "codex", "opencode"];
const DIGEST = /^[0-9a-f]{64}$/u;

/** The one writer of `agents.json`, kept beside the Package state. */
export class AgentStateStore {
  readonly path: string;

  constructor(stateDirectory: string) {
    this.path = path.join(stateDirectory, "agents.json");
  }

  /** Records in file order. A missing file is an empty list. */
  async list(): Promise<readonly ManagedAgent[]> {
    return this.locked(() => readAgentStateFile(this.path));
  }

  /** Replaces the record of the same Host and destination, or appends. */
  async upsert(record: ManagedAgent): Promise<void> {
    await this.locked(async () => {
      const others = (await readAgentStateFile(this.path)).filter((entry) => !sameFile(entry, record.host, record.destination));
      await this.write([...others, record]);
    });
  }

  async drop(host: AgentHost, destination: string): Promise<void> {
    await this.locked(async () => {
      const current = await readAgentStateFile(this.path);
      const remaining = current.filter((entry) => !sameFile(entry, host, destination));
      if (remaining.length !== current.length) await this.write(remaining);
    });
  }

  private async write(records: readonly ManagedAgent[]): Promise<void> {
    await mkdir(path.dirname(this.path), { recursive: true });
    await writeFileAtomically(this.path, `${JSON.stringify({ version: 1, agents: records }, null, 2)}\n`);
  }

  private async locked<T>(action: () => Promise<T>): Promise<T> {
    const lockPath = `${this.path}.lock`;
    await mkdir(path.dirname(this.path), { recursive: true });
    const deadline = Date.now() + LOCK_TIMEOUT_MS;
    for (;;) {
      try {
        await mkdir(lockPath);
        break;
      } catch (error) {
        if (!isLockContention(error)) throw error;
        if (Date.now() >= deadline) {
          throw new Error(`Agent state at ${JSON.stringify(this.path)} is busy; no changes were made. Retry after the other process finishes.`);
        }
        await delay(LOCK_RETRY_MS);
      }
    }
    try {
      return await action();
    } finally {
      await rmdir(lockPath);
    }
  }
}

/** Reads and validates `agents.json` without taking the lock or creating anything; a missing file is an empty list. */
export async function readAgentStateFile(statePath: string): Promise<readonly ManagedAgent[]> {
  let contents: string;
  try {
    contents = await readFile(statePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(contents);
  } catch (error) {
    throw new AgentStateError(statePath, `malformed JSON (${error instanceof Error ? error.message : "unparseable"})`);
  }
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.agents)) {
    throw new AgentStateError(statePath, "expected version 1 with an agents list");
  }
  return value.agents.map((entry, index) => parseRecord(entry, index, statePath));
}

function parseRecord(value: unknown, index: number, statePath: string): ManagedAgent {
  const fail = (reason: string): never => {
    throw new AgentStateError(statePath, `agents[${index}] ${reason}`);
  };
  if (!isRecord(value)) return fail("is not an object");
  const text = (key: string): string => {
    const field = value[key];
    return typeof field === "string" && field !== "" ? field : fail(`has no ${key}`);
  };
  const host = text("host");
  if (!HOSTS.includes(host)) fail(`has unsupported host ${JSON.stringify(host)}`);
  const digest = text("digest");
  if (!DIGEST.test(digest)) fail("has a malformed digest");
  const destination = text("destination");
  if (!path.isAbsolute(destination)) fail("has a relative destination");
  const directories = value.createdDirectories;
  if (!Array.isArray(directories) || !directories.every((entry) => typeof entry === "string" && path.isAbsolute(entry))) {
    fail("has malformed createdDirectories");
  }
  return {
    sourceId: text("sourceId"),
    sourcePath: text("sourcePath"),
    host: host as AgentHost,
    name: text("name"),
    destination,
    digest,
    createdDirectories: directories as string[],
  };
}

function sameFile(entry: ManagedAgent, host: AgentHost, destination: string): boolean {
  return entry.host === host && entry.destination === destination;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
