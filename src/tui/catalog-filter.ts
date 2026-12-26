import type { SkillCandidate } from "../skill-discovery.js";
import type { CatalogMembers } from "./catalog-members.js";

/** Filter state of the Catalog view; only `editing` captures keys so global keys such as q are suspended. */
export interface FilterState {
  readonly editing: boolean;
  readonly query: string;
}

export type FilterEvent =
  | { readonly type: "open" }
  | { readonly type: "edit"; readonly query: string }
  | { readonly type: "keep" }
  | { readonly type: "clear" };

export const initialFilter: FilterState = { editing: false, query: "" };

export function filterReducer(state: FilterState, event: FilterEvent): FilterState {
  switch (event.type) {
    case "open":
      return { ...state, editing: true };
    case "edit":
      return state.editing ? { editing: true, query: event.query } : state;
    case "keep":
      return { ...state, editing: false };
    case "clear":
      return initialFilter;
  }
}

/** Whether the filter lists a Package, by its name. */
export function matchesPackage(name: string, query: string): boolean {
  return name.toLowerCase().includes(query.trim().toLowerCase());
}

/** Case-insensitive match on name and description. */
export function filterSkills(skills: readonly SkillCandidate[], query: string): readonly SkillCandidate[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return skills;
  return skills.filter(
    (skill) => skill.name.toLowerCase().includes(needle) || skill.description.toLowerCase().includes(needle),
  );
}

/** The same match on the names of agents and MCP servers, and on a loose agent's description. */
export function filterMembers(members: CatalogMembers, query: string): CatalogMembers {
  const needle = query.trim().toLowerCase();
  if (needle === "") return members;
  const matches = (text: string | undefined) => text?.toLowerCase().includes(needle) === true;
  return {
    agents: members.agents.filter((row) => matches(row.name) || matches(row.loose?.description)),
    mcpServers: members.mcpServers.filter((row) => matches(row.name)),
  };
}
