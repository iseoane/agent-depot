import type { Key } from "ink";

import { formatProgressLabel } from "../flow-progress.js";
import { installName, isValidSkillAliasName } from "../project-installation.js";
import type { SkillCandidate } from "../skill-discovery.js";
import type { SourceOperations } from "../sources.js";
import { BROWSE, describeSkills, installPreview, collidingItems, nextCollision, HOST_CHOICES, SCOPE_CHOICES, type ActionMode, type BatchItem, type CollisionChoice } from "./catalog-actions.js";
import { prepareInstall, runInstall, type InstallChoice, type PreparedInstall } from "./catalog-installs.js";
import { skillKey } from "./catalog-tree.js";
import type { TuiEnvironment } from "./environment.js";
import { errorText, runBatch } from "./batch.js";
import { answerYesNo, applyChecklistOutcome, hostChecklistKey, movePreviewCursor, textInputKey, versionInputKey } from "./mode-keys.js";
import type { PreviewGeometry } from "./preview-window.js";
import type { ViewMessage } from "./view-state.js";
import { busy } from "./working-model.js";

/** What the install flow needs from the Catalog view; the view owns its state and reloading. */
export interface CatalogFlowContext {
  readonly operations: SourceOperations;
  readonly env: TuiEnvironment;
  /** The viewport of a paged preview at the current terminal size, shared with the panel. */
  readonly previewGeometry: PreviewGeometry;
  setAction(mode: ActionMode): void;
  setMessage(message: ViewMessage | undefined): void;
  isMounted(): boolean;
  /** Keeps exactly these Skills marked. */
  keepMarked(ids: ReadonlySet<string>): void;
  /** Reloads the installed set first so the result and the vanished Skills appear together, then browses. */
  finish(result: ViewMessage): Promise<void>;
}

type ModeOf<K extends ActionMode["kind"]> = Extract<ActionMode, { kind: K }>;

function cancel(context: CatalogFlowContext): void {
  context.setMessage({ kind: "ok", text: "Install cancelled" });
  context.setAction(BROWSE);
}

async function startInstall(
  context: CatalogFlowContext,
  skills: readonly SkillCandidate[],
  choice: InstallChoice,
): Promise<void> {
  context.setAction(busy(`Refreshing source and preparing install of ${describeSkills(skills)}…`));
  const items: BatchItem[] = [];
  for (const skill of skills) {
    try {
      items.push({ skill, prepared: await prepareInstall(context.operations, context.env, skill, choice) });
    } catch (error) {
      items.push({ skill, error: errorText(error) });
    }
  }
  if (!context.isMounted()) return;
  if (items.every((item) => item.prepared === undefined)) {
    const text = items.length === 1 ? items[0]!.error! : items.map((item) => `Failed ${item.skill.name}: ${item.error}`).join("\n");
    context.setMessage({ kind: "error", text });
    context.setAction(BROWSE);
    return;
  }
  context.setAction({ kind: "confirm-install", items, cursor: 0, choice });
}

/** Applies the prepared items one by one; a failure is reported for that item and the rest still run. */
async function confirmInstall(
  context: CatalogFlowContext,
  items: readonly BatchItem[],
  exposure: boolean,
  decisions: readonly CollisionChoice[],
): Promise<void> {
  const overwriteOf = (item: BatchItem) => decisions.find((decision) => decision.key === skillKey(item.skill))?.overwrite;
  const skipped = items.filter((item) => overwriteOf(item) === false);
  const installable = items.filter((item) => overwriteOf(item) !== false);
  const running = busy(`Installing ${describeSkills(installable.map((item) => item.skill))}…`);
  // Every Skill skipped needs no progress line; the result still names each skip.
  if (installable.length > 0) context.setAction(running);
  const outcomes = await runBatch(installable, async (item) => {
    if (item.prepared === undefined) throw new Error(item.error);
    return (await runInstall(item.prepared, context.operations, exposure && item.prepared.additionalHostExposure, overwriteOf(item) === true)).join(" ");
  }, ({ skill }, caught) => `Failed ${skill.name}: ${errorText(caught)}`, ({ skill }, position, total, finished) => {
    if (!context.isMounted()) return;
    const label = formatProgressLabel({ kind: "skill", name: skill.name, position, total, verb: "Installing" });
    context.setAction({ ...running, label, done: finished.map((outcome) => outcome.line) });
  });
  const lines = [...skipped.map((item) => `Skipped ${item.skill.name}`), ...outcomes.map((outcome) => outcome.line)];
  const failed = new Set(outcomes.filter((outcome) => !outcome.ok).map((outcome) => skillKey(outcome.item.skill)));
  // Installed Skills leave the list; only the failed ones stay marked for another try.
  context.keepMarked(failed);
  await context.finish({ kind: failed.size > 0 ? "error" : "ok", text: lines.join("\n") });
}

/** Once every collision is decided, the separate Host exposure confirmation still comes before installing. */
function installDecided(context: CatalogFlowContext, items: readonly BatchItem[], decisions: readonly CollisionChoice[]): void {
  const skipped = new Set(decisions.filter((decision) => !decision.overwrite).map((decision) => decision.key));
  const exposure = items.some((item) => item.prepared?.additionalHostExposure === true && !skipped.has(skillKey(item.skill)));
  if (exposure) context.setAction({ kind: "confirm-exposure", items, decisions });
  else void confirmInstall(context, items, false, decisions);
}

/** Pages the preview like the other footer confirmations: `y` answers only once it has all been displayed. */
function handleInstallKey(context: CatalogFlowContext, mode: ModeOf<"confirm-install">, input: string, key: Key): void {
  const { lines, chrome } = installPreview(mode.items);
  const viewport = context.previewGeometry(lines, mode.cursor, chrome);
  const cursor = movePreviewCursor(mode.cursor, viewport.total, input, key, viewport.height);
  if (cursor !== undefined) {
    context.setAction({ ...mode, cursor });
    return;
  }
  answerYesNo(input, key, () => {
    if (!viewport.reachedEnd) return;
    if (collidingItems(mode.items).length > 0) context.setAction({ kind: "collision", items: mode.items, decisions: [], choice: mode.choice });
    else installDecided(context, mode.items, []);
  }, () => cancel(context));
}

/** The collision step never installs from a bare `y`; `o` overwrites as previewed, `s` skips and `r` asks for a new name. */
function handleCollisionKey(context: CatalogFlowContext, mode: ModeOf<"collision">, input: string, key: Key): void {
  const item = nextCollision(mode.items, mode.decisions);
  if (item === undefined) return;
  if (input === "n" || key.escape) {
    cancel(context);
    return;
  }
  if (input === "r") {
    context.setAction({
      kind: "alias-name",
      items: mode.items,
      decisions: mode.decisions,
      choice: mode.choice,
      skill: item.skill,
      value: "",
    });
    return;
  }
  const overwrite = input === "o" && item.prepared?.collision?.overwriteAllowed === true;
  if (!overwrite && input !== "s") return;
  const decisions = [...mode.decisions, { key: skillKey(item.skill), overwrite }];
  if (nextCollision(mode.items, decisions) === undefined) installDecided(context, mode.items, decisions);
  else context.setAction({ ...mode, decisions });
}

/** `r` types the new name of one colliding Skill; Esc returns to the collision step. */
function handleAliasNameKey(context: CatalogFlowContext, mode: ModeOf<"alias-name">, input: string, key: Key): void {
  const outcome = textInputKey(mode.value, input, key);
  if (outcome.kind === "cancel") {
    context.setAction({ kind: "collision", items: mode.items, decisions: mode.decisions, choice: mode.choice });
  } else if (outcome.kind === "edit") {
    context.setAction({ ...mode, value: outcome.value, error: undefined });
  } else if (outcome.kind === "submit") {
    void prepareAlias(context, mode);
  }
}

/**
 * The destination folder another plan of the batch installs into, compared case-folded as the
 * core compares a folder name. A Skill already decided to be skipped installs nothing.
 */
function batchClaimedDestination(
  items: readonly BatchItem[],
  decisions: readonly CollisionChoice[],
  skill: SkillCandidate,
  alias: string,
): string | undefined {
  const skipped = new Set(decisions.filter((decision) => !decision.overwrite).map((decision) => decision.key));
  const wanted = alias.toLowerCase();
  return items
    .filter((item) => skillKey(item.skill) !== skillKey(skill) && !skipped.has(skillKey(item.skill)))
    .flatMap((item) => item.prepared === undefined ? [] : [installName(item.prepared.plan.selection)])
    .find((destination) => destination.toLowerCase() === wanted);
}

/** Plans that Skill as an alias install; the core owns the name rule, the preview and every refusal. */
async function prepareAlias(context: CatalogFlowContext, mode: ModeOf<"alias-name">): Promise<void> {
  const alias = mode.value;
  if (!isValidSkillAliasName(alias)) {
    context.setAction({ ...mode, error: "Alias must be a lowercase kebab-case name of 1 to 64 characters" });
    return;
  }
  const claimed = batchClaimedDestination(mode.items, mode.decisions, mode.skill, alias);
  if (claimed !== undefined) {
    context.setAction({ ...mode, error: `Cannot install ${mode.skill.name} as ${alias}: another Skill of this install already installs to ${claimed}; choose another name` });
    return;
  }
  context.setAction(busy(`Preparing install of ${mode.skill.name} as ${alias}…`));
  let prepared: PreparedInstall;
  try {
    prepared = await prepareInstall(context.operations, context.env, mode.skill, { ...mode.choice, alias });
  } catch (error) {
    if (!context.isMounted()) return;
    context.setAction({ ...mode, error: errorText(error) });
    return;
  }
  if (!context.isMounted()) return;
  const item: BatchItem = { skill: mode.skill, prepared };
  context.setAction({
    kind: "alias-preview",
    items: [item],
    batch: mode.items.map((candidate) => (candidate.skill === mode.skill ? item : candidate)),
    decisions: mode.decisions,
    choice: mode.choice,
    cursor: 0,
  });
}

/** The alias preview is the shared install preview; `y` continues the batch with the Skills still undecided. */
function handleAliasPreviewKey(context: CatalogFlowContext, mode: ModeOf<"alias-preview">, input: string, key: Key): void {
  const { lines, chrome } = installPreview(mode.items);
  const viewport = context.previewGeometry(lines, mode.cursor, chrome);
  const cursor = movePreviewCursor(mode.cursor, viewport.total, input, key, viewport.height);
  if (cursor !== undefined) {
    context.setAction({ ...mode, cursor });
    return;
  }
  answerYesNo(input, key, () => {
    if (!viewport.reachedEnd) return;
    if (nextCollision(mode.batch, mode.decisions) === undefined) installDecided(context, mode.batch, mode.decisions);
    else context.setAction({ kind: "collision", items: mode.batch, decisions: mode.decisions, choice: mode.choice });
  }, () => cancel(context));
}

function handleHostKey(context: CatalogFlowContext, mode: ModeOf<"host">, input: string, key: Key): void {
  applyChecklistOutcome(hostChecklistKey(mode, HOST_CHOICES, input, key), {
    cancel: () => cancel(context),
    update: (state) => context.setAction({ ...mode, ...state }),
    submit: (hosts) => context.setAction({ kind: "scope", skills: mode.skills, hosts }),
    setMessage: context.setMessage,
  });
}

function handleScopeKey(context: CatalogFlowContext, mode: ModeOf<"scope">, input: string, key: Key): void {
  const scope = SCOPE_CHOICES[Number(input) - 1];
  if (key.escape) cancel(context);
  else if (scope) context.setAction({ kind: "version", skills: mode.skills, hosts: mode.hosts, scope });
}

function handleVersionKey(context: CatalogFlowContext, mode: ModeOf<"version">, input: string, key: Key): void {
  if (key.escape) cancel(context);
  else if (input === "1") void startInstall(context, mode.skills, { hosts: mode.hosts, scope: mode.scope, version: { policy: "latest" } });
  else if (input === "2") context.setAction({ ...mode, kind: "fixed", value: "" });
}

function handleFixedKey(context: CatalogFlowContext, mode: ModeOf<"fixed">, input: string, key: Key): void {
  const outcome = versionInputKey(mode.value, input, key);
  if (outcome.kind === "cancel") cancel(context);
  else if (outcome.kind === "submit") {
    void startInstall(context, mode.skills, { hosts: mode.hosts, scope: mode.scope, version: { policy: "fixed", version: mode.value } });
  } else if (outcome.kind === "edit") context.setAction({ ...mode, value: outcome.value });
}

/** Handles a key in one of the install modes; `browse` and `busy` ignore keys. */
export function handleCatalogActionKey(context: CatalogFlowContext, mode: ActionMode, input: string, key: Key): void {
  switch (mode.kind) {
    case "host":
      handleHostKey(context, mode, input, key);
      return;
    case "scope":
      handleScopeKey(context, mode, input, key);
      return;
    case "version":
      handleVersionKey(context, mode, input, key);
      return;
    case "fixed":
      handleFixedKey(context, mode, input, key);
      return;
    case "confirm-install":
      handleInstallKey(context, mode, input, key);
      return;
    case "collision":
      handleCollisionKey(context, mode, input, key);
      return;
    case "alias-name":
      handleAliasNameKey(context, mode, input, key);
      return;
    case "alias-preview":
      handleAliasPreviewKey(context, mode, input, key);
      return;
    case "confirm-exposure":
      answerYesNo(input, key, () => void confirmInstall(context, mode.items, true, mode.decisions), () => cancel(context));
      return;
    default:
      return;
  }
}
