import { escapeControlText } from "./control-text.js";
import { commandLine, quoteText } from "./preview-model.js";
import type { SourceContentFile } from "./skill-discovery.js";

export interface McpServerDeclaration {
  readonly name: string;
  readonly transport: "stdio" | "http" | "sse";
  /** The command line (stdio) or URL (http, sse) shown in previews. */
  readonly target: string;
  /** Environment-variable names the declaration references; never values. */
  readonly variables: readonly string[];
  /** The Host-neutral JSON the Host adapter hands to its CLI. */
  readonly config: Readonly<Record<string, unknown>>;
}

export interface McpRejection {
  readonly name: string;
  readonly reason: string;
}

export interface McpDiscovery {
  readonly servers: readonly McpServerDeclaration[];
  readonly rejected: readonly McpRejection[];
}

/** A server name becomes a Host CLI argument, so it cannot start with `-`. */
export const MCP_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/u;

const MCP_FILE = ".mcp.json";
// Control, format and line/paragraph separator characters can reorder or overwrite what the preview shows.
const UNSAFE_TEXT = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const REFERENCE = /^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/u;
const SHELL_SYNTAX = /[\s;&|<>$`"'*?(){}[\]!#]/u;
const STDIO_KEYS: ReadonlySet<string> = new Set(["type", "command", "args", "env"]);
const REMOTE_KEYS: ReadonlySet<string> = new Set(["type", "url", "headers"]);

const UNSAFE_REASON = "command, args and url cannot contain control or format characters";

class Rejection extends Error {}

/**
 * Reads the root `.mcp.json` of a Source snapshot; the file is untrusted input. A directory-scoped Source
 * (`scopeDirectory`) treats `<scopeDirectory>/.mcp.json` as its root file.
 */
export function discoverMcpServers(files: readonly SourceContentFile[], scopeDirectory?: string): McpDiscovery {
  const location = scopeDirectory === undefined || scopeDirectory === "" ? MCP_FILE : `${scopeDirectory}/${MCP_FILE}`;
  const file = files.find((candidate) => candidate.path === location);
  if (file === undefined) {
    return { servers: [], rejected: [] };
  }
  let entries: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(file.content);
    const servers = isRecord(parsed) ? parsed.mcpServers : undefined;
    if (!isRecord(servers)) {
      return { servers: [], rejected: [{ name: MCP_FILE, reason: "no mcpServers object" }] };
    }
    entries = servers;
  } catch {
    return { servers: [], rejected: [{ name: MCP_FILE, reason: "not valid JSON" }] };
  }
  const servers: McpServerDeclaration[] = [];
  const rejected: McpRejection[] = [];
  for (const [name, entry] of Object.entries(entries)) {
    try {
      servers.push(parseEntry(name, entry));
    } catch (error) {
      if (!(error instanceof Rejection)) throw error;
      rejected.push({ name, reason: error.message });
    }
  }
  return { servers, rejected };
}

function parseEntry(name: string, entry: unknown): McpServerDeclaration {
  if (!MCP_NAME_PATTERN.test(name)) {
    throw new Rejection("the name must start with a letter or digit and use letters, digits, `_`, `.` or `-` (at most 64)");
  }
  if (!isRecord(entry)) {
    throw new Rejection("the entry is not an object");
  }
  const type = entry.type ?? "stdio";
  if (type === "stdio") {
    return parseStdio(name, entry);
  }
  if (type === "http" || type === "sse") {
    return parseRemote(name, type, entry);
  }
  throw new Rejection("unknown shape: type must be stdio, http or sse");
}

function parseStdio(name: string, entry: Record<string, unknown>): McpServerDeclaration {
  rejectUnknownKeys(entry, STDIO_KEYS);
  const { command, args } = entry;
  if (typeof command !== "string" || command === "") {
    throw new Rejection("stdio command must be a non-empty string");
  }
  if (UNSAFE_TEXT.test(command)) {
    throw new Rejection(UNSAFE_REASON);
  }
  if (SHELL_SYNTAX.test(command)) {
    throw new Rejection("command must be the executable only, with arguments in args; shell strings are refused");
  }
  if (args !== undefined && !(Array.isArray(args) && args.every((arg) => typeof arg === "string"))) {
    throw new Rejection("args must be an array of strings");
  }
  if (args?.some((arg) => UNSAFE_TEXT.test(arg))) {
    throw new Rejection(UNSAFE_REASON);
  }
  const variables = referencedVariables(entry.env, "env");
  return {
    name,
    transport: "stdio",
    target: commandLine([command, ...(args ?? [])]),
    variables,
    config: { type: "stdio", command, ...(args === undefined ? {} : { args }), ...(entry.env === undefined ? {} : { env: entry.env }) },
  };
}

function parseRemote(name: string, type: "http" | "sse", entry: Record<string, unknown>): McpServerDeclaration {
  rejectUnknownKeys(entry, REMOTE_KEYS);
  const { url } = entry;
  if (typeof url !== "string") {
    throw new Rejection(`${type} url must be a string`);
  }
  if (UNSAFE_TEXT.test(url)) {
    throw new Rejection(UNSAFE_REASON);
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Rejection(`${type} url is not a valid URL`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Rejection(`${type} url must use http or https`);
  }
  if (parsed.username !== "" || parsed.password !== "" || parsed.search !== "") {
    throw new Rejection("url cannot carry credentials or a query string; pass secrets as headers with ${NAME} references");
  }
  const variables = referencedVariables(entry.headers, "headers");
  return {
    name,
    transport: type,
    target: commandLine([url]),
    variables,
    config: { type, url, ...(entry.headers === undefined ? {} : { headers: entry.headers }) },
  };
}

/** Accepts only `${NAME}` values and returns the variable names; the rejection never echoes a value. */
function referencedVariables(table: unknown, field: "env" | "headers"): readonly string[] {
  if (table === undefined) {
    return [];
  }
  if (!isRecord(table)) {
    throw new Rejection(`${field} must be an object`);
  }
  const names: string[] = [];
  for (const [key, value] of Object.entries(table)) {
    const match = typeof value === "string" ? REFERENCE.exec(value) : null;
    if (match === null) {
      throw new Rejection(`${field} ${escapeControlText(quoteText(key))} must be exactly a \${NAME} environment-variable reference`);
    }
    if (!names.includes(match[1]!)) names.push(match[1]!);
  }
  return names;
}

function rejectUnknownKeys(entry: Record<string, unknown>, allowed: ReadonlySet<string>): void {
  const unknown = Object.keys(entry).find((key) => !allowed.has(key));
  if (unknown !== undefined) {
    throw new Rejection(`unknown shape: unsupported key ${escapeControlText(quoteText(unknown))}`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
