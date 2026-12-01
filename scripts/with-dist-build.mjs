#!/usr/bin/env node
// Rebuilds dist/ and runs one command against it while holding an exclusive
// lock, so verification checks that rebuild or read dist/ (test, e2e, pack)
// never see another check's half-written output when they run concurrently.
// Usage: node scripts/with-dist-build.mjs <command> [args...]
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const DEFAULT_LOCK = path.join(root, ".dist-build.lock");

function ownerAlive(lockPath) {
  let pid;
  try {
    pid = Number(readFileSync(path.join(lockPath, "pid"), "utf8"));
  } catch {
    return true; // Owner is still writing its pid; treat as held.
  }
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

/** Runs `task` while holding a directory lock; reclaims a lock whose owner process is gone. */
export async function withLock(lockPath, task, { pollMs = 200 } = {}) {
  for (;;) {
    try {
      mkdirSync(lockPath);
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (!ownerAlive(lockPath)) {
        rmSync(lockPath, { recursive: true, force: true });
        continue;
      }
      await delay(pollMs);
    }
  }
  try {
    writeFileSync(path.join(lockPath, "pid"), String(process.pid));
    return await task();
  } finally {
    rmSync(lockPath, { recursive: true, force: true });
  }
}

function build() {
  rmSync(path.join(root, "dist"), { recursive: true, force: true });
  return spawnSync(process.execPath, [path.join(root, "node_modules/typescript/bin/tsc")], { cwd: root, stdio: "inherit" }).status ?? 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2);
  if (!command) {
    console.error("usage: node scripts/with-dist-build.mjs <command> [args...]");
    process.exit(2);
  }
  const status = await withLock(DEFAULT_LOCK, () => {
    const built = build();
    if (built !== 0) return built;
    return spawnSync(command === "node" ? process.execPath : command, args, { cwd: root, stdio: "inherit" }).status ?? 1;
  });
  process.exit(status);
}
