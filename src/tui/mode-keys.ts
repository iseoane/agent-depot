import type { Key } from "ink";

import type { ProjectHost } from "../project-manifest.js";
import { isValidFixedVersion } from "../skill-install.js";
import { isYes } from "./keys.js";
import type { PreviewViewport } from "./preview-window.js";

/** The cursor after a down/up key (arrows or j/k), or undefined when the key does not move it. */
export function moveCursor(cursor: number, length: number, input: string, key: Key): number | undefined {
  if (key.downArrow || input === "j") return Math.min(cursor + 1, length - 1);
  if (key.upArrow || input === "k") return Math.max(cursor - 1, 0);
  return undefined;
}

/** Read-only preview navigation: arrows and page keys move a viewport; j/k move one line. */
export function movePreviewCursor(cursor: number, length: number, input: string, key: Key, pageSize: number): number | undefined {
  const step = key.pageDown || key.downArrow ? pageSize : key.pageUp || key.upArrow ? -pageSize : 0;
  if (step !== 0) return Math.min(Math.max(cursor + step, 0), Math.max(length - 1, 0));
  if (input === "j" || input === "k") return moveCursor(cursor, length, input, key);
  return undefined;
}

/** `selected` with `choice` flipped, always in the order of `choices`. */
export function toggleChoice<T>(choices: readonly T[], selected: readonly T[], choice: T): T[] {
  return choices.filter((candidate) => candidate === choice ? !selected.includes(candidate) : selected.includes(candidate));
}

export interface ChecklistState {
  readonly cursor: number;
  readonly selected: readonly ProjectHost[];
}

/** What a key did to a host checklist; the caller owns its own texts and what happens next. */
export type ChecklistOutcome =
  | { readonly kind: "cancel" }
  | { readonly kind: "update"; readonly state: ChecklistState }
  | { readonly kind: "submit"; readonly selected: readonly ProjectHost[] }
  /** Enter with nothing selected. */
  | { readonly kind: "empty" }
  | { readonly kind: "ignore" };

/**
 * Keys of a host checklist: Esc cancels, j/k or arrows move, space toggles the
 * cursor row, a digit toggles that row, Enter submits a non-empty selection.
 */
export function hostChecklistKey(
  state: ChecklistState,
  choices: readonly ProjectHost[],
  input: string,
  key: Key,
): ChecklistOutcome {
  if (key.escape) return { kind: "cancel" };
  const cursor = moveCursor(state.cursor, choices.length, input, key);
  if (cursor !== undefined) return { kind: "update", state: { ...state, cursor } };
  const flipped = input === " " ? choices[state.cursor] : choices[Number(input) - 1];
  if (input === " " || flipped !== undefined) {
    return { kind: "update", state: { ...state, selected: toggleChoice(choices, state.selected, flipped!) } };
  }
  if (key.return) return state.selected.length > 0 ? { kind: "submit", selected: state.selected } : { kind: "empty" };
  return { kind: "ignore" };
}

/** Runs the handler for what a key did to a host checklist; an empty Enter shows the shared message. */
export function applyChecklistOutcome(
  outcome: ChecklistOutcome,
  handlers: {
    readonly cancel: () => void;
    readonly update: (state: ChecklistState) => void;
    readonly submit: (selected: readonly ProjectHost[]) => void;
    readonly setMessage: (message: { readonly kind: "error"; readonly text: string }) => void;
  },
): void {
  if (outcome.kind === "cancel") handlers.cancel();
  else if (outcome.kind === "update") handlers.update(outcome.state);
  else if (outcome.kind === "submit") handlers.submit(outcome.selected);
  else if (outcome.kind === "empty") handlers.setMessage({ kind: "error", text: "Select at least one host" });
}

/** The y/n confirmation keys: `y` confirms, `n` or Esc declines, anything else is ignored. */
export function answerYesNo(input: string, key: Key, onYes: () => void, onNo: () => void): void {
  if (isYes(input, key)) onYes();
  else if (input === "n" || key.escape) onNo();
}

/** A paged preview answers `y` only once `viewport` has been read to the end; paging keys move the cursor. */
export function answerPaged(
  viewport: PreviewViewport,
  cursor: number,
  input: string,
  key: Key,
  outcome: { readonly moveTo: (cursor: number) => void; readonly yes: () => void; readonly no: () => void },
): void {
  const moved = movePreviewCursor(cursor, viewport.total, input, key, viewport.height);
  if (moved !== undefined) outcome.moveTo(moved);
  else answerYesNo(input, key, () => { if (viewport.reachedEnd) outcome.yes(); }, outcome.no);
}

/** What a key did to a single-line text input. */
export type TextInputOutcome =
  | { readonly kind: "cancel" }
  | { readonly kind: "submit" }
  | { readonly kind: "edit"; readonly value: string }
  | { readonly kind: "ignore" };

/** Esc cancels, Enter submits, backspace deletes, any other plain key is typed. */
export function textInputKey(value: string, input: string, key: Key): TextInputOutcome {
  if (key.escape) return { kind: "cancel" };
  if (key.return) return { kind: "submit" };
  if (key.backspace || key.delete) return { kind: "edit", value: value.slice(0, -1) };
  if (input !== "" && !key.ctrl && !key.meta) return { kind: "edit", value: value + input };
  return { kind: "ignore" };
}

/** The fixed-version input: Enter submits only a valid version. */
export function versionInputKey(value: string, input: string, key: Key): TextInputOutcome {
  const outcome = textInputKey(value, input, key);
  return outcome.kind === "submit" && !isValidFixedVersion(value) ? { kind: "ignore" } : outcome;
}
