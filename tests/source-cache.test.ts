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
import { defaultSourceStatePath, SourceStateStore } from "../src/source-state.js";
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
  await mkdir(path.join(s.copy(URL_A), "agent-depot-history", "objects"), { recursive: true });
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

/** A registered Source with a copy, and the user-global Skill records of `skills` with their installed files. */
async function registered(s: Awaited<ReturnType<typeof sandbox>>, skills: readonly string[] = []) {
  await writeCopy(s.copy(URL_A), URL_A);
  sourceRecords(s.state, [URL_A], skills);
  for (const [index] of skills.entries()) {
    const installed = path.join(s.root, "home", ".agents", "skills", `s${index}`);
    await mkdir(installed, { recursive: true });
    await writeFile(path.join(installed, "SKILL.md"), "skill");
  }
  return sourceIdForUrl(URL_A);
}

const registeredIds = async (s: Awaited<ReturnType<typeof sandbox>>) => (await s.operations.listSources()).map((source) => source.id).slice(1);

test("source remove previews the deletion of an unused copy and deletes it only with --yes", async (t) => {
  const s = await sandbox(t);
  const id = await registered(s);

  const preview = await s.run(["source", "remove", id]);
  assert.match(preview.out, /Cached copy: will be deleted \(2\.0 KiB\)/u);
  assert.match(preview.out, /project that uses .*refresh/iu);
  assert.equal(await exists(s.copy(URL_A)), true);

  const { code, out } = await s.run(["source", "remove", id, "--yes"]);
  assert.equal(code, 0);
  assert.match(out, /Deleted the cached copy \(2\.0 KiB\)/u);
  assert.deepEqual(await readdir(s.cache), []);
});

test("source remove keeps the copy of a kept Skill and deletes it when the Skill is removed too", async (t) => {
  const s = await sandbox(t);
  const id = await registered(s, [URL_A]);
  const kept = await s.run(["source", "remove", id, "--yes"]);
  assert.equal(kept.code, 0, kept.err);
  assert.match(kept.out, /Cached copy: kept \(2\.0 KiB\), used by user-global Skill skills\/s0/u);
  assert.equal(await exists(s.copy(URL_A)), true);

  const again = await sandbox(t);
  await registered(again, [URL_A]);
  const removed = await again.run(["source", "remove", id, "--all", "--yes"]);
  assert.equal(removed.code, 0, removed.err);
  assert.match(removed.out, /Cached copy: will be deleted/u);
  assert.equal(await exists(again.copy(URL_A)), false);
});

for (const [user, record, expected] of [
  ["Package selection", packageRecord, /kept \(2\.0 KiB\), used by Package /u],
  ["managed Agent definition", agentRecord, /kept \(2\.0 KiB\), used by Agent definition helper \(claude\)/u],
  ["user-global Skill whose record writes the URL differently", (state: string, url: string) => sourceRecords(state, [URL_A], [url]), /used by user-global Skill/u],
] as const) {
  test(`source remove keeps the copy that a ${user} uses`, async (t) => {
    const s = await sandbox(t);
    const id = await registered(s);
    record(s.state, "HTTPS://Example.TEST/skills/a/");

    const { code, out } = await s.run(["source", "remove", id, "--yes"]);

    assert.equal(code, 0);
    assert.match(out, expected);
    assert.deepEqual(await registeredIds(s), []);
    assert.equal(await exists(s.copy(URL_A)), true);
  });
}

for (const file of ["packages.json", "agents.json"]) {
  test(`source remove with an unreadable ${file} removes the Source, keeps the copy and says why`, async (t) => {
    const s = await sandbox(t);
    const id = await registered(s);
    await writeFile(path.join(s.state, file), "{");

    const { code, out } = await s.run(["source", "remove", id, "--yes"]);

    assert.equal(code, 0);
    assert.match(out, new RegExp(`Cached copy: kept; .*${file}.* is unreadable`, "u"));
    assert.deepEqual(await registeredIds(s), []);
    assert.equal(await exists(s.copy(URL_A)), true);
  });
}

test("source remove saves a copy that is recorded between the preview and the deletion", async (t) => {
  const s = await sandbox(t);
  const id = await registered(s);

  const { code, out } = await s.run(["source", "remove", id, "--yes"], (line) => {
    if (line.startsWith("Cached copy:")) agentRecord(s.state, URL_A);
  });

  assert.equal(code, 0);
  assert.match(out, /Kept the cached copy, now used by Agent definition helper/u);
  assert.equal(await exists(s.copy(URL_A)), true);
});

test("a failed deletion does not undo source remove and names source prune", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async (t) => {
  const s = await sandbox(t);
  const id = await registered(s);
  // Nothing can be created or renamed in a cache without write permission.
  await chmod(s.cache, 0o500);
  try {
    const { code, out } = await s.run(["source", "remove", id, "--yes"]);

    assert.equal(code, 0);
    assert.match(out, /The cached copy remains: .*source prune/u);
    assert.deepEqual(await registeredIds(s), []);
    assert.equal(await exists(s.copy(URL_A)), true);
  } finally {
    await chmod(s.cache, 0o700);
  }
});

test("operations name a cache to delete from only when the cache and the records come from one configuration", () => {
  // Constructing operations reads and writes nothing; these paths are never opened.
  const statePath = path.join(tmpdir(), "agent-depot-never-opened", "sources.json");
  const cachePath = path.join(tmpdir(), "agent-depot-never-opened", "cache");
  const gitAccess = new GitSourceAccessAdapter({ cachePath });

  assert.equal(createSourceOperations({ statePath }).sourceCache, undefined);
  assert.equal(createSourceOperations({ gitAccess }).sourceCache, undefined);
  assert.equal(createSourceOperations({ statePath, gitAccess: new GitSourceAccessAdapter() }).sourceCache, undefined, "the adapter's default cache");
  assert.equal(createSourceOperations({ stateStore: new SourceStateStore(), gitAccess }).sourceCache, undefined, "the store's default path");
  assert.equal(createSourceOperations({ statePath, gitAccess, gitCachePath: `${cachePath}-other` }).sourceCache, undefined);
  assert.equal(createSourceOperations({ statePath, gitAccess }).sourceCache?.cachePath, cachePath);
  assert.notEqual(createSourceOperations().sourceCache, undefined);

  // The environment can decide the state path whatever the home is (APPDATA on Windows): the records are then the default ones.
  const homeDirectory = path.dirname(statePath);
  const usesDefaultRecords = defaultSourceStatePath(process.env, process.platform, homeDirectory) === defaultSourceStatePath();
  assert.equal(createSourceOperations({ homeDirectory }).sourceCache !== undefined, usesDefaultRecords);
});
