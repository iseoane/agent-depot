# I0046 J001 brief r1 — PR author check in the required identities job

Trusted factory root: /home/iseoane/Work/isSWF. Project: /home/iseoane/Work/agent-depot. Examined base: 06bef940183eeaf3856fbd61793314c5254813ea (`main`).

- Target codebase base (full Git SHA): 06bef940183eeaf3856fbd61793314c5254813ea

Read `AGENTS.md` first.

- Owner: coordinador. Role: `isswf-worker` (Claude, sonnet medium), in worktree `/home/iseoane/Work/isSWF_worktrees/agent-depot-i0046-j001` on branch `feat/i0046-j001`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Operation ownership: worker writes and commits on the job branch; the coordinator reviews, integrates into `initiative/I0046` and opens the initiative PR.
- Size: S (CI workflow change)
- Budget: one worker run, up to 3 review rounds with 2 correction cycles.
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session; a headless child may lack them, report which you used).
- Parallel work: the other I0046 job runs at the same time; it touches different files.

## Outcome and reason
R4: the `pull_request_target` workflow never ran (GitHub restricts it on public repositories), so unlisted PR authors were never refused. Proposals of `.isswf/retrospectives/I0045.md`, approved by the operator on 2026-12-20. See `.isswf/initiatives/I0046/plan.md`.

## Scope
In: `.github/workflows/ci.yml` `identities` job: on `pull_request`, fetch the base revision's `scripts/check-identities.mjs` and `.github/allowed-identities.json` (e.g. `git show $BASE:<path>` into a temp dir) and run `commits $BASE..$HEAD` and `account <github.event.pull_request.user.login>` with that checker and `--allowlist <base copy>`; push and workflow_dispatch keep the current commands. Pass the login through `env`, never inline `${{ }}` in `run`. Delete `.github/workflows/pull-request-authors.yml`. Update any doc or test naming that workflow. Out: the checker's logic, the allowlist contents, repository settings.

## Inputs to read
- `.github/workflows/ci.yml:38-60` (identities job).
- `.github/workflows/pull-request-authors.yml`.
- `scripts/check-identities.mjs` (`account`, `commits`, `--allowlist`).
- `tests/check-identities.test.ts`.
- Reference design: `/home/iseoane/Work/isSWF/docs/en/development.md:316` (base revision's checker and allowlist).

## Impact map
- Impact map:
  - Consumers: GitHub ruleset required checks `identities` and `check` (I0042 plan Decisions).
  - Existing guards: `.githooks/`, `scripts/check-identities.mjs`.
  - Reusable helpers: `check-identities.mjs` modes `account` and `commits`.
  - Tests that exercise the area: `tests/check-identities.test.ts`; the CI run on the initiative PR is the end-to-end evidence.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json:76`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json:77`), job check.
  - Build: `tsc` and `pnpm typecheck` (`package.json:74-75`), job checks.
  - Dead code: fallow `dead-code` (`package.json:80`), not a job check.
  - Duplicated logic: fallow `dupes` (`package.json:81`), not a job check; reuse `src/control-text.ts`.

## Acceptance
- On a pull request the identities job checks the opener login and the commits with the base revision's checker and allowlist; a PR that edits the checker or allowlist cannot allow itself; push runs are unchanged; `pull-request-authors.yml` is gone; no `${{ }}` expression of PR-controlled text appears inside a `run` script.

## Checks
- Checks and expected evidence: report each with the full candidate SHA, one per bullet:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test`
  - `node /home/iseoane/Work/isSWF/tools/isswf-verify.mjs --project /home/iseoane/Work/isSWF_worktrees/agent-depot-i0046-j001 --tier job` (foreground, long timeout)

## Dependencies, risks, pending decisions
None. Independent of the other I0046 job.

## Methodology
- Methodology considered:
  - isswf-tdd: not selected: not needed for this job.
  - isswf-security: selected: the workflow is a trust boundary: base-revision checker and allowlist, PR text only through env. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-security/SKILL.md
  - design principles: not selected: not needed for this job.
  - isswf-handoff: selected: for the coordinator's review handoff, not for the worker. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-handoff/SKILL.md
  - planner: not selected: small job defined by the retrospective.
  - isswf-writing: not selected: not needed for this job.
  - isswf-interview: not selected: not needed for this job.
  - researcher: not selected: not needed for this job.
  - execution principles: not selected: not needed for this job.
  - verification principles: not selected: not needed for this job.
  - isswf-debug: not selected: not needed for this job.
  - bug diagnosis: not selected: not needed for this job.
  - isswf-e2e: not selected: not needed for this job.
  - isswf-performance: not selected: not needed for this job.
  - isswf-observability: not selected: not needed for this job.

## Implementation units
1. Move the PR author check into the identities job on `feat/i0046-j001`. Closes when review passes.
