import { PROJECT_HOSTS, type ProjectHost } from "../project-manifest.js";
import type { SkillCandidate } from "../skill-discovery.js";
import { installName } from "../project-installation.js";
import { skillKey } from "./catalog-tree.js";
import type { MemberPreviewMode } from "./member-install.js";
import type { PackageMode } from "./package-actions.js";
import type { PreviewChrome } from "./preview-window.js";
import type { Busy } from "./working-model.js";
import type {
  InstallChoice,
  InstallScope,
  PreparedInstall,
} from "./catalog-installs.js";

/** Host choices in checklist order; labels use the project's host identifiers. */
export const HOST_CHOICES: readonly ProjectHost[] = PROJECT_HOSTS;
export const SCOPE_CHOICES: readonly InstallScope[] = ["project", "user-global"];

/** One Skill of an install batch: prepared, or the reason it could not be prepared (shown, then skipped). */
export interface BatchItem {
  readonly skill: SkillCandidate;
  readonly prepared?: PreparedInstall;
  readonly error?: string;
}

/** What the user chose for one colliding Skill of an install batch. */
export interface CollisionChoice {
  /** {@link skillKey} of the colliding Skill. */
  readonly key: string;
  /** `true` overwrites it as the preview showed; `false` installs nothing for it. */
  readonly overwrite: boolean;
}

/** The Skills of the batch whose install collides with existing content. */
export function collidingItems(items: readonly BatchItem[]): readonly BatchItem[] {
  return items.filter((item) => item.prepared?.collision !== undefined);
}

/** The first colliding Skill the user has not decided yet, in batch order. */
export function nextCollision(items: readonly BatchItem[], decisions: readonly CollisionChoice[]): BatchItem | undefined {
  const decided = new Set(decisions.map((decision) => decision.key));
  return collidingItems(items).find((item) => !decided.has(skillKey(item.skill)));
}

/** The collision warning of one Skill and the keys its step offers, for the view to render. */
export function collisionNotice(item: BatchItem): { readonly warning: string; readonly keys: string } | undefined {
  const collision = item.prepared?.collision;
  const detail = item.prepared?.plan.inspection.collision;
  if (collision === undefined || detail === undefined) return undefined;
  const name = item.skill.name;
  const identity = `${name} from ${item.skill.sourceId} (${item.skill.path})`;
  return collision.overwriteAllowed
    ? {
        warning: `${identity} collides with a ${detail.reason} at ${detail.path}; choose skip (change nothing), overwrite as previewed, or install under another name.`,
        keys: `s skip (change nothing) \u00b7 o overwrite ${identity} as previewed \u00b7 r install under another name \u00b7 n or Esc cancel the whole install`,
      }
    : {
        warning: `${identity} collides with a ${detail.reason} at ${detail.path}; the overwrite is refused for this target, so skip or install under another name.`,
        keys: "s skip (change nothing) \u00b7 r install under another name \u00b7 n or Esc cancel the whole install",
      };
}

/** `beta` for one Skill, `3 skills` for a batch. */
export function describeSkills(skills: readonly SkillCandidate[]): string {
  return skills.length === 1 ? skills[0]!.name : `${skills.length} skills`;
}

/** Interaction mode of the Catalog actions; anything but `browse` captures keys so global keys such as q are suspended. */
export type ActionMode =
  | { readonly kind: "browse" }
  | { readonly kind: "host"; readonly skills: readonly SkillCandidate[]; readonly cursor: number; readonly selected: readonly ProjectHost[] }
  | { readonly kind: "scope"; readonly skills: readonly SkillCandidate[]; readonly hosts: readonly ProjectHost[] }
  | { readonly kind: "version"; readonly skills: readonly SkillCandidate[]; readonly hosts: readonly ProjectHost[]; readonly scope: InstallScope }
  | {
      readonly kind: "fixed";
      readonly skills: readonly SkillCandidate[];
      readonly hosts: readonly ProjectHost[];
      readonly scope: InstallScope;
      readonly value: string;
    }
  | { readonly kind: "confirm-install"; readonly items: readonly BatchItem[]; readonly cursor: number; readonly choice: InstallChoice }
  /** A colliding Skill is decided one at a time; only the choices in {@link collisionNotice} are accepted. */
  | { readonly kind: "collision"; readonly items: readonly BatchItem[]; readonly decisions: readonly CollisionChoice[]; readonly choice: InstallChoice }
  /** `r` in the collision step: the new name of that Skill, with the core's refusal shown in the prompt. */
  | {
      readonly kind: "alias-name";
      readonly items: readonly BatchItem[];
      readonly decisions: readonly CollisionChoice[];
      readonly choice: InstallChoice;
      readonly skill: SkillCandidate;
      readonly value: string;
      readonly error?: string;
    }
  /** The alias plan of that one Skill: `items` is its preview, `batch` is the install it belongs to. */
  | {
      readonly kind: "alias-preview";
      readonly items: readonly BatchItem[];
      readonly batch: readonly BatchItem[];
      readonly decisions: readonly CollisionChoice[];
      readonly choice: InstallChoice;
      readonly cursor: number;
    }
  | { readonly kind: "confirm-exposure"; readonly items: readonly BatchItem[]; readonly decisions: readonly CollisionChoice[] }
  /** A Package bundle action reuses the shared Package modes and preview. */
  | PackageMode
  /** A loose agent or MCP server install waiting for `y`. */
  | MemberPreviewMode
  /** A step is running (refreshing, installing); keys are ignored until it ends. */
  | Busy;

export const BROWSE: ActionMode = { kind: "browse" };

/** What the install confirmation shows, so the key handler and the panel page the same rows. */
export function installPreview(items: readonly BatchItem[]): { readonly lines: readonly string[]; readonly chrome: PreviewChrome } {
  const ready = items.filter((item) => item.prepared !== undefined);
  const single = items.length === 1;
  // The footer names the folder the confirmation creates, which is the alias for an alias install.
  const only = ready.length === 1 ? ready[0]!.prepared : undefined;
  const name = only === undefined ? describeSkills(ready.map((item) => item.skill)) : installName(only.plan.selection);
  // The Catalog's collision step offers these keys; only this preview advertises them.
  const choices = [...new Set(collidingItems(items).flatMap((item) => collisionNotice(item)?.keys ?? []))]
    .map((keys) => `  CHOICE: y then asks for each colliding Skill: ${keys}`);
  const lines = [
    ...(ready[0]?.prepared?.projectTarget ?? []),
    ...items.flatMap(({ skill, prepared, error }) =>
      prepared === undefined ? [`Cannot install ${skill.name}: ${error}`] : [...(single ? [] : [skill.name]), ...prepared.preview]),
    ...choices,
    ...(ready.some((item) => item.prepared?.runsExternalCommand) ? ["This install runs an external command (see above)."] : []),
  ];
  return { lines, chrome: { title: `Skill install preview · ${ready.length} ready`, action: `Install ${name}`, consequence: `Install ${name}? y/n` } };
}
