import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { AGENT_DEPOT_PACKAGE_VERSION } from "../src/project-manifest.js";

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url));

/** Runs the compiled CLI with `directory` as the system temporary directory, where Node keeps its default cache. */
function runNode(args: readonly string[], directory: string, extra: NodeJS.ProcessEnv = {}) {
  const env: NodeJS.ProcessEnv = { ...process.env, TMPDIR: directory, TMP: directory, TEMP: directory };
  delete env.NODE_COMPILE_CACHE;
  delete env.NODE_DISABLE_COMPILE_CACHE;
  return promisify(execFile)(process.execPath, [...args], { env: { ...env, ...extra } });
}

test("the CLI enables Node's compile cache unless the user disables it, and a failure does not stop it", async () => {
  const root = await mkdtemp(join(tmpdir(), "agent-depot-compile-cache-"));
  try {
    const cache = join(root, "node-compile-cache");

    await runNode([CLI, "--version"], root, { NODE_DISABLE_COMPILE_CACHE: "1" });
    assert.equal(existsSync(cache), false, "disabled by the user");

    await runNode([CLI, "--version"], root);
    assert.equal(existsSync(cache), true, "enabled by default");

    await rm(cache, { recursive: true });
    await writeFile(cache, "a file where the cache directory would go");
    const { stdout, stderr } = await runNode([CLI, "--version"], root);
    assert.equal(stdout.trim(), AGENT_DEPOT_PACKAGE_VERSION);
    assert.equal(stderr, "");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("importing the CLI module does not enable the compile cache", async () => {
  const root = await mkdtemp(join(tmpdir(), "agent-depot-compile-cache-"));
  try {
    const script = `await import(${JSON.stringify(pathToFileURL(CLI).href)}); console.log(String((await import("node:module")).getCompileCacheDir()));`;
    const { stdout } = await runNode(["--input-type=module", "-e", script], root);
    assert.equal(stdout.trim(), "undefined");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
