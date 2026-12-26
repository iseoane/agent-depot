/** One terminal line of the Sources list; `index` points into the rows the keys move over. */
export type SourceListLine =
  | { readonly kind: "header"; readonly text: string }
  | { readonly kind: "row"; readonly index: number };

export interface SourceListLayout<Item> {
  /** The Git Sources in the order shown, which is the order of the rows before the App recipes. */
  readonly sources: readonly Item[];
  readonly lines: readonly SourceListLine[];
}

export function sourceListLayout<Item extends { readonly id: string }>(sources: readonly Item[], appCount: number): SourceListLayout<Item> {
  const lines = Array.from({ length: sources.length + appCount }, (_, index): SourceListLine => ({ kind: "row", index }));
  return { sources, lines };
}
