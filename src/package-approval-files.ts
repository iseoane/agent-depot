import { contentDigest } from "./package-bundles.js";
import type { SourceContentFile } from "./skill-discovery.js";

/** The MCP and hook files of one bundle that exist and the digest its approval covers, or the first that cannot be read. */
export type McpHookFiles = ReadMcpHookFiles | { readonly unreadable: { readonly path: string; readonly reason: string } };

interface ReadMcpHookFiles {
  /** POSIX paths relative to the Source root, sorted. */
  readonly paths: readonly string[];
  /** Absent when no file exists, so such a Package keeps its approval. */
  readonly digest?: string;
}

/** One file's exact bytes from the Source, or undefined when it does not exist there. Throws when it cannot be read. */
type ReadFileBytes = (filePath: string) => Promise<Uint8Array | undefined>;

export async function readMcpHookFiles(
  candidates: readonly string[],
  snapshot: readonly SourceContentFile[],
  read: ReadFileBytes | undefined,
): Promise<McpHookFiles> {
  const carried = new Map(snapshot.map((file) => [file.path, file]));
  const found: { readonly path: string; readonly content: Uint8Array }[] = [];
  for (const filePath of candidates) {
    const unreadable = (reason: string): McpHookFiles => Object.freeze({ unreadable: { path: filePath, reason } });
    // On Windows a backslash names another file than in the Source.
    if (/[\\\p{Cc}]/u.test(filePath)) return unreadable("its path has a backslash or a control character");
    const file = carried.get(filePath);
    // Snapshot text stands for the bytes only when decoding replaced none of them.
    if (file !== undefined && !file.unavailable && !file.content.includes("\uFFFD")) {
      found.push({ path: filePath, content: Buffer.from(file.content, "utf8") });
      continue;
    }
    if (read === undefined) return unreadable("this Source access cannot read it");
    let content: Uint8Array | undefined;
    try {
      content = await read(filePath);
    } catch (error) {
      return unreadable(error instanceof Error ? error.message : String(error));
    }
    if (content !== undefined) found.push({ path: filePath, content });
    // The snapshot names it, so it exists.
    else if (file !== undefined) return unreadable("its contents are not available");
  }
  const paths = Object.freeze(found.map((file) => file.path).sort());
  return Object.freeze(found.length === 0
    ? { paths }
    : { paths, digest: contentDigest("agent-depot-package-mcp-hook-files-v1", found) });
}
