import { runDoctor, type DoctorFinding, type DoctorOptions } from "./doctor.js";
import { CliUsageError } from "./usage-error.js";

const USAGE = "Usage: agent-depot doctor [--json]";

/** Renders the doctor report; exit code 1 when any finding is an error. */
export async function runDoctorCommand(
  values: readonly string[],
  options: DoctorOptions,
  output: (line: string) => void,
): Promise<number> {
  if (values.length > 1 || (values.length === 1 && values[0] !== "--json")) throw new CliUsageError(USAGE);
  const report = await runDoctor(options);
  if (values[0] === "--json") {
    output(JSON.stringify({ ok: report.ok, findings: report.findings }, null, 2));
    return report.ok ? 0 : 1;
  }
  if (report.findings.length === 0) {
    output("No problems found.");
    return 0;
  }
  const areas = [...new Set(report.findings.map((finding) => finding.area))];
  for (const area of areas) {
    output(`${area}:`);
    for (const finding of report.findings.filter((candidate) => candidate.area === area)) output(renderFinding(finding));
  }
  return report.ok ? 0 : 1;
}

function renderFinding(finding: DoctorFinding): string {
  return `  ${finding.severity} ${finding.id}: ${finding.message}\n    next: ${finding.action}`;
}
