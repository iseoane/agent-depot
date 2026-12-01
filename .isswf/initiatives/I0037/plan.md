# I0037: Diagnose and repair common Agent Depot breakage (`doctor`, `doctor --fix`, safe `self update`)

Type: enhancement

## J001
- Status: in-progress
- Size: S
- Objective: Establish why `agent-depot self update --yes` on Windows left the npm global install without its bin shims, with a reproducible observation.
- Depends on: None
- Brief: [brief-r2.md](jobs/J001/brief-r2.md)
- Blocker: None (operator 2026-12-01: run via WSL2 interop with Windows node/npm).
- Next step: Diagnostician A001 running; consume A001.md.

### Acceptance
- Reproduction (or documented failure to reproduce) of `self update` on Windows against a sandboxed npm prefix, with npm's exit code and stderr.
- Discriminating check between candidate causes: EBUSY/EPERM from the running process, 30 s timeout, interrupted reify; cites src/self-update.ts lines.
- Recommendation for J002 with evidence; no product code change.

### Evidence
None.

## J002
- Status: completed
- Size: M
- Objective: Make `self update` never leave a broken global install silently: verify the result after npm, and on failure report the exact manual recovery command.
- Depends on: J001
- Brief: [brief-r2.md](jobs/J002/brief-r2.md)
- Blocker: Waits for J001 cause (operator decision 2026-12-01: no generic-only J002 before J001).
- Next step: Run J001 in a Windows session, then finalize J002 brief.

### Acceptance
- After a successful npm install, `self update` verifies the installed version and bin shims exist; a mismatch is reported as failure.
- On npm failure or timeout, the error names the recovery command (`npm install -g @iseoane/agent-depot@<version>`) and any leftover npm staging directory.
- Windows-specific mitigation chosen from J001 evidence (e.g. not replacing files held by the running process); regression tests with injected runner/fs.

### Evidence
- PR #144 (merged by operator decision 2026-12-01, medium risk); attempt A001; review V001 (inconclusive -> coordinator accepted after running checks); CI 46651602547 green incl. windows.
- Known limits: no real Windows `self update` observed; 4 TUI colour tests fail locally on Linux at base and candidate (pass in CI); S1/S2/N1/N2 not material.

## J003
- Status: completed
- Size: M
- Objective: Add a read-only `agent-depot doctor` (CLI, core module) that reports the most common breakage with a clear next action per finding.
- Depends on: None
- Brief: [brief-r5.md](jobs/J003/brief-r5.md)
- Blocker: None
- Next step: None; merged via PR #142.

### Acceptance
- Checks (final list per interview): global install integrity (staging dirs, missing shims, multiple installs on PATH), Source/Package state validity, Source cache integrity, broken Skill links in Hosts, invalid App recipes, missing Host CLIs.
- Read-only: no filesystem writes, no network beyond what is declared; machine-readable `--json`; non-zero exit when problems are found.
- Core logic in a new core module registered in a `.fallowrc.json` zone; CLI only renders.

### Evidence
- PR #142; reviews V001 (inconclusive), V002 (fail, N1), V003 (pass); attempts A001-A004; CI run 46624813894 green incl. windows.
- Known limits: Windows install layout simulated only; npm staging-dir pattern not observed on a real interrupted install; S-V3-1, S-V3-2 (V003).

## J004
- Status: completed
- Size: M
- Objective: Add `agent-depot doctor --fix` that repairs the safe subset of J003 findings through preview then confirm (`--yes`), plus documented external recovery when the CLI cannot start.
- Depends on: J003
- Brief: [brief-r4.md](jobs/J004/brief-r4.md)
- Blocker: None
- Next step: None; merge PR #143.

### Acceptance
- Each fixable finding has a previewed repair using path-safety/atomic-file; unfixable ones keep their manual instruction.
- External recovery documented (README/README.es) and runnable without the global shims (`npx @iseoane/agent-depot doctor --fix` or the npm reinstall command).
- Tests with injected state paths verify writes stay in the sandbox.

### Evidence
- PR #143; reviews V001 (fail, S1), V002 (pass); attempts A001-A003; CI 46632449945 green incl. windows.
- Known limits: a concurrent agent-depot process is not detected (warning printed); V002-S1 and V002-I1 accepted as not material.
