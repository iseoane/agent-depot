# I0046: Guarda de autores de PR y orden de la recarga de Apps (retrospectiva de I0045)

Type: enhancement
Status: completed

Origen: propuestas R3 y R4 de `.isswf/retrospectives/I0045.md`, aprobadas por el operador el 2026-12-20 ("Si y si"). El workflow "Pull request authors" falla con startup_failure en cada PR desde 2026-12-08 porque GitHub restringe `pull_request_target` en repositorios públicos; y el test del flujo de Apps ya no fija si la recarga vuelve a comprobar la versión.

## J001
- Status: completed
- Size: S (one CI job step, remove one workflow)
- Objective: The required `identities` CI job also refuses a pull request opened by a login not in the allowlist, using the base revision's checker and allowlist (as isSWF does, `docs/en/development.md:316` in the factory), and checks the PR's commits with the base revision's checker and allowlist too; `.github/workflows/pull-request-authors.yml` is removed.
- Depends on: None
- Brief: [brief-r1.md](jobs/J001/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- On a pull request the `identities` job runs `check-identities.mjs account <opener login>` and `commits` from the base revision's `scripts/check-identities.mjs` with `--allowlist` pointing at the base revision's `.github/allowed-identities.json`; a PR changing the checker or the allowlist cannot allow itself; push runs keep their current behaviour; the pull_request_target workflow is gone; CI on the initiative PR is green and has no startup_failure run.

### Evidence

- J001 A002 4845fb9; V001 pass, V002 pass
- PR #18 merged at 4702e0c (merge eb55fef); CI runs 50651357945 (workflow_dispatch) and 50651360038 (pull_request) green; the identities step ran the PR-author path

## J002
- Status: completed
- Size: S (cause of a nondeterministic reload check, then pin it)
- Objective: Find why the App install flow's post-action reload sometimes runs a second `version` check and sometimes not (`src/app-flow.ts`, `src/tui/`), make the order deterministic in product or test code, and assert the exact command tail in `tests/tui-apps.test.tsx`.
- Depends on: None
- Brief: [brief-r1.md](jobs/J002/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- A stated cause with discriminating evidence; `tests/tui-apps.test.tsx` asserts the exact command list after `install`; 20 consecutive `pnpm test:single tests/tui-apps.test.tsx` runs pass; full `pnpm test` passes twice in a row.

### Evidence

- J002 A001 0a784e1; V001 pass; full pnpm test twice 1830/0
- merge risk: low (V001)

## Decisions
- Operator 2026-12-20: accept R1-R4 of the I0045 retrospective; R4 as option 4, move the PR author check into the required identities job and drop the pull_request_target workflow ("Si y si").
- Coordinator 2026-12-20: J001 and J002 are independent and run in parallel. Integration: initiative-branch.
- Operator 2026-12-20: a PR editing `.github/workflows/` itself stays a known limit (only the maintainer can merge); no CODEOWNERS rule ("Pues limite conocido").
- Operator 2026-12-20: retrospective skipped at close. Answer: "1 no".
