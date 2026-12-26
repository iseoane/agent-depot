import { useWindowSize } from "ink";
import { createContext, useContext } from "react";

import { headerTabRowCount } from "./header-layout.js";

/** Rows assumed when the terminal size is unknown (for example under test renderers). */
export const FALLBACK_TERMINAL_ROWS = 24;
/** Header borders, title, one tab row and footer; extra tab rows are added per terminal width. */
export const APP_CHROME_ROWS = 5;
export const DEFAULT_MINIMUM_ROWS = 3;

/** Rows the key hints of the App take; `APP_CHROME_ROWS` counts one of them. */
export const FooterRows = createContext(1);

export interface ListWindow {
  /** Index of the first rendered row. */
  readonly start: number;
  /** Index one past the last rendered row. */
  readonly end: number;
  /** `12–30 of 84`, only when the list does not fit. */
  readonly indicator: string | undefined;
}

/** The slice of a list that fits in `height` rows while keeping `selected` visible (roughly centred). */
export function computeWindow(total: number, selected: number, height: number): ListWindow {
  const size = Math.max(Math.floor(height), 1);
  if (total <= size) return { start: 0, end: total, indicator: undefined };
  const bounded = Math.min(Math.max(selected, 0), total - 1);
  const start = Math.min(Math.max(bounded - Math.floor(size / 2), 0), total - size);
  const end = start + size;
  return { start, end, indicator: `${start + 1}–${end} of ${total}` };
}

/** `computeWindow` for items that take `sizes` rows each. */
export function computeSizedWindow(sizes: readonly number[], selected: number, height: number): ListWindow {
  const total = sizes.length;
  if (total === 0) return { start: 0, end: 0, indicator: undefined };
  let start = Math.min(Math.max(selected, 0), total - 1);
  let end = start + 1;
  let free = height - sizes[start]!;
  for (let grown = true; grown;) {
    grown = false;
    if (start > 0 && sizes[start - 1]! <= free) {
      start -= 1;
      free -= sizes[start]!;
      grown = true;
    }
    if (end < total && sizes[end]! <= free) {
      free -= sizes[end]!;
      end += 1;
      grown = true;
    }
  }
  return { start, end, indicator: start === 0 && end === total ? undefined : `${start + 1}–${end} of ${total}` };
}

/** How far PgUp/PgDn move the selection. */
export function pageStep(height: number): number {
  return Math.max(Math.floor(height), 1);
}

/**
 * Rows available to a list: the terminal height minus the shell chrome and the
 * view's own `reserved` lines. `override` fixes the height for tests.
 */
export function useListHeight(override: number | undefined, reserved: number, minimumRows = DEFAULT_MINIMUM_ROWS): number {
  const { rows, columns } = useWindowSize();
  const footerRows = useContext(FooterRows);
  if (override !== undefined) return Math.max(override, 1);
  const chromeRows = APP_CHROME_ROWS + footerRows - 1 + headerTabRowCount(Math.max(columns - 4, 1)) - 1;
  return Math.max((rows || FALLBACK_TERMINAL_ROWS) - chromeRows - reserved, minimumRows);
}

/** Rows of a whole view inside the App: everything between its header and its key hints. */
export function useViewRows(): number {
  return useListHeight(undefined, 0);
}
