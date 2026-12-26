import { groupSourcesByCategory, UNCATEGORIZED, type SourceCategories } from "../source-categories.js";
import { singleLine } from "./catalog-tree.js";

/** One terminal line of the Sources list; `index` points into the rows the keys move over. */
export type SourceListLine =
  | { readonly kind: "header"; readonly text: string }
  | { readonly kind: "row"; readonly index: number };

export interface SourceListLayout<Item> {
  /** The Git Sources in the order shown, which is the order of the rows before the App recipes. */
  readonly sources: readonly Item[];
  readonly lines: readonly SourceListLine[];
}

/**
 * Category headers appear only once a listed Source has a category. The App rows then take a header of their own,
 * because without one they read as part of the last category.
 */
export function sourceListLayout<Item extends { readonly id: string }>(
  sources: readonly Item[],
  appCount: number,
  categories?: SourceCategories,
): SourceListLayout<Item> {
  const groups = categories === undefined ? [] : groupSourcesByCategory(sources, categories);
  const grouped = groups.some((group) => group.category !== undefined);
  const ordered: Item[] = [];
  const lines: SourceListLine[] = [];
  const addRows = (count: number, title?: string) => {
    if (title !== undefined) lines.push({ kind: "header", text: `${title} (${count})` });
    const first = lines.filter((line) => line.kind === "row").length;
    for (let offset = 0; offset < count; offset += 1) lines.push({ kind: "row", index: first + offset });
  };
  if (grouped) {
    for (const group of groups) {
      ordered.push(...group.sources);
      addRows(group.sources.length, singleLine(group.category ?? UNCATEGORIZED));
    }
    if (appCount > 0) addRows(appCount, "App recipes");
  } else {
    ordered.push(...sources);
    addRows(sources.length + appCount);
  }
  return { sources: ordered, lines };
}
