import type { GitSnapshotCommandRunner } from "../src/git-source.js";

/**
 * The reads of a refresh whose other Git commands are fakes: every selection resolves to one commit
 * that holds no manifest, so nothing is downloaded.
 */
export const emptyCommitRunner: GitSnapshotCommandRunner = {
  async run(_command, args) {
    return args.includes("rev-parse") ? `${"a".repeat(40)}\n` : "";
  },
  async runBinary(command, args) {
    return Buffer.from(await this.run(command, args));
  },
};
