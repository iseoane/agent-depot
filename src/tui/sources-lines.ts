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
  let next = 0;
  const addRows = (count: number, title?: string) => {
    if (title !== undefined) lines.push({ kind: "header", text: `${title} (${count})` });
    for (let added = 0; added < count; added += 1) lines.push({ kind: "row", index: next++ });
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

/**
 * The row a page of `step` lines away from row `at`. When that line is a header it takes the row just before it on
 * the way, so no line between the two windows is left out, unless that is the row the page started from.
 */
export function pageToRow(lines: readonly SourceListLine[], at: number, step: number): number {
  const from = lines.findIndex((line) => line.kind === "row" && line.index === at);
  const target = Math.min(Math.max(from + step, 0), lines.length - 1);
  const back = step > 0 ? -1 : 1;
  for (const position of [target, target + back, target - back]) {
    const line = lines[position];
    if (line?.kind === "row" && (line.index !== at || position === target)) return line.index;
  }
  return at;
}
