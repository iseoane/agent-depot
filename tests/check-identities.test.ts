import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const CHECK = path.join(ROOT, "scripts", "check-identities.mjs");
const INSTALL_HOOKS = path.join(ROOT, "scripts", "install-git-hooks.mjs");
const VERSIONED_ALLOWLIST = path.join(ROOT, ".github", "allowed-identities.json");
const NO_COMMIT = "0".repeat(40);

interface Result {
  status: number | null;
  stdout: string;
  stderr: string;
}

function temporaryDirectory(t: TestContext): string {
  const directory = mkdtempSync(path.join(tmpdir(), "agent-depot-identities-"));
  t.after(() => { rmSync(directory, { recursive: true, force: true }); });
  return directory;
}

function git(directory: string, args: readonly string[], env: NodeJS.ProcessEnv = {}): string {
  return execFileSync("git", args, {
    cwd: directory,
    encoding: "utf8",
    stdio: "pipe",
    env: { ...process.env, ...env },
  });
}

function writeAllowlist(directory: string): string {
  const allowlist = path.join(directory, "allowed-identities.json");
  writeFileSync(allowlist, `${JSON.stringify({
    authorEmails: ["author@example.test"],
    committerEmails: ["author@example.test", "noreply@github.com"],
    accounts: ["allowed-account"],
  }, null, 2)}\n`);
  return allowlist;
}

/** An unchecked-out repository whose local config already allows author@example.test. */
function fixture(t: TestContext): { directory: string; allowlist: string } {
  const directory = temporaryDirectory(t);
  git(directory, ["init", "-q", "-b", "main", "."]);
  git(directory, ["config", "user.name", "Fixture"]);
  git(directory, ["config", "user.email", "author@example.test"]);
  git(directory, ["config", "commit.gpgsign", "false"]);
  return { directory, allowlist: writeAllowlist(directory) };
}

function commit(directory: string, authorEmail: string, committerEmail: string, message: string): string {
  git(directory, ["commit", "-q", "--allow-empty", "-m", message], {
    GIT_AUTHOR_NAME: "Fixture Author",
    GIT_AUTHOR_EMAIL: authorEmail,
    GIT_COMMITTER_NAME: "Fixture Committer",
    GIT_COMMITTER_EMAIL: committerEmail,
  });
  return git(directory, ["rev-parse", "HEAD"]).trim();
}

function run(args: readonly string[], directory: string, input = "", env: NodeJS.ProcessEnv = {}): Result {
  const result = spawnSync(process.execPath, [CHECK, ...args], {
    cwd: directory,
    encoding: "utf8",
    input,
    env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(directory), ...env },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function assertNamesCommit(result: Result, sha: string, role: RegExp): void {
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, new RegExp(sha.slice(0, 12), "u"));
  assert.match(result.stderr, role);
}

test("accepts commits whose author and committer emails are listed", (t) => {
  const repository = fixture(t);
  commit(repository.directory, "author@example.test", "noreply@github.com", "merge-style committer");
  commit(repository.directory, "author@example.test", "author@example.test", "local committer");
  const result = run(["commits", "HEAD", "--allowlist", repository.allowlist], repository.directory);
  assert.equal(result.status, 0, result.stderr);
});

test("rejects a commit whose author email is not listed and keeps that identity out of the output", (t) => {
  const repository = fixture(t);
  commit(repository.directory, "author@example.test", "author@example.test", "allowed");
  const rejected = commit(repository.directory, "outsider@example.test", "noreply@github.com", "outsider author");
  const result = run(["commits", "HEAD", "--allowlist", repository.allowlist], repository.directory);
  assertNamesCommit(result, rejected, /author/u);
  assert.doesNotMatch(result.stderr, /outsider@example\.test/u);
});

test("checks only the commits in the requested range", (t) => {
  const repository = fixture(t);
  const before = commit(repository.directory, "outsider@example.test", "author@example.test", "outside the range");
  commit(repository.directory, "author@example.test", "noreply@github.com", "inside the range");
  const result = run(["commits", `${before}..HEAD`, "--allowlist", repository.allowlist], repository.directory);
  assert.equal(result.status, 0, result.stderr);
});

test("rejects a commit whose committer email is not listed even when the author is", (t) => {
  const repository = fixture(t);
  const rejected = commit(repository.directory, "author@example.test", "outsider@example.test", "outsider committer");
  const result = run(["commits", "HEAD", "--allowlist", repository.allowlist], repository.directory);
  assertNamesCommit(result, rejected, /committer/u);
});

test("allows the GitHub noreply address as a committer but not as an author", (t) => {
  const allowed = fixture(t);
  const allowedCommit = commit(allowed.directory, "author@example.test", "noreply@github.com", "web merge");
  const accepted = run(["commits", "HEAD", "--allowlist", allowed.allowlist], allowed.directory);
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.notEqual(allowedCommit, "");

  const rejected = fixture(t);
  const outsideAuthor = commit(rejected.directory, "noreply@github.com", "author@example.test", "outside author");
  assertNamesCommit(run(["commits", "HEAD", "--allowlist", rejected.allowlist], rejected.directory), outsideAuthor, /author/u);
});

test("checks the identities git will record for the next commit", (t) => {
  const repository = fixture(t);
  assert.equal(run(["ident", "--allowlist", repository.allowlist], repository.directory).status, 0);

  git(repository.directory, ["config", "user.email", "outsider@example.test"]);
  const rejected = run(["ident", "--allowlist", repository.allowlist], repository.directory);
  assert.equal(rejected.status, 1, rejected.stderr);
  assert.match(rejected.stderr, /author/u);
  assert.match(rejected.stderr, /committer/u);
  assert.doesNotMatch(rejected.stderr, /outsider@example\.test/u);
});

test("checks the account allowed to author pull requests", (t) => {
  const repository = fixture(t);
  assert.equal(run(["account", "allowed-account", "--allowlist", repository.allowlist], repository.directory).status, 0);
  const rejected = run(["account", "someone-else", "--allowlist", repository.allowlist], repository.directory);
  assert.equal(rejected.status, 1, rejected.stderr);
  assert.match(rejected.stderr, /someone-else/u);
});

test("checks the commits a push would upload, not the ones the remote already has", (t) => {
  const repository = fixture(t);
  const published = commit(repository.directory, "outsider@example.test", "outsider@example.test", "already pushed");
  git(repository.directory, ["update-ref", "refs/remotes/origin/main", published]);
  const uploaded = commit(repository.directory, "author@example.test", "noreply@github.com", "to upload");
  const accepted = run(["push", "--allowlist", repository.allowlist], repository.directory,
    `refs/heads/main ${uploaded} refs/heads/main ${published}\n`);
  assert.equal(accepted.status, 0, accepted.stderr);
});

test("rejects the uploaded commits a push would add to an existing branch", (t) => {
  const repository = fixture(t);
  const published = commit(repository.directory, "author@example.test", "author@example.test", "already pushed");
  git(repository.directory, ["update-ref", "refs/remotes/origin/main", published]);
  const outside = commit(repository.directory, "outsider@example.test", "noreply@github.com", "to upload");
  const result = run(["push", "--allowlist", repository.allowlist], repository.directory,
    `refs/heads/main ${outside} refs/heads/main ${published}\n`);
  assertNamesCommit(result, outside, /author/u);
});

test("checks every commit of a new branch against what the remotes already have", (t) => {
  const repository = fixture(t);
  commit(repository.directory, "author@example.test", "author@example.test", "already pushed");
  const outside = commit(repository.directory, "outsider@example.test", "author@example.test", "new branch commit");
  const result = run(["push", "--allowlist", repository.allowlist], repository.directory,
    `refs/heads/new ${outside} refs/heads/new ${NO_COMMIT}\n`);
  assertNamesCommit(result, outside, /author/u);
});

test("skips deleted references in a push", (t) => {
  const repository = fixture(t);
  const published = commit(repository.directory, "outsider@example.test", "author@example.test", "already pushed");
  const result = run(["push", "--allowlist", repository.allowlist], repository.directory,
    `(delete) ${NO_COMMIT} refs/heads/main ${published}\n`);
  assert.equal(result.status, 0, result.stderr);
});

test("refuses an unreadable allowlist without treating the identities as allowed or rejected", (t) => {
  const repository = fixture(t);
  const result = run(["commits", "HEAD", "--allowlist", path.join(repository.directory, "missing.json")], repository.directory);
  assert.equal(result.status, 2, result.stderr);
});

test("uses the versioned allowlist when no path is given", (t) => {
  const allowlist = JSON.parse(readFileSync(VERSIONED_ALLOWLIST, "utf8")) as {
    authorEmails: string[];
    committerEmails: string[];
    accounts: string[];
  };
  assert.ok(allowlist.authorEmails.length > 0, "the versioned allowlist lists author emails");
  assert.ok(allowlist.committerEmails.length > 0, "the versioned allowlist lists committer emails");
  assert.ok(allowlist.accounts.length > 0, "the versioned allowlist lists pull request authors");
  assert.ok(!allowlist.authorEmails.includes("noreply@github.com"), "the GitHub noreply address is committer-only");

  const repository = fixture(t);
  commit(repository.directory, allowlist.authorEmails[0], "noreply@github.com", "versioned allowlist");
  const result = run(["commits", "HEAD"], repository.directory);
  assert.equal(result.status, 0, result.stderr);
});

test("checks the signed-in account gh reports", { skip: process.platform === "win32" && "the fake gh is an extensionless shebang script, which Windows cannot execute" }, (t) => {
  const repository = fixture(t);
  const bin = path.join(repository.directory, "bin");
  mkdirSync(bin);
  const gh = path.join(bin, "gh");
  writeFileSync(gh, "#!/bin/sh\necho allowed-account\n");
  chmodSync(gh, 0o755);
  const searchPath = `${bin}${path.delimiter}${process.env.PATH ?? ""}`;
  assert.equal(run(["gh-account", "--allowlist", repository.allowlist], repository.directory, "", { PATH: searchPath }).status, 0);

  writeFileSync(gh, "#!/bin/sh\necho someone-else\n");
  const rejected = run(["gh-account", "--allowlist", repository.allowlist], repository.directory, "", { PATH: searchPath });
  assert.equal(rejected.status, 1, rejected.stderr);
  assert.match(rejected.stderr, /someone-else/u);
});

test("skips the signed-in account check when gh is not installed", (t) => {
  const repository = fixture(t);
  const result = run(["gh-account", "--allowlist", repository.allowlist], repository.directory, "", { PATH: repository.directory });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /gh is not installed/u);
});

test("prepare points git at the versioned hooks inside a checkout", (t) => {
  const directory = temporaryDirectory(t);
  git(directory, ["init", "-q", "-b", "main", "."]);
  const result = spawnSync(process.execPath, [INSTALL_HOOKS], { cwd: directory, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(directory, ["config", "core.hooksPath"]).trim(), ".githooks");
});

test("prepare succeeds outside a git checkout", (t) => {
  const directory = temporaryDirectory(t);
  const result = spawnSync(process.execPath, [INSTALL_HOOKS], {
    cwd: directory,
    encoding: "utf8",
    env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(directory) },
  });
  assert.equal(result.status, 0, result.stderr);
});
