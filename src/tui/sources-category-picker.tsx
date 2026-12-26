import { Box, type Key } from "ink";
import { useEffect, useState } from "react";

import type { GitSource } from "../git-source.js";
import { categoryDescription } from "../source-categories.js";
import type { SourceOperations } from "../sources.js";
import { singleLine, sourceLabel } from "./catalog-tree.js";
import { textInputKey } from "./mode-keys.js";
import { Working } from "./panel-parts.js";
import { Text } from "./safe-text.js";
import { rowStyle, theme } from "./theme.js";
import { computeWindow, useListHeight } from "./window.js";

const SHOWN_SKILLS = 6;
/** Rows of the picker around its list: added message, name, URL, Skill names and position. */
const PICKER_ROWS = 5;

/** The open picker: which Sources take the category and where the user is in it. */
export interface CategoryPick {
  readonly targets: readonly GitSource[];
  readonly categories: readonly string[];
  /** Position among the categories, then "New category…", then "No category". */
  readonly cursor: number;
  /** The new name being typed; present only while its input is open. */
  readonly name?: string;
  /** Why the typed name was not saved. */
  readonly refused?: string;
  readonly notice?: string;
}

/** Starts at the category every target shares, otherwise at the first. */
export function openCategoryPick(
  targets: readonly GitSource[],
  categories: readonly string[],
  assignments: ReadonlyMap<string, string>,
  notice?: string,
): CategoryPick {
  const current = new Set(targets.map((source) => assignments.get(source.id)));
  const shared = current.size === 1 ? categories.indexOf([...current][0] ?? "") : -1;
  return { targets, categories, cursor: Math.max(shared, 0), notice };
}

export type CategoryPickOutcome =
  | { readonly kind: "cancel" }
  | { readonly kind: "update"; readonly pick: CategoryPick }
  /** Without a category the targets are left uncategorized. */
  | { readonly kind: "apply"; readonly category?: string }
  | { readonly kind: "ignore" };

export function categoryPickKey(pick: CategoryPick, input: string, key: Key, step: number): CategoryPickOutcome {
  if (pick.name !== undefined) {
    const typed = textInputKey(pick.name, input, key);
    if (typed.kind === "cancel") return { kind: "update", pick: { ...pick, name: undefined, refused: undefined } };
    if (typed.kind === "submit") return { kind: "apply", category: pick.name };
    return typed.kind === "edit" ? { kind: "update", pick: { ...pick, name: typed.value, refused: undefined } } : typed;
  }
  const last = pick.categories.length + 1;
  const move = (by: number): CategoryPickOutcome =>
    ({ kind: "update", pick: { ...pick, cursor: Math.min(Math.max(pick.cursor + by, 0), last) } });
  if (key.escape) return { kind: "cancel" };
  if (key.downArrow || input === "j") return move(1);
  if (key.upArrow || input === "k") return move(-1);
  if (key.pageDown) return move(step);
  if (key.pageUp) return move(-step);
  if (!key.return) return { kind: "ignore" };
  if (pick.cursor === pick.categories.length) return { kind: "update", pick: { ...pick, name: "" } };
  return { kind: "apply", category: pick.categories[pick.cursor] };
}

/** How many choices the list shows, which is also how far a page moves. */
export function usePickerHeight(override: number | undefined): number {
  return useListHeight(override, PICKER_ROWS);
}

type SkillNames =
  | { readonly status: "loading"; readonly since: number }
  | { readonly status: "ready"; readonly names: readonly string[] }
  | { readonly status: "unavailable" };

/** Reads the local copy only; a choice never waits for it. */
function SkillLine({ operations, sourceId }: { readonly operations: SourceOperations; readonly sourceId: string }) {
  const [skills, setSkills] = useState<SkillNames>(() => ({ status: "loading", since: Date.now() }));
  useEffect(() => {
    let cancelled = false;
    const show = (next: SkillNames) => { if (!cancelled) setSkills(next); };
    void (async () => {
      try {
        if (operations.discoverSkills === undefined) return show({ status: "unavailable" });
        show({ status: "ready", names: (await operations.discoverSkills([sourceId])).map((skill) => skill.name) });
      } catch {
        show({ status: "unavailable" });
      }
    })();
    return () => { cancelled = true; };
  }, [operations, sourceId]);
  if (skills.status === "loading") return <Working label="Loading Skill names…" since={skills.since} />;
  if (skills.status === "unavailable") {
    return <Text color={theme.muted} wrap="truncate-end">Skill names unavailable · r in Sources downloads the repository</Text>;
  }
  const { names } = skills;
  const shown = names.slice(0, SHOWN_SKILLS).map(singleLine).join(", ");
  return (
    <Text wrap="truncate-end">
      <Text color={theme.field}>Skills ({names.length}):</Text> {names.length === 0 ? "none found" : shown}{names.length > SHOWN_SKILLS ? ", …" : ""}
    </Text>
  );
}

function PickTargets({ operations, targets }: { readonly operations: SourceOperations; readonly targets: readonly GitSource[] }) {
  const [only] = targets;
  if (targets.length > 1 || only === undefined) {
    return <Text color={theme.title} wrap="truncate-end">Category for {targets.length} Sources: {singleLine(targets.map(sourceLabel).join(", "))}</Text>;
  }
  return (
    <>
      <Text color={theme.title} wrap="truncate-end">Category for {singleLine(sourceLabel(only))}</Text>
      <Text color={theme.value} wrap="truncate-end">{singleLine(only.url)}</Text>
      <SkillLine key={only.id} operations={operations} sourceId={only.id} />
    </>
  );
}

function PickList({ pick, height }: { readonly pick: CategoryPick; readonly height: number }) {
  const choices = [...pick.categories, "New category…", "No category"];
  const description = categoryDescription(pick.categories[pick.cursor] ?? "");
  const lines = choices.flatMap((choice, index) => [
    <Text key={index} {...rowStyle(index === pick.cursor)} wrap="truncate-end">{index === pick.cursor ? "> " : "  "}{singleLine(choice)}</Text>,
    ...(index === pick.cursor && description !== undefined
      ? [<Text key="description" color={theme.muted} wrap="truncate-end">{"    "}{description}</Text>]
      : []),
  ]);
  // Only the highlighted choice has a description under it, so its line is at its own position.
  const window = computeWindow(lines.length, pick.cursor, height);
  return (
    <>
      {lines.slice(window.start, window.end)}
      {window.indicator ? <Text color={theme.muted}>{window.indicator}</Text> : null}
    </>
  );
}

export function CategoryPicker({ operations, pick, height }: {
  readonly operations: SourceOperations;
  readonly pick: CategoryPick;
  readonly height: number;
}) {
  return (
    <Box flexDirection="column">
      {pick.notice === undefined ? null : <Text color={theme.success} wrap="truncate-end">{singleLine(pick.notice)}</Text>}
      <PickTargets operations={operations} targets={pick.targets} />
      {pick.name === undefined ? <PickList pick={pick} height={height} /> : (
        <>
          <Text wrap="truncate-start">New category: {singleLine(pick.name)}</Text>
          {pick.refused === undefined ? null : <Text color={theme.error}>{pick.refused}</Text>}
        </>
      )}
    </Box>
  );
}
