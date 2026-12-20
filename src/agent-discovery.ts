import { createHash } from "node:crypto";
import path from "node:path";
import { parse as parseToml } from "smol-toml";

import { gitSourceScopeDirectory } from "./git-source.js";
import {
  isExcludedDiscoveryTree,
  normalizeSourcePath,
  parseFrontmatterValues,
  type SourceContentAccess,
  type SourceContentFile,
} from "./skill-discovery.js";
import type { Source } from "./sources.js";

export type AgentHost = "claude" | "codex" | "opencode";

export interface AgentCandidate {
  readonly sourceId: string;
  /** POSIX path of the definition file, relative to the Source root. */
  readonly path: string;
  readonly host: AgentHost;
  readonly name: string;
  readonly description: string;
  /** sha256 hex of the file content. */
  readonly digest: string;
}

/** A file in a Host's agents directory that the Host would not load. */
export interface AgentRejection {
  readonly sourceId: string;
  readonly path: string;
  readonly host: AgentHost;
  readonly reason: string;
}

export interface UnsupportedAgentHost {
  readonly host: "pi";
  readonly reason: string;
}

export interface AgentDiscovery {
  readonly candidates: readonly AgentCandidate[];
  readonly rejections: readonly AgentRejection[];
  readonly unsupportedHosts: readonly UnsupportedAgentHost[];
}

export const UNSUPPORTED_HOSTS: readonly UnsupportedAgentHost[] = Object.freeze([
  Object.freeze({ host: "pi", reason: "Pi documents no native agent definition file" } as const),
]);

/** The Host fixes the directory and format; no file is offered to another Host. The install flow reads the same table. */
export const HOST_DIRECTORIES: readonly { readonly host: AgentHost; readonly directory: string; readonly extension: string }[] = [
  { host: "claude", directory: ".claude/agents/", extension: ".md" },
  { host: "codex", directory: ".codex/agents/", extension: ".toml" },
  { host: "opencode", directory: ".opencode/agents/", extension: ".md" },
];

type ParsedAgent = { readonly name: string; readonly description: string } | { readonly rejected: string };

/**
 * Discovers Agent definitions in the Host-native directories at the root of each
 * Source's immutable snapshot. Source files are untrusted: they are parsed as
 * data only, and a file that breaks its Host's rules is reported, never offered.
 * Package plugin `agents/` folders sit outside these directories and stay with
 * their Package.
 */
export async function discoverAgentsFromSources(
  sources: readonly Source[],
  contentAccess: SourceContentAccess,
): Promise<AgentDiscovery> {
  const candidates: AgentCandidate[] = [];
  const rejections: AgentRejection[] = [];
  for (const source of sources) {
    const files = [...await contentAccess.readSnapshot(source)].sort((left, right) => compareCodeUnits(left.path, right.path));
    const scopeDirectory = source.kind === "git" ? gitSourceScopeDirectory(source.url) : undefined;
    for (const file of files) {
      const found = classify(file, scopeDirectory);
      if (!found) {
        continue;
      }
      const { host, relativePath } = found;
      const parsed = parseAgent(host, relativePath, file.content);
      if ("rejected" in parsed) {
        rejections.push({ sourceId: source.id, path: found.path, host, reason: parsed.rejected });
      } else {
        candidates.push({
          sourceId: source.id,
          path: found.path,
          host,
          ...parsed,
          digest: createHash("sha256").update(file.content, "utf8").digest("hex"),
        });
      }
    }
  }
  return Object.freeze({
    candidates: Object.freeze(candidates),
    rejections: Object.freeze(rejections),
    unsupportedHosts: UNSUPPORTED_HOSTS,
  });
}

/**
 * The Host owning a file and its path below the agents directory, or undefined
 * when the file is not a candidate location. A scoped Git Source snapshot keeps
 * repository-relative paths, so the Host directories are matched below the
 * scope directory while `path` stays as the snapshot reports it.
 */
function classify(
  file: SourceContentFile,
  scopeDirectory: string | undefined,
): { host: AgentHost; path: string; relativePath: string } | undefined {
  const normalized = normalizeSourcePath(file.path);
  if (!normalized) {
    return undefined;
  }
  const scopePrefix = scopeDirectory === undefined ? "" : `${scopeDirectory}/`;
  if (!normalized.startsWith(scopePrefix)) {
    return undefined;
  }
  const rootRelative = normalized.slice(scopePrefix.length);
  for (const { host, directory, extension } of HOST_DIRECTORIES) {
    if (!rootRelative.startsWith(directory) || !rootRelative.endsWith(extension)) {
      continue;
    }
    const relativePath = rootRelative.slice(directory.length);
    const segments = relativePath.split("/").slice(0, -1);
    if (isExcludedDiscoveryTree(segments, segments)) {
      return undefined;
    }
    return { host, path: normalized, relativePath };
  }
  return undefined;
}

function parseAgent(host: AgentHost, relativePath: string, content: string): ParsedAgent {
  return host === "codex" ? parseCodexAgent(relativePath, content) : parseMarkdownAgent(host, relativePath, content);
}

function parseMarkdownAgent(host: "claude" | "opencode", relativePath: string, content: string): ParsedAgent {
  const values = parseFrontmatterValues(content);
  if (!values) {
    return { rejected: "missing or malformed YAML frontmatter" };
  }
  const name = stringField(values.get("name"));
  const description = stringField(values.get("description"));
  if (!description) {
    return { rejected: "missing required field: description" };
  }
  if (host === "opencode") {
    return { name: name ?? relativePath.slice(0, -".md".length), description };
  }
  if (!name) {
    return { rejected: "missing required field: name" };
  }
  if (name.includes(":")) {
    return { rejected: "name must not contain \":\"" };
  }
  return { name, description };
}

function parseCodexAgent(relativePath: string, content: string): ParsedAgent {
  if (path.posix.dirname(relativePath) !== ".") {
    return { rejected: "Codex agents must sit directly in .codex/agents" };
  }
  let table: Record<string, unknown>;
  try {
    table = parseToml(content);
  } catch {
    return { rejected: "malformed TOML" };
  }
  const name = stringField(table.name);
  const description = stringField(table.description);
  const instructions = stringField(table.developer_instructions);
  if (!name) return { rejected: "missing required field: name" };
  if (!description) return { rejected: "missing required field: description" };
  if (!instructions) return { rejected: "missing required field: developer_instructions" };
  return { name, description };
}

function stringField(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
