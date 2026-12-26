import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { AgentStateStore } from "../src/agent-state.js";
import { WINDOWS_RENAME_ATTEMPTS, isLockContention, removeLockDirectory } from "../src/atomic-file.js";
import { PackageStateStore } from "../src/package-state.js";
import { SourceStateStore } from "../src/source-state.js";

const failure = (code: string) => Object.assign(new Error(code), { code });

test("an existing lock directory is contention on every platform", () => {
  for (const platform of ["linux", "win32"] as const) assert.equal(isLockContention(failure("EEXIST"), platform), true);
});

test("EPERM and EACCES are contention only on Windows, where mkdir fails that way while a rmdir completes", () => {
  for (const code of ["EPERM", "EACCES"]) {
    assert.equal(isLockContention(failure(code), "win32"), true, code);
    assert.equal(isLockContention(failure(code), "linux"), false, code);
  }
});

test("other failures and non-errors are not contention", () => {
  assert.equal(isLockContention(failure("ENOENT"), "win32"), false);
  assert.equal(isLockContention("EEXIST", "win32"), false);
  assert.equal(isLockContention(undefined, "win32"), false);
});

function removal(platform: NodeJS.Platform, failures: number, code: string) {
  const calls = { rmdir: 0 };
  return {
    calls,
    deps: {
      platform,
      rmdir: async () => {
        calls.rmdir += 1;
        if (calls.rmdir <= failures) throw failure(code);
      },
      delay: async () => undefined,
    },
  };
}

test("releasing a lock retries a transient Windows refusal, so a finished change neither fails nor stays locked", async () => {
  for (const code of ["EPERM", "EACCES", "EBUSY"]) {
    const { calls, deps } = removal("win32", 2, code);
    await removeLockDirectory("lock", deps);
    assert.equal(calls.rmdir, 3, code);
  }
});

test("releasing a lock reports a persistent Windows refusal, and any other failure at once", async () => {
  const persistent = removal("win32", Infinity, "EPERM");
  await assert.rejects(removeLockDirectory("lock", persistent.deps), { code: "EPERM" });
  assert.equal(persistent.calls.rmdir, WINDOWS_RENAME_ATTEMPTS);
  for (const [platform, code] of [["win32", "ENOENT"], ["linux", "EPERM"]] as const) {
    const once = removal(platform, Infinity, code);
    await assert.rejects(removeLockDirectory("lock", once.deps), { code });
    assert.equal(once.calls.rmdir, 1, platform);
  }
});

// The three waits run together, so the test takes one lock timeout.
test("each state store gives up on a held lock with its own busy message", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "agent-depot-held-lock-"));
  try {
    const source = new SourceStateStore(path.join(directory, "sources.json"));
    const agent = new AgentStateStore(directory);
    const packages = new PackageStateStore(directory);
    for (const store of [source, agent, packages]) await mkdir(`${store.path}.lock`);
    const busy = (name: string, file: string) => ({
      message: `${name} state at ${JSON.stringify(file)} is busy; no changes were made. Retry after the other process finishes.`,
    });

    await Promise.all([
      assert.rejects(source.load(), { name: "SourceStateLockError", ...busy("Source", source.path) }),
      assert.rejects(agent.list(), busy("Agent", agent.path)),
      assert.rejects(packages.list(), { name: "PackageStateLockError", ...busy("Package", packages.path) }),
    ]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
