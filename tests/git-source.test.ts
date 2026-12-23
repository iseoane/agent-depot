import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { clearTimeout as clearRealTimeout, setTimeout as setRealTimeout } from "node:timers";
import path from "node:path";
import { test } from "node:test";

import {
  canonicalizeGitSourceUrl,
  defaultGitSourceCachePath,
  GitSourceAccessAdapter,
  GitSourceAccessError,
  GitSourceSnapshotAccess,
  SKILL_TREE_LIMITS,
  sourceIdForUrl,
  type GitCommandRunner,
  type GitSourceAccess,
  type GitSnapshotCommandRunner,
} from "../src/git-source.js";

import { runProcess } from "../src/process-runner.js";
import { directoryLink } from "./link-helpers.js";

/** Answers `cat-file --batch-check` for the requested ids from the blobs a fake holds. */
function batchCheck(blobs: ReadonlyMap<string, string | Uint8Array>, stdin?: Uint8Array): Uint8Array {
  return Buffer.from(Buffer.from(stdin ?? []).toString("utf8").split("\n").filter(Boolean).map((objectId) => {
    const blob = blobs.get(objectId);
    return blob === undefined ? `${objectId} missing\n` : `${objectId} blob ${Buffer.byteLength(blob)}\n`;
  }).join(""));
}

class FakeSnapshotRunner {
  readonly calls: Array<{ command: string; args: readonly string[] }> = [];

  async run(command: string, args: readonly string[]): Promise<string> {
    this.calls.push({ command, args: [...args] });
    if (args[args.length - 1] === "HEAD^{commit}") {
      return `${"a".repeat(40)}\n`;
    }
    if (args.includes("ls-tree")) {
      return [
        `100644 blob ${"1".repeat(40)}\tgood/SKILL.md\0`,
        "100644 blob four\tgood/notes.txt\0",
        "100644 blob five\tREADME.md\0",
        "120000 blob two\tlinked/SKILL.md\0",
        "100644 blob six\tdeprecated/hidden/SKILL.md\0",
        "100644 blob three\tdeprecated/SKILL.md\0",
      ].join("");
    }
    if (args[args.length - 1] === `${"a".repeat(40)}:good/SKILL.md`) {
      return "---\nname: Good\ndescription: Good skill\n---\n";
    }
    if (args[args.length - 1] === `${"a".repeat(40)}:deprecated/SKILL.md`) {
      return "---\nname: Deprecated\ndescription: Deprecated skill\n---\n";
    }
    throw new Error(`unexpected git snapshot command: ${args.join(" ")}`);
  }

  async runBinary(command: string, args: readonly string[], options?: { readonly stdin?: Uint8Array }): Promise<Uint8Array> {
    if (args.includes("--batch-check")) {
      this.calls.push({ command, args: [...args] });
      return batchCheck(new Map([["1".repeat(40), "---\nname: Good\ndescription: Good skill\n---\n"]]), options?.stdin);
    }
    if (args.includes("--batch")) {
      this.calls.push({ command, args: [...args] });
      const content = Buffer.from("---\nname: Good\ndescription: Good skill\n---\n");
      return Buffer.concat([Buffer.from(`${"1".repeat(40)} blob ${content.length}\n`), content, Buffer.from("\n")]);
    }
    return Buffer.from(await this.run(command, args), "utf8");
  }
}

class FakeSelectedSnapshotRunner implements GitSnapshotCommandRunner {
  readonly calls: Array<{ command: string; args: readonly string[] }> = [];
  constructor(
    private readonly tree: string,
    private readonly blobs: ReadonlyMap<string, string | Uint8Array>,
    private readonly commit = "e".repeat(40),
    private readonly ancestorAvailable = true,
  ) {}

  async run(command: string, args: readonly string[]): Promise<string> {
    this.calls.push({ command, args: [...args] });
    if (args[args.length - 1]?.endsWith("^{commit}")) {
      return `${this.commit}\n`;
    }
    if (args.includes("merge-base")) {
      if (this.ancestorAvailable) return "";
      throw new Error("the commits are not proven related");
    }
    if (args.includes("ls-tree")) {
      return this.tree;
    }
    if (args.includes("cat-file")) {
      const content = this.blobs.get(args[args.length - 1]);
      if (content === undefined) {
        throw new Error(`unexpected blob ${args[args.length - 1]}`);
      }
      return typeof content === "string" ? content : Buffer.from(content).toString("utf8");
    }
    throw new Error(`unexpected git snapshot command: ${args.join(" ")}`);
  }

  async runBinary(command: string, args: readonly string[], options?: { readonly stdin?: Uint8Array }): Promise<Uint8Array> {
    this.calls.push({ command, args: [...args] });
    if (args.includes("--batch-check")) return batchCheck(this.blobs, options?.stdin);
    if (args.includes("--batch")) {
      const frames = Buffer.from(options?.stdin ?? []).toString("utf8").split("\n").filter(Boolean).map((objectId) => {
        const blob = this.blobs.get(objectId);
        if (blob === undefined) return Buffer.from(`${objectId} missing\n`);
        const bytes = Buffer.from(blob);
        return Buffer.concat([Buffer.from(`${objectId} blob ${bytes.length}\n`), bytes, Buffer.from("\n")]);
      });
      return Buffer.concat(frames);
    }
    const content = this.blobs.get(args[args.length - 1]);
    if (content === undefined) {
      throw new Error(`unexpected blob ${args[args.length - 1]}`);
    }
    return typeof content === "string" ? Buffer.from(content, "utf8") : content;
  }
}

class FakeGitRunner implements GitCommandRunner {
  readonly calls: Array<{ command: string; args: readonly string[]; cwd?: string }> = [];

  constructor(private readonly cloneDelayMs = 0) {}

  async run(command: string, args: readonly string[], options: { cwd?: string } = {}): Promise<void> {
    this.calls.push({ command, args: [...args], cwd: options.cwd });
    if (command === "git" && args[0] === "clone") {
      await delay(this.cloneDelayMs);
      await mkdir(args[args.length - 1], { recursive: true });
    }
  }
}

async function withCache<T>(run: (cachePath: string, runner: FakeGitRunner) => Promise<T>): Promise<T> {
  const directory = await mkdtemp(path.join(tmpdir(), "agent-depot-git-"));
  try {
    const runner = new FakeGitRunner();
    return await run(path.join(directory, "cache"), runner);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("clones a new Source into an external bare mirror cache using the registered URL", async () => {
  await withCache(async (cachePath, runner) => {
    const source = {
      id: sourceIdForUrl("https://github.com/example/skills.git"),
      kind: "git" as const,
      url: "https://github.com/example/skills.git",
    };
    const access = new GitSourceAccessAdapter({ cachePath, runner });

    await access.refresh(source);

    assert.equal(runner.calls.length, 1);
    assert.equal(runner.calls[0].command, "git");
    const cloneArguments = runner.calls[0].args;
    assert.deepEqual(cloneArguments.slice(0, 3), ["clone", "--mirror", source.url]);
    const expectedTemporaryPrefix = `${path.join(cachePath, source.id.slice(4))}.`;
    assert.equal(cloneArguments[3].startsWith(expectedTemporaryPrefix), true);
    assert.equal(cloneArguments[3].endsWith(".tmp"), true);
    assert.equal(runner.calls[0].cwd, undefined);
    assert.equal(runner.calls[0].args.includes("checkout"), false);
  });
});

test("fetches every ref from the registered URL and prunes deleted refs", async () => {
  await withCache(async (cachePath, runner) => {
    const source = {
      id: sourceIdForUrl("ssh://git@github.com/example/skills.git"),
      kind: "git" as const,
      url: "ssh://git@github.com/example/skills.git",
    };
    const destination = path.join(cachePath, source.id.slice(4));
    await mkdir(destination, { recursive: true });
    const access = new GitSourceAccessAdapter({ cachePath, runner });

    await access.refresh(source);

    assert.deepEqual(runner.calls, [{
      command: "git",
      args: ["-C", destination, "fetch", "--prune", "--force", source.url, "+refs/*:refs/*"],
      cwd: undefined,
    }]);
  });
});

test("rejects cache symlinks instead of following them", async () => {
  await withCache(async (cachePath, runner) => {
    const source = {
      id: sourceIdForUrl("https://github.com/example/skills.git"),
      kind: "git" as const,
      url: "https://github.com/example/skills.git",
    };
    await mkdir(cachePath, { recursive: true });
    const destination = path.join(cachePath, source.id.slice(4));
    await directoryLink("/tmp", destination);

    await assert.rejects(
      new GitSourceAccessAdapter({ cachePath, runner }).refresh(source),
      (error: unknown) => error instanceof GitSourceAccessError && error.message.includes("symbolic link"),
    );
    assert.equal(runner.calls.length, 0);
  });
});

test("serializes concurrent first clones for the same Source", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "agent-depot-git-race-"));
  try {
    const cachePath = path.join(directory, "cache");
    const runner = new FakeGitRunner(25);
    const source = {
      id: sourceIdForUrl("https://github.com/example/skills.git"),
      kind: "git" as const,
      url: "https://github.com/example/skills.git",
    };

    await Promise.all([
      new GitSourceAccessAdapter({ cachePath, runner }).refresh(source),
      new GitSourceAccessAdapter({ cachePath, runner }).refresh(source),
    ]);

    assert.equal(runner.calls.filter((call) => call.args[0] === "clone").length, 1);
    assert.equal(runner.calls.filter((call) => call.args[0] === "-C").length, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("reports the exact busy Source lock directory without treating it as stale", async (context) => {
  const directory = await mkdtemp(path.join(tmpdir(), "agent-depot-git-lock-"));
  try {
    const cachePath = path.join(directory, "cache");
    const source = {
      id: sourceIdForUrl("https://github.com/example/skills.git"),
      kind: "git" as const,
      url: "https://github.com/example/skills.git",
    };
    const lockPath = `${path.join(cachePath, source.id.slice(4))}.lock`;
    await mkdir(lockPath, { recursive: true });
    context.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 0 });

    let settled = false;
    let stopDriving = false;
    const refresh = new GitSourceAccessAdapter({ cachePath, runner: new FakeGitRunner() }).refresh(source).then(
      () => undefined,
      (error: unknown) => error,
    ).finally(() => {
      settled = true;
    });
    const driveRefresh = (async () => {
      while (!settled && !stopDriving) {
        await new Promise<void>((resolve) => setImmediate(resolve));
        if (!settled && !stopDriving) {
          context.mock.timers.tick(100);
        }
      }
    })();
    const realTimeout = new Promise<never>((_, reject) => {
      const timeout = setRealTimeout(() => {
        stopDriving = true;
        reject(new Error("busy Source lock refresh test exceeded the real timeout"));
      }, 5_000);
      driveRefresh.then(
        () => clearRealTimeout(timeout),
        () => clearRealTimeout(timeout),
      );
    });
    await Promise.race([driveRefresh, realTimeout]);

    const error = await refresh;
    assert.ok(error instanceof GitSourceAccessError);
    assert.match(error.message, new RegExp(lockPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(error.message, /another refresh or download might be active/);
    assert.doesNotMatch(error.message, /stale|delete/i);
  } finally {
    context.mock.timers.reset();
    await rm(directory, { recursive: true, force: true });
  }
});

test("reports Git failures through a clean Source access error", async () => {
  await withCache(async (cachePath) => {
    const source = {
      id: sourceIdForUrl("https://github.com/example/skills.git"),
      kind: "git" as const,
      url: "https://github.com/example/skills.git",
    };
    const runner: GitCommandRunner = {
      async run(): Promise<void> {
        throw new Error("network unavailable");
      },
    };

    await assert.rejects(
      new GitSourceAccessAdapter({ cachePath, runner }).refresh(source),
      (error: unknown) => error instanceof GitSourceAccessError
        && error.message.includes("network unavailable")
        && error.message.includes(source.url),
    );
  });
});

test("resolves trustworthy Git commit evidence from the selected ref without refreshing", async () => {
  await withCache(async (cachePath) => {
    const source = {
      id: sourceIdForUrl("https://github.com/example/skills.git"),
      kind: "git" as const,
      url: "https://github.com/example/skills.git",
      ref: "refs/tags/v1.2.3",
    };
    await mkdir(path.join(cachePath, source.id.slice(4)), { recursive: true });
    const runner = new FakeSelectedSnapshotRunner("", new Map(), "f".repeat(40));

    assert.equal(await new GitSourceSnapshotAccess({ cachePath, runner }).readResolvedCommit(source), "f".repeat(40));
    assert.equal(runner.calls[0]?.args.at(-1), "refs/tags/v1.2.3^{commit}");
  });
});

test("proves commit ancestry from the cached mirror without fetching", async () => {
  await withCache(async (cachePath) => {
    const source = {
      id: sourceIdForUrl("https://github.com/example/skills.git"),
      kind: "git" as const,
      url: "https://github.com/example/skills.git",
    };
    await mkdir(path.join(cachePath, source.id.slice(4)), { recursive: true });
    const older = "a".repeat(40);
    const newer = "b".repeat(40);
    const runner = new FakeSelectedSnapshotRunner("", new Map(), "e".repeat(40));
    const access = new GitSourceSnapshotAccess({ cachePath, runner });

    assert.equal(await access.isAncestor(source, older, newer), true);
    assert.deepEqual(runner.calls[0]?.args, ["--git-dir", path.join(cachePath, source.id.slice(4)), "merge-base", "--is-ancestor", older, newer]);
    assert.equal(await new GitSourceSnapshotAccess({
      cachePath,
      runner: new FakeSelectedSnapshotRunner("", new Map(), "e".repeat(40), false),
    }).isAncestor(source, older, newer), undefined);
    assert.equal(await access.isAncestor(source, "not-a-commit", newer), undefined);
  });
});

test("reads the cached bare mirror HEAD without refreshing and ignores Git symlink entries", async () => {
  await withCache(async (cachePath) => {
    const source = {
      id: sourceIdForUrl("https://github.com/example/skills.git"),
      kind: "git" as const,
      url: "https://github.com/example/skills.git",
    };
    await mkdir(path.join(cachePath, source.id.slice(4)), { recursive: true });
    const runner = new FakeSnapshotRunner();
    const access = new GitSourceSnapshotAccess({ cachePath, runner });

    assert.deepEqual(await access.readSnapshot(source), [{
      path: "good/SKILL.md",
      content: "---\nname: Good\ndescription: Good skill\n---\n",
    }]);
    assert.deepEqual(runner.calls.map((call) => call.args[call.args.length - 1]), [
      "HEAD^{commit}",
      "a".repeat(40),
      "--batch-check",
      "--batch",
    ]);
  });
});

test("ties selected Git Skill bytes and revision to one snapshot", async () => {
  await withCache(async (cachePath) => {
    const source = {
      id: sourceIdForUrl("https://github.com/example/skills.git"),
      kind: "git" as const,
      url: "https://github.com/example/skills.git",
    };
    await mkdir(path.join(cachePath, source.id.slice(4)), { recursive: true });
    const objectId = "a".repeat(40);
    const runner = new FakeSelectedSnapshotRunner(
      `100644 blob ${objectId}\tselected/SKILL.md\0`,
      new Map([[objectId, "skill"]]),
      "e".repeat(40),
    );

    const snapshot = await new GitSourceSnapshotAccess({ cachePath, runner }).readSkillTreeSnapshot(source, "selected");

    assert.equal(snapshot.resolvedVersion, "e".repeat(40));
    assert.deepEqual(snapshot.files.map((file) => file.path), ["selected/SKILL.md"]);
    assert.equal(runner.calls.filter((call) => call.args.includes("rev-parse")).length, 1);
    const treeCall = runner.calls.find((call) => call.args.includes("ls-tree"));
    assert.ok(treeCall);
    assert.equal(treeCall.args.includes("e".repeat(40)), true);
  });
});

test("reads a selected Git Skill tree with supporting files using blob object IDs", async () => {
  await withCache(async (cachePath) => {
    const source = {
      id: sourceIdForUrl("https://github.com/example/skills.git"),
      kind: "git" as const,
      url: "https://github.com/example/skills.git",
    };
    await mkdir(path.join(cachePath, source.id.slice(4)), { recursive: true });
    const skillManifestObject = "a".repeat(40);
    const referenceObject = "b".repeat(40);
    const scriptObject = "c".repeat(40);
    const assetObject = "d".repeat(40);
    const scriptBytes = Uint8Array.from([0x23, 0x21, 0x2f, 0x62, 0x69, 0x6e, 0x2f, 0x73, 0x68, 0x0a, 0x00, 0xff]);
    const assetBytes = Uint8Array.from([0x00, 0xff, 0x01, 0x80]);
    const runner = new FakeSelectedSnapshotRunner(
      [
        `100644 blob ${skillManifestObject}\tselected/SKILL.md\0`,
        `100644 blob ${referenceObject}\tselected/references/guide.md\0`,
        `100755 blob ${scriptObject}\tselected/scripts/check.sh\0`,
        `100644 blob ${assetObject}\tselected/assets/image.bin\0`,
      ].join(""),
      new Map<string, string | Uint8Array>([
        [skillManifestObject, "---\nname: Selected\ndescription: Selected skill\n---\n"],
        [referenceObject, "reference"],
        [scriptObject, scriptBytes],
        [assetObject, assetBytes],
      ]),
    );

    const access = new GitSourceSnapshotAccess({ cachePath, runner });
    const files = await access.readSkillTree(source, "selected");
    assert.deepEqual(files.map((file) => ({
      path: file.path,
      content: Buffer.from(file.content),
      executable: file.executable,
    })), [
      { path: "selected/SKILL.md", content: Buffer.from("---\nname: Selected\ndescription: Selected skill\n---\n"), executable: false },
      { path: "selected/references/guide.md", content: Buffer.from("reference"), executable: false },
      { path: "selected/scripts/check.sh", content: Buffer.from(scriptBytes), executable: true },
      { path: "selected/assets/image.bin", content: Buffer.from(assetBytes), executable: false },
    ]);
    const catFileCalls = runner.calls.filter((call) => call.args.includes("cat-file"));
    assert.deepEqual(catFileCalls.map((call) => call.args.slice(-2)), [["cat-file", "--batch-check"], ["cat-file", "--batch"]]);
    assert.equal(catFileCalls.some((call) => call.args.some((argument) => argument.includes("selected/"))), false);
  });
});

test("reads every blob of a selected Skill tree with one batch process", async () => {
  await withCache(async (cachePath) => {
    const source = {
      id: sourceIdForUrl("https://github.com/example/skills.git"),
      kind: "git" as const,
      url: "https://github.com/example/skills.git",
    };
    await mkdir(path.join(cachePath, source.id.slice(4)), { recursive: true });
    const ids = ["a", "b", "c", "d", "e"].map((letter) => letter.repeat(40));
    const bytes = [Buffer.from("manifest"), Buffer.from([0, 255, 10, 13]), Buffer.from("x\ny"), Buffer.alloc(0), Buffer.from("last")];
    const tree = ids.map((id, index) => `${index === 2 ? "100755" : "100644"} blob ${id}\tselected/${index === 0 ? "SKILL.md" : `file-${index}.bin`}\0`).join("");
    const runner = new FakeSelectedSnapshotRunner(tree, new Map(ids.map((id, index) => [id, bytes[index]!])));

    const files = await new GitSourceSnapshotAccess({ cachePath, runner }).readSkillTree(source, "selected");

    assert.deepEqual(files.map((file) => [file.path, Buffer.from(file.content).toString("hex"), file.executable]), [
      ["selected/SKILL.md", Buffer.from("manifest").toString("hex"), false],
      ["selected/file-1.bin", "00ff0a0d", false],
      ["selected/file-2.bin", Buffer.from("x\ny").toString("hex"), true],
      ["selected/file-3.bin", "", false],
      ["selected/file-4.bin", Buffer.from("last").toString("hex"), false],
    ]);
    // One presence check and one content batch.
    assert.equal(runner.calls.filter((call) => call.args.includes("cat-file")).length, 2);
    assert.equal(runner.calls.filter((call) => call.args.includes("cat-file") && call.args.includes("--batch")).length, 1);
  });
});

for (const totalMiB of [18, 32]) {
  test(`reads Git Skill trees of ${totalMiB} MiB with byte preservation`, async () => {
    await withCache(async (cachePath) => {
      const source = {
        id: sourceIdForUrl("https://github.com/example/skills.git"),
        kind: "git" as const,
        url: "https://github.com/example/skills.git",
      };
      await mkdir(path.join(cachePath, source.id.slice(4)), { recursive: true });
      const content = Buffer.alloc(1024 * 1024, 0xa5);
      const objectId = "a".repeat(40);
      const paths = Array.from({ length: totalMiB }, (_, index) =>
        index === 0 ? "selected/SKILL.md" : `selected/asset-${index}.bin`);
      const tree = paths.map((filePath) => `100644 blob ${objectId}\t${filePath}\0`).join("");
      const blobs = new Map([[objectId, content]]);
      const access = new GitSourceSnapshotAccess({ cachePath, runner: new FakeSelectedSnapshotRunner(tree, blobs) });
      const files = await access.readSkillTree(source, "selected");
      assert.deepEqual(files.map((file) => file.path), paths);
      assert.equal(files.reduce((total, file) => total + file.content.byteLength, 0), totalMiB * 1024 * 1024);
      for (const file of files) assert.deepEqual(Buffer.from(file.content), content);
      if (totalMiB === 32) {
        const extraId = "b".repeat(40);
        const oversized = new GitSourceSnapshotAccess({
          cachePath,
          runner: new FakeSelectedSnapshotRunner(`${tree}100644 blob ${extraId}\tselected/extra.bin\0`, new Map([
            [objectId, content], [extraId, Buffer.from([0xff])],
          ])),
        });
        await assert.rejects(oversized.readSkillTree(source, "selected"), /safe total size limit/i);
      }
    });
  });
}

test("reads the manifest-selected Git ref instead of silently falling back to HEAD", async () => {
  await withCache(async (cachePath) => {
    const source = {
      id: sourceIdForUrl("https://github.com/example/skills.git"),
      kind: "git" as const,
      url: "https://github.com/example/skills.git",
      ref: "refs/tags/v1.2.3",
    };
    await mkdir(path.join(cachePath, source.id.slice(4)), { recursive: true });
    const objectId = "a".repeat(40);
    const runner = new FakeSelectedSnapshotRunner(
      `100644 blob ${objectId}\tselected/SKILL.md\0`,
      new Map([[objectId, "skill"]]),
    );
    await new GitSourceSnapshotAccess({ cachePath, runner }).readSkillTree(source, "selected");
    assert.equal(runner.calls[0]?.args.at(-1), "refs/tags/v1.2.3^{commit}");
  });
});

test("rejects Git symlink entries, traversal paths, unsafe refs, and oversized blobs", async () => {
  await withCache(async (cachePath) => {
    const source = {
      id: sourceIdForUrl("https://github.com/example/skills.git"),
      kind: "git" as const,
      url: "https://github.com/example/skills.git",
    };
    await mkdir(path.join(cachePath, source.id.slice(4)), { recursive: true });
    const objectId = "d".repeat(40);

    const symlinkRunner = new FakeSelectedSnapshotRunner(
      `120000 blob ${objectId}\tselected/SKILL.md\0`,
      new Map([[objectId, "target"]]),
    );
    await assert.rejects(
      new GitSourceSnapshotAccess({ cachePath, runner: symlinkRunner }).readSkillTree(source, "selected"),
      /unsupported Git entry/i,
    );
    assert.equal(symlinkRunner.calls.some((call) => call.args.includes("cat-file")), false);

    const traversalRunner = new FakeSelectedSnapshotRunner(
      `100644 blob ${objectId}\tselected/../escape/SKILL.md\0`,
      new Map([[objectId, "unsafe"]]),
    );
    await assert.rejects(
      new GitSourceSnapshotAccess({ cachePath, runner: traversalRunner }).readSkillTree(source, "selected"),
      /outside the selected directory/i,
    );

    const unsafeRefRunner = new FakeSelectedSnapshotRunner(
      "",
      new Map(),
      "abc123;--delete",
    );
    await assert.rejects(
      new GitSourceSnapshotAccess({ cachePath, runner: unsafeRefRunner }).readSkillTree(source, "selected"),
      /safe HEAD snapshot/i,
    );

    const largeRunner = new FakeSelectedSnapshotRunner(
      `100644 blob ${objectId}\tselected/SKILL.md\0`,
      new Map([[objectId, "x".repeat(SKILL_TREE_LIMITS.maxFileBytes + 1)]]),
    );
    await assert.rejects(
      new GitSourceSnapshotAccess({ cachePath, runner: largeRunner }).readSkillTree(source, "selected"),
      /size limit/i,
    );
  });
});

test("uses portable cache locations separate from the Source state location", () => {
  assert.equal(
    defaultGitSourceCachePath({ XDG_CACHE_HOME: "/cache" }, "linux", "/home/alice"),
    "/cache/agent-depot/git-sources",
  );
  assert.equal(
    defaultGitSourceCachePath({ LOCALAPPDATA: "C:\\Users\\alice\\AppData\\Local" }, "win32", "C:\\Users\\alice"),
    "C:\\Users\\alice\\AppData\\Local\\Agent Depot\\git-sources",
  );
});

test("accepts selected Skill trees with several hundred files", async () => {
  assert.equal(SKILL_TREE_LIMITS.maxFiles, 1024);
  await withCache(async (cachePath) => {
    const source = {
      id: sourceIdForUrl("https://github.com/example/skills.git"),
      kind: "git" as const,
      url: "https://github.com/example/skills.git",
    };
    await mkdir(path.join(cachePath, source.id.slice(4)), { recursive: true });
    const objectId = "a".repeat(40);
    const entry = (relativePath: string) => `100644 blob ${objectId}	${relativePath} `;
    const tree = [entry("selected/SKILL.md"), ...Array.from({ length: 299 }, (_, index) => entry(`selected/file-${index}.md`))].join("");
    const snapshot = await new GitSourceSnapshotAccess({
      cachePath,
      runner: new FakeSelectedSnapshotRunner(tree, new Map([[objectId, "x"]])),
    }).readSkillTree(source, "selected");
    assert.equal(snapshot.length, 300);
  });
});

test("rejects malformed, unsafe, excessive, and incomplete selected Skill trees", async () => {
  await withCache(async (cachePath) => {
    const source = {
      id: sourceIdForUrl("https://github.com/example/skills.git"),
      kind: "git" as const,
      url: "https://github.com/example/skills.git",
    };
    await mkdir(path.join(cachePath, source.id.slice(4)), { recursive: true });
    const objectId = "a".repeat(40);
    const read = (tree: string, blobs: ReadonlyMap<string, string | Uint8Array> = new Map([[objectId, "x"]])) =>
      new GitSourceSnapshotAccess({ cachePath, runner: new FakeSelectedSnapshotRunner(tree, blobs) }).readSkillTree(source, "selected");
    const entry = (relativePath: string, id = objectId, mode = "100644", type = "blob") => `${mode} ${type} ${id}\t${relativePath}\0`;

    await assert.rejects(read("100644 blob without-tab\0"), /malformed Skill tree entry/i);
    await assert.rejects(read(entry("selected/SKILL.md", "not-an-object-id")), /unsafe object reference/i);
    await assert.rejects(read(entry("selected/SKILL.md", objectId, "100644", "tree")), /unsupported Git entry: selected\/SKILL\.md/i);
    await assert.rejects(read(entry("selected/SKILL.md", objectId, "100664")), /unsupported Git entry/i);
    await assert.rejects(read(entry("other/SKILL.md")), /outside the selected directory/i);
    await assert.rejects(read(entry("selected")), /outside the selected directory/i);
    await assert.rejects(read(entry("selected/notes.md")), /does not contain selected\/SKILL\.md/i);
    await assert.rejects(
      read(Array.from({ length: SKILL_TREE_LIMITS.maxFiles + 1 }, (_, index) => entry(`selected/file-${index}.md`)).join("")),
      /too many files/i,
    );
    const big = "x".repeat(SKILL_TREE_LIMITS.maxFileBytes);
    await assert.rejects(
      read(
        [entry("selected/SKILL.md"), ...Array.from({ length: Math.floor(SKILL_TREE_LIMITS.maxTotalBytes / SKILL_TREE_LIMITS.maxFileBytes) }, (_, index) => entry(`selected/part-${index}.bin`))].join(""),
        new Map([[objectId, big]]),
      ),
      /safe total size limit/i,
    );
  });
});


test("refuses oversized, missing, truncated and malformed Skill blob batches", async () => {
  await withCache(async (cachePath) => {
    const source = {
      id: sourceIdForUrl("https://github.com/example/skills.git"),
      kind: "git" as const,
      url: "https://github.com/example/skills.git",
    };
    await mkdir(path.join(cachePath, source.id.slice(4)), { recursive: true });
    const manifestId = "a".repeat(40);
    const otherId = "b".repeat(40);
    const tree = `100644 blob ${manifestId}\tselected/SKILL.md\u0000100644 blob ${otherId}\tselected/other.bin\0`;
    const blobs = new Map<string, string | Uint8Array>([[manifestId, "skill"], [otherId, "other"]]);
    const readWith = (batch: (output: Buffer) => Buffer, map = blobs) => {
      const runner = new FakeSelectedSnapshotRunner(tree, map);
      const runBinary = runner.runBinary.bind(runner);
      runner.runBinary = async (command, args, options) => {
        const output = Buffer.from(await runBinary(command, args, options));
        return args.includes("--batch") ? batch(output) : output;
      };
      return new GitSourceSnapshotAccess({ cachePath, runner }).readSkillTree(source, "selected");
    };

    await assert.rejects(
      readWith((output) => output, new Map<string, string | Uint8Array>([[manifestId, "skill"], [otherId, Buffer.alloc(SKILL_TREE_LIMITS.maxFileBytes + 1)]])),
      /Selected Skill file exceeds the safe size limit: selected\/other\.bin/,
    );
    await assert.rejects(readWith(() => Buffer.from(`${manifestId} blob 5\nskill\n${otherId} missing\n`)), /Git batch/);
    await assert.rejects(readWith((output) => output.subarray(0, output.length - 3)), /Truncated Git batch object/);
    await assert.rejects(readWith((output) => Buffer.concat([output, Buffer.from("extra")])), /trailing Git batch output/);
    await assert.rejects(readWith((output) => Buffer.concat([Buffer.from("zzz\n"), output])), /Git batch/);
  });
});

test("GitHub directory Sources clone and fetch the repository without changing their identity", async () => {
  await withCache(async (cachePath, runner) => {
    const url = "https://github.com/cursor/plugins/tree/main/pstack";
    const source = { id: sourceIdForUrl(url), kind: "git" as const, url };
    const access = new GitSourceAccessAdapter({ cachePath, runner });
    await access.refresh(source);
    await access.refresh(source);
    assert.deepEqual(runner.calls[0].args.slice(0, 3), ["clone", "--mirror", "https://github.com/cursor/plugins"]);
    assert.equal(runner.calls[1].args[5], "https://github.com/cursor/plugins");
    assert.equal(source.id, "git:b57692b69684810f79f95478");
  });
});

test("GitHub directory discovery uses the URL ref and excludes sibling directories", async () => {
  await withCache(async (cachePath) => {
    const url = "https://github.com/cursor/plugins/tree/release%2Fstable/pstack";
    const source = { id: sourceIdForUrl(url), kind: "git" as const, url };
    await mkdir(path.join(cachePath, source.id.slice(4)), { recursive: true });
    const runner = new FakeSelectedSnapshotRunner([
      `100644 blob ${"1".repeat(40)}\tpstack/skills/good/SKILL.md\0`,
      "100644 blob two\tpstack-other/SKILL.md\0",
      "100644 blob three\tother/SKILL.md\0",
    ].join(""), new Map([["1".repeat(40), "manifest"]]));
    const access = new GitSourceSnapshotAccess({ cachePath, runner });
    assert.deepEqual(await access.readSnapshot(source), [{ path: "pstack/skills/good/SKILL.md", content: "manifest" }]);
    assert.equal(runner.calls[0].args.at(-1), "release/stable^{commit}");
    assert.deepEqual(runner.calls[1].args.slice(-2), ["--", "pstack"]);
    await assert.rejects(access.readSkillTreeSnapshot(source, "other"), /outside the Git Source directory/u);
    await access.readResolvedCommit({ ...source, ref: "refs/tags/v1" });
    assert.equal(runner.calls.at(-1)?.args.at(-1), "refs/tags/v1^{commit}");
  });
});

test("validates GitHub directory URL refs and paths before registration", () => {
  for (const url of [
    "https://github.com/cursor/plugins/tree",
    "https://github.com/cursor/plugins/tree/-main/pstack",
    "https://github.com/cursor/plugins/tree/main/pstack%2F..%2Fother",
    "https://github.com/cursor/plugins/tree/main/pstack%5Cother",
    "https://github.com/cursor/plugins/tree/main/%00",
    "https://github.com/cursor/plugins/tree/main/%zz",
  ]) assert.throws(() => canonicalizeGitSourceUrl(url));
  assert.equal(canonicalizeGitSourceUrl("https://github.com/cursor/plugins/tree/main/pstack/"),
    "https://github.com/cursor/plugins/tree/main/pstack");
});


test("directory Sources read and install the selected branch from a real Git mirror", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-depot-directory-source-"));
  const repository = path.join(root, "repository");
  const cachePath = path.join(root, "cache");
  const git = async (args: readonly string[]) => {
    const result = await runProcess("git", args);
    assert.equal(result.code, 0, result.stderr);
  };
  try {
    await mkdir(repository);
    await git(["init", "--initial-branch=main", repository]);
    for (const directory of ["pstack/skills/example", "sibling"]) {
      await mkdir(path.join(repository, directory), { recursive: true });
      await writeFile(path.join(repository, directory, "SKILL.md"), "main manifest");
    }
    await git(["-C", repository, "add", "."]);
    await git(["-C", repository, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-m", "main"]);
    await git(["-C", repository, "checkout", "-b", "selected"]);
    await writeFile(path.join(repository, "pstack/skills/example/SKILL.md"), "selected manifest");
    await writeFile(path.join(repository, "pstack/skills/example/notes.txt"), "supporting file");
    await git(["-C", repository, "add", "."]);
    await git(["-C", repository, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-m", "selected"]);
    await git(["-C", repository, "checkout", "main"]);
    const commit = async (ref: string) => {
      const result = await runProcess("git", ["-C", repository, "rev-parse", ref], { captureStdout: true });
      assert.equal(result.code, 0, result.stderr);
      return result.stdout.toString("utf8").trim();
    };
    const mainCommit = await commit("main");
    const selectedCommit = await commit("selected");
    const url = "https://github.com/cursor/plugins/tree/selected/pstack";
    const source = { id: sourceIdForUrl(url), kind: "git" as const, url };
    // Replace only the remote transport; all mirror and snapshot commands use real Git.
    const access = new GitSourceAccessAdapter({ cachePath, runner: {
      async run(command, args) {
        assert.equal(command, "git");
        await git(args.map((arg) => arg === "https://github.com/cursor/plugins" ? repository : arg));
      },
    } });
    await access.refresh(source);
    const snapshots = new GitSourceSnapshotAccess({ cachePath });
    assert.deepEqual(await snapshots.readSnapshot(source), [{ path: "pstack/skills/example/SKILL.md", content: "selected manifest" }]);
    const tree = await snapshots.readSkillTreeSnapshot(source, "pstack/skills/example");
    assert.deepEqual(tree.files.map((file) => [file.path, Buffer.from(file.content).toString()]), [
      ["pstack/skills/example/SKILL.md", "selected manifest"],
      ["pstack/skills/example/notes.txt", "supporting file"],
    ]);
    assert.match(tree.resolvedVersion, /^[0-9a-f]{40,64}$/u);
    const ancestry = await runProcess("git", [
      "--git-dir",
      path.join(cachePath, source.id.slice(4)),
      "merge-base",
      "--is-ancestor",
      mainCommit,
      selectedCommit,
    ]);
    assert.equal(ancestry.code, 0, ancestry.stderr);
    assert.equal(await snapshots.isAncestor(source, mainCommit, selectedCommit), true);
    assert.equal(await snapshots.isAncestor(source, selectedCommit, mainCommit), undefined);
    assert.equal((await snapshots.readSnapshot({ ...source, ref: "main" }))[0].content, "main manifest");
    await access.refresh(source);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a background refresh cannot prompt for credentials and is limited to 60 seconds; a foreground one is unchanged", async () => {
  await withCache(async (cachePath) => {
    const calls: Array<{ env?: Readonly<Record<string, string>>; timeoutMs?: number }> = [];
    const runner: GitCommandRunner = {
      async run(_command, args, options = {}) {
        calls.push({ env: options.env, timeoutMs: options.timeoutMs });
        if (args[0] === "clone") await mkdir(args[args.length - 1], { recursive: true });
      },
    };
    const url = "https://github.com/example/background.git";
    const source = { id: sourceIdForUrl(url), kind: "git" as const, url };
    const access: GitSourceAccess = new GitSourceAccessAdapter({ cachePath, runner });

    await access.refresh(source, { background: true });
    await access.refresh(source);

    assert.deepEqual(calls, [
      { env: { GIT_TERMINAL_PROMPT: "0" }, timeoutMs: 60_000 },
      { env: undefined, timeoutMs: undefined },
    ]);
  });
});
