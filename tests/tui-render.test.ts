import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { GitSourceSnapshotAccess, sourceIdForUrl, type GitSnapshotCommandRunner, type GitSource } from "../src/git-source.js";
import { createSourceRefreshSession } from "../src/source-refresh-session.js";
import { BUILT_IN_SOURCE, type SourceOperations } from "../src/sources.js";
import { finishRunningRefreshes } from "../src/tui/render.js";

const url = "https://github.com/example/quit.git";
const source: GitSource = { id: sourceIdForUrl(url), kind: "git", url };
const WAITING_MESSAGE = "Waiting for the Source refreshes still running to finish…\n";

/** Refreshes stay pending until `finish` is called, so a refresh can be running when the TUI exits. */
function heldRefreshes() {
  const finishers: Array<() => void> = [];
  const hold = () => new Promise<GitSource>((resolve) => {
    finishers.push(() => resolve(source));
  });
  const operations: SourceOperations = {
    async addGitSource() {
      throw new Error("unused");
    },
    async listSources() {
      return [BUILT_IN_SOURCE, source];
    },
    refreshSource: hold,
    refreshProjectSource: hold,
    async selectSources() {
      throw new Error("unused");
    },
  };
  return { operations, finishAll: () => finishers.forEach((finish) => finish()) };
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

test("quitting waits for a running Source refresh and says so", async () => {
  const { operations, finishAll } = heldRefreshes();
  const session = createSourceRefreshSession(operations);
  session.refreshInBackground([source]);
  const messages: string[] = [];
  let done = false;

  const finishing = finishRunningRefreshes(session, (message) => messages.push(message)).then(() => {
    done = true;
  });
  await tick();
  assert.deepEqual(messages, [WAITING_MESSAGE]);
  assert.equal(done, false);

  finishAll();
  await finishing;
  assert.equal(done, true);
});

test("quitting with no Source refresh running neither waits nor prints", async () => {
  const { operations } = heldRefreshes();
  const session = createSourceRefreshSession(operations);
  const messages: string[] = [];

  await finishRunningRefreshes(session, (message) => messages.push(message));

  assert.deepEqual(messages, []);
});

test("quitting after the Source refreshes finished neither waits nor prints", async () => {
  const { operations, finishAll } = heldRefreshes();
  const session = createSourceRefreshSession(operations);
  session.refreshInBackground([source]);
  const messages: string[] = [];
  finishAll();
  await session.settled();

  await finishRunningRefreshes(session, (message) => messages.push(message));

  assert.deepEqual(messages, []);
});

test("quitting during a content download waits for it, says so and opens no credential prompt", { timeout: 5_000 }, async () => {
  const cachePath = await mkdtemp(path.join(tmpdir(), "agent-depot-quit-"));
  await mkdir(path.join(cachePath, source.id.slice(4)), { recursive: true });
  const objectId = "a".repeat(40);
  const prompts: (string | undefined)[] = [];
  let fail: (() => void) | undefined;
  const runner: GitSnapshotCommandRunner = {
    async run(_command, args) {
      return args.includes("ls-tree") ? `100644 blob ${objectId}\tskill/SKILL.md\0` : `${objectId}\n`;
    },
    async runBinary(_command, args, options) {
      if (args.includes("--batch-check")) return Buffer.from(`${objectId} missing\n`);
      prompts.push(options?.env?.GIT_TERMINAL_PROMPT);
      if (prompts.length > 1) return Buffer.alloc(0);
      return new Promise<Uint8Array>((_resolve, reject) => { fail = () => reject(new Error("authentication required")); });
    },
  };
  try {
    const read = new GitSourceSnapshotAccess({ cachePath, runner }).readSkillTree(source, "skill").then(() => "read", () => "failed");
    while (fail === undefined) await new Promise((resolve) => setTimeout(resolve, 5));
    const messages: string[] = [];
    let done = false;
    const finishing = finishRunningRefreshes(createSourceRefreshSession(heldRefreshes().operations), (message) => messages.push(message))
      .then((restore: unknown) => { done = true; return restore; });
    await tick();
    assert.deepEqual(messages, ["Waiting for the Source file downloads still running to finish…\n"]);
    assert.equal(done, false);
    fail();
    const restore = await finishing;
    assert.equal(await read, "failed");
    assert.deepEqual(prompts, ["0"], "only the silent attempt ran");
    if (typeof restore === "function") restore();
  } finally {
    fail?.();
    await rm(cachePath, { recursive: true, force: true });
  }
});
