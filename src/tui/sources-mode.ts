import type { GitSource } from "../git-source.js";
import type { CopyRemovalPlan } from "../source-cache.js";
import type { CategoryPick } from "./sources-category-picker.js";
import { busy, type Busy } from "./working-model.js";

/** Interaction mode of the Sources view; only `browse` lets global keys such as q act. */
export type Mode =
  | { readonly kind: "browse" }
  | { readonly kind: "add-kind" }
  | { readonly kind: "input"; readonly value: string }
  | { readonly kind: "confirm"; readonly action: "refresh"; readonly sources: readonly GitSource[]; readonly cursor: number }
  | { readonly kind: "confirm"; readonly action: "remove"; readonly source: GitSource; readonly copy?: CopyRemovalPlan; readonly cursor: number }
  | { readonly kind: "category"; readonly pick: CategoryPick }
  | Busy;

export type ModeEvent =
  | { readonly type: "add-kind" }
  | { readonly type: "input" }
  | { readonly type: "edit"; readonly value: string }
  | { readonly type: "confirm"; readonly action: "refresh"; readonly sources: readonly GitSource[] }
  | { readonly type: "category"; readonly pick: CategoryPick }
  | { readonly type: "preview-cursor"; readonly cursor: number }
  | { readonly type: "confirm"; readonly action: "remove"; readonly source: GitSource; readonly copy?: CopyRemovalPlan }
  /** `startedAt` is read by the dispatcher, so the reducer stays pure; a busy mode already running keeps its own. */
  | { readonly type: "busy"; readonly label: string; readonly startedAt: number }
  | { readonly type: "done" };

export const initialMode: Mode = { kind: "browse" };

export function modeReducer(mode: Mode, event: ModeEvent): Mode {
  switch (event.type) {
    case "add-kind":
      return { kind: "add-kind" };
    case "input":
      return { kind: "input", value: "" };
    case "edit":
      return mode.kind === "input" ? { kind: "input", value: event.value } : mode;
    case "confirm":
      return event.action === "refresh"
        ? { kind: "confirm", action: "refresh", sources: event.sources, cursor: 0 }
        : { kind: "confirm", action: "remove", source: event.source, copy: event.copy, cursor: 0 };
    case "category":
      return { kind: "category", pick: event.pick };
    case "preview-cursor":
      return mode.kind === "confirm" ? { ...mode, cursor: event.cursor } : mode;
    case "busy":
      return busy(event.label, mode, () => event.startedAt);
    case "done":
      return initialMode;
  }
}
