import { runDoctor, type DoctorFinding, type DoctorOptions, type DoctorReport } from "./doctor.js";
import { applyDoctorFix, planDoctorFix, type DoctorFixResult, type DoctorRepairPlan } from "./doctor-fix.js";
import { CliUsageError } from "./usage-error.js";

const USAGE = "Usage: agent-depot doctor [--json] [--fix [--yes]]";
// Doctor re-checks each path between planning and removal but cannot see another agent-depot process.
const CONCURRENCY_WARNING = "Doctor cannot detect another agent-depot process; make sure no other agent-depot process is running while it repairs.";
const FLAGS = new Set(["--json", "--fix", "--yes"]);

/** Renders the doctor report; exit code 1 when any finding is an error. */
export async function runDoctorCommand(
  values: readonly string[],
  options: DoctorOptions,
  output: (line: string) => void,
): Promise<number> {
  const flags = new Set(values);
  if (flags.size !== values.length || values.some((value) => !FLAGS.has(value)) || (flags.has("--yes") && !flags.has("--fix"))) {
    throw new CliUsageError(USAGE);
  }
  if (flags.has("--fix")) return runFix(options, flags.has("--yes"), flags.has("--json"), output);
  const report = await runDoctor(options);
  if (flags.has("--json")) {
    output(JSON.stringify({ ok: report.ok, findings: publicFindings(report) }, null, 2));
    return report.ok ? 0 : 1;
  }
  if (report.findings.length === 0) {
    output("No problems found.");
    return 0;
  }
  renderFindings(report.findings, output);
  return report.ok ? 0 : 1;
}

/** The report shape users see: the internal repair target is not part of it. */
function publicFindings(report: DoctorReport): DoctorFinding[] {
  return report.findings.map(({ area, id, severity, message, action }) => ({ area, id, severity, message, action }));
}

async function runFix(options: DoctorOptions, confirmed: boolean, json: boolean, output: (line: string) => void): Promise<number> {
  const plan = await planDoctorFix(options);
  const pending = plan.repairs.length > 0;
  const result: DoctorFixResult | undefined = confirmed && pending ? await applyDoctorFix(plan) : undefined;
  const report = result === undefined ? plan.report : await runDoctor(options);
  // A preview attempts nothing, so it succeeds whatever the diagnosis holds.
  const code = pending && !confirmed ? 0 : report.ok ? 0 : 1;
  if (json) {
    output(JSON.stringify({
      confirmed,
      ok: report.ok,
      warning: CONCURRENCY_WARNING,
      repairs: plan.repairs.map(({ id, path }) => ({ id, path })),
      removed: (result?.removed ?? []).map(({ id, path }) => ({ id, path })),
      refused: result?.refused ?? plan.refused,
      findings: publicFindings(report),
    }, null, 2));
    return code;
  }
  renderFixText(plan, result, report, output);
  return code;
}

function renderFixText(plan: DoctorRepairPlan, result: DoctorFixResult | undefined, report: DoctorReport, output: (line: string) => void): void {
  if (plan.repairs.length === 0) {
    output("Nothing to fix automatically.");
    for (const { id, path, reason } of plan.refused) output(`  skipped ${id} ${JSON.stringify(path)}: ${reason}`);
    renderRemaining(report, output);
    return;
  }
  if (result === undefined) {
    output("Repairs doctor can make (each removes only the path shown):");
    for (const { id, path } of plan.repairs) output(`  remove ${id} ${JSON.stringify(path)}`);
    for (const { id, path, reason } of plan.refused) output(`  skipped ${id} ${JSON.stringify(path)}: ${reason}`);
    output(CONCURRENCY_WARNING);
    output("Repair not confirmed; rerun with --yes. Nothing was changed.");
    const manual = plan.report.findings.filter((finding) => finding.repair === undefined);
    if (manual.length > 0) {
      output("Not fixable automatically:");
      renderFindings(manual, output);
    }
    return;
  }
  output(CONCURRENCY_WARNING);
  for (const { id, path } of result.removed) output(`  removed ${id} ${JSON.stringify(path)}`);
  for (const { id, path, reason } of result.refused) output(`  skipped ${id} ${JSON.stringify(path)}: ${reason}`);
  renderRemaining(report, output);
}

function renderRemaining(report: DoctorReport, output: (line: string) => void): void {
  if (report.findings.length === 0) {
    output("No problems found.");
    return;
  }
  output("Remaining findings:");
  renderFindings(report.findings, output);
}

function renderFindings(findings: readonly DoctorFinding[], output: (line: string) => void): void {
  for (const area of new Set(findings.map((finding) => finding.area))) {
    output(`${area}:`);
    for (const finding of findings.filter((candidate) => candidate.area === area)) output(renderFinding(finding));
  }
}

function renderFinding(finding: DoctorFinding): string {
  return `  ${finding.severity} ${finding.id}: ${finding.message}\n    next: ${finding.action}`;
}
