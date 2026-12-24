/** What an action touched: one Skill, App, Package or Agent definition flow. */
export type ActionKind = "skill" | "app" | "package" | "agent";

/**
 * The state a view shows, by what changes it. Source content is not a kind: it changes only when
 * a Source refresh moves a commit, or a Source is added or removed. An action's preview can refresh
 * a Source, so the Catalog reads its Source content again when one did (see ViewRetention).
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
  // Installed agents are loaded and kept with the installed Skills.
  agent: ["skills"],
};

/**
 * The data kinds a finished action can have changed, so a view reloads only those. No actions
 * (an unknown or mixed outcome) reload everything, the safe default.
 */
export function dataChangedBy(actions: readonly ActionKind[]): ReadonlySet<DataKind> {
  if (actions.length === 0) return ALL_DATA_KINDS;
  return new Set(actions.flatMap(action => CHANGED_BY[action]));
}

/**
 * Like `dataChangedBy`, for the views that list installed Skills: their unmanaged inventory also
 * reads the locations Apps manage, so an App action moves it too.
 */
export function installedChangedBy(actions: readonly ActionKind[]): ReadonlySet<DataKind> {
  const kinds = new Set(dataChangedBy(actions));
  if (actions.includes("app")) kinds.add("skills");
  return kinds;
}
