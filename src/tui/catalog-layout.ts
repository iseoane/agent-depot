import { MINIMUM_RESULT_ROWS, PANEL_CHROME_COLUMNS, RESULT_CHROME_ROWS } from "./panel-parts.js";
import { elideMiddle, textRows } from "./text-wrap.js";
import { DEFAULT_MINIMUM_ROWS } from "./window.js";

export interface CatalogTexts {
  /** The refresh line, while the list shown is being reloaded. */
  readonly refreshing: string | undefined;
  readonly warnings: readonly string[];
  readonly error: string | undefined;
  readonly header: readonly string[];
  /** Every help a row can show, so the list keeps its height as the selection moves. */
  readonly helps: readonly string[];
  readonly help: string | undefined;
  readonly selectedCount: number;
  readonly result: string | undefined;
}

/** The rows of each part, as `textRows` gives them, and what is left for the list. */
export interface CatalogLayout {
  readonly refreshing: number;
  readonly warnings: readonly string[];
  readonly error: readonly string[];
  readonly header: readonly (readonly string[])[];
  readonly help: readonly string[];
  readonly helpHeight: number;
  readonly maxResultRows: number;
  readonly list: number;
}

/**
 * Shares the rows of the view while browsing: the list takes what the other parts leave, and at least a few. When they do not
 * leave that, the help, the warnings and then the result lose their middle rows.
 */
export function catalogLayout(texts: CatalogTexts, rows: number, columns: number): CatalogLayout {
  const wrap = (text: string | undefined) => text === undefined ? [] : textRows(text, columns);
  const refreshing = wrap(texts.refreshing).length;
  const error = wrap(texts.error);
  const header = texts.header.map(wrap);
  const windowIndicator = 1;
  const beforeHelp = rows - refreshing - error.length - header.flat().length - windowIndicator - (texts.selectedCount > 0 ? 1 : 0);
  // On a short and narrow terminal the longest help would leave no list.
  const helpHeight = Math.max(1, Math.min(Math.max(1, ...texts.helps.map((text) => wrap(text).length)), beforeHelp - DEFAULT_MINIMUM_ROWS));
  const free = beforeHelp - helpHeight;
  const spare = Math.max(free - DEFAULT_MINIMUM_ROWS, 0);

  const allWarnings = texts.warnings.flatMap(wrap);
  const resultRows = texts.result === undefined ? 0 : textRows(texts.result, columns - PANEL_CHROME_COLUMNS).length;
  // A result leaves one row to the warnings, which stay after it is gone.
  const maxResultRows = Math.max(spare - RESULT_CHROME_ROWS - (allWarnings.length > 0 ? 1 : 0), MINIMUM_RESULT_ROWS);
  const result = resultRows === 0 ? 0 : RESULT_CHROME_ROWS + Math.min(resultRows, maxResultRows);
  const warnings = elideMiddle(allWarnings, Math.max(spare - result, 0), columns);
  return {
    refreshing, warnings, error, header, helpHeight, maxResultRows,
    help: elideMiddle(wrap(texts.help), helpHeight, columns),
    list: Math.max(free - warnings.length - result, DEFAULT_MINIMUM_ROWS),
  };
}
