import { contentDigest } from "./package-bundles.js";
import type { SourceContentFile } from "./skill-discovery.js";

/** The MCP and hook files of one bundle that exist, and the digest its approval covers. */
export interface McpHookFiles {
  /** POSIX paths relative to the Source root, sorted. */
  readonly paths: readonly string[];
  /** Absent when no file exists, so such a Package keeps its approval. */
  readonly digest?: string;
}

/** One file's exact bytes from the Source, or undefined when it does not exist there. */
export type ReadFileBytes = (filePath: string) => Promise<Uint8Array | undefined>;

export async function readMcpHookFiles(
  candidates: readonly string[],
  snapshot: readonly SourceContentFile[],
  read: ReadFileBytes | undefined,
): Promise<McpHookFiles> {
  const carried = new Map(snapshot.map((file) => [file.path, file]));
  const found: { readonly path: string; readonly content: Uint8Array }[] = [];
  for (const filePath of candidates) {
    const file = carried.get(filePath);
    // Snapshot text stands for the bytes only when decoding replaced none of them.
    const content = file !== undefined && !file.unavailable && !file.content.includes("\uFFFD")
      ? Buffer.from(file.content, "utf8")
      : await read?.(filePath);
    if (content !== undefined) found.push({ path: filePath, content });
  }
  const paths = Object.freeze(found.map((file) => file.path).sort());
  return Object.freeze(found.length === 0
    ? { paths }
    : { paths, digest: contentDigest("agent-depot-package-mcp-hook-files-v1", found) });
}
