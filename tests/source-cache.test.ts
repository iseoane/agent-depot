import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";

import { runCli } from "../src/cli.js";
import { GitSourceAccessAdapter, sourceIdForUrl } from "../src/git-source.js";
import { runProcess } from "../src/process-runner.js";
import { createSourceOperations } from "../src/sources.js";
import { deferCleanup } from "./test-cleanup.js";

// Every path these tests write or delete is inside the test's own temporary directory.
const URL_A = "https://example.test/skills/a";
const URL_B = "https://example.test/skills/b";

const nameOf = (url: string): string => sourceIdForUrl(url).slice("git:".length);
const exists = (target: string): Promise<boolean> => lstat(target).then(() => true, () => false);

async function sandbox(t: TestContext) {
  const root = await mkdtemp(path.join(tmpdir(), "agent-depot-source-cache-"));
  deferCleanup(t, () => rm(root, { recursive: true, force: true }));
  const cache = path.join(root, "cache");
  const state = path.join(root, "state");
  await mkdir(cache);
  await mkdir(state);
  const operations = createSourceOperations({
    statePath: path.join(state, "sources.json"),
    gitAccess: new GitSourceAccessAdapter({ cachePath: cache }),
  });
  const run = async (argv: string[], onLine: (line: string) => void = () => undefined) => {
    const lines: string[] = [];
    const errors: string[] = [];
    const code = await runCli(argv, {
      operations,
      homeDirectory: path.join(root, "home"),
      stdout: (line) => { lines.push(line); onLine(line); },
      stderr: (line) => errors.push(line),
    });
    return { code, out: lines.join("\n"), err: errors.join("\n") };
  };
  return { root, cache, state, operations, run, copy: (url: string) => path.join(cache, nameOf(url)) };
}

/** A directory shaped like a copy, `bytes` long in total, whose Git configuration names `url`. */
async function writeCopy(directory: string, url: string, bytes = 2048): Promise<void> {
  await mkdir(directory, { recursive: true });
  const config = `[remote "origin"]\n\turl = ${url}\n`;
  await writeFile(path.join(directory, "config"), config);
  await writeFile(path.join(directory, "data"), "x".repeat(bytes - Buffer.byteLength(config)));
}

const sourceRecords = (state: string, gitSources: readonly string[], skills: readonly string[] = []): void => {
  writeFileSync(path.join(state, "sources.json"), JSON.stringify({
    version: 1,
    gitSources: gitSources.map((url) => ({ id: sourceIdForUrl(url), kind: "git", url })),
    userGlobalInstallations: skills.map((url, index) => ({
      source: { kind: "external", url },
      path: `skills/s${index}`,
      version: { policy: "latest" },
      hosts: ["pi"],
      installation: { path: `.agents/skills/s${index}`, adopted: false },
    })),
  }));
};

const packageRecord = (state: string, url: string): void => {
  writeFileSync(path.join(state, "packages.json"), JSON.stringify({
    version: 1,
    packages: [{
      selection: { host: "pi", root: "", source: { kind: "external", url }, version: { policy: "latest" } },
      installId: "bundle",
      verifiedAt: "2026-01-01T00:00:00.000Z",
    }],
  }));
};

const agentRecord = (state: string, url: string): void => {
  writeFileSync(path.join(state, "agents.json"), JSON.stringify({
    version: 1,
    agents: [{
      sourceId: sourceIdForUrl(url), sourcePath: ".claude/agents/helper.md", host: "claude", name: "helper",
      destination: path.join(state, "helper.md"), digest: "0".repeat(64), createdDirectories: [],
    }],
  }));
};

test("source prune without --yes lists each unused copy with its URL and size and changes nothing", async (t) => {
  const s = await sandbox(t);
  await writeCopy(s.copy(URL_A), URL_A);
  await writeCopy(s.copy(URL_B), URL_B, 1024);
  sourceRecords(s.state, [URL_B]);
  const before = await readdir(s.root, { recursive: true });

  const { code, out, err } = await s.run(["source", "prune"]);

  assert.equal(code, 1);
  assert.match(err, /rerun with --yes/u);
  assert.match(out, new RegExp(`${nameOf(URL_A)}  ${URL_A}  2\\.0 KiB`, "u"));
  assert.match(out, /Total: 1 copy, 2\.0 KiB/u);
  assert.match(out, /project that uses .*refresh/iu);
  assert.doesNotMatch(out, new RegExp(nameOf(URL_B), "u"));
  assert.deepEqual(await readdir(s.root, { recursive: true }), before);
});

test("source prune --yes deletes a refreshed copy of a removed Source and keeps a registered one", async (t) => {
  const s = await sandbox(t);
  const upstream = path.join(s.root, "upstream");
  const git = async (...args: string[]) => {
    const result = await runProcess("git", args, {});
    assert.equal(result.code, 0, result.stderr);
  };
  await git("init", "-q", "-b", "main", upstream);
  await git("-C", upstream, "-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-qm", "one", "--allow-empty");
  const rewrite = `url.${pathToFileURL(upstream).href}.insteadOf`;
  Object.assign(process.env, {
    GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: rewrite, GIT_CONFIG_VALUE_0: URL_A, GIT_CONFIG_KEY_1: rewrite, GIT_CONFIG_VALUE_1: URL_B,
  });
  t.after(() => {
    for (const key of ["COUNT", "KEY_0", "VALUE_0", "KEY_1", "VALUE_1"]) delete process.env[`GIT_CONFIG_${key}`];
  });
  for (const url of [URL_A, URL_B]) {
    const source = await s.operations.addGitSource(url);
    await s.operations.refreshSource(source.id);
  }
  await s.operations.removeGitSource!(sourceIdForUrl(URL_A));

  const { code, out } = await s.run(["source", "prune", "--yes"]);

  assert.equal(code, 0);
  assert.match(out, new RegExp(`${nameOf(URL_A)}  ${URL_A}  `, "u"));
  assert.match(out, new RegExp(`Deleted ${nameOf(URL_A)}`, "u"));
  assert.deepEqual(await readdir(s.cache), [nameOf(URL_B)]);
});

test("source prune keeps a copy that any kind of record uses, however the record writes the URL", async (t) => {
  const s = await sandbox(t);
  const used = ["registered", "skill", "package", "agent"].map((kind) => `https://example.test/used/${kind}`);
  const spelled = (url: string) => `${url.replace("https://example.test", "HTTPS://Example.TEST")}/`;
  for (const url of [...used, URL_A]) await writeCopy(s.copy(url), url);
  sourceRecords(s.state, [used[0]!], [spelled(used[1]!)]);
  packageRecord(s.state, spelled(used[2]!));
  agentRecord(s.state, spelled(used[3]!));

  const { code } = await s.run(["source", "prune", "--yes"]);

  assert.equal(code, 0);
  assert.deepEqual((await readdir(s.cache)).sort(), used.map(nameOf).sort());
});

test("source prune saves a copy that is recorded between the preview and the deletion", async (t) => {
  const s = await sandbox(t);
  await writeCopy(s.copy(URL_A), URL_A);
  await writeCopy(s.copy(URL_B), URL_B);

  const { code, out } = await s.run(["source", "prune", "--yes"], (line) => {
    if (line.startsWith("Total:")) sourceRecords(s.state, [], [URL_A]);
  });

  assert.equal(code, 0);
  assert.match(out, new RegExp(`Kept ${nameOf(URL_A)}: .*user-global Skill`, "u"));
  assert.deepEqual(await readdir(s.cache), [nameOf(URL_A)]);
});

for (const file of ["sources.json", "packages.json", "agents.json"]) {
  test(`source prune deletes nothing when ${file} is unreadable, and names it`, async (t) => {
    const s = await sandbox(t);
    await writeCopy(s.copy(URL_A), URL_A);
    await writeFile(path.join(s.state, file), "{");

    const { code, err } = await s.run(["source", "prune", "--yes"]);

    assert.equal(code, 1);
    assert.ok(err.includes(file), err);
    assert.deepEqual(await readdir(s.cache), [nameOf(URL_A)]);
  });
}

test("source prune never deletes links, files, other names, locks or temporary directories", async (t) => {
  const s = await sandbox(t);
  const outside = path.join(s.root, "outside");
  await writeCopy(outside, URL_A);
  await symlink(outside, s.copy(URL_A), "junction");
  await writeFile(s.copy(URL_B), "a file with a valid name");
  const kept = ["not-a-copy", `${"a".repeat(24)}.lock`, `${"b".repeat(24)}.1.tmp`, "C".repeat(24)];
  for (const name of kept) await mkdir(path.join(s.cache, name));
  await writeCopy(s.copy("https://example.test/unused"), "https://example.test/unused");

  const { code } = await s.run(["source", "prune", "--yes"]);

  assert.equal(code, 0);
  assert.deepEqual((await readdir(s.cache)).sort(), [...kept, nameOf(URL_A), nameOf(URL_B)].sort());
  assert.deepEqual((await readdir(outside)).sort(), ["config", "data"]);
});

test("source prune keeps a copy whose lock is held and reports it as busy", async (t) => {
  const s = await sandbox(t);
  await writeCopy(s.copy(URL_A), URL_A);
  await writeCopy(s.copy(URL_B), URL_B);
  await mkdir(`${s.copy(URL_A)}.lock`);
  await writeFile(path.join(`${s.copy(URL_A)}.lock`, "owner.json"),
    JSON.stringify({ pid: process.pid, hostname: hostname(), startedAt: new Date().toISOString(), id: "held" }));

  const { code, out } = await s.run(["source", "prune", "--yes"]);

  assert.equal(code, 1);
  assert.match(out, new RegExp(`Kept ${nameOf(URL_A)}: busy`, "u"));
  assert.equal(await readFile(path.join(s.copy(URL_A), "config"), "utf8"), `[remote "origin"]\n\turl = ${URL_A}\n`);
  assert.equal(await exists(s.copy(URL_B)), false);
});

test("source prune goes on after a copy it cannot delete and exits with a failure", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async (t) => {
  const s = await sandbox(t);
  await writeCopy(s.copy(URL_A), URL_A);
  await writeCopy(s.copy(URL_B), URL_B);
  // A directory without write permission cannot be emptied.
  const stuck = path.join(s.copy(URL_A), "stuck");
  await mkdir(stuck);
  await writeFile(path.join(stuck, "file"), "");
  await chmod(stuck, 0o500);
  try {
    const { code, out } = await s.run(["source", "prune", "--yes"]);

    assert.equal(code, 1);
    assert.match(out, new RegExp(`Failed ${nameOf(URL_A)}: .*doctor --fix`, "u"));
    assert.match(out, new RegExp(`Deleted ${nameOf(URL_B)}`, "u"));
    assert.equal(await exists(s.copy(URL_B)), false);
  } finally {
    // The copy was renamed; its directory must be writable again for the sandbox to be removed.
    for (const name of await readdir(s.cache)) await chmod(path.join(s.cache, name, "stuck"), 0o700);
  }
});

test("source prune shows a URL it cannot trust as unknown and prints no control character", async (t) => {
  const s = await sandbox(t);
  await writeCopy(s.copy(URL_A), URL_B);
  await writeCopy(s.copy(URL_B), "https://example.test/\u001b[2Jother");

  const { out } = await s.run(["source", "prune"]);

  assert.match(out, new RegExp(`${nameOf(URL_A)}  unknown  `, "u"));
  assert.match(out, new RegExp(`${nameOf(URL_B)}  unknown  `, "u"));
  assert.ok(!out.includes("\u001b"));
});

test("source prune succeeds with a message when the cache is empty or missing", async (t) => {
  const s = await sandbox(t);
  for (const prepare of [async () => undefined, () => rm(s.cache, { recursive: true })]) {
    await prepare();
    const { code, out } = await s.run(["source", "prune"]);
    assert.equal(code, 0);
    assert.match(out, /No unused Source copies/u);
  }
  assert.equal(await exists(s.cache), false);
});
