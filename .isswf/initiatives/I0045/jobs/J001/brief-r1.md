# I0045 J001 brief r1 — Refuse raw bidi and zero-width code points in src and tests

Trusted factory root: /home/iseoane/Work/isSWF. Project: /home/iseoane/Work/agent-depot. Examined base: 220a728e5bd1eca52ea37930122b4b5d246485ab (`main`).

- Target codebase base (full Git SHA): 220a728e5bd1eca52ea37930122b4b5d246485ab

Read `AGENTS.md` first.

- Owner: coordinador. Role: `isswf-worker` (Claude, sonnet medium), in worktree `/home/iseoane/Work/isSWF_worktrees/agent-depot-i0045-j001` on branch `feat/i0045-j001`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Operation ownership: worker writes and commits on the job branch; the coordinator reviews, integrates into `initiative/I0045` and opens the initiative PR.
- Size: S
- Budget: one worker run, up to 3 review rounds with 2 correction cycles.
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session; a headless child may lack them, report which you used).
- Parallel work: the other I0045 jobs run at the same time; keep shared-file edits small.

## Outcome and reason
Proposals Q4/Q6 of `.isswf/retrospectives/I0038.md`, approved by the operator on 2026-12-20. See the plan `.isswf/initiatives/I0045/plan.md`.

## Scope
In: a test (for example `tests/source-text-guard.test.ts`) that reads every tracked `*.ts`, `*.tsx`, `*.mjs`, `*.md` file under `src/` and `tests/` (via `git ls-files`) and fails listing `path:line` for any raw U+200B-U+200F, U+202A-U+202E, U+2066-U+2069 or U+FEFF; fix any existing hit by writing its escape text. Out: other directories, runtime escaping (J002).

## Inputs to read
- `src/control-text.ts:9-24` (escape text conventions).
- `package.json:76-77` (lint and test scripts).

## Impact map
- Impact map:
  - Consumers: none; a new test.
  - Existing guards: ESLint `no-irregular-whitespace` (does not cover bidi), `tests/isolated-env.ts`.
  - Reusable helpers: `src/control-text.ts`.
  - Tests that exercise the area: the new test only.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json:76`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json:77`), job check.
  - Build: `tsc` and `pnpm typecheck` (`package.json:74-75`), job checks.
  - Dead code: fallow `dead-code` (`package.json:80`), not a job check.
  - Duplicated logic: fallow `dupes` (`package.json:81`), not a job check; reuse `src/control-text.ts`.

## Acceptance
- The guard fails on a raw U+202E (assert through a fixture string built with `String.fromCodePoint`, never a literal) and reports `path:line`; it passes on the repository after any fix; `pnpm test` runs it.

## Checks
- Checks and expected evidence: report each with the full candidate SHA, one per bullet:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test:single tests/source-text-guard.test.ts`
  - `node /home/iseoane/Work/isSWF/tools/isswf-verify.mjs --project /home/iseoane/Work/isSWF_worktrees/agent-depot-i0045-j001 --tier job` (foreground, long timeout)

## Dependencies, risks, pending decisions
None. Independent of the other I0045 jobs.

## Methodology
- Methodology considered:
  - isswf-tdd: selected: RED test before the fix. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-tdd/SKILL.md
  - isswf-security: selected: Trojan-Source class guard. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-security/SKILL.md
  - design principles: not selected: no new module boundary or data shape.
  - isswf-handoff: selected for the coordinator's review handoff, not for the worker. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-handoff/SKILL.md
  - planner: not selected: small job defined by the retrospective.
  - isswf-writing: not selected: no documentation.
  - isswf-interview: not selected: the operator approved the proposals.
  - researcher: not selected: evidence is in the I0038 records.
  - execution principles: not selected: no retries or migrations.
  - verification principles: not selected: the job checks cover the evidence.
  - isswf-debug: not selected: no defect with unknown cause.
  - bug diagnosis: not selected: no unknown cause.
  - isswf-e2e: not selected: no journey changes.
  - isswf-performance: not selected: no slowness.
  - isswf-observability: not selected: no instrumentation.

## Implementation units
1. Refuse raw bidi and zero-width code points in src and tests on `feat/i0045-j001`. Closes when review passes.
