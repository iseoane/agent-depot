import { lstat, realpath } from "node:fs/promises";
import path from "node:path";

/** True when the paths are equal or one contains the other. Callers normalize first. */
export function pathsOverlap(left: string, right: string): boolean {
  const relative = path.relative(left, right);
  const reverse = path.relative(right, left);
  return relative === "" || reverse === "" ||
    (!relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) ||
    (!reverse.startsWith(`..${path.sep}`) && !path.isAbsolute(reverse));
}

/** A path component that is a symbolic link or junction; the message names it. */
export class SymlinkPathError extends Error {}

/** Walks every existing component of a path and rejects the first symbolic link. */
export async function assertNoSymlinkPath(candidate: string, label: string): Promise<void> {
  const absolute = path.resolve(candidate);
  const root = path.parse(absolute).root;
  let current = root;
  const segments = path.relative(root, absolute).split(path.sep).filter(Boolean);
  for (const segment of segments) {
    current = path.join(current, segment);
    try {
      if ((await lstat(current)).isSymbolicLink()) {
        throw new SymlinkPathError(`${label} contains a symbolic link: ${current}`);
      }
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") {
        return;
      }
      throw error;
    }
  }
}

/** The target is not safely below the root; the message says why. */
export class PathContainmentError extends Error {}

/**
 * Rejects a target that is not strictly inside `root` or that reaches it through a link.
 * The target's last component may itself be a link (it is the caller's to unlink, never to follow)
 * and `root` may be a link; only the directories between them must be link-free. Both sides go
 * through `realpath`, so Windows short names and drive-letter case compare equal.
 */
export async function assertContainedBelow(root: string, target: string): Promise<void> {
  const relative = path.relative(root, target);
  if (relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new PathContainmentError(`it is not inside ${JSON.stringify(root)}`);
  }
  const realRoot = await realpath(root).catch(() => undefined);
  const realParent = await realpath(path.dirname(target)).catch(() => undefined);
  if (realRoot === undefined || realParent === undefined) throw new PathContainmentError("its directory is not available");
  if (realParent !== path.join(realRoot, path.dirname(relative))) {
    throw new PathContainmentError(`it reaches ${JSON.stringify(root)} through a link`);
  }
}
