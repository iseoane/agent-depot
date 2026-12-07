#!/usr/bin/env node
// Validates Git identities against the versioned allowlist in .github/allowed-identities.json.
// The hooks in .githooks/ and the CI workflows run it; nothing here names an account that the
// allowlist excludes, and rejections report the commit and the role, never the rejected identity,
// so a public CI log does not reproduce it.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const DEFAULT_ALLOWLIST = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".github", "allowed-identities.json");
const FIELD_SEPARATOR = "\u001f";
const ZERO_SHA = /^0+$/u;
const SHORT_SHA_LENGTH = 12;

/** A usage, configuration or Git failure: the identities are neither allowed nor rejected. */
class CheckError extends Error {}

function git(args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function stringSet(data, key, file) {
  const value = data[key];
  if (!Array.isArray(value) || value.length === 0 || value.some(entry => typeof entry !== "string" || entry.trim() === "")) {
    throw new CheckError(`${file}: "${key}" must be a non-empty array of strings`);
  }
  return new Set(value.map(entry => entry.trim().toLowerCase()));
}

function loadAllowlist(file) {
  let data;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new CheckError(`cannot read the allowlist ${file}: ${error.message}`);
  }
  return {
    authorEmails: stringSet(data, "authorEmails", file),
    committerEmails: stringSet(data, "committerEmails", file),
    accounts: stringSet(data, "accounts", file),
  };
}

/** Author and committer emails of every commit the revisions select, oldest last. */
function commitsIn(revisions) {
  let output;
  try {
    output = git(["log", `--format=%H${FIELD_SEPARATOR}%ae${FIELD_SEPARATOR}%ce`, "--no-show-signature", ...revisions]).trim();
  } catch (error) {
    throw new CheckError(`cannot list the commits of ${revisions.join(" ")}: ${error.stderr?.trim() || error.message}`);
  }
  return output === "" ? [] : output.split("\n").map((line) => {
    const [sha, authorEmail, committerEmail] = line.split(FIELD_SEPARATOR);
    return { sha, authorEmail, committerEmail };
  });
}

function emailFailures(commits, allowlist) {
  const failures = [];
  const seen = new Set();
  for (const { sha, authorEmail, committerEmail } of commits) {
    for (const [role, email, allowed] of [
      ["author", authorEmail, allowlist.authorEmails],
      ["committer", committerEmail, allowlist.committerEmails],
    ]) {
      const key = `${sha} ${role}`;
      if (allowed.has(email.toLowerCase()) || seen.has(key)) continue;
      seen.add(key);
      failures.push({ sha, role });
    }
  }
  return failures;
}

function refuseEmailFailures(failures, allowlistPath) {
  for (const { sha, role } of failures) {
    console.error(`${sha.slice(0, SHORT_SHA_LENGTH)}: the ${role} email is not in ${allowlistPath}`);
  }
  const noun = failures.length === 1 ? "identity" : "identities";
  console.error(`${failures.length} disallowed commit ${noun}; ${allowlistPath} lists the allowed ones`);
  process.exitCode = 1;
}

function emailFrom(variable) {
  const line = git(["var", variable]);
  const match = /<([^<>]*)>/u.exec(line);
  if (!match) throw new CheckError(`cannot read an email from git var ${variable}`);
  return match[1];
}

function checkCommits(args, allowlist, allowlistPath) {
  if (args.length === 0) throw new CheckError("commits needs at least one revision or range");
  const failures = emailFailures(commitsIn(args), allowlist);
  if (failures.length > 0) refuseEmailFailures(failures, allowlistPath);
}

function checkNextCommit(allowlist, allowlistPath) {
  const authorEmail = emailFrom("GIT_AUTHOR_IDENT");
  const committerEmail = emailFrom("GIT_COMMITTER_IDENT");
  const failures = [];
  if (!allowlist.authorEmails.has(authorEmail.toLowerCase())) failures.push(`the author email is not in ${allowlistPath}`);
  if (!allowlist.committerEmails.has(committerEmail.toLowerCase())) failures.push(`the committer email is not in ${allowlistPath}`);
  for (const failure of failures) console.error(failure);
  if (failures.length > 0) {
    console.error(`Refusing to commit; ${allowlistPath} lists the allowed identities`);
    process.exitCode = 1;
  }
}

/** Reads the pre-push hook's stdin and checks the commits each reference update uploads. */
function checkPush(allowlist, allowlistPath) {
  const commits = [];
  for (const update of readFileSync(0, "utf8").split("\n")) {
    const fields = update.trim().split(" ");
    if (fields.length < 4) continue;
    const [, localSha, , remoteSha] = fields;
    if (ZERO_SHA.test(localSha) || localSha === remoteSha) continue;
    // A new remote branch has no earlier commit to compare against, so every commit the remotes
    // do not already contain is uploaded.
    commits.push(...commitsIn(ZERO_SHA.test(remoteSha) ? [localSha, "--not", "--remotes"] : [`${remoteSha}..${localSha}`]));
  }
  const failures = emailFailures(commits, allowlist);
  if (failures.length > 0) refuseEmailFailures(failures, allowlistPath);
}

function refuseAccount(login, allowlistPath) {
  console.error(`${login}: this account is not in ${allowlistPath}`);
  process.exitCode = 1;
}

function checkAccount(args, allowlist, allowlistPath) {
  if (args.length !== 1) throw new CheckError("account needs exactly one GitHub login");
  if (!allowlist.accounts.has(args[0].toLowerCase())) refuseAccount(args[0], allowlistPath);
}

function checkGhAccount(allowlist, allowlistPath) {
  let login;
  try {
    login = execFileSync("gh", ["api", "user", "--jq", ".login"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  } catch (error) {
    if (error.code === "ENOENT") {
      console.error("gh is not installed; skipping the signed-in account check");
      return;
    }
    throw new CheckError("cannot read the gh signed-in account; run gh auth login or check the network");
  }
  if (!allowlist.accounts.has(login.toLowerCase())) refuseAccount(login, allowlistPath);
}

function takeAllowlist(args) {
  const remaining = [];
  let file = DEFAULT_ALLOWLIST;
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] !== "--allowlist") {
      remaining.push(args[index]);
      continue;
    }
    const value = args[index + 1];
    if (value === undefined) throw new CheckError("--allowlist needs a file path");
    file = path.resolve(value);
    index += 1;
  }
  return { file, args: remaining };
}

function main(argv) {
  const { file, args } = takeAllowlist(argv.slice(1));
  const allowlist = loadAllowlist(file);
  switch (argv[0]) {
    case "commits":
      return checkCommits(args, allowlist, file);
    case "ident":
      return checkNextCommit(allowlist, file);
    case "push":
      return checkPush(allowlist, file);
    case "account":
      return checkAccount(args, allowlist, file);
    case "gh-account":
      return checkGhAccount(allowlist, file);
    default:
      throw new CheckError(`unknown command ${JSON.stringify(argv[0] ?? "")}; expected commits, ident, push, account or gh-account`);
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`check-identities: ${error.message}`);
    process.exitCode = 2;
  }
}
