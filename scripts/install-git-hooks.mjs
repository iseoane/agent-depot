#!/usr/bin/env node
// Runs from `prepare` so a fresh checkout uses the versioned hooks. It prints nothing, because
// output would corrupt the JSON of `npm pack --json`, and it installs nothing where the package is
// used without Git (.githooks/ is not part of the published tarball).
import { execFileSync } from "node:child_process";

function insideWorkTree() {
  try {
    return execFileSync("git", ["rev-parse", "--is-inside-work-tree"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() === "true";
  } catch {
    return false;
  }
}

if (insideWorkTree()) {
  execFileSync("git", ["config", "core.hooksPath", ".githooks"], { stdio: ["ignore", "ignore", "inherit"] });
}
