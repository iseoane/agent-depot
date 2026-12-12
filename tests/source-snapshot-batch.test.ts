import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { GitSourceSnapshotAccess, sourceIdForUrl, type GitSnapshotCommandRunner } from "../src/git-source.js";
import { runProcess } from "../src/process-runner.js";
import { decodeSnapshotBatch, MAX_SNAPSHOT_ENTRIES, reuseSourceSnapshot } from "../src/source-snapshot.js";

type Input = { readonly maxOutputBytes?: number; readonly stdin?: Uint8Array };
class CountingRunner implements GitSnapshotCommandRunner {
  readonly calls: string[][] = [];
  async run(command: string, args: readonly string[], options?: Input): Promise<string> {
    return Buffer.from(await this.runBinary(command, args, options)).toString("utf8");
  }
  async runBinary(command: string, args: readonly string[], options?: Input): Promise<Uint8Array> {
    this.calls.push([...args]);
    const result = await runProcess(command, args, { ...options, captureStdout: true });
    assert.equal(result.outputTooLarge, false);
    assert.equal(result.code, 0, result.stderr);
    return result.stdout;
  }
}
async function fixture(run: (root: string, mirror: string, source: { id: string; kind: "git"; url: string }) => Promise<void>) {
  const root = await mkdtemp(path.join(tmpdir(), "depot-batch-"));
  const url = "https://github.com/example/batch";
  const source = { id: sourceIdForUrl(url), kind: "git" as const, url };
  const mirror = path.join(root, "cache", source.id.slice(4));
  const git = async (...args: string[]) => {
    const result = await runProcess("git", args, { cwd: root });
    assert.equal(result.code, 0, result.stderr);
  };
  try {
    await git("init", "-q", "-b", "main");
    for (const name of ["alpha", "omega", "deprecated/hidden"]) {
      await mkdir(path.join(root, name), { recursive: true });
      await writeFile(path.join(root, name, "SKILL.md"), `---\nname: ${name}\n---\ná\u0000tail\n`);
    }
    await writeFile(path.join(root, "README.md"), "not part of the snapshot");
    await git("add", ".");
    await git("-c", "user.name=test", "-c", "user.email=test@example.test", "commit", "-qm", "fixture");
    await git("clone", "--quiet", "--mirror", root, mirror);
    await run(root, mirror, source);
  } finally { await rm(root, { recursive: true, force: true }); }
}

test("Source snapshot preserves bytes and exclusions with one batch, not per-file processes", async () => {
  await fixture(async (root, mirror, source) => {
    const runner = new CountingRunner();
    const access = new GitSourceSnapshotAccess({ cachePath: path.join(root, "cache"), runner });
    assert.deepEqual(await access.readSnapshot(source), ["alpha", "omega"].map(name => ({
      path: `${name}/SKILL.md`, content: `---\nname: ${name}\n---\ná\u0000tail\n`,
    })));
    assert.equal(runner.calls.filter(args => args.includes("show")).length, 0, "no child per file");
    assert.equal(runner.calls.filter(args => args.includes("--batch")).length, 1);
    assert.ok(mirror.endsWith(source.id.slice(4)));
  });
});

test("Source snapshots coalesce across readers but re-resolve changed commits", async () => {
  await fixture(async (root, mirror, source) => {
    const runner = new CountingRunner();
    const options = { cachePath: path.join(root, "cache"), runner };
    const first = new GitSourceSnapshotAccess(options);
    const second = new GitSourceSnapshotAccess(options);
    const values = await Promise.all([first.readSnapshot(source), second.readSnapshot(source)]);
    assert.deepEqual(values[0], values[1]);
    assert.deepEqual(await second.readSnapshot(source), values[0]);
    assert.equal(runner.calls.filter(args => args.includes("ls-tree")).length, 1, "same immutable snapshot read once");
    await writeFile(path.join(root, "alpha", "SKILL.md"), "changed manifest");
    for (const args of [["add", "alpha/SKILL.md"], ["-c", "user.name=test", "-c", "user.email=test@example.test", "commit", "-qm", "changed"]]) {
      assert.equal((await runProcess("git", args, { cwd: root })).code, 0);
    }
    assert.equal((await runProcess("git", ["--git-dir", mirror, "fetch", "--quiet", root, "main:refs/heads/main"])).code, 0);
    assert.equal((await first.readSnapshot(source))[0].content, "changed manifest");
    assert.equal(runner.calls.filter(args => args.includes("ls-tree")).length, 2);
  });
});

test("batch framing refuses missing, mismatched, truncated and trailing objects", () => {
  const id = "a".repeat(40);
  const entries = [{ path: "a/SKILL.md", objectId: id }];
  for (const output of ["", `${id} missing\n`, `${"b".repeat(40)} blob 0\n\n`,
    `${id} tree 0\n\n`, `${id} blob -1\n`,
    `${id} blob 2\nx\n`, `${id} blob 0\n\nextra`, `${id} blob 1\ná\n`,
    Buffer.concat([Buffer.from([0xe1]), Buffer.from(`${id.slice(1)} blob 0\n\n`)])]) {
    assert.throws(() => decodeSnapshotBatch(Buffer.from(output), entries), /Git batch/);
  }
  assert.deepEqual(decodeSnapshotBatch(Buffer.from(`${id} blob 0\n\n`), entries), [{ path: "a/SKILL.md", content: "" }]);
});

test("a batch blob over the per-file limit is refused naming its path, size and the 16 MiB limit", () => {
  const id = "a".repeat(40);
  const entries = [{ path: "big/vendor.cjs", objectId: id }];
  assert.throws(
    () => decodeSnapshotBatch(Buffer.from(`${id} blob 16777217\n`), entries),
    /big\/vendor\.cjs is 16777217 bytes; the limit is 16777216 bytes \(16 MiB\)/,
  );
});

async function commitAndMirror(root: string, mirror: string): Promise<void> {
  const identity = ["-c", "user.name=test", "-c", "user.email=test@example.test"];
  for (const args of [["add", "."], [...identity, "commit", "-qm", "large"]]) {
    assert.equal((await runProcess("git", args, { cwd: root })).code, 0);
  }
  assert.equal((await runProcess("git", ["--git-dir", mirror, "fetch", "--quiet", root, "main:refs/heads/main"])).code, 0);
}

test("a Skill file between 2 MiB and 16 MiB is read, one above 16 MiB is refused with its path, size and limit", async () => {
  await fixture(async (root, mirror, source) => {
    const access = new GitSourceSnapshotAccess({ cachePath: path.join(root, "cache") });
    await mkdir(path.join(root, "big"));
    await writeFile(path.join(root, "big", "SKILL.md"), "---\nname: big\n---\n");
    await writeFile(path.join(root, "big", "vendor.cjs"), Buffer.alloc(10 * 1024 * 1024, 97));
    await commitAndMirror(root, mirror);
    const files = await access.readSkillTree(source, "big");
    assert.equal(files.find(file => file.path === "big/vendor.cjs")?.content.byteLength, 10 * 1024 * 1024);

    await writeFile(path.join(root, "big", "vendor.cjs"), Buffer.alloc(17 * 1024 * 1024, 97));
    await commitAndMirror(root, mirror);
    await assert.rejects(
      access.readSkillTree(source, "big"),
      /big\/vendor\.cjs is 17825792 bytes; the limit is 16777216 bytes \(16 MiB\)/,
    );
  });
});

test("a Skill tree above the 32 MiB total is still refused", async () => {
  await fixture(async (root, mirror, source) => {
    const access = new GitSourceSnapshotAccess({ cachePath: path.join(root, "cache") });
    await mkdir(path.join(root, "big"));
    await writeFile(path.join(root, "big", "SKILL.md"), "---\nname: big\n---\n");
    for (const [index, byte] of [98, 99, 100].entries()) {
      await writeFile(path.join(root, "big", `part${index}.bin`), Buffer.alloc(15 * 1024 * 1024, byte));
    }
    await commitAndMirror(root, mirror);
    await assert.rejects(
      access.readSkillTree(source, "big"),
      /Selected Skill tree exceeds the safe total size limit: 47185938 bytes; the limit is 33554432 bytes \(32 MiB\)/,
    );
  });
});

test("an oversized file is named with its size and limit even when the tree is too large to batch-read", async () => {
  await fixture(async (root, mirror, source) => {
    const access = new GitSourceSnapshotAccess({ cachePath: path.join(root, "cache") });
    await mkdir(path.join(root, "big"));
    await mkdir(path.join(root, "pad"));
    await writeFile(path.join(root, "big", "SKILL.md"), Buffer.alloc(17 * 1024 * 1024, 97));
    await writeFile(path.join(root, "pad", "SKILL.md"), Buffer.alloc(16 * 1024 * 1024, 98));
    await writeFile(path.join(root, "big", "extra.bin"), Buffer.alloc(8 * 1024 * 1024, 99));
    await commitAndMirror(root, mirror);
    const oversized = /big\/SKILL\.md is 17825792 bytes; the limit is 16777216 bytes \(16 MiB\)/;
    await assert.rejects(access.readSkillTree(source, "big"), oversized);
    await assert.rejects(access.readSnapshot(source), oversized);

    await writeFile(path.join(root, "big", "SKILL.md"), Buffer.alloc(40 * 1024 * 1024, 97));
    await commitAndMirror(root, mirror);
    await assert.rejects(
      access.readSkillTree(source, "big"),
      /big\/SKILL\.md is 41943040 bytes; the limit is 16777216 bytes \(16 MiB\)/,
    );
  });
});

test("snapshot bounds reject excessive aggregate data and file counts", async () => {
  const id = "a".repeat(40);
  const size = 2 * 1024 * 1024;
  const record = Buffer.concat([Buffer.from(`${id} blob ${size}\n`), Buffer.alloc(size), Buffer.from("\n")]);
  const output = Buffer.concat([...Array<Buffer>(16).fill(record), Buffer.from(`${id} blob 1\n`) ]);
  const entries = Array.from({ length: 17 }, (_, i) => ({ path: `${i}/SKILL.md`, objectId: id }));
  assert.throws(() => decodeSnapshotBatch(output, entries), /total size limit/);
  await fixture(async (root, _mirror, source) => {
    class ExcessiveListing extends CountingRunner {
      async run(command: string, args: readonly string[], options?: Input): Promise<string> {
        if (args.includes("ls-tree")) return Array.from({ length: 4097 }, (_, i) => `100644 blob ${id}       1\t${i}/SKILL.md\0`).join("");
        return super.run(command, args, options);
      }
    }
    await assert.rejects(new GitSourceSnapshotAccess({ cachePath: path.join(root, "cache"), runner: new ExcessiveListing() }).readSnapshot(source), /file count limit/);
  });
});

test("snapshot cache evicts failed work, isolates owners and bounds retained entries", async () => {
  const owner = {};
  await assert.rejects(reuseSourceSnapshot(owner, "key", async () => { throw Error("read failed"); }), /read failed/);
  const files = Object.freeze([{ path: "a/SKILL.md", content: "valid" }]);
  assert.equal(await reuseSourceSnapshot(owner, "key", async () => files), files);
  const other = [{ path: "a/SKILL.md", content: "other runner" }];
  assert.equal(await reuseSourceSnapshot({}, "key", async () => other), other);
  for (let i = 0; i < 8; i++) await reuseSourceSnapshot(owner, String(i), async () => files);
  assert.equal(await reuseSourceSnapshot(owner, "key", async () => other), other);
  const large = [{ path: "large/SKILL.md", content: "a".repeat(4 * 1024 * 1024 + 1) }];
  assert.equal(await reuseSourceSnapshot(owner, "large", async () => large), large);
  assert.equal(await reuseSourceSnapshot(owner, "large", async () => other), other, "large results are not retained");
});

test("process input is binary safe, bounded, and still closes stdin", async () => {
  const input = Buffer.from("á\u0000payload\n");
  const result = await runProcess(process.execPath, ["-e", "process.stdin.pipe(process.stdout)"], { stdin: input, captureStdout: true });
  assert.equal(result.code, 0);
  assert.deepEqual(result.stdout, input);
  await assert.rejects(runProcess(process.execPath, ["-e", "process.exit(99)"], { stdin: Buffer.alloc(1024 * 1024 + 1) }), /stdin exceeds/);
  const blocked = await runProcess(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdin: Buffer.alloc(1024 * 1024), timeoutMs: 300 });
  assert.equal(blocked.timedOut, true);
  assert.equal(blocked.signal, "SIGTERM");
});

test("a second full scan of more than eight Sources reads every snapshot from the cache", async () => {
  await fixture(async (root) => {
    const runner = new CountingRunner();
    const access = new GitSourceSnapshotAccess({ cachePath: path.join(root, "cache"), runner });
    const sources = [];
    for (let index = 0; index < 9; index += 1) {
      const url = `https://github.com/example/scan-${index}`;
      const source = { id: sourceIdForUrl(url), kind: "git" as const, url };
      const clone = await runProcess("git", ["clone", "--quiet", "--mirror", root, path.join(root, "cache", source.id.slice(4))]);
      assert.equal(clone.code, 0, clone.stderr);
      sources.push(source);
    }
    const batches = () => runner.calls.filter(args => args.includes("--batch")).length;
    for (const source of sources) await access.readSnapshot(source);
    assert.equal(batches(), 9, "the first scan reads each Source");
    for (const source of sources) await access.readSnapshot(source);
    assert.equal(batches(), 9, "the second scan reads none again");
  });
});

test("the snapshot cache grows with the Sources read but never beyond its maximum", async () => {
  const owner = {};
  const files = Object.freeze([{ path: "a/SKILL.md", content: "valid" }]);
  const other = [{ path: "a/SKILL.md", content: "read again" }];
  for (let index = 0; index < MAX_SNAPSHOT_ENTRIES + 4; index += 1) await reuseSourceSnapshot(owner, `key-${index}`, async () => files, `source-${index}`);
  assert.equal(await reuseSourceSnapshot(owner, `key-${MAX_SNAPSHOT_ENTRIES + 3}`, async () => other, "source-last"), files, "the newest entry is kept");
  assert.equal(await reuseSourceSnapshot(owner, "key-0", async () => other, "source-0"), other, "the oldest was evicted beyond the maximum");
  assert.equal(await reuseSourceSnapshot(owner, `key-${MAX_SNAPSHOT_ENTRIES + 3}`, async () => other, "source-last"), files);
});
