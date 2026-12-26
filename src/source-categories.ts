import { readFile, unlink } from "node:fs/promises";
import path from "node:path";

import { acquireFileLock, writeFileAtomically } from "./atomic-file.js";
import { hasUnsafeCharacter } from "./control-text.js";

/**
 * The user's own grouping of Git Sources. It lives beside `sources.json` and not inside it, because earlier versions
 * refuse a Source state with fields they do not know.
 */
export interface SourceCategories {
  /** Category names in the order they are listed. */
  readonly categories: readonly string[];
  /** Category name by Source id. An id of a Source that is not registered has no effect. */
  readonly assignments: ReadonlyMap<string, string>;
}

/** The name heading the Sources without a category, which no category may take. */
export const UNCATEGORIZED = "Uncategorized";
const NAME_LIMIT = 40;

const STARTER_CATEGORIES: readonly (readonly [name: string, description: string])[] = [
  ["Development", "Code generation, repository analysis, frontend, backend and mobile."],
  ["Testing and quality", "Tests, end-to-end journeys, code review, debugging and performance."],
  ["DevOps and infrastructure", "Deployment, containers, environment automation, databases and systems."],
  ["Data and analytics", "Dataset cleaning, queries, visualization, metrics and reports."],
  ["Research", "Search backed by sources, document analysis and conclusions."],
  ["Writing and content", "Texts, summaries, technical documentation, copywriting and multimedia."],
  ["UI/UX design", "Interfaces, visual systems, diagrams and creative work."],
  ["Productivity and automation", "Working methods for agents, connecting tools, task management and repetitive work."],
  ["Business and marketing", "Strategy, SEO, customer support, CRM and communications."],
  ["Security and compliance", "Code and configuration audits, risk detection and regulations."],
];

export class SourceCategoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceCategoryError";
  }
}

export class SourceCategoryStateError extends Error {
  constructor(statePath: string, reason: string) {
    super(`Source categories at ${JSON.stringify(statePath)} are invalid: ${reason}. The file was not modified; inspect or repair it before retrying.`);
    this.name = "SourceCategoryStateError";
  }
}

function sameName(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

/** The listed spelling of `name`, which matches ignoring case. */
export function findCategory(categories: readonly string[], name: string): string | undefined {
  return categories.find((category) => sameName(category, name.trim()));
}

/** What a starter category is for; a renamed or user-made category has no description. */
export function categoryDescription(name: string): string | undefined {
  return STARTER_CATEGORIES.find(([starter]) => sameName(starter, name))?.[1];
}

/** Why `name`, already trimmed, cannot name a category. */
function nameProblem(name: string): string | undefined {
  const length = [...name].length;
  if (length === 0 || length > NAME_LIMIT) return `must have 1 to ${NAME_LIMIT} characters`;
  if (hasUnsafeCharacter(name)) return "cannot contain control or invisible format characters";
  if (sameName(name, UNCATEGORIZED)) return `cannot be ${JSON.stringify(UNCATEGORIZED)}, which is reserved`;
  return undefined;
}

function categoryName(input: string): string {
  const name = input.trim();
  const problem = nameProblem(name);
  if (problem !== undefined) throw new SourceCategoryError(`A category name ${problem}: ${JSON.stringify(input)}`);
  return name;
}

function existingCategory(state: SourceCategories, name: string): string {
  const category = findCategory(state.categories, name);
  if (category === undefined) throw new SourceCategoryError(`There is no category named ${JSON.stringify(name)}`);
  return category;
}

export interface CategoryChange<Result> {
  /** The very same object as the input when nothing changes. */
  readonly state: SourceCategories;
  readonly result: Result;
}

export interface CategoryAssignment {
  /** The listed spelling of the category. */
  readonly category: string;
  readonly created: boolean;
}

export function assignCategory(state: SourceCategories, input: string, sourceIds: readonly string[]): CategoryChange<CategoryAssignment> {
  const name = categoryName(input);
  const existing = findCategory(state.categories, name);
  const category = existing ?? name;
  const result = { category, created: existing === undefined };
  if (!result.created && sourceIds.every((id) => state.assignments.get(id) === category)) return { state, result };
  const assignments = new Map(state.assignments);
  for (const id of sourceIds) assignments.set(id, category);
  const categories = result.created ? [...state.categories, category] : state.categories;
  return { state: { categories, assignments }, result };
}

export function clearCategories(state: SourceCategories, sourceIds: readonly string[]): CategoryChange<undefined> {
  if (!sourceIds.some((id) => state.assignments.has(id))) return { state, result: undefined };
  const assignments = new Map(state.assignments);
  for (const id of sourceIds) assignments.delete(id);
  return { state: { categories: state.categories, assignments }, result: undefined };
}

export interface CategoryRename {
  readonly from: string;
  readonly to: string;
}

export function renameCategory(state: SourceCategories, input: string, newName: string): CategoryChange<CategoryRename> {
  const to = categoryName(newName);
  const from = existingCategory(state, input);
  const taken = findCategory(state.categories, to);
  if (taken !== undefined && taken !== from) throw new SourceCategoryError(`A category named ${JSON.stringify(taken)} already exists`);
  const result = { from, to };
  if (from === to) return { state, result };
  return {
    state: {
      categories: state.categories.map((category) => category === from ? to : category),
      assignments: new Map([...state.assignments].map(([id, category]) => [id, category === from ? to : category])),
    },
    result,
  };
}

/** The result is the listed spelling of the removed category. */
export function removeCategory(state: SourceCategories, input: string): CategoryChange<string> {
  const removed = existingCategory(state, input);
  return {
    state: {
      categories: state.categories.filter((category) => category !== removed),
      assignments: new Map([...state.assignments].filter(([, category]) => category !== removed)),
    },
    result: removed,
  };
}

export interface SourceCategoryGroup<Item> {
  /** Absent for the Sources without a category. */
  readonly category?: string;
  readonly sources: readonly Item[];
}

/** Groups the given Sources in category list order, keeping only categories with a listed Source; uncategorized last. */
export function groupSourcesByCategory<Item extends { readonly id: string }>(
  sources: readonly Item[],
  state: SourceCategories,
): readonly SourceCategoryGroup<Item>[] {
  const groups = [...state.categories, undefined].map((category) => ({
    ...(category === undefined ? {} : { category }),
    sources: sources.filter((source) => state.assignments.get(source.id) === category),
  }));
  return groups.filter((group) => group.sources.length > 0);
}

export function sourceCategoriesPath(sourceStatePath: string): string {
  return path.join(path.dirname(sourceStatePath), "source-categories.json");
}

function starterState(): SourceCategories {
  return { categories: STARTER_CATEGORIES.map(([name]) => name), assignments: new Map() };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseState(value: unknown, statePath: string): SourceCategories {
  const fail = (reason: string): never => {
    throw new SourceCategoryStateError(statePath, reason);
  };
  if (!isRecord(value)) return fail("the root value must be an object");
  if (Object.keys(value).some((key) => key !== "version" && key !== "categories" && key !== "assignments")) {
    return fail("the file contains unsupported fields");
  }
  if (value.version !== 1) return fail("the version is unsupported");
  if (!Array.isArray(value.categories)) return fail("categories must be an array");
  if (!isRecord(value.assignments)) return fail("assignments must be an object");

  const categories: string[] = [];
  for (const [index, name] of value.categories.entries()) {
    if (typeof name !== "string" || name !== name.trim() || nameProblem(name) !== undefined) {
      return fail(`categories[${index}] is not a valid name`);
    }
    if (findCategory(categories, name) !== undefined) return fail(`categories[${index}] duplicates another category`);
    categories.push(name);
  }
  const assignments = new Map<string, string>();
  for (const [id, category] of Object.entries(value.assignments)) {
    if (typeof category !== "string" || !categories.includes(category)) {
      return fail(`the assignment of ${JSON.stringify(id)} does not name a listed category`);
    }
    assignments.set(id, category);
  }
  return { categories, assignments };
}

/**
 * Reads and validates the file without taking the lock or creating anything; a missing file is the starter categories
 * with no assignment.
 */
export async function readSourceCategoriesFile(statePath: string): Promise<SourceCategories> {
  let contents: string;
  try {
    contents = await readFile(statePath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return starterState();
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(contents);
  } catch (error) {
    throw new SourceCategoryStateError(statePath, `malformed JSON (${error instanceof Error ? error.message : "unparseable"})`);
  }
  return parseState(value, statePath);
}

export class SourceCategoryStore {
  constructor(readonly path: string) {}

  read(): Promise<SourceCategories> {
    return readSourceCategoriesFile(this.path);
  }

  /** One locked read-modify-write. Nothing is written when `change` returns the state it was given. */
  async update<Result>(change: (state: SourceCategories) => CategoryChange<Result> | Promise<CategoryChange<Result>>): Promise<Result> {
    return this.locked(async () => {
      const state = await this.read();
      const next = await change(state);
      if (next.state !== state) {
        const file = { version: 1, categories: next.state.categories, assignments: Object.fromEntries(next.state.assignments) };
        // Reads take no lock, so the write never falls back to a non-atomic replacement.
        await writeFileAtomically(this.path, `${JSON.stringify(file, null, 2)}\n`);
      }
      return next.result;
    });
  }

  /** Deletes the file, valid or not. An absent file is not an error. */
  async remove(): Promise<void> {
    await this.locked(async () => {
      await unlink(this.path).catch((error: unknown) => {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      });
    });
  }

  private async locked<Result>(action: () => Promise<Result>): Promise<Result> {
    const release = await acquireFileLock(this.path, () =>
      new Error(`Source categories at ${JSON.stringify(this.path)} are busy; no changes were made. Retry after the other process finishes.`));
    try {
      return await action();
    } finally {
      await release();
    }
  }
}
