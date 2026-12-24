import path from "node:path";

import type { PackageComponent, PackageComponentKind } from "./package-model.js";
import { quoteName } from "./package-model.js";
import { parseFrontmatterValues, type SourceContentFile } from "./skill-discovery.js";

export interface PluginMemberSet {
  /** Where the members come from, relative to the Source root. */
  readonly paths: readonly string[];
  readonly names: readonly string[];
}

export interface PluginMembers {
  readonly members: ReadonlyMap<PackageComponentKind, PluginMemberSet>;
  readonly warnings: readonly string[];
}

type Snapshot = ReadonlyMap<string, SourceContentFile>;

interface Plugin {
  readonly manifest: Record<string, unknown>;
  /** "" for the Source root, otherwise the directory with its trailing slash. */
  readonly prefix: string;
  readonly files: Snapshot;
  readonly warnings: string[];
}

interface NamedFileKind {
  readonly manifestKey: string;
  /** The file Claude Code reads without a declaration, relative to the plugin root. */
  readonly defaultFile: string;
  readonly label: string;
  /** The names in a parsed file, or undefined when it does not have the expected shape. */
  readonly inFile: (parsed: Record<string, unknown>) => readonly string[] | undefined;
  readonly inline: (declared: Record<string, unknown>) => readonly string[];
}

const MCP_SERVERS: NamedFileKind = {
  manifestKey: "mcpServers",
  defaultFile: ".mcp.json",
  label: "MCP servers",
  inFile: (parsed) => {
    if (parsed.mcpServers !== undefined) return isRecord(parsed.mcpServers) ? Object.keys(parsed.mcpServers) : undefined;
    const names = Object.keys(parsed).filter((name) => isRecord(parsed[name]));
    return names.length === 0 && Object.keys(parsed).length > 0 ? undefined : names;
  },
  inline: (declared) => Object.keys(declared),
};

const HOOKS: NamedFileKind = {
  manifestKey: "hooks",
  defaultFile: "hooks/hooks.json",
  label: "hook events",
  // A file may only list code modules, which declares no events.
  inFile: (parsed) => isRecord(parsed.hooks) ? Object.keys(parsed.hooks) : parsed.hooks === undefined && Array.isArray(parsed.modules) ? [] : undefined,
  inline: (declared) => Object.keys(isRecord(declared.hooks) ? declared.hooks : declared),
};

/**
 * The agents, MCP servers and hook events one Claude plugin brings. `components` carries the declared
 * paths, already relative to the Source root. Every file is untrusted: only names are read from it, one
 * that cannot be parsed adds a warning, and one whose contents are not available is reported by path.
 */
export function pluginMembers(
  components: readonly PackageComponent[],
  manifest: Record<string, unknown>,
  pluginRoot: string,
  files: readonly SourceContentFile[],
): PluginMembers {
  const plugin: Plugin = {
    manifest,
    prefix: pluginRoot === "" ? "" : `${pluginRoot}/`,
    files: new Map(files.map((file) => [file.path, file])),
    warnings: [],
  };
  const declared = (kind: PackageComponentKind) => components.find((component) => component.kind === kind)?.paths ?? [];
  const members = new Map<PackageComponentKind, PluginMemberSet>([
    ["agents", agentMembers(plugin, declared("agents"))],
    ["hooks", namedFileMembers(plugin, HOOKS, declared("hooks"))],
    ["mcp-servers", namedFileMembers(plugin, MCP_SERVERS, declared("mcp-servers"))],
  ]);
  return { members, warnings: plugin.warnings };
}

/** A declared `agents` value replaces the default folder, which is read with its subfolders. */
function agentMembers(plugin: Plugin, declaredPaths: readonly string[]): PluginMemberSet {
  const below = (directory: string) =>
    [...plugin.files.keys()].filter((file) => file.startsWith(`${directory}/`) && file.endsWith(".md"));
  const folder = `${plugin.prefix}agents`;
  const replaced = plugin.manifest.agents !== undefined;
  const found = replaced
    ? declaredPaths.flatMap((declared) => declared.endsWith(".md") ? [declared] : below(declared))
    : below(folder);
  const paths = replaced ? declaredPaths : found.length === 0 ? [] : [folder];
  return { paths, names: sortedUnique(found.map((file) => agentName(plugin, file))) };
}

/** The frontmatter `name`, or the file name when it is missing or the file cannot be read. */
function agentName(plugin: Plugin, filePath: string): string {
  const fileName = path.posix.basename(filePath, ".md");
  const file = plugin.files.get(filePath);
  if (file === undefined || file.unavailable) return fileName;
  const values = nameValues(file.content);
  if (values === undefined) {
    plugin.warnings.push(`agent file ${quoteName(filePath)} has no readable frontmatter; it is named from its file`);
    return fileName;
  }
  const name = values.get("name");
  return typeof name === "string" && name.trim() !== "" ? name.trim() : fileName;
}

/**
 * The frontmatter `name` entry alone; undefined when there is no closed frontmatter or the entry cannot be
 * parsed. The other lines are not parsed: agent frontmatter may hold YAML the parser does not read, such as lists.
 */
function nameValues(content: string): ReadonlyMap<string, string | boolean> | undefined {
  const lines = content.replace(/^\uFEFF/u, "").split(/\r\n?|\n/u);
  const end = lines.findIndex((line, index) => index > 0 && /^(?:---|\.\.\.)\s*$/u.test(line));
  if (!/^---\s*$/u.test(lines[0]!) || end < 0) return undefined;
  const nameLine = lines.slice(1, end).find((line) => /^name\s*:/u.test(line));
  return nameLine === undefined ? new Map() : parseFrontmatterValues(`---\n${nameLine}\n---`);
}

/** MCP servers and hooks: the names in the default file, in declared files and in inline objects together. */
function namedFileMembers(plugin: Plugin, kind: NamedFileKind, declaredPaths: readonly string[]): PluginMemberSet {
  const value = plugin.manifest[kind.manifestKey];
  const names = (Array.isArray(value) ? value : [value]).filter(isRecord).flatMap(kind.inline);
  const defaultFile = `${plugin.prefix}${kind.defaultFile}`;
  const paths: string[] = [];
  for (const filePath of new Set([defaultFile, ...declaredPaths])) {
    const file = plugin.files.get(filePath);
    const inFile = file === undefined || file.unavailable ? undefined : namesInFile(plugin, kind, file);
    names.push(...inFile ?? []);
    // An undeclared default file counts only when it brings something or its contents are unknown.
    if (declaredPaths.includes(filePath) || file?.unavailable || (inFile?.length ?? 0) > 0) paths.push(filePath);
  }
  return { paths, names: sortedUnique(names) };
}

function namesInFile(plugin: Plugin, kind: NamedFileKind, file: SourceContentFile): readonly string[] | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(file.content.replace(/^\uFEFF/u, "")) as unknown;
  } catch {
    parsed = undefined;
  }
  const names = isRecord(parsed) ? kind.inFile(parsed) : undefined;
  if (names === undefined) {
    plugin.warnings.push(`plugin file ${quoteName(file.path)} is not valid; its ${kind.label} are not listed`);
  }
  return names;
}

function sortedUnique(names: readonly string[]): readonly string[] {
  return [...new Set(names)].sort();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
