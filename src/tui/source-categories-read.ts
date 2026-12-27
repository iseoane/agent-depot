import type { SourceCategories } from "../source-categories.js";
import type { SourceOperations } from "../sources.js";
import { singleLine } from "./catalog-tree.js";

/** Neither member when the operations have no categories. */
export type CategoriesRead = { readonly state?: SourceCategories; readonly error?: string };

/** A failed category read never fails the listing it groups. */
export async function readCategories(operations: SourceOperations): Promise<CategoriesRead> {
  if (operations.readSourceCategories === undefined) return {};
  try {
    return { state: await operations.readSourceCategories() };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

/** The warning of a failed read, on one logical line. */
export function categoriesWarning(error: string | undefined): readonly string[] {
  return error === undefined ? [] : [singleLine(`Categories unavailable: ${error}`)];
}
