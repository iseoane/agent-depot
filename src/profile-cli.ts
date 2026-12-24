import { readFile } from "node:fs/promises";
import type { AppOperations } from "./app-flow.js";
import { buildProfileExport, requireProfileExportSelection, writeProfileExport, type ProfileFilters } from "./profile-export.js";
import { escapeControlText } from "./control-text.js";
import { printEscapedText } from "./package-cli.js";
import { onOneLine } from "./package-model.js";
import { applyProfileImport, buildProfileImport, type ProfileImportEnvironment } from "./profile-import.js";
import { serializeProfile, type ProfilePackageOperations } from "./profile.js";
import { NO_PROGRESS, type Progress } from "./progress.js";
import type { SourceOperations } from "./sources.js";
import { CliUsageError } from "./usage-error.js";

export const EXPORT_USAGE = "agent-depot export [--out <file> [--overwrite]] [--no-sources] [--no-skills] [--no-apps] [--no-packages] [--source <id|url>...] [--skill <path|name>...] [--app <name>...] [--package <selection>...]";

export const IMPORT_USAGE = "agent-depot import <file> [--yes] [--no-sources] [--no-skills] [--no-apps] [--no-packages] [--source <id|url>...] [--skill <path|name>...] [--app <name>...] [--package <selection>...]";

export async function runProfileExport(values: readonly string[], operations: SourceOperations, apps: AppOperations,
  output: (line: string) => void, diagnostic: (line: string) => void, homeDirectory?: string,
  packageOperations?: ProfilePackageOperations, progress: Progress = NO_PROGRESS): Promise<number> {
  const { filters, out, overwrite } = parseProfileOptions(values, false);
  const plan = await progress.run("Building Profile export", () => buildProfileExport(operations, apps, {
    ...filters,
    homeDirectory,
    ...(packageOperations === undefined ? {} : { packageOperations }),
  }));
  // Sources and Hosts write these texts; the exported JSON keeps them as they are.
  for (const line of plan.preview) diagnostic(escapeControlText(line));
  requireProfileExportSelection(plan.profile);
  const content = serializeProfile(plan.profile);
  if (out === undefined) output(content.trimEnd());
  else {
    await writeProfileExport(out, plan.profile, { overwrite });
    diagnostic(`Exported profile to ${out}`);
  }
  return 0;
}

function parseProfileOptions(values: readonly string[], importing: boolean) {
  const sources: string[] = [], skills: string[] = [], appNames: string[] = [], packageNames: string[] = [];
  const filters: { -readonly [Key in keyof ProfileFilters]: ProfileFilters[Key] } = { sources, skills, apps: appNames, packages: packageNames };
  let out: string | undefined;
  let confirmed = false;
  let overwrite = false;
  for (let index = 0; index < values.length; index++) {
    const option = values[index];
    if (option === "--yes" && importing) {
      if (confirmed) throw new CliUsageError("Duplicate --yes");
      confirmed = true;
    } else if (option === "--overwrite" && !importing) {
      if (overwrite) throw new CliUsageError("Duplicate --overwrite");
      overwrite = true;
    } else if (option === "--no-sources") filters.noSources = true;
    else if (option === "--no-skills") filters.noSkills = true;
    else if (option === "--no-apps") filters.noApps = true;
    else if (option === "--no-packages") filters.noPackages = true;
    else if (["--out", "--source", "--skill", "--app", "--package"].includes(option!)) {
      const value = values[++index];
      if (!value || value.startsWith("--")) throw new CliUsageError(`${option} requires a value`);
      if (option === "--out") {
        if (importing) throw new CliUsageError(`Usage: ${IMPORT_USAGE}`);
        if (out !== undefined) throw new CliUsageError("Duplicate --out");
        out = value;
      } else {
        const names = option === "--source" ? sources : option === "--skill" ? skills : option === "--app" ? appNames : packageNames;
        if (names.includes(value)) throw new CliUsageError(`Duplicate ${option} ${JSON.stringify(value)}`);
        names.push(value);
      }
    } else throw new CliUsageError(`Usage: ${importing ? IMPORT_USAGE : EXPORT_USAGE}`);
  }
  if (overwrite && out === undefined) throw new CliUsageError("--overwrite requires --out");
  return { filters, out, confirmed, overwrite };
}

export async function runProfileImport(values: readonly string[], operations: SourceOperations, apps: AppOperations,
  print: (line: string) => void, environment: ProfileImportEnvironment = {}, progress: Progress = NO_PROGRESS): Promise<number> {
  const file = values[0];
  if (!file || file.startsWith("--")) throw new CliUsageError(`Usage: ${IMPORT_USAGE}`);
  const { filters, confirmed } = parseProfileOptions(values.slice(1), true);
  const content = await readFile(file, "utf8");
  let input: unknown;
  try { input = JSON.parse(content); }
  catch (error) { throw new Error(`${file}: invalid JSON (${error instanceof Error ? error.message : String(error)})`); }
  const plan = await progress.run("Building import preview", () => buildProfileImport(input, operations, apps, filters, environment.packageOperations), { mayPrompt: true });
  // The profile, the Sources and the Hosts write these texts.
  for (const line of plan.preview) print(escapeControlText(line));
  if (!confirmed) { print("Import not confirmed; rerun with --yes. Nothing was written."); return 0; }
  // Skill and Package items refresh their Git Sources, and git may ask for credentials on the terminal.
  const results = await progress.run("Applying import", () => applyProfileImport(plan, operations, apps, confirmed, line => printEscapedText(line, print), environment), { mayPrompt: true });
  for (const result of results) printEscapedText(`${result.status}: ${onOneLine(result.item.label)}${result.detail ? `; ${result.detail}` : ""}`, print);
  return results.some(result => result.status === "failed") ? 1 : 0;
}
