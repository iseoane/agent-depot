# I0047 J007 brief r1 — Light copies on Windows

Trusted factory root: /home/iseoane/Work/isSWF. Project: /home/iseoane/Work/agent-depot. Examined base: 01c9dde69db9b03aa918935f3cdc67ceced9b075 (`initiative/I0047`).

- Target codebase base (full Git SHA): 01c9dde69db9b03aa918935f3cdc67ceced9b075

- Owner: coordinador. Role: coordinator inline, in worktree `/home/iseoane/Work/isSWF_worktrees/agent-depot-i0047-j007` on branch `feat/i0047-j007`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Size: S
- Budget: up to 3 review rounds with 2 correction cycles.
- Indicative time: unknown (no timing recorded for this size in this project).
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes, but its index holds `main`, not the initiative branch (coordinator session only).

## Outcome and reason
The CI run 51460108113 of the initiative branch failed 21 tests on Windows and nothing else. Two causes:
1. Product: `selectionRef` (`src/git-source.ts:425`) names a ref with 64 hexadecimal digits. In the temporary directory of a new copy, `refs/agent-depot-incoming/<64>.lock` adds 95 characters to the path, and Git for Windows refuses a path over 260 ("Filename too long"). A user with a long profile path would hit it too.
2. Tests: `serveDumbHttp` (`tests/light-copy.test.ts`) removes the `/repo.git` prefix after `path.normalize`, which writes `\` on Windows, so the server answers 404 and three tests fail.

## Scope
In: the length of the digest in `selectionRef`; the path handling of `serveDumbHttp`; a test for the name length; the `ci-only` block in `.isswf/initiatives/I0047/ci-misses.md`.
Out: `core.longpaths`, other path lengths (a copy's pack files have the same length as in version 0.7.0), reading light copies made by an unpublished build (no release holds this format; a refresh writes the new refs), CHANGELOG (the light copy itself is unreleased).

## Design
- 32 hexadecimal digits (128 bits) keep names distinct and make every selection ref, with its `.lock`, shorter than `objects/pack/pack-<40 digits>.promisor`.
- The test server removes the prefix from the URL path, which always uses `/`, and lets `path.join` build the file path.

## Inputs to read
- `src/git-source.ts:240-256` and `:420-460`, and the uses of `selectionRef`.
- `tests/light-copy.test.ts`, `serveDumbHttp` and `FetchCounter`.
- `.github/workflows/ci.yml`, job `windows`.

## Impact map
- Impact map:
  - Consumers of `selectionRef`: `src/git-source.ts:448,617,649,677,875,902`, all in one module; nothing outside it names these refs.
  - Existing guards: the marker and configuration checks of a light copy; no release has written one.
  - Reusable helpers: `FetchCounter` in `tests/light-copy.test.ts` keeps the arguments of every fetch.
  - Tests that exercise the area: `tests/light-copy.test.ts`, `tests/git-source.test.ts`, `tests/e2e-lifecycle.test.ts`, `tests/e2e-packages.test.ts`, `tests/tui-package-journey.test.tsx`, `tests/package-owned-skills.test.ts`.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json`, `lint`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json`, `test`), job check.
  - Build: `tsc` and `pnpm typecheck` (`package.json`), job checks.
  - Dead code: fallow `dead-code` (`package.json`, `audit:dead-code`), not a job check; every new `src/` module goes in a `.fallowrc.json` zone.
  - Duplicated logic: fallow `dupes` (`package.json`, `audit:dupes`), not a job check; reuse the helpers in the impact map.
  - Windows: the `windows` job of `.github/workflows/ci.yml` runs typecheck, lint and test; the local job tier covers Linux only.

## Acceptance
- A test fails when a ref that a refresh or a history download creates for a selection, with `.lock`, is longer than `objects/pack/pack-<40 digits>.promisor`.
- The Windows CI job passes on the job branch and, after the integration, on the initiative branch.
- Behavior on Linux does not change.

## Checks
- Checks and expected evidence:
  - `pnpm test:single tests/light-copy.test.ts`
  - `pnpm test:single tests/git-source.test.ts`
  - `node /home/iseoane/Work/isSWF/tools/isswf-verify.mjs --project /home/iseoane/Work/isSWF_worktrees/agent-depot-i0047-j007 --tier job`
  - `gh workflow run ci.yml --ref feat/i0047-j007`, every job green at the reviewed code

## Dependencies, risks, pending decisions
None pending. The CI run is the only Windows evidence: the coordinator has no Windows host.

## Methodology
- Methodology considered:
  - isswf-writing: not selected: no documentation.
  - isswf-interview: not selected: the operator settled scope and behavior (Decisions 2026-12-23).
  - researcher: not selected: the CI log names both causes.
  - planner: not selected: two small corrections.
  - design principles: not selected: no contract or boundary changes.
  - execution principles: not selected: no change in locks, retries or migration.
  - verification principles: selected: a defect only another platform shows. Path: /home/iseoane/Work/isSWF/.agents/roles/references/verification-principles.md
  - isswf-debug: not selected: the CI log gives the cause of every failure.
  - bug diagnosis: not selected: the CI log gives the cause of every failure.
  - isswf-tdd: selected: cheap regression seam for the name length; RED commit before GREEN. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-tdd/SKILL.md
  - isswf-e2e: not selected: no new journey.
  - isswf-security: not selected: 128 bits of a digest still separate selections; no other input changes.
  - isswf-performance: not selected: no performance change.
  - isswf-observability: not selected: no instrumentation.
  - isswf-handoff: selected for the coordinator's review handoff. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-handoff/SKILL.md

## Implementation units
1. Both corrections with their test. Closes when review and the Windows CI job pass.
