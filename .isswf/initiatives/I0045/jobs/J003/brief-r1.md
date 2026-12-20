# I0045 J003 brief r1 — Make two flaky TUI tests deterministic

Trusted factory root: /home/iseoane/Work/isSWF. Project: /home/iseoane/Work/agent-depot. Examined base: 220a728e5bd1eca52ea37930122b4b5d246485ab (`main`).

- Target codebase base (full Git SHA): 220a728e5bd1eca52ea37930122b4b5d246485ab

Read `AGENTS.md` first.

- Owner: coordinador. Role: `isswf-worker` (Claude, sonnet medium), in worktree `/home/iseoane/Work/isSWF_worktrees/agent-depot-i0045-j003` on branch `feat/i0045-j003`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Operation ownership: worker writes and commits on the job branch; the coordinator reviews, integrates into `initiative/I0045` and opens the initiative PR.
- Size: S
- Budget: one worker run, up to 3 review rounds with 2 correction cycles.
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session; a headless child may lack them, report which you used).
- Parallel work: the other I0045 jobs run at the same time; keep shared-file edits small.

## Outcome and reason
Proposals Q4/Q6 of `.isswf/retrospectives/I0038.md`, approved by the operator on 2026-12-20. See the plan `.isswf/initiatives/I0045/plan.md`.

## Scope
In: find and fix the cause of the intermittent `ENOTEMPTY: directory not empty, rmdir '/tmp/agent-depot-tui-retention-state-…'` in `tests/tui-retention.test.tsx` teardown, and of the intermittent duplicated `version` in the App flow actions list (`tests/tui-apps.test.tsx`, assertion near `:128`); fix the cause in test or product code, not by retrying. Out: other tests.

## Inputs to read
- `tests/tui-retention.test.tsx:40-80` (temp dirs and teardown).
- `tests/tui-apps.test.tsx:30-130` and the App flow it drives (`src/tui/sources-recipes.tsx`, `src/app-flow.ts`).

## Impact map
- Impact map:
  - Consumers: none beyond the tests unless the cause is in product code (then name it).
  - Existing guards: `tests/isolated-env.ts`.
  - Reusable helpers: existing test fixtures.
  - Tests that exercise the area: `tests/tui-retention.test.tsx`, `tests/tui-apps.test.tsx`.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json:76`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json:77`), job check.
  - Build: `tsc` and `pnpm typecheck` (`package.json:74-75`), job checks.
  - Dead code: fallow `dead-code` (`package.json:80`), not a job check.
  - Duplicated logic: fallow `dupes` (`package.json:81`), not a job check; reuse `src/control-text.ts`.

## Acceptance
- Each flake has a stated cause with evidence (reproduction or discriminating check); each test passes 20 consecutive `pnpm test:single` runs; full `pnpm test` passes twice in a row.

## Checks
- Checks and expected evidence: report each with the full candidate SHA, one per bullet:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test:single tests/tui-retention.test.tsx`
  - `pnpm test:single tests/tui-apps.test.tsx`
  - `node /home/iseoane/Work/isSWF/tools/isswf-verify.mjs --project /home/iseoane/Work/isSWF_worktrees/agent-depot-i0045-j003 --tier job` (foreground, long timeout)

## Dependencies, risks, pending decisions
None. Independent of the other I0045 jobs.

## Methodology
- Methodology considered:
  - isswf-tdd: selected: RED test before the fix. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-tdd/SKILL.md
  - isswf-security: not selected: test reliability only.
  - design principles: not selected: no new module boundary or data shape.
  - isswf-handoff: selected for the coordinator's review handoff, not for the worker. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-handoff/SKILL.md
  - planner: not selected: small job defined by the retrospective.
  - isswf-writing: not selected: no documentation.
  - isswf-interview: not selected: the operator approved the proposals.
  - researcher: not selected: evidence is in the I0038 records.
  - execution principles: not selected: no retries or migrations.
  - verification principles: not selected: the job checks cover the evidence.
  - isswf-debug: selected: intermittent failures need a reproduced cause. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-debug/SKILL.md
  - bug diagnosis: selected with isswf-debug: find the cause of each flake. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-debug/SKILL.md
  - isswf-e2e: not selected: no journey changes.
  - isswf-performance: not selected: no slowness.
  - isswf-observability: not selected: no instrumentation.

## Implementation units
1. Make two flaky TUI tests deterministic on `feat/i0045-j003`. Closes when review passes.
