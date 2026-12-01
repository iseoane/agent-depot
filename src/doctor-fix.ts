import { runDoctor, type DoctorOptions, type DoctorReport } from "./doctor.js";

export type RepairEntryKind = "directory" | "file" | "link";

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

export async function planDoctorFix(options: DoctorOptions): Promise<DoctorRepairPlan> {
  return { report: await runDoctor(options), repairs: [], refused: [] };
}

export async function applyDoctorFix(plan: DoctorRepairPlan): Promise<DoctorFixResult> {
  return { removed: [], refused: plan.refused };
}
