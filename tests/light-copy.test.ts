import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import {
  GitSourceAccessAdapter,
  GitSourceSnapshotAccess,
  forbidCredentialPrompts,
  sourceIdForUrl,
  type GitCommandRunner,
  type GitCommandRunnerOptions,
  type GitSnapshotCommandRunner,
  type GitSource,
  type GitSourceAccessOptions,
} from "../src/git-source.js";
import { discoverAgentsFromSources } from "../src/agent-discovery.js";
import { discoverMcpServers } from "../src/mcp-discovery.js";
import { discoverBundlesInSnapshot } from "../src/package-bundles.js";
import { createPackageOperations, type PackageOperations } from "../src/package-flow.js";
import { commitsToOrder } from "../src/package-host-plans.js";
import type { PackageSelection } from "../src/package-model.js";
import { PackageStateStore } from "../src/package-state.js";
import { runProcess } from "../src/process-runner.js";
import type { ProjectSkillSelection } from "../src/project-manifest.js";
import { createSourceContentAccess, skillTreeBaseline } from "../src/skill-discovery.js";
import { BUILT_IN_SOURCE } from "../src/sources.js";
import { assessUpdateBatch } from "../src/update-batch.js";

const URL_PREFIX = "https://github.com/example/";

async function git(args: readonly string[]): Promise<string> {
  const result = await runProcess("git", args, { captureStdout: true, env: { GIT_NO_LAZY_FETCH: "1" } });
  assert.equal(result.code, 0, result.stderr);
  return result.stdout.toString("utf8").trim();
}

/** Git settings every Git process of this test process inherits, including the ones under test. */
function configureGit(settings: Readonly<Record<string, string>>): void {
  const entries = Object.entries(settings);
  process.env.GIT_CONFIG_COUNT = String(entries.length);
  entries.forEach(([key, value], index) => {
    process.env[`GIT_CONFIG_KEY_${index}`] = key;
    process.env[`GIT_CONFIG_VALUE_${index}`] = value;
  });
}

const FILES: Readonly<Record<string, string>> = {
  "alpha/SKILL.md": "---\nname: alpha\ndescription: First\n---\n",
  "alpha/notes.txt": "first notes\n",
  ".mcp.json": "{\"mcpServers\":{}}\n",
  ".claude/agents/helper.md": "---\nname: helper\ndescription: Helps\n---\n",
  ".claude-plugin/plugin.json": "{\"name\":\"bundle\",\"version\":\"1.0.0\"}\n",
  "package.json": "{\"name\":\"bundle\",\"version\":\"1.0.0\"}\n",
  "README.md": "not a manifest\n",
};

interface Fixture {
  readonly root: string;
  readonly cache: string;
  readonly upstream: string;
  readonly source: GitSource;
  readonly copy: string;
  /** Commit of the tag v1, an ancestor of main. */
  readonly first: string;
  commit(files: Readonly<Record<string, string>>): Promise<string>;
  offline(): void;
  online(extra?: Readonly<Record<string, string>>): void;
}

async function withUpstream(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "agent-depot-light-"));
  const upstream = path.join(root, "upstream");
  const cache = path.join(root, "cache");
  const url = `${URL_PREFIX}light`;
  const source: GitSource = { id: sourceIdForUrl(url), kind: "git", url };
  const online = (extra: Readonly<Record<string, string>> = {}) =>
    configureGit({ [`url.${pathToFileURL(upstream).href}.insteadOf`]: url, ...extra });
  const commit = async (files: Readonly<Record<string, string>>) => {
    for (const [file, content] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(upstream, file)), { recursive: true });
      await writeFile(path.join(upstream, file), content);
    }
    await git(["-C", upstream, "add", "."]);
    await git(["-C", upstream, "-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-qm", "change"]);
    return git(["-C", upstream, "rev-parse", "HEAD"]);
  };
  try {
    await git(["init", "-q", "-b", "main", upstream]);
    await git(["-C", upstream, "config", "uploadpack.allowFilter", "true"]);
    await git(["-C", upstream, "config", "uploadpack.allowAnySHA1InWant", "true"]);
    const first = await commit(FILES);
    await git(["-C", upstream, "-c", "user.name=Test", "-c", "user.email=test@example.test", "tag", "-am", "one", "v1"]);
    await git(["-C", upstream, "checkout", "-qb", "feature"]);
    await commit({ "alpha/notes.txt": "feature notes\n" });
    await git(["-C", upstream, "update-ref", "refs/pull/7/head", "HEAD"]);
    await git(["-C", upstream, "checkout", "-q", "main"]);
    await commit({ "alpha/notes.txt": "second notes\n" });
    online();
    await run({
      root, cache, upstream, source, first, commit, online,
      copy: path.join(cache, source.id.slice(4)),
      offline: () => configureGit({ [`url.${pathToFileURL(path.join(root, "gone")).href}.insteadOf`]: url }),
    });
  } finally {
    configureGit({});
    await rm(root, { recursive: true, force: true });
  }
}

const refresh = (cache: string, source: GitSource) => new GitSourceAccessAdapter({ cachePath: cache }).refresh(source);
const reader = (cache: string) => new GitSourceSnapshotAccess({ cachePath: cache });

async function notes(cache: string, source: GitSource, runner?: GitSnapshotCommandRunner): Promise<string> {
  const files = await new GitSourceSnapshotAccess({ cachePath: cache, runner }).readSkillTree(source, "alpha");
  return Buffer.from(files.find((file) => file.path === "alpha/notes.txt")!.content).toString("utf8");
}

async function mirrorOf(fixture: Fixture, cache: string): Promise<void> {
  await git(["clone", "--quiet", "--mirror", fixture.upstream, path.join(cache, fixture.source.id.slice(4))]);
}

/** Runs real Git and keeps the arguments of every fetch. */
class FetchCounter implements GitCommandRunner {
  readonly fetches: (readonly string[])[] = [];
  async run(command: string, args: readonly string[], options: GitCommandRunnerOptions = {}): Promise<void> {
    if (args.includes("fetch") || args[0] === "clone") this.fetches.push(args);
    const result = await runProcess(command, args, options);
    if (result.code !== 0) throw new Error(`git command failed: ${result.stderr.trim()}`);
  }
}

test("a refreshed copy holds one commit and only the manifests, and discovery reads it offline as a full mirror", async () => {
  await withUpstream(async (fixture) => {
    const { cache, source, copy, root } = fixture;
    const full = path.join(root, "full");
    await mirrorOf(fixture, full);
    await refresh(cache, source);

    assert.equal(await git(["--git-dir", copy, "rev-list", "--all", "--count"]), "1");
    const listing = (await git(["--git-dir", copy, "ls-tree", "-r", "HEAD"])).split("\n");
    const held = [];
    for (const line of listing) {
      const [metadata, file] = line.split("\t") as [string, string];
      const present = await runProcess("git", ["--git-dir", copy, "cat-file", "-e", metadata.split(" ")[2]!], { env: { GIT_NO_LAZY_FETCH: "1" } });
      if (present.code === 0) held.push(file);
    }
    assert.deepEqual(held, [".claude-plugin/plugin.json", ".claude/agents/helper.md", ".mcp.json", "alpha/SKILL.md", "package.json"]);

    fixture.offline();
    assert.deepEqual(await reader(cache).readSnapshot(source), await reader(full).readSnapshot(source));
    assert.deepEqual(await reader(cache).listFiles(source, ""), await reader(full).listFiles(source, ""));
    assert.equal(await reader(cache).readResolvedCommit(source), await reader(full).readResolvedCommit(source));
  });
});

test("a Skill is read for the default branch, a branch, a tag, full and abbreviated SHAs and a pull-request ref", async () => {
  await withUpstream(async ({ cache, source, first }) => {
    await refresh(cache, source);
    for (const [ref, expected] of [
      [undefined, "second notes\n"], ["feature", "feature notes\n"], ["refs/tags/v1", "first notes\n"],
      ["v1", "first notes\n"], [first, "first notes\n"], [first.slice(0, 12), "first notes\n"], ["refs/pull/7/head", "feature notes\n"],
    ] as const) {
      const selected = ref === undefined ? source : { ...source, ref };
      await refresh(cache, selected);
      assert.equal(await notes(cache, selected), expected, String(ref));
    }
  });
});

test("a selection the copy lacks is downloaded once by the read that needs it", async () => {
  await withUpstream(async (fixture) => {
    const { cache, source, copy } = fixture;
    await refresh(cache, source);
    const feature = { ...source, ref: "feature" };
    assert.equal(await notes(cache, feature), "feature notes\n");
    assert.equal(await notes(cache, source), "second notes\n");
    fixture.offline();
    assert.equal(await notes(cache, feature), "feature notes\n");
    await assert.rejects(notes(cache, { ...source, ref: "missing" }), /^GitSourceDownloadError: Unable to download files of Git Source/);
    assert.equal(await notes(cache, source), "second notes\n");
    assert.equal(await readdir(path.dirname(copy)).then((names) => names.length), 1);
  });
});

test("refreshing one ref of a URL does not change what another ref reads", async () => {
  await withUpstream(async (fixture) => {
    const { cache, source, upstream, commit } = fixture;
    const feature = { ...source, ref: "feature" };
    await refresh(cache, source);
    await refresh(cache, feature);
    await commit({ "alpha/notes.txt": "third notes\n" });
    await git(["-C", upstream, "checkout", "-q", "feature"]);
    await commit({ "alpha/notes.txt": "newer feature notes\n" });
    await git(["-C", upstream, "checkout", "-q", "main"]);
    await refresh(cache, feature);
    assert.equal(await notes(cache, source), "second notes\n");
    assert.equal(await notes(cache, feature), "newer feature notes\n");
  });
});

test("an old mirror keeps answering after a failed refresh and is replaced by a light copy after a successful one", async () => {
  await withUpstream(async (fixture) => {
    const { cache, source, copy, first } = fixture;
    await mirrorOf(fixture, cache);
    const pinned = { ...source, ref: first };
    fixture.offline();
    await assert.rejects(refresh(cache, source), /Unable to refresh Git Source/);
    assert.equal(await notes(cache, source), "second notes\n");
    assert.equal(await notes(cache, pinned), "first notes\n");

    fixture.online();
    await refresh(cache, source);
    assert.equal(await git(["--git-dir", copy, "rev-list", "--all", "--count"]), "1");
    assert.deepEqual(await readdir(cache), [source.id.slice(4)]);
    assert.equal(await notes(cache, pinned), "first notes\n", "a pinned version nothing refreshed is downloaded");
  });
});

test("a swap that fails leaves the old mirror in place", async () => {
  await withUpstream(async (fixture) => {
    const { cache, source, copy } = fixture;
    await mirrorOf(fixture, cache);
    const head = await readFile(path.join(copy, "HEAD"), "utf8");
    const options = {
      cachePath: cache,
      renameDirectory: async (from: string, to: string) => {
        if (to === copy && from.endsWith(".tmp") && !from.endsWith(".old.tmp")) throw new Error("directory is in use");
        await rename(from, to);
      },
    };
    await assert.rejects(new GitSourceAccessAdapter(options).refresh(source), /directory is in use/);
    assert.equal(await readFile(path.join(copy, "HEAD"), "utf8"), head);
    assert.deepEqual(await readdir(cache), [source.id.slice(4)]);
  });
});

test("the next refresh puts back an old mirror that an interrupted swap left aside", async () => {
  await withUpstream(async (fixture) => {
    const { cache, source, copy } = fixture;
    await mirrorOf(fixture, cache);
    await rename(copy, `${copy}.1.interrupted.old.tmp`);
    fixture.offline();
    await assert.rejects(refresh(cache, source), /Unable to refresh Git Source/);
    assert.equal(await notes(cache, source), "second notes\n");
    assert.deepEqual(await readdir(cache), [source.id.slice(4)]);
  });
});

test("a lock file left by a Git that was killed does not block later refreshes", async () => {
  await withUpstream(async ({ cache, source, copy, commit }) => {
    await refresh(cache, source);
    await commit({ "alpha/notes.txt": "third notes\n" });
    await writeFile(path.join(copy, "shallow.lock"), "");
    await refresh(cache, source);
    assert.equal(await notes(cache, source), "third notes\n");
  });
});

test("a repository with SHA-256 objects is refreshed, whatever format the user's Git creates by default", async () => {
  await withUpstream(async ({ cache, source, root, upstream, online }) => {
    process.env.GIT_DEFAULT_HASH = "sha256";
    try {
      await refresh(cache, source);
      assert.equal(await notes(cache, source), "second notes\n");
      await rename(upstream, path.join(root, "sha1"));
      await rm(cache, { recursive: true });
      await git(["init", "-q", "-b", "main", upstream]);
    } finally {
      delete process.env.GIT_DEFAULT_HASH;
    }
    await mkdir(path.join(upstream, "alpha"));
    await writeFile(path.join(upstream, "alpha/SKILL.md"), FILES["alpha/SKILL.md"]!);
    await writeFile(path.join(upstream, "alpha/notes.txt"), "sha256 notes\n");
    await git(["-C", upstream, "config", "uploadpack.allowFilter", "true"]);
    await git(["-C", upstream, "config", "uploadpack.allowAnySHA1InWant", "true"]);
    await git(["-C", upstream, "add", "."]);
    await git(["-C", upstream, "-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-qm", "one"]);
    online();
    await refresh(cache, source);
    assert.equal(await notes(cache, source), "sha256 notes\n");
  });
});

test("a Source above discovery's limits is refreshed, discovery names the limit and a Skill can still be read", async () => {
  await withUpstream(async ({ cache, source, upstream }) => {
    const manifest = await git(["-C", upstream, "rev-parse", "HEAD:alpha/SKILL.md"]);
    const index = Array.from({ length: 4097 }, (_, number) => `100644 ${manifest}\tmany/${number}/SKILL.md\n`).join("");
    const added = await runProcess("git", ["-C", upstream, "update-index", "--add", "--index-info"], { stdin: Buffer.from(index) });
    assert.equal(added.code, 0, added.stderr);
    await git(["-C", upstream, "-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-qm", "many"]);
    await refresh(cache, source);
    await assert.rejects(reader(cache).readSnapshot(source), /exceeds file count limit/);
    assert.equal(await notes(cache, source), "second notes\n");
  });
});

test("a refresh that fails while downloading manifests leaves the previous commit readable offline", async () => {
  await withUpstream(async (fixture) => {
    const { cache, source, commit } = fixture;
    await refresh(cache, source);
    const before = await reader(cache).readSnapshot(source);
    await commit({ "alpha/SKILL.md": "---\nname: alpha\ndescription: Changed\n---\n" });
    const snapshotRunner: GitSnapshotCommandRunner = {
      async run(command, args, options) {
        return Buffer.from(await this.runBinary(command, args, options)).toString("utf8");
      },
      async runBinary(command, args, options) {
        if (args.includes("fetch")) throw new Error("git command failed: connection reset");
        const result = await runProcess(command, args, { ...options, captureStdout: true });
        if (result.code !== 0) throw new Error(`git command failed: ${result.stderr.trim()}`);
        return result.stdout;
      },
    };
    const options = { cachePath: cache, snapshotRunner };
    await assert.rejects(new GitSourceAccessAdapter(options).refresh(source), /connection reset/);
    fixture.offline();
    assert.deepEqual(await reader(cache).readSnapshot(source), before);
    assert.equal(await notes(cache, source).catch((error: Error) => error.name), "GitSourceDownloadError");
  });
});

test("a server that ignores the filter or refuses a SHA still gives a usable copy", async () => {
  await withUpstream(async (fixture) => {
    const { cache, source, upstream, first } = fixture;
    await git(["-C", upstream, "config", "uploadpack.allowFilter", "false"]);
    await git(["-C", upstream, "config", "uploadpack.allowAnySHA1InWant", "false"]);
    // Only the old protocol refuses an object no ref points at.
    fixture.online({ "protocol.version": "0" });
    await refresh(cache, source);
    assert.equal(await notes(cache, source), "second notes\n");
    const pinned = { ...source, ref: first };
    await refresh(cache, pinned);
    fixture.offline();
    assert.equal(await notes(cache, pinned), "first notes\n");
    assert.equal(await notes(cache, source), "second notes\n");
  });
});

test("the refs of a copy have no longer paths than its pack files", async () => {
  await withUpstream(async ({ cache, source, first }) => {
    const refs = new Set<string>();
    const runner = new FetchCounter();
    const recording: GitCommandRunner = {
      run(command, args, options) {
        for (const ref of args.join(" ").match(/refs\/agent-depot[^\s:]*/gu) ?? []) refs.add(ref);
        return runner.run(command, args, options);
      },
    };
    await new GitSourceAccessAdapter({ cachePath: cache, runner: recording }).refresh({ ...source, ref: first });
    assert.notEqual(refs.size, 0);
    // Git for Windows refuses a path over 260 characters, and a pack file is the longest one a copy needs.
    const longest = `objects/pack/pack-${"0".repeat(40)}.promisor`.length;
    assert.deepEqual([...refs].filter((ref) => `${ref}.lock`.length > longest), []);
  });
});

/** The whole test needs far fewer. */
const MAX_DUMB_HTTP_REQUESTS = 100;

/** An old Git ignores GIT_NO_LAZY_FETCH; "0" gives the same behavior in a newer one. */
const lazyGit: GitSnapshotCommandRunner = {
  async run(command, args, options) {
    return Buffer.from(await this.runBinary(command, args, options)).toString("utf8");
  },
  async runBinary(command, args, options = {}) {
    const result = await runProcess(command, args, { ...options, captureStdout: true, env: { ...options.env, GIT_NO_LAZY_FETCH: "0" } });
    if (result.code !== 0) throw new Error(`git command failed: ${result.stderr.trim() || `exited with code ${result.code}`}`);
    return result.stdout;
  },
};

/** Serves a bare repository over dumb HTTP and stops answering after `MAX_DUMB_HTTP_REQUESTS`. */
async function serveDumbHttp(served: string) {
  // A Git that looks for missing objects while it fetches starts one nested fetch per object, without
  // end. A server that stops answering makes that chain fail instead of exhausting the machine.
  let requests = 0;
  const server = createServer((request, response) => {
    requests += 1;
    if (requests > MAX_DUMB_HTTP_REQUESTS) {
      response.statusCode = 500;
      response.end();
      return;
    }
    // The URL parser already resolves "..", and its path uses "/" on every platform.
    const file = path.join(served, new URL(request.url!, "http://host").pathname.replace(/^\/repo\.git/u, ""));
    readFile(file).then((content) => response.end(content), () => { response.statusCode = 404; response.end(); });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    server,
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}/repo.git`,
    requests: () => requests,
  };
}

for (const [name, options] of [["", {} as GitSourceAccessOptions], [", also with a Git that ignores GIT_NO_LAZY_FETCH", { runner: { run: async (...args: Parameters<GitCommandRunner["run"]>) => { await lazyGit.run(...args); } }, snapshotRunner: lazyGit } as GitSourceAccessOptions]] as const) test(`a server that refuses --depth (dumb HTTP) still gives a usable copy${name}`, { timeout: 60_000 }, async () => {
  await withUpstream(async ({ cache, root, upstream }) => {
    const served = path.join(root, "served.git");
    await git(["clone", "--quiet", "--bare", upstream, served]);
    await git(["--git-dir", served, "update-server-info"]);
    const { server, url, requests } = await serveDumbHttp(served);
    try {
      const source: GitSource = { id: sourceIdForUrl(url), kind: "git", url };
      const access = new GitSourceAccessAdapter({ cachePath: cache, ...options });
      const read = (selected: GitSource) => notes(cache, selected, options.snapshotRunner);
      await access.refresh(source);
      assert.equal(await read(source), "second notes\n");
      await access.refresh({ ...source, ref: "feature" });
      assert.equal(await read({ ...source, ref: "feature" }), "feature notes\n");
      assert.equal(await read({ ...source, ref: "v1" }), "first notes\n", "downloaded by the read");
      assert.ok(requests() <= MAX_DUMB_HTTP_REQUESTS, `${requests()} requests`);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});

/** Puts a `git` first on PATH that refuses every command with `code` and answers `--version`; returns the version questions. */
async function withRefusingGit(root: string, version: string, code: number, run: () => Promise<void>): Promise<number> {
  const directory = await mkdtemp(path.join(root, "git-"));
  const questions = path.join(directory, "questions");
  await writeFile(path.join(directory, "git"), [
    "#!/bin/sh",
    `if [ "$1" = --version ]; then echo asked >> '${questions}'; echo '${version}'; exit 0; fi`,
    `echo 'error: unknown option' >&2; exit ${code}`,
    "",
  ].join("\n"), { mode: 0o755 });
  const before = process.env.PATH;
  process.env.PATH = `${directory}${path.delimiter}${before}`;
  try {
    await run();
  } finally {
    process.env.PATH = before;
  }
  return (await readFile(questions, "utf8").catch(() => "")).split("\n").length - 1;
}

test("a Git too old for the options in use is named with the version that is needed", { skip: process.platform === "win32" && "the stand-in Git is a shell script" }, async () => {
  await withUpstream(async ({ root, cache, source }) => {
    await new GitSourceAccessAdapter({ cachePath: cache }).refresh(source);
    const refresh = () => new GitSourceAccessAdapter({ cachePath: path.join(root, "other-cache") }).refresh(source);
    const read = () => new GitSourceSnapshotAccess({ cachePath: cache }).readResolvedCommit(source);
    for (const [version, shown] of [["git version 2.28.0", "2.28.0"], ["git version 1.8.3.1", "1.8.3"], ["git version 2.24.3 (Apple Git-128)", "2.24.3"]] as const) {
      for (const operation of [refresh, read]) {
        await withRefusingGit(root, version, 129, () => assert.rejects(operation(), (error: Error) => {
          assert.ok(error.message.includes(`Git ${shown} is too old: Agent Depot needs Git 2.29 or later`), error.message);
          assert.ok(error.message.includes("error: unknown option"), error.message);
          return true;
        }));
      }
    }
    for (const version of ["git version 2.29.0", "git version 3.0.1.windows.1", "something else"]) {
      await withRefusingGit(root, version, 129, () => assert.rejects(refresh(), (error: Error) => {
        assert.match(error.message, /git command failed: error: unknown option/u);
        assert.doesNotMatch(error.message, /too old/u);
        return true;
      }));
    }
    const questions = await withRefusingGit(root, "git version 2.28.0", 128, () => assert.rejects(refresh(), (error: Error) => !error.message.includes("too old")));
    assert.equal(questions, 0, "a failure that is not about options asks for no version");
  });
});

test("a missing branch and an offline server fail without a second download", async () => {
  await withUpstream(async (fixture) => {
    const { cache, source } = fixture;
    await refresh(cache, source);
    for (const [ref, prepare] of [["missing", fixture.online], ["main", fixture.offline], ["abcdef1", fixture.offline]] as const) {
      prepare();
      const runner = new FetchCounter();
      await assert.rejects(new GitSourceAccessAdapter({ cachePath: cache, runner }).refresh({ ...source, ref }), /Unable to refresh Git Source/);
      assert.equal(runner.fetches.length, 1, ref);
    }
  });
});

test("the next refresh follows a default branch renamed on the server", async () => {
  await withUpstream(async ({ cache, source, upstream, commit }) => {
    await refresh(cache, source);
    await git(["-C", upstream, "branch", "-m", "main", "trunk"]);
    await commit({ "alpha/notes.txt": "trunk notes\n" });
    await refresh(cache, source);
    assert.equal(await notes(cache, source), "trunk notes\n");
  });
});

test("a refresh still running when prompts are forbidden gives its later commands no prompt", async () => {
  await withUpstream(async ({ cache, source }) => {
    const prompts: (string | undefined)[] = [];
    let allow: (() => void) | undefined;
    const runner: GitCommandRunner = {
      async run(_command, args, options = {}) {
        if (!args.includes("fetch")) return new FetchCounter().run("git", args, options);
        prompts.push(options.env?.GIT_TERMINAL_PROMPT);
        allow ??= forbidCredentialPrompts();
        throw new Error("git command failed: dumb http transport does not support shallow capabilities");
      },
    };
    try {
      await assert.rejects(new GitSourceAccessAdapter({ cachePath: cache, runner }).refresh(source), /dumb http/);
      assert.deepEqual(prompts, [undefined, "0"], "the fallback fetch started after prompts were forbidden");
    } finally {
      allow?.();
    }
  });
});

/** Runs `work` and returns the arguments of every `git fetch` any Git process started meanwhile. */
async function traced<T>(root: string, work: () => Promise<T>): Promise<{ readonly result: T; readonly fetches: readonly (readonly string[])[] }> {
  const trace = path.join(await mkdtemp(path.join(root, "trace-")), "events");
  process.env.GIT_TRACE2_EVENT = trace;
  let result: T;
  try {
    result = await work();
  } finally {
    delete process.env.GIT_TRACE2_EVENT;
  }
  const events = (await readFile(trace, "utf8").catch(() => "")).split("\n").filter((line) => line !== "")
    .map((line) => JSON.parse(line) as { event: string; argv?: string[] });
  return { result, fetches: events.flatMap((entry) => entry.event === "start" && entry.argv!.includes("fetch") ? [entry.argv!] : []) };
}

const contentFetches = (fetches: readonly (readonly string[])[]) => fetches.filter((argv) => argv.includes("--stdin")).length;

const skillFiles = (name: string) => ({
  [`${name}/SKILL.md`]: `---\nname: ${name}\ndescription: Skill ${name}\n---\n`,
  [`${name}/notes.txt`]: `notes of ${name}\n`,
});

/** Skills alpha, beta and gamma on main, alpha and beta on feature, both refs refreshed. */
async function installedSkills(fixture: Fixture) {
  const { cache, source, upstream, commit, root, first } = fixture;
  await commit({ ...skillFiles("beta"), ...skillFiles("gamma") });
  await git(["-C", upstream, "checkout", "-q", "feature"]);
  await commit(skillFiles("beta"));
  await git(["-C", upstream, "checkout", "-q", "main"]);
  const head = await git(["-C", upstream, "rev-parse", "main"]);
  await refresh(cache, source);
  await refresh(cache, { ...source, ref: "feature" });

  const full = path.join(root, "full");
  await mirrorOf(fixture, full);
  const gamma = skillTreeBaseline(await reader(full).readSkillTree(source, "gamma"));
  const selection = (skill: string, ref?: string): ProjectSkillSelection => ({
    source: { kind: "external", url: source.url, ...(ref === undefined ? {} : { ref }) },
    path: skill,
    version: { policy: "latest" },
    hosts: ["pi"],
    installation: {
      path: `.agents/skills/${skill}`,
      adopted: false,
      resolvedVersion: { kind: "git-commit", commit: skill === "gamma" ? head : first },
      baseline: gamma,
    },
  });
  return {
    full,
    selections: [
      selection("alpha"), selection("beta"), selection("gamma"), selection("absent"),
      selection("alpha", "feature"), selection("beta", "feature"),
    ],
  };
}

const assess = async (cache: string, selections: readonly ProjectSkillSelection[]) => (await assessUpdateBatch(selections, {
  sourceAccess: createSourceContentAccess({ gitCachePath: cache }),
})).items;

test("installed Skills of one Source and ref are assessed with one content download, with a full mirror's statuses", async () => {
  await withUpstream(async (fixture) => {
    const { cache, root } = fixture;
    const { full, selections } = await installedSkills(fixture);
    const expected = (await assess(full, selections)).map((item) => item.status);
    assert.deepEqual(expected, ["updateable", "updateable", "current", "unknown", "updateable", "updateable"]);

    const { result, fetches } = await traced(root, () => assess(cache, selections));
    assert.equal(contentFetches(fetches), 2, "one download for each of the two refs");
    assert.deepEqual(result.map((item) => item.status), expected);
  });
});

test("an offline Skill check fails one download per group and still assesses the Skills held locally", async () => {
  await withUpstream(async (fixture) => {
    const { cache, root, source } = fixture;
    const { selections } = await installedSkills(fixture);
    await notes(cache, source);
    fixture.offline();

    const { result, fetches } = await traced(root, () => assess(cache, selections));
    assert.equal(contentFetches(fetches), 4, "one silent and one prompting attempt for each of the two refs");
    assert.deepEqual(result.map((item) => item.status), ["updateable", "unknown", "unknown", "unknown", "unknown", "unknown"]);
    for (const index of [1, 2, 4, 5]) assert.match(result[index]!.reason, /Unable to download files of Git Source/u);
    assert.match(result[3]!.reason, /does not contain absent\/SKILL\.md/u);
  });
});

const PI_MANIFEST = (version?: string) => JSON.stringify({ name: "bundle", ...(version === undefined ? {} : { version }), pi: { skills: "skills" } });

interface Installed {
  readonly commit: string;
  readonly version?: string;
}

/** Package operations over the fixture's copy, with one recorded Pi Package the host reports as `installed`. */
async function piPackage(fixture: Fixture, installed: () => Installed): Promise<PackageOperations> {
  const home = path.join(fixture.root, "home");
  const stateDirectory = path.join(fixture.root, "state");
  const selection: PackageSelection = { host: "pi", root: "", source: { kind: "external", url: fixture.source.url }, version: { policy: "latest" } };
  await new PackageStateStore(stateDirectory).upsert({ selection, installId: "git:github.com/example/light" });
  return createPackageOperations({
    homeDirectory: home,
    stateDirectory,
    platform: "linux",
    isWsl: false,
    sourceContentAccess: createSourceContentAccess({ gitCachePath: fixture.cache }),
    readHostStateFile: async (file) => {
      if (file === path.join(home, ".pi", "agent", "settings.json")) return JSON.stringify({ packages: ["git:github.com/example/light"] });
      throw Object.assign(new Error("missing"), { code: "ENOENT" });
    },
    readPiCheckout: async () => installed(),
  });
}

/** Installs the first Package commit, then moves main and refreshes, so the copy holds both commits. */
async function newPackageCommit(fixture: Fixture, before?: string, after = before): Promise<{ readonly older: string; readonly newer: string }> {
  const { cache, source, commit } = fixture;
  const older = await commit({ "package.json": PI_MANIFEST(before), "skills/demo/SKILL.md": "---\nname: demo\ndescription: Demo\n---\n" });
  await refresh(cache, source);
  const newer = await commit({ "package.json": PI_MANIFEST(after), "skills/demo/notes.txt": "changed\n" });
  await refresh(cache, source);
  return { older, newer };
}

for (const version of ["1.0.0", undefined]) {
  test(`a new Package commit ${version === undefined ? "without a manifest version" : "with an unchanged version"} is an available update`, async () => {
    await withUpstream(async (fixture) => {
      const { older } = await newPackageCommit(fixture, version);
      const packages = await piPackage(fixture, () => ({ commit: older, ...(version === undefined ? {} : { version }) }));

      const [check] = await packages.checkUpdates();
      assert.equal(check!.status, "update available", check!.reason);
    });
  });
}

test("a rewritten history compares the manifest versions, and a second check downloads nothing", async () => {
  await withUpstream(async (fixture) => {
    const { cache, source, upstream, commit, root } = fixture;
    const { older } = await newPackageCommit(fixture, "1.0.0");
    await git(["-C", upstream, "reset", "-q", "--hard", `${older}~1`]);
    await commit({ "package.json": PI_MANIFEST("1.0.0"), "skills/demo/SKILL.md": "---\nname: demo\ndescription: Again\n---\n" });
    await refresh(cache, source);
    const packages = await piPackage(fixture, () => ({ commit: older, version: "1.0.0" }));

    const first = await traced(root, () => packages.checkUpdates());
    assert.equal(first.fetches.length, 1, "the history");
    const second = await traced(root, () => packages.checkUpdates());
    assert.equal(second.fetches.length, 0);
    for (const [check] of [first.result, second.result]) {
      assert.equal(check!.status, "current");
      assert.match(check!.reason ?? "", /not found in Source history.*manifest version/u);
    }
  });
});

test("without history and without network the status is unknown unless the versions prove an update", async () => {
  await withUpstream(async (fixture) => {
    const { older } = await newPackageCommit(fixture, "1.0.0");
    let version = "1.0.0";
    const packages = await piPackage(fixture, () => ({ commit: older, version }));
    fixture.offline();

    const [check] = await packages.checkUpdates();
    assert.equal(check!.status, "unknown", check!.reason);
    assert.match(check!.reason ?? "", /Unable to download the commit history of Git Source/u);
    version = "0.9.0";
    assert.equal((await packages.checkUpdates())[0]!.status, "update available");
  });
});

test("asking for the order of two commits downloads nothing, also with a Git that ignores GIT_NO_LAZY_FETCH", async () => {
  await withUpstream(async (fixture) => {
    const { cache, copy, source, first } = fixture;
    const { newer } = await newPackageCommit(fixture, "1.0.0");
    const result = await new GitSourceSnapshotAccess({ cachePath: cache, runner: lazyGit }).isAncestor(source, first, newer);
    assert.match(typeof result === "object" ? result.unavailable : "", /not in the cache/u);
    await assert.rejects(git(["--git-dir", copy, "cat-file", "-e", first]), "the copy did not receive the commit");
  });
});

test("a Git failure while reading the history is not an answer about the history", async () => {
  await withUpstream(async (fixture) => {
    const { cache, source } = fixture;
    const { older, newer } = await newPackageCommit(fixture, "1.0.0");
    const failing = (repository: string): GitSnapshotCommandRunner => ({
      run: (command, args, options) => args.includes("merge-base") && args.includes(repository)
        ? Promise.reject(new Error("git command failed: terminated by SIGKILL")) : lazyGit.run(command, args, options),
      runBinary: (command, args, options) => lazyGit.runBinary(command, args, options),
    });
    assert.equal(await reader(cache).isAncestor(source, older, newer, { download: true }), true);
    for (const repository of [fixture.copy, path.join(fixture.copy, "agent-depot-history")]) {
      const access = new GitSourceSnapshotAccess({ cachePath: cache, runner: failing(repository) });
      assert.deepEqual(await access.isAncestor(source, older, newer), { unavailable: "git command failed: terminated by SIGKILL" }, repository);
    }
  });
});

test("offline, checks of several Packages of one Source share one failed history download", async () => {
  await withUpstream(async (fixture) => {
    const { root, cache, source } = fixture;
    const { older, newer } = await newPackageCommit(fixture, "1.0.0");
    const access = reader(cache);
    fixture.offline();
    const { result, fetches } = await traced(root, () => Promise.all([older, fixture.first, "f".repeat(40)]
      .map((commit) => access.isAncestor(source, commit, newer, { download: true }))));
    assert.equal(fetches.length, 2, "one silent and one prompting attempt");
    for (const answer of result) assert.match(typeof answer === "object" ? answer.unavailable : "", /Unable to download the commit history/u);

    fixture.online();
    assert.equal(await access.isAncestor(source, older, newer, { download: true }), true, "a later check tries again");
  });
});

test("no history is downloaded for equal commits, a versioned Claude Package, proven versions or a caller other than the check", async () => {
  await withUpstream(async (fixture) => {
    const { root } = fixture;
    const { older, newer } = await newPackageCommit(fixture, "1.0.0", "1.1.0");
    let installed: Installed = { commit: newer, version: "1.1.0" };
    const packages = await piPackage(fixture, () => installed);
    const history = path.join(fixture.copy, "agent-depot-history");

    assert.equal((await packages.checkUpdates())[0]!.status, "current");
    installed = { commit: older, version: "1.0.0" };
    assert.equal((await packages.checkUpdates())[0]!.status, "update available");
    installed = { commit: older, version: "1.1.0" };
    const { result, fetches } = await traced(root, async () => packages.inspect((await packages.list())[0]!.selection));
    assert.equal(fetches.length, 0);
    assert.match(result.updateReason ?? "", /^not checked; .*not in the cache/u);
    assert.equal(commitsToOrder({ kind: "installed", commit: older, version: "1.0.0" },
      { kind: "manifest-version", version: "1.0.0", declaredBy: "bundle" }, newer, "claude"), undefined);
    await assert.rejects(readdir(history), { code: "ENOENT" });
  });
});

test("an old full mirror and a copy made from all refs answer from their own history", async () => {
  await withUpstream(async (fixture) => {
    const { cache, source, root, first } = fixture;
    const head = await git(["-C", fixture.upstream, "rev-parse", "main"]);
    await mirrorOf(fixture, cache);
    const mirror = await traced(root, () => reader(cache).isAncestor(source, first, head, { download: true }));
    assert.deepEqual([mirror.result, mirror.fetches.length], [true, 0]);

    await rm(cache, { recursive: true });
    await refresh(cache, { ...source, ref: head.slice(0, 12) });
    const all = await traced(root, () => reader(cache).isAncestor(source, first, head, { download: true }));
    assert.deepEqual([all.result, all.fetches.length], [true, 0]);
    assert.equal(await reader(cache).isAncestor(source, "f".repeat(40), head, { download: true }), false);
  });
});

test("a copy from a dumb HTTP server never downloads history", { timeout: 60_000 }, async () => {
  await withUpstream(async ({ cache, root, upstream, first }) => {
    const served = path.join(root, "served.git");
    await git(["clone", "--quiet", "--bare", upstream, served]);
    await git(["--git-dir", served, "update-server-info"]);
    const { server, url, requests } = await serveDumbHttp(served);
    try {
      const source: GitSource = { id: sourceIdForUrl(url), kind: "git", url };
      const runner: GitCommandRunner = { run: async (...args) => { await lazyGit.run(...args); } };
      await new GitSourceAccessAdapter({ cachePath: cache, runner, snapshotRunner: lazyGit }).refresh(source);
      const access = new GitSourceSnapshotAccess({ cachePath: cache, runner: lazyGit });
      const head = await access.readResolvedCommit(source);
      const before = requests();
      assert.equal(await access.isAncestor(source, first, head, { download: true }), true);
      assert.equal(await access.isAncestor(source, "f".repeat(40), head, { download: true }), false);
      assert.equal(requests(), before);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});

test("after a history download the copy still refreshes and reads, and the history holds only commits", async () => {
  await withUpstream(async (fixture) => {
    const { cache, source, copy, commit, root } = fixture;
    const { older, newer } = await newPackageCommit(fixture, "1.0.0");
    const history = path.join(copy, "agent-depot-history");
    assert.equal(await reader(cache).isAncestor(source, older, newer, { download: true }), true);

    const later = await commit({ "alpha/notes.txt": "later notes\n" });
    await refresh(cache, source);
    await refresh(cache, { ...source, ref: "feature" });
    assert.equal(await notes(cache, source), "later notes\n");
    assert.equal(await notes(cache, { ...source, ref: "feature" }), "feature notes\n");
    const next = await traced(root, () => reader(cache).isAncestor(source, older, later, { download: true }));
    assert.deepEqual([next.result, next.fetches.length], [true, 1], "only what is new");

    const types = await git(["--git-dir", history, "cat-file", "--batch-all-objects", "--batch-check=%(objecttype)"]);
    assert.deepEqual([...new Set(types.split("\n"))], ["commit"]);
    assert.deepEqual((await readdir(copy)).filter((name) => name.startsWith("agent-depot-history")), ["agent-depot-history"]);
  });
});

const agentText = (name: string) => `---\nname: ${name}\ndescription: Helps\n---\n`;
const PLUGIN_FILES: Readonly<Record<string, string>> = {
  "plugins/p/.claude-plugin/plugin.json": "{\"name\":\"p\"}\n",
  "plugins/p/skills/inner/SKILL.md": "---\nname: inner\ndescription: Inner\n---\n",
  "plugins/p/agents/one.md": agentText("first-agent"),
  "plugins/p/agents/deep/two.md": agentText("second-agent"),
  "plugins/p/.mcp.json": "{\"mcpServers\":{\"filed\":{\"command\":\"run\"}}}\n",
  "plugins/p/hooks/hooks.json": "{\"hooks\":{\"Stop\":[]}}\n",
  "plugins/p/docs/guide.md": "not carried\n",
  "other/agents/loose.md": agentText("loose"),
};

/** The member names per kind of the `p` plugin of a snapshot, or its paths where no name is known. */
function pluginInventory(files: Awaited<ReturnType<GitSourceSnapshotAccess["readSnapshot"]>>) {
  const plugin = discoverBundlesInSnapshot(files).find((descriptor) => descriptor.name === "p")!;
  return Object.fromEntries(plugin.components.map((component) =>
    [component.kind, component.memberNames ?? component.skillNames ?? component.paths]));
}

const NAMED = {
  skills: ["inner"],
  agents: ["first-agent", "second-agent"],
  hooks: ["Stop"],
  "mcp-servers": ["filed"],
};

/** Rebuilds the objects of a light copy so that it holds, under the same refs, only the contents of `keep`. */
async function holdOnly(copy: string, commit: string, keep: readonly string[]): Promise<void> {
  const ids = await Promise.all(keep.map((file) => git(["--git-dir", copy, "rev-parse", `${commit}:${file}`])));
  const refs = (await git(["--git-dir", copy, "for-each-ref", "--format=%(refname) %(objectname)"])).split("\n")
    .map((line) => line.split(" ") as [string, string]);
  for (const [ref] of refs) await git(["--git-dir", copy, "update-ref", "-d", ref]);
  for (const entry of await readdir(path.join(copy, "objects"))) {
    if (entry !== "info") await rm(path.join(copy, "objects", entry), { recursive: true, force: true });
  }
  await rm(path.join(copy, "shallow"), { force: true });
  await mkdir(path.join(copy, "objects", "pack"));
  const fetch = ["--git-dir", copy, "-c", "fetch.negotiationAlgorithm=noop", "fetch", "-q", "--no-tags", "--no-write-fetch-head", "--filter=blob:none"];
  await git([...fetch, "--depth=1", "origin", commit]);
  const result = await runProcess("git", [...fetch, "--stdin", "origin"], {
    stdin: Buffer.from(ids.map((id) => `${id}\n`).join("")), env: { GIT_NO_LAZY_FETCH: "1" },
  });
  assert.equal(result.code, 0, result.stderr);
  for (const [ref, id] of refs) await git(["--git-dir", copy, "update-ref", ref, id]);
}

/** What a 0.8.0 copy of the fixture holds. */
const HELD_BY_0_8_0 = [
  ".claude-plugin/plugin.json", ".claude/agents/helper.md", ".mcp.json", "alpha/SKILL.md", "package.json",
  "plugins/p/.claude-plugin/plugin.json", "plugins/p/skills/inner/SKILL.md",
];

test("a refresh downloads the plugin files, the inventory needs no network and loose discovery ignores them", async () => {
  await withUpstream(async (fixture) => {
    const { cache, source, commit } = fixture;
    await commit(PLUGIN_FILES);
    await refresh(cache, source);
    fixture.offline();
    const files = await reader(cache).readSnapshot(source);
    assert.deepEqual(pluginInventory(files), NAMED);
    assert.ok(!files.some((file) => file.path === "other/agents/loose.md" || file.path === "plugins/p/docs/guide.md"));
    const agents = await discoverAgentsFromSources([source], { readSnapshot: async () => files });
    assert.deepEqual(agents.candidates.map((candidate) => candidate.path), [".claude/agents/helper.md"]);
    assert.deepEqual(agents.rejections, []);
    assert.deepEqual(discoverMcpServers(files), { servers: [], rejected: [] });
  });
});

test("a copy without the plugin files reads offline as before and names them once the server is back", async () => {
  await withUpstream(async (fixture) => {
    const { cache, source, copy, commit } = fixture;
    const head = await commit(PLUGIN_FILES);
    await refresh(cache, source);
    await holdOnly(copy, head, HELD_BY_0_8_0);

    fixture.offline();
    const offline = await reader(cache).readSnapshot(source);
    assert.deepEqual(offline.filter((file) => !file.unavailable).map((file) => file.path).sort(), [...HELD_BY_0_8_0].sort());
    assert.deepEqual(pluginInventory(offline), {
      skills: ["inner"],
      agents: ["one", "two"],
      hooks: ["plugins/p/hooks/hooks.json"],
      "mcp-servers": ["plugins/p/.mcp.json"],
    });

    fixture.online();
    assert.deepEqual(pluginInventory(await reader(cache).readSnapshot(source)), NAMED);
    fixture.offline();
    assert.deepEqual(pluginInventory(await reader(cache).readSnapshot(source)), NAMED);
  });
});

test("a copy that lacks a Skill manifest still fails offline", async () => {
  await withUpstream(async (fixture) => {
    const { cache, source, copy, commit } = fixture;
    const head = await commit(PLUGIN_FILES);
    await refresh(cache, source);
    await holdOnly(copy, head, HELD_BY_0_8_0.filter((file) => file !== "alpha/SKILL.md"));
    fixture.offline();
    await assert.rejects(reader(cache).readSnapshot(source), /^GitSourceDownloadError: Unable to download files of Git Source/);
  });
});

/** Real Git whose downloads never answer: each one ends as a Git command does when its time runs out. */
class HangingDownloads implements GitSnapshotCommandRunner {
  readonly timeouts: (number | undefined)[] = [];
  /** Whether each presence check could ask for credentials, with a Git that downloads inside it. */
  readonly checksThatCouldPrompt: boolean[] = [];
  async run(...args: Parameters<GitSnapshotCommandRunner["run"]>): Promise<string> {
    return Buffer.from(await this.runBinary(...args)).toString("utf8");
  }
  async runBinary(command: string, args: readonly string[], options: Parameters<GitSnapshotCommandRunner["runBinary"]>[2] = {}): Promise<Uint8Array> {
    if (args.includes("fetch")) {
      this.timeouts.push(options.timeoutMs);
      throw new Error("git command timed out");
    }
    if (args.includes("--batch-check")) this.checksThatCouldPrompt.push(!args.includes("protocol.allow=never") && options.env?.GIT_TERMINAL_PROMPT !== "0");
    const result = await runProcess(command, args, { ...options, captureStdout: true });
    if (result.code !== 0) throw new Error(`git command failed: ${result.stderr.trim()}`);
    return result.stdout;
  }
}

test("a network that hangs delays the reads of copies without the plugin files once and briefly", async () => {
  await withUpstream(async (first) => {
    const head = await first.commit(PLUGIN_FILES);
    await refresh(first.cache, first.source);
    await holdOnly(first.copy, head, HELD_BY_0_8_0);
    const url = `${first.source.url}-other`;
    const other: GitSource = { id: sourceIdForUrl(url), kind: "git", url };
    await cp(first.copy, path.join(first.cache, other.id.slice(4)), { recursive: true });

    const runner = new HangingDownloads();
    const access = new GitSourceSnapshotAccess({ cachePath: first.cache, runner });
    for (const source of [first.source, first.source, other]) {
      const files = await access.readSnapshot(source);
      assert.deepEqual(files.filter((file) => !file.unavailable).map((file) => file.path).sort(), [...HELD_BY_0_8_0].sort());
    }
    assert.equal(runner.timeouts.length, 1);
    // The first check of each read asks for files the copy must hold, so nothing is downloaded inside it.
    assert.equal(runner.checksThatCouldPrompt.filter(Boolean).length, 3);
    assert.ok(runner.timeouts[0]! <= 10_000, String(runner.timeouts[0]));
  });
});

test("a Git that fails when asked for contents the copy lacks does not hide the rest of the Source", async () => {
  await withUpstream(async ({ cache, source, copy, commit }) => {
    const head = await commit(PLUGIN_FILES);
    await refresh(cache, source);
    await holdOnly(copy, head, HELD_BY_0_8_0);
    const missing = await git(["--git-dir", copy, "rev-parse", `${head}:plugins/p/.mcp.json`]);
    const hanging = new HangingDownloads();
    const runner: GitSnapshotCommandRunner = {
      run: (...args) => hanging.run(...args),
      runBinary: async (command, args, options) => {
        if (args.includes("--batch-check") && Buffer.from(options?.stdin ?? []).toString("utf8").includes(missing)) throw new Error("git command failed: fatal: could not fetch");
        return hanging.runBinary(command, args, options);
      },
    };
    const files = await new GitSourceSnapshotAccess({ cachePath: cache, runner }).readSnapshot(source);
    assert.deepEqual(files.filter((file) => !file.unavailable).map((file) => file.path).sort(), [...HELD_BY_0_8_0].sort());
  });
});

const APPROVAL_FILES: Readonly<Record<string, string>> = {
  ".claude-plugin/marketplace.json": JSON.stringify({
    name: "market",
    plugins: [
      { name: "p", source: "./plugins/p", mcpServers: "./config/entry-mcp.json" },
      { name: "bare", source: "./plugins/bare", hooks: ["./config/hooks.json"] },
    ],
  }),
  "plugins/p/.claude-plugin/plugin.json": JSON.stringify({
    name: "p",
    version: "1.0.0",
    hooks: ["./config/hooks.json"],
    mcpServers: ["./config/mcp.json", "https://example.test/remote.mcpb", "../outside.json"],
  }),
  "plugins/p/.mcp.json": "{\"mcpServers\":{\"a\":{\"command\":\"run\"}}}\n",
  "plugins/p/hooks/hooks.json": "{\"hooks\":{\"Stop\":[]}}\n",
  "plugins/p/config/mcp.json": "{\"mcpServers\":{\"b\":{\"command\":\"run\"}}}\n",
  "plugins/p/config/entry-mcp.json": "{\"mcpServers\":{}}\n",
  "plugins/p/config/hooks.json": "{\"hooks\":{}}\n",
  "plugins/p/scripts/run.sh": "echo one\n",
  "plugins/bare/.mcp.json": "{\"mcpServers\":{}}\n",
  "plugins/bare/config/hooks.json": "{\"hooks\":{}}\n",
  "plugins/outside.json": "{}\n",
};

const HOST_ACTIONS = ["install", "update", "uninstall"] as const;

function claudePackage(fixture: Fixture, pluginName: string): PackageSelection {
  return { host: "claude", marketplaceRoot: "", pluginName, source: { kind: "external", url: fixture.source.url }, version: { policy: "latest" } };
}

/** Package operations over the fixture's copy with no Claude plugin installed; `commands` keeps what they would run. */
function claudeOperations(fixture: Fixture, commands: string[] = []): PackageOperations {
  const unused = async (): Promise<never> => { throw new Error("unused"); };
  return createPackageOperations({
    homeDirectory: path.join(fixture.root, "home"),
    stateDirectory: path.join(fixture.root, "state"),
    platform: "linux",
    isWsl: false,
    sourceContentAccess: createSourceContentAccess({ gitCachePath: fixture.cache }),
    sourceOperations: {
      addGitSource: unused, listSources: unused, refreshSource: unused, selectSources: unused,
      resolveProjectSource: async () => fixture.source,
      refreshProjectSource: async () => {
        await refresh(fixture.cache, fixture.source);
        return fixture.source;
      },
    },
    resolveExecutable: async (name) => `/usr/bin/${name}`,
    runner: async (command, args) => {
      commands.push([command, ...args].join(" "));
      return { code: 0, signal: null, stdout: Buffer.alloc(0), stderr: "", outputTooLarge: false };
    },
    readHostStateFile: async () => { throw Object.assign(new Error("missing"), { code: "ENOENT" }); },
  });
}

async function approvals(packages: PackageOperations, selection: PackageSelection): Promise<string[]> {
  const statuses: string[] = [];
  for (const action of HOST_ACTIONS) statuses.push(await packages.approvalStatus(selection, action));
  return statuses;
}

async function approveAll(packages: PackageOperations, selection: PackageSelection): Promise<void> {
  for (const action of HOST_ACTIONS) await packages.approve(selection, action);
}

/** Commits `files`, removing those given as undefined, and refreshes the copy. */
async function publish(fixture: Fixture, files: Readonly<Record<string, string | undefined>>): Promise<void> {
  const written = Object.fromEntries(Object.entries(files).filter((entry): entry is [string, string] => entry[1] !== undefined));
  const removed = Object.keys(files).filter((file) => files[file] === undefined);
  if (removed.length > 0) await git(["-C", fixture.upstream, "rm", "-q", "--", ...removed]);
  await fixture.commit(written);
  await refresh(fixture.cache, fixture.source);
}

const APPROVED = ["approved", "approved", "approved"];
const NEEDS_APPROVAL = ["needs approval", "needs approval", "needs approval"];

for (const [pluginName, covered] of [
  ["p", [".mcp.json", "hooks/hooks.json", "config/mcp.json", "config/entry-mcp.json", "config/hooks.json"]],
  ["bare", [".mcp.json", "config/hooks.json"]],
] as const) {
  test(`changing, removing or adding an MCP or hook file of the ${pluginName} Claude Package asks for approval again`, async () => {
    await withUpstream(async (fixture) => {
      await publish(fixture, APPROVAL_FILES);
      const packages = claudeOperations(fixture);
      const selection = claudePackage(fixture, pluginName);
      await approveAll(packages, selection);
      for (const name of covered) {
        const file = `plugins/${pluginName}/${name}`;
        for (const content of [`${APPROVAL_FILES[file]} \n`, undefined]) {
          await publish(fixture, { [file]: content });
          assert.deepEqual(await approvals(packages, selection), NEEDS_APPROVAL, `${file} ${content === undefined ? "removed" : "changed"}`);
          await publish(fixture, { [file]: APPROVAL_FILES[file]! });
          assert.deepEqual(await approvals(packages, selection), APPROVED, `${file} restored`);
        }
      }
      // The bare plugin has no default hook file yet.
      if (pluginName === "bare") {
        await publish(fixture, { "plugins/bare/hooks/hooks.json": "{\"hooks\":{}}\n" });
        assert.deepEqual(await approvals(packages, selection), NEEDS_APPROVAL);
        await publish(fixture, { "plugins/bare/hooks/hooks.json": undefined });
      }
      await publish(fixture, { "plugins/p/scripts/run.sh": "echo two\n", "plugins/outside.json": "{\"changed\":true}\n", "plugins/bare/notes.txt": "new\n" });
      assert.deepEqual(await approvals(packages, selection), APPROVED);
    });
  });
}

test("an MCP file changed between preview and execution makes the plan stale and runs nothing", async () => {
  await withUpstream(async (fixture) => {
    await publish(fixture, APPROVAL_FILES);
    const commands: string[] = [];
    const packages = claudeOperations(fixture, commands);
    const selection = claudePackage(fixture, "p");
    const plan = await packages.planLifecycle(selection, "install");
    await packages.approve(selection, "install");
    await publish(fixture, { "plugins/p/config/mcp.json": "{}\n" });

    const result = await packages.executeLifecycle(plan, true);
    assert.deepEqual(result, { status: "stale plan", reason: "The MCP or hook files changed since the plan was shown" });
    assert.deepEqual(commands, []);
  });
});

/** Commits a symbolic link at `file` in place of what was there, without one in the working tree, and refreshes. */
async function publishLink(fixture: Fixture, file: string, target: string): Promise<void> {
  const blob = await runProcess("git", ["-C", fixture.upstream, "hash-object", "-w", "--stdin"], { stdin: Buffer.from(target), captureStdout: true });
  assert.equal(blob.code, 0, blob.stderr);
  await git(["-C", fixture.upstream, "rm", "-rq", "--", file]);
  await git(["-C", fixture.upstream, "update-index", "--add", "--cacheinfo", `120000,${blob.stdout.toString("utf8").trim()},${file}`]);
  await git(["-C", fixture.upstream, "-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-qm", "link"]);
  await refresh(fixture.cache, fixture.source);
}

/** Every operation that would approve or run a Host command refuses with `reason`; inspect answers with it. */
async function assertRefused(
  packages: PackageOperations,
  selection: PackageSelection,
  plan: Awaited<ReturnType<PackageOperations["planLifecycle"]>>,
  reason: RegExp,
): Promise<void> {
  for (const action of HOST_ACTIONS) {
    await assert.rejects(packages.approvalStatus(selection, action), reason);
    await assert.rejects(packages.approve(selection, action), reason);
  }
  await assert.rejects(packages.executeLifecycle(plan, true), reason);
  const inspection: { readonly approval: string; readonly approvalReason?: string } = await packages.inspect(selection);
  assert.equal(inspection.approval, "needs approval");
  assert.match(inspection.approvalReason ?? "", reason);
}

const UNREADABLE: readonly (readonly [string, (fixture: Fixture) => Promise<void>, RegExp])[] = [
  ["a declared file is a symbolic link", (fixture) => publishLink(fixture, "plugins/p/config/mcp.json", "../scripts/run.sh"),
    /MCP or hook file "plugins\/p\/config\/mcp\.json" of Package "p" cannot be read: it is not a regular file/u],
  ["a default file is a symbolic link", (fixture) => publishLink(fixture, "plugins/p/.mcp.json", "scripts/run.sh"),
    /MCP or hook file "plugins\/p\/\.mcp\.json" of Package "p" cannot be read: it is not a regular file/u],
  ["the plugin manifest is a symbolic link", (fixture) => publishLink(fixture, "plugins/p/.claude-plugin/plugin.json", "../manifest.json"),
    /MCP or hook file "plugins\/p\/\.claude-plugin\/plugin\.json" of Package "p" cannot be read: it is not a regular file/u],
  ["a declared path has a backslash", (fixture) => publish(fixture, {
    "plugins/p/.claude-plugin/plugin.json": JSON.stringify({ name: "p", hooks: "./config\\hooks.json" }),
  }), /file "plugins\/p\/config\\+hooks\.json" of Package "p" cannot be read: its path has a backslash or a control character/u],
  ["a directory above a file is a symbolic link", (fixture) => publishLink(fixture, "plugins/p/hooks", "config"),
    /MCP or hook file "plugins\/p\/hooks\/hooks\.json" of Package "p" cannot be read: "plugins\/p\/hooks" is a symbolic link/u],
  ["a declared path is a directory", (fixture) => publish(fixture, { "plugins/p/config/mcp.json": undefined })
    .then(() => publish(fixture, { "plugins/p/config/mcp.json/inner.json": "{}\n" })),
    /MCP or hook file "plugins\/p\/config\/mcp\.json" of Package "p" cannot be read: it is not a regular file/u],
  ["a declared file is over the size limit", (fixture) => publish(fixture, { "plugins/p/config/mcp.json": "x".repeat(16 * 1024 * 1024 + 1) }),
    /MCP or hook file "plugins\/p\/config\/mcp\.json" of Package "p" cannot be read: .*16777217 bytes; the limit is 16777216 bytes/u],
];

for (const [label, change, reason] of UNREADABLE) {
  test(`a Claude Package where ${label} is neither approved nor run`, async () => {
    await withUpstream(async (fixture) => {
      await publish(fixture, APPROVAL_FILES);
      const commands: string[] = [];
      const packages = claudeOperations(fixture, commands);
      const selection = claudePackage(fixture, "p");
      const plan = await packages.planLifecycle(selection, "install");
      await approveAll(packages, selection);
      await change(fixture);

      for (const action of HOST_ACTIONS) await assert.rejects(packages.planLifecycle(selection, action), reason);
      await assertRefused(packages, selection, plan, reason);
      assert.deepEqual(commands, []);

      await packages.approve(selection, "select");
      assert.deepEqual(await packages.executeLifecycle(await packages.planLifecycle(selection, "select"), true), { status: "selected" });
      await packages.forget(selection, true);
      assert.deepEqual(await packages.list(), []);
    });
  });
}

test("a plugin manifest that the snapshot leaves out is covered by the approval", async () => {
  await withUpstream(async (fixture) => {
    const manifest = "deprecated/p/.claude-plugin/plugin.json";
    await publish(fixture, {
      ".claude-plugin/marketplace.json": JSON.stringify({ name: "market", plugins: [{ name: "p", source: "./deprecated/p" }] }),
      [manifest]: JSON.stringify({ name: "p", mcpServers: { a: { command: "one" } } }),
    });
    const packages = claudeOperations(fixture);
    const selection = claudePackage(fixture, "p");
    await approveAll(packages, selection);
    await publish(fixture, { [manifest]: JSON.stringify({ name: "p", mcpServers: { a: { command: "two" } } }) });
    assert.deepEqual(await approvals(packages, selection), NEEDS_APPROVAL);
  });
});

/** Commits a file by name alone, because some names cannot exist in the working tree of every platform. */
async function publishByName(fixture: Fixture, file: string, content: string): Promise<void> {
  const blob = await runProcess("git", ["-C", fixture.upstream, "hash-object", "-w", "--stdin"], { stdin: Buffer.from(content), captureStdout: true });
  assert.equal(blob.code, 0, blob.stderr);
  await git(["-C", fixture.upstream, "update-index", "--add", "--cacheinfo", `100644,${blob.stdout.toString("utf8").trim()},${file}`]);
  await git(["-C", fixture.upstream, "-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-qm", "by name"]);
  await refresh(fixture.cache, fixture.source);
}

test("a declared file with an unusual name is covered by the approval", { skip: process.platform === "win32" ? "Windows cannot hold these names" : false }, async () => {
  await withUpstream(async (fixture) => {
    await publish(fixture, {
      ".claude-plugin/marketplace.json": JSON.stringify({ name: "market", plugins: [{ name: "p", source: "./" }] }),
      ".claude-plugin/plugin.json": JSON.stringify({ name: "p", hooks: [":odd.json", "./x://y.json", "./spaced.json "] }),
    });
    const packages = claudeOperations(fixture);
    const selection = claudePackage(fixture, "p");
    for (const file of [":odd.json", "x:/y.json", "spaced.json ", "spaced.json"]) {
      await approveAll(packages, selection);
      await publishByName(fixture, file, "{}\n");
      assert.deepEqual(await approvals(packages, selection), NEEDS_APPROVAL, JSON.stringify(file));
    }
  });
});

const SNAPSHOT_MANIFESTS = [
  ".claude-plugin/marketplace.json", ".claude-plugin/plugin.json", ".claude/agents/helper.md", ".mcp.json",
  "alpha/SKILL.md", "package.json", "plugins/p/.claude-plugin/plugin.json",
];
const DECLARED_BY_P = ["plugins/p/config/mcp.json", "plugins/p/config/entry-mcp.json", "plugins/p/config/hooks.json"];

for (const [label, held, missing] of [
  ["declared", ["plugins/p/.mcp.json", "plugins/p/hooks/hooks.json"], "plugins/p/config/mcp.json"],
  ["default", ["plugins/p/hooks/hooks.json", ...DECLARED_BY_P], "plugins/p/.mcp.json"],
] as const) {
  test(`a ${label} file whose contents cannot be downloaded voids an earlier approval`, async () => {
    await withUpstream(async (fixture) => {
      await publish(fixture, APPROVAL_FILES);
      const commands: string[] = [];
      const packages = claudeOperations(fixture, commands);
      const selection = claudePackage(fixture, "p");
      const plan = await packages.planLifecycle(selection, "install");
      await approveAll(packages, selection);
      const head = await git(["--git-dir", fixture.copy, "rev-parse", "HEAD"]);
      await holdOnly(fixture.copy, head, [...SNAPSHOT_MANIFESTS, ...held]);
      fixture.offline();
      // Another cache path, so the snapshot read before is not reused from memory.
      const cache = path.join(fixture.root, "damaged");
      await cp(fixture.cache, cache, { recursive: true });
      const later = claudeOperations({ ...fixture, cache }, commands);

      await assertRefused(later, selection, plan,
        new RegExp(`MCP or hook file "${missing.replaceAll(".", "\\.")}" of Package "p" cannot be read: `, "u"));
      assert.deepEqual(commands, []);

      fixture.online();
      assert.deepEqual(await approvals(later, selection), APPROVED);
    });
  });
}

test("the brief read of a missing file neither prompts nor waits long", async () => {
  await withUpstream(async (fixture) => {
    await publish(fixture, APPROVAL_FILES);
    const runner = new HangingDownloads();
    const prompts: (string | undefined)[] = [];
    const access = new GitSourceSnapshotAccess({
      cachePath: fixture.cache,
      runner: {
        run: (...args) => runner.run(...args),
        runBinary: async (command, args, options) => {
          if (args.includes("fetch")) prompts.push(options?.env?.GIT_TERMINAL_PROMPT);
          return runner.runBinary(command, args, options);
        },
      },
    });
    await assert.rejects(access.readFileBytes(fixture.source, "plugins/p/config/mcp.json", { brief: true }), /could not be downloaded/u);
    assert.deepEqual(prompts, ["0"]);
    assert.ok(runner.timeouts[0]! <= 10_000, String(runner.timeouts[0]));
  });
});

test("the built-in Source gives a file's bytes and tells a missing one from one that is not regular", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "agent-depot-builtin-bytes-"));
  try {
    const bytes = Buffer.from([0x7b, 0xff, 0x00, 0x7d]);
    await mkdir(path.join(root, "plugin", "dir"), { recursive: true });
    await writeFile(path.join(root, "plugin", "a.json"), bytes);
    const access = createSourceContentAccess({ builtInRoot: root });
    const read = (file: string) => access.readFileBytes!(BUILT_IN_SOURCE, file);

    assert.deepEqual(await read("plugin/a.json"), bytes);
    assert.equal(await read("plugin/absent.json"), undefined);
    assert.equal(await read("plugin/a.json/below"), undefined);
    await assert.rejects(read("plugin/dir"), /it is not a regular file/u);
    if (process.platform !== "win32") {
      await symlink("a.json", path.join(root, "plugin", "link.json"));
      await symlink("plugin", path.join(root, "alias"));
      await assert.rejects(read("plugin/link.json"), /it is not a regular file/u);
      await assert.rejects(read("alias/a.json"), /"alias" is a symbolic link/u);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
