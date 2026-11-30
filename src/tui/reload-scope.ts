/** What an action touched: one Skill, App or Package flow. */
export type ActionKind = "skill" | "app" | "package";

/**
 * The state a view shows, by what changes it. Source content is not a kind: it changes only on
 * Source refresh, add or remove, and those keep a full reload.
 */
export type DataKind = "skills" | "apps" | "packages";

export const ALL_DATA_KINDS: ReadonlySet<DataKind> = new Set<DataKind>(["skills", "apps", "packages"]);

/**
 * A Package action also moves installed Skills: its Skills leave the loose list while selected or
 * installed by the Host, and the Host may install Skills of its own.
 */
const CHANGED_BY: Record<ActionKind, readonly DataKind[]> = {
  skill: ["skills"],
  app: ["apps"],
  package: ["packages", "skills"],
};

/**
 * The data kinds a finished action can have changed, so a view reloads only those. No actions
 * (an unknown or mixed outcome) reload everything, the safe default.
 */
export function dataChangedBy(actions: readonly ActionKind[]): ReadonlySet<DataKind> {
  if (actions.length === 0) return ALL_DATA_KINDS;
  return new Set(actions.flatMap(action => CHANGED_BY[action]));
}
