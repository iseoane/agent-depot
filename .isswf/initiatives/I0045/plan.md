# I0045: Guardas de texto no confiable y tests inestables (retrospectiva de I0038)

Type: enhancement
Status: completed

Origen: propuestas Q4 y Q6 de `.isswf/retrospectives/I0038.md`, aprobadas por el operador el 2026-12-20. Los hallazgos de escapado de texto no confiable se repitieron en J004 y J005 de I0038, un U+202E literal llegó al código sin que lint lo viera, y dos tests de la TUI fallaron de forma intermitente en las verificaciones.

## J001
- Status: completed
- Size: S (one guard test plus fixes of any existing hits)
- Objective: A check that refuses raw bidi and zero-width code points (U+200B-U+200F, U+202A-U+202E, U+2066-U+2069, U+FEFF except a leading BOM where a format needs it) in tracked text under `src/` and `tests/`, run by `pnpm test` (or `pnpm lint`), with any existing hit fixed by its escape text.
- Depends on: None
- Brief: [brief-r1.md](jobs/J001/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- The check fails on a fixture containing a raw U+202E and passes on the escape text `‮`; `pnpm test` runs it; no raw code point remains under `src/` and `tests/`.

### Evidence

- V001 pass at the candidate; job tier stamp passed
- merge risk: low (V001)

## J002
- Status: completed
- Size: S (escape residual paths plus hostile-text CLI tests)
- Objective: Every CLI output line built from Source text in the `agent` and `mcp` commands goes through the shared escaper (`src/control-text.ts`) or `commandLine`; the J005 V002 residual (env/headers keys and unknown keys echoed in rejection reasons, `src/mcp-discovery.ts:162` and `:172`) is escaped; tests feed hostile names, descriptions, keys and paths (C1 controls, U+202E, U+2028) through `agent discover`, `agent list`, `mcp discover` and the install refusals and assert no raw Cc/Cf/Zl/Zp reaches output.
- Depends on: None
- Brief: [brief-r1.md](jobs/J002/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- The new tests fail before the change for the residual keys and pass after it; existing agent and mcp tests stay green.

### Evidence

- J002 A002 7b3ed3f; V002 pass (F1/F2 of V001 fixed); job verify passed
- merge risk: low (V002)

## J003
- Status: completed
- Size: S (two flaky tests, deterministic teardown)
- Objective: Make `tests/tui-retention.test.tsx` teardown deterministic (intermittent `ENOTEMPTY` on `rmdir` of its temp state directory) and fix the intermittent duplicated `version` command in the App flow test (`tests/tui-apps.test.tsx`, actions list held `version` twice), finding the cause rather than retrying.
- Depends on: None
- Brief: [brief-r1.md](jobs/J003/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- A cause is identified for each flake with evidence; each test passes 20 consecutive runs locally (`pnpm test:single` loop) and the full `pnpm test` passes twice in a row.

### Evidence

- J003 A002 441bc43; V002 pass (V001 F1/F2 fixed); full pnpm test twice 1823/0
- merge risk: low (V002)
- PR #17 merged at 20e88d0 (merge ee44daf); CI runs 50645356765 (workflow_dispatch) and 50645358635 (pull_request) green

## Decisions
- Operator 2026-12-20: approve Q4 and Q6 of the I0038 retrospective, open an initiative and start it now ("en cuanto a agent-depot apruebo todas abre iniciativa y atacalas ya"); factory proposals go to isSWF as issues for the project to evaluate (iseoane/isSWF#84, #85, #86, #87, #88).
- Coordinator 2026-12-20: the three jobs are independent and run in parallel; agent-depot has no issue #90 in this repository (it was in the legacy one), so Q6 becomes J003 here instead of a comment.
- Operator 2026-12-20: retrospective accepted ("retro"); record .isswf/retrospectives/I0045.md; R1-R3 accepted, R4 accepted as option 4 (login check in the required identities job, remove the pull_request_target workflow) ("Si y si").
- Coordinator 2026-12-20: R1 and R2 delivered as comments on iseoane/isSWF#84, #85, #86, #87; R3 and R4 opened as I0046 J002 and J001.
