# I0046 J002 brief r1 — Deterministic App reload version check

Trusted factory root: /home/iseoane/Work/isSWF. Project: /home/iseoane/Work/agent-depot. Examined base: 06bef940183eeaf3856fbd61793314c5254813ea (`main`).

- Target codebase base (full Git SHA): 06bef940183eeaf3856fbd61793314c5254813ea

Read `AGENTS.md` first.

- Owner: coordinador. Role: `isswf-worker` (Claude, sonnet medium), in worktree `/home/iseoane/Work/isSWF_worktrees/agent-depot-i0046-j002` on branch `feat/i0046-j002`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Operation ownership: worker writes and commits on the job branch; the coordinator reviews, integrates into `initiative/I0046` and opens the initiative PR.
- Size: S (cause of a nondeterministic reload check)
- Budget: one worker run, up to 3 review rounds with 2 correction cycles.
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session; a headless child may lack them, report which you used).
- Parallel work: the other I0046 job runs at the same time; it touches different files.

## Outcome and reason
R3: I0045 J003 had to let the App flow test accept an optional second `version` check because the post-action reload runs it only sometimes (18 of 20 exact-tail runs failed). Proposals of `.isswf/retrospectives/I0045.md`, approved by the operator on 2026-12-20. See `.isswf/initiatives/I0046/plan.md`.

## Scope
In: find why the reload after an App action sometimes runs `version` again (`src/app-flow.ts`, `src/tui/sources-recipes.tsx` and the view that reloads), make the sequence deterministic in product code if the extra check is a race, or in the test by awaiting the reload if it is real behaviour, and assert the exact command list after `install` in `tests/tui-apps.test.tsx`. Out: other tests and App recipe semantics.

## Inputs to read
- `tests/tui-apps.test.tsx:30-140` (fixture runner, assertion near `:128`).
- `src/app-flow.ts`, `src/tui/sources-recipes.tsx`, `tests/wait-for-frame.ts`.
- `.isswf/initiatives/I0045/jobs/J003/A002.md` (the 18/20 observation).

## Impact map
- Impact map:
  - Consumers: the TUI App actions and the App CLI if `app-flow.ts` changes.
  - Existing guards: `tests/isolated-env.ts`.
  - Reusable helpers: `tests/wait-for-frame.ts` (`waitForSettled`).
  - Tests that exercise the area: `tests/tui-apps.test.tsx`, `tests/app-flow.test.ts`.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json:76`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json:77`), job check.
  - Build: `tsc` and `pnpm typecheck` (`package.json:74-75`), job checks.
  - Dead code: fallow `dead-code` (`package.json:80`), not a job check.
  - Duplicated logic: fallow `dupes` (`package.json:81`), not a job check; reuse `src/control-text.ts`.

## Acceptance
- A stated cause with discriminating evidence; `tests/tui-apps.test.tsx` asserts the exact command list after `install`; 20 consecutive `pnpm test:single tests/tui-apps.test.tsx` runs pass; full `pnpm test` passes twice in a row.

## Checks
- Checks and expected evidence: report each with the full candidate SHA, one per bullet:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test:single tests/tui-apps.test.tsx` (20 consecutive runs)
  - `pnpm test` (twice in a row)
  - `node /home/iseoane/Work/isSWF/tools/isswf-verify.mjs --project /home/iseoane/Work/isSWF_worktrees/agent-depot-i0046-j002 --tier job` (foreground, long timeout)

## Dependencies, risks, pending decisions
None. Independent of the other I0046 job.

## Methodology
- Methodology considered:
  - isswf-tdd: selected: RED test before the fix. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-tdd/SKILL.md
  - isswf-security: not selected: not needed for this job.
  - design principles: not selected: not needed for this job.
  - isswf-handoff: selected: for the coordinator's review handoff, not for the worker. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-handoff/SKILL.md
  - planner: not selected: small job defined by the retrospective.
  - isswf-writing: not selected: not needed for this job.
  - isswf-interview: not selected: not needed for this job.
  - researcher: not selected: not needed for this job.
  - execution principles: not selected: not needed for this job.
  - verification principles: not selected: not needed for this job.
  - isswf-debug: selected: nondeterministic behaviour needs a reproduced cause. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-debug/SKILL.md
  - bug diagnosis: selected: find the cause of the optional reload check. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-debug/SKILL.md
  - isswf-e2e: not selected: not needed for this job.
  - isswf-performance: not selected: not needed for this job.
  - isswf-observability: not selected: not needed for this job.

## Implementation units
1. Make the App reload version check deterministic on `feat/i0046-j002`. Closes when review passes.
