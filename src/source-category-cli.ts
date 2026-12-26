import { escapeControlText } from "./control-text.js";
import type { GitSource } from "./git-source.js";
import { categoryDescription, findCategory, groupSourcesByCategory, UNCATEGORIZED, type SourceCategories } from "./source-categories.js";
import type { SourceOperations } from "./sources.js";
import { CliUsageError } from "./usage-error.js";

export const SOURCE_CATEGORY_USAGE = [
  "  agent-depot source category list",
  "  agent-depot source category set <category> <source-id>...",
  "  agent-depot source category clear <source-id>...",
  "  agent-depot source category rename <category> <new-name>",
  "  agent-depot source category remove <category> [--yes]",
];

const USAGE = ["Usage:", ...SOURCE_CATEGORY_USAGE].join("\n");

type CategoryOperations = Required<Pick<SourceOperations,
  "readSourceCategories" | "assignSourceCategory" | "clearSourceCategories" | "renameSourceCategory" | "removeSourceCategory">>;

function categoryOperations(operations: SourceOperations): CategoryOperations {
  const { readSourceCategories, assignSourceCategory, clearSourceCategories, renameSourceCategory, removeSourceCategory } = operations;
  if (!readSourceCategories || !assignSourceCategory || !clearSourceCategories || !renameSourceCategory || !removeSourceCategory) {
    throw new CliUsageError("Source categories are not available in the configured Source operations");
  }
  return { readSourceCategories, assignSourceCategory, clearSourceCategories, renameSourceCategory, removeSourceCategory };
}

async function gitSources(operations: SourceOperations): Promise<readonly GitSource[]> {
  return (await operations.listSources()).filter((source): source is GitSource => source.kind === "git");
}

function sourceCount(count: number): string {
  return `${count} Source${count === 1 ? "" : "s"}`;
}

function sourceLine(source: GitSource): string {
  return `  ${source.id}\t${escapeControlText(source.url)}`;
}

function listLines(sources: readonly GitSource[], state: SourceCategories): string[] {
  const groups = new Map(groupSourcesByCategory(sources, state).map((group) => [group.category, group.sources]));
  const lines = state.categories.flatMap((category) => {
    const members = groups.get(category) ?? [];
    const description = categoryDescription(category);
    return [
      `${escapeControlText(category)} (${sourceCount(members.length)})${description === undefined ? "" : `: ${description}`}`,
      ...members.map(sourceLine),
    ];
  });
  const uncategorized = groups.get(undefined);
  if (uncategorized !== undefined) lines.push(`${UNCATEGORIZED} (${sourceCount(uncategorized.length)})`, ...uncategorized.map(sourceLine));
  return lines;
}

/** `source category <list|set|clear|rename|remove>`. */
export async function runSourceCategoryCommand(
  values: readonly string[],
  operations: SourceOperations,
  output: (line: string) => void,
): Promise<void> {
  const [action, ...rest] = values;
  const [first, ...others] = rest;
  if (action === "list" && first === undefined) {
    const state = await categoryOperations(operations).readSourceCategories();
    listLines(await gitSources(operations), state).forEach(output);
  } else if (action === "set" && first !== undefined && others.length > 0) {
    const { category, created } = await categoryOperations(operations).assignSourceCategory(first, others);
    if (created) output(`Created category: ${escapeControlText(category)}`);
    for (const id of new Set(others)) output(`${id}\t${escapeControlText(category)}`);
  } else if (action === "clear" && first !== undefined) {
    await categoryOperations(operations).clearSourceCategories(rest);
    for (const id of new Set(rest)) output(`${id}\t${UNCATEGORIZED}`);
  } else if (action === "rename" && first !== undefined && others.length === 1) {
    const { from, to } = await categoryOperations(operations).renameSourceCategory(first, others[0]!);
    output(`Renamed category: ${escapeControlText(from)} -> ${escapeControlText(to)}`);
  } else if (action === "remove" && first !== undefined && (others.length === 0 || (others.length === 1 && others[0] === "--yes"))) {
    await removeWithPreview(first, others.length === 1, operations, output);
  } else {
    throw new CliUsageError(USAGE);
  }
}

async function removeWithPreview(
  name: string,
  confirmed: boolean,
  operations: SourceOperations,
  output: (line: string) => void,
): Promise<void> {
  const { readSourceCategories, removeSourceCategory } = categoryOperations(operations);
  const state = await readSourceCategories();
  const category = findCategory(state.categories, name);
  // Refused here: a category created meanwhile must not be removed without its preview.
  if (category === undefined) throw new CliUsageError(`There is no category named ${JSON.stringify(name)}`);
  const affected = (await gitSources(operations)).filter((source) => state.assignments.get(source.id) === category);
  output(`Preview: remove category ${escapeControlText(category)}`);
  output(`Sources that lose their category (${affected.length}):`);
  affected.map(sourceLine).forEach(output);
  if (!confirmed) throw new CliUsageError("Removal not confirmed; rerun with --yes after reviewing the affected Sources");
  output(`Removed category: ${escapeControlText(await removeSourceCategory(category))}`);
}
