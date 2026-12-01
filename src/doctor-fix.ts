import { lstat, realpath, rm, stat } from "node:fs/promises";
import path from "node:path";

import { runDoctor, type DoctorOptions, type DoctorReport } from "./doctor.js";

export type RepairEntryKind = "directory" | "file" | "link";

/** One removal: what the entry was when previewed, so apply can tell it changed. */
export interface PlannedRepair {
  readonly id: string;
  readonly path: string;
  readonly root: string;
  readonly kind: RepairEntryKind;
  readonly requireDangling: boolean;
}

export interface RefusedRepair {
  readonly id: string;
  readonly path: string;
  readonly reason: string;
}

export interface DoctorRepairPlan {
  readonly report: DoctorReport;
  readonly repairs: readonly PlannedRepair[];
  readonly refused: readonly RefusedRepair[];
}

export interface DoctorFixResult {
  readonly removed: readonly PlannedRepair[];
  readonly refused: readonly RefusedRepair[];
}

function entryKind(entry: { isDirectory(): boolean; isSymbolicLink(): boolean }): RepairEntryKind {
  if (entry.isSymbolicLink()) return "link";
  return entry.isDirectory() ? "directory" : "file";
}

/** Why the removal must not run, or undefined when it is contained and still what was previewed. */
async function refusalReason(repair: PlannedRepair): Promise<string | undefined> {
  const relative = path.relative(repair.root, repair.path);
  if (relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return `it is not inside ${JSON.stringify(repair.root)}`;
  }
  // The entry itself may be a link, which is unlinked and never followed; only its parent chain must be link-free.
  const realRoot = await realpath(repair.root).catch(() => undefined);
  const realParent = await realpath(path.dirname(repair.path)).catch(() => undefined);
  if (realRoot === undefined || realParent === undefined) return "its directory is not available";
  if (realParent !== path.join(realRoot, path.dirname(relative))) return `it reaches ${JSON.stringify(repair.root)} through a link`;
  const current = await lstat(repair.path).catch(() => undefined);
  if (current === undefined) return "it no longer exists";
  if (entryKind(current) !== repair.kind) return "it changed type since the preview";
  if (repair.requireDangling && await stat(repair.path).then(() => true, () => false)) return "its link target exists again";
  return undefined;
}

/** Reads local state only; nothing is changed until `applyDoctorFix` receives the plan. */
export async function planDoctorFix(options: DoctorOptions): Promise<DoctorRepairPlan> {
  const report = await runDoctor(options);
  const repairs: PlannedRepair[] = [];
  const refused: RefusedRepair[] = [];
  for (const { id, repair } of report.findings) {
    if (repair === undefined) continue;
    const current = await lstat(repair.path).catch(() => undefined);
    if (current === undefined) continue;
    const planned: PlannedRepair = { id, path: repair.path, root: repair.root, kind: entryKind(current), requireDangling: repair.requireDangling === true };
    const reason = await refusalReason(planned);
    if (reason === undefined) repairs.push(planned);
    else refused.push({ id, path: repair.path, reason });
  }
  return { report, repairs, refused };
}

/** Removes each planned entry after rechecking containment and type; anything that no longer matches is refused. */
export async function applyDoctorFix(plan: DoctorRepairPlan): Promise<DoctorFixResult> {
  const removed: PlannedRepair[] = [];
  const refused: RefusedRepair[] = [...plan.refused];
  for (const repair of plan.repairs) {
    const reason = await refusalReason(repair);
    if (reason !== undefined) {
      refused.push({ id: repair.id, path: repair.path, reason });
      continue;
    }
    try {
      // `rm` unlinks a link without following it.
      await rm(repair.path, { recursive: true, force: true });
      removed.push(repair);
    } catch (error) {
      refused.push({ id: repair.id, path: repair.path, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return { removed, refused };
}
