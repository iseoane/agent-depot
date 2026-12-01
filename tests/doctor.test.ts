import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { runCli } from "../src/cli.js";
import { isolateUserState } from "./state-home.js";

interface Sandbox {
  readonly home: string;
  readonly stateDirectory: string;
  readonly cacheDirectory: string;
}

/** A pristine home with state, cache and PATH pinned inside it, restored afterwards. */
async function withSandbox(body: (sandbox: Sandbox) => Promise<void>): Promise<void> {
  const home = await mkdtemp(path.join(tmpdir(), "agent-depot-doctor-"));
  const { stateDirectory, restore } = isolateUserState(home);
  const previousPath = process.env.PATH;
  process.env.PATH = path.join(home, "empty-bin");
  try {
    await body({ home, stateDirectory, cacheDirectory: path.join(home, ".cache", "agent-depot", "git-sources") });
  } finally {
    process.env.PATH = previousPath;
    restore();
    await rm(home, { recursive: true, force: true });
  }
}

async function doctor(home: string, ...args: string[]): Promise<{ code: number; stdout: string[]; stderr: string[] }> {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await runCli(["doctor", ...args], { homeDirectory: home, stdout: (line) => stdout.push(line), stderr: (line) => stderr.push(line) });
  return { code, stdout, stderr };
}

test("doctor --json on a pristine home reports ok with no findings", async () => {
  await withSandbox(async ({ home }) => {
    const result = await doctor(home, "--json");
    assert.equal(result.code, 0);
    assert.deepEqual(JSON.parse(result.stdout.join("\n")), { ok: true, findings: [] });
  });
});
