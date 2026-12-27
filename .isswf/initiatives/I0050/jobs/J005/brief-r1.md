# I0050 J005 brief r1 — The invalid category file test accepts any temporary path

Trusted factory root: ~/Work/isSWF. Project: ~/Work/agent-depot.

- Target codebase base (full Git SHA): 0f3adc87292198f6bc4b5f33ac02c1cd3ee30f20

Read `AGENTS.md` first.

- Owner: coordinador, in worktree `~/Work/isSWF_worktrees/agent-depot-i0050-j005` on branch `feat/i0050-j005`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Operation ownership: the coordinator implements inline (A001) and integrates into `initiative/I0050` after an independent review.
- Size: XS (one assertion of one test)
- Budget: up to 2 review rounds with 1 correction cycle.
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session), not useful for one test.

## Outcome and reason
The pull request of the initiative (https://github.com/iseoane/agent-depot/pull/27) must pass CI. Run 52027663673 at 0f3adc87292198f6bc4b5f33ac02c1cd3ee30f20 passed on Linux with E2E and failed on Windows, 2025 passed and 1 failed: "an invalid category file warns, lists the Sources without categories and fits 80x24" in `tests/tui-catalog-categories.test.tsx`. The frame of the log is right. The warning holds the path of a temporary file, which is longer on Windows, so the line breaks at "inspect or / repair". The test joins the rows without a space and does not find "inspect or repair".

## Design settled by the coordinator
Compare without spaces, with the `squash` helper of `tests/wait-for-frame.ts` that other tests use for the same reason. No product code changes.

Excluded: any other test and any product code.

## Inputs to read
- `tests/tui-catalog-categories.test.tsx`, `tests/wait-for-frame.ts`.

## Impact map
- Impact map:
  - Consumers of what changes: none; one test.
  - Existing guards: none.
  - Reusable helpers: `squash` (`tests/wait-for-frame.ts`).
  - Tests that exercise the area: `tests/tui-catalog-categories.test.tsx`.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json`, `lint`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json`, `test`), job check.
  - Build: `tsc` and `pnpm typecheck` (`package.json`), job checks.
  - Dead code: fallow `dead-code` (`package.json`, `audit:dead-code`), not a job check; runs in CI.
  - Duplicated logic: fallow `dupes` (`package.json`, `audit:dupes`), not a job check; reuse the helpers in the impact map.

## Acceptance
- The test passes with the default temporary directory and with a longer one, where it failed before.
- It still fails when the warning loses its end.
- The Windows job of CI passes on the pull request.

Coverage: the changed test covers the first criterion and CI the last. Review is semantic on the small diff. It stops at a pass with no open finding.

## Checks
- Checks and expected evidence: report each with the full candidate SHA, one per bullet:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test:single tests/tui-catalog-categories.test.tsx`
  - `node ~/Work/isSWF/tools/isswf-verify.mjs --project ~/Work/isSWF_worktrees/agent-depot-i0050-j005 --tier job` (once on the final commit)
- In the worktree do not run pnpm: call the same tools with `node node_modules/...`, as `.isswf/project-setup.md` explains.

## Dependencies, risks, pending decisions
Depends on J004, merged in `initiative/I0050`. Main risk: an assertion that no longer checks anything. No pending decision.
`.isswf/project-setup.md` has no Start recipe; nothing visible changes.

## Methodology
- Methodology considered:
  - isswf-writing: not selected: no documentation changes.
  - isswf-interview: not selected: the CI failure defines the work and it is inside the operator's start (Decisions 2026-12-26).
  - researcher: not selected: the CI log shows the cause.
  - planner: not selected: one assertion.
  - design principles: not selected: no data shape, contract or module changes.
  - execution principles: not selected: no parallel ownership, retry or migration.
  - verification principles: selected: a test failed only on Windows, so its correction needs a run that reproduces it. Path: ~/Work/isSWF/.agents/roles/references/verification-principles.md
  - isswf-debug: not selected: the cause is known and reproduced.
  - bug diagnosis: not selected: the cause is known and reproduced.
  - isswf-tdd: not selected: no behavior changes; the existing test is the one that failed.
  - isswf-e2e: not selected: no journey changes.
  - isswf-security: not selected: no product code changes.
  - isswf-performance: not selected: no product code changes.
  - isswf-observability: not selected: no instrumentation.
  - isswf-handoff: selected for the coordinator's review handoff, not for the worker. Path: ~/Work/isSWF/.agents/skills/isswf-handoff/SKILL.md

## Implementation units
1. The assertion. Closes when review passes.
