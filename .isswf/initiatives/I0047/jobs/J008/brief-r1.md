# I0047 J008 brief r1 — Minimum Git version and one refresh per Source in a manifest install

Trusted factory root: ~/Work/isSWF. Project: ~/Work/agent-depot. Examined base: 3bd3cfae27ba6581106cee595bdad03f88474ec9 (`initiative/I0047`).

- Target codebase base (full Git SHA): 3bd3cfae27ba6581106cee595bdad03f88474ec9

- Owner: coordinador. Role: coordinator inline, in worktree `~/Work/isSWF_worktrees/agent-depot-i0047-j008` on branch `feat/i0047-j008`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Size: M
- Budget: up to 3 review rounds with 2 correction cycles.
- Indicative time: unknown (no timing recorded for this size in this project).
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes, but its index holds `main`, not the initiative branch (coordinator session only).

## Outcome and reason
1. A light copy needs `git fetch --stdin` and `--no-write-fetch-head`, both new in Git 2.29. With an older Git a user sees only Git's usage text. The error must say which version is installed and which one is needed (retrospective I0047, S2).
2. `resolveManifestSelections` (`src/cli.ts`) refreshes the Source of every Skill of the manifest, so ten Skills of one repository make ten refreshes, one after another (plan, `## Proposals`).

## Scope
In: the failure message of the two Git runners of `src/git-source.ts`; the refresh of a manifest install; one sentence in `README.md` and `README.es.md`; CHANGELOG.
Out: a check in `doctor` (it promises to run no commands), refusing Git versions that ignore `GIT_NO_LAZY_FETCH` (they work), the Git calls of `src/package-host-state.ts` (old options only), parallel refreshes in the CLI, single-Skill installs.

## Design
- Git ends with code 129 when it does not know an option. Only then the runners run `git --version`; when it is older than 2.29 the message starts with the installed and the needed version and keeps Git's own text after it. Any other failure keeps its exact message, which `localAncestry` reads.
- The manifest install keeps, for one run, the Source returned by the refresh of each pair of URL and ref, and uses it again for later Skills. The first Skill of a Source refreshes it at the same moment as before, so error order does not change.

## Inputs to read
- `src/git-source.ts:140-200` (runners), `:425-460` and `:595-655` (options used).
- `src/cli.ts`, `runManifestInstall` and `resolveManifestSelections`; `src/skill-install.ts`, `refreshResolvedSource`.
- `src/process-runner.ts`, `runProcess`.

## Impact map
- Impact map:
  - Consumers of the runners: every Git command of `GitSourceAccessAdapter` and `GitSourceSnapshotAccess`, in one module.
  - Consumers of `resolveManifestSelections`: `runManifestInstall` only.
  - Existing guards: `refreshResolvedSource` refuses a refresh that changes the Source identity; it still runs for each refresh.
  - Reusable helpers: `gitSourceSelection` (`src/git-source.ts`), `runProcess`.
  - Tests that exercise the area: `tests/git-source.test.ts`, `tests/light-copy.test.ts`, `tests/cli.test.ts`, `tests/cli-progress.test.ts`.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json`, `lint`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json`, `test`), job check.
  - Build: `tsc` and `pnpm typecheck` (`package.json`), job checks.
  - Dead code: fallow `dead-code` (`package.json`, `audit:dead-code`), not a job check; every new `src/` module goes in a `.fallowrc.json` zone.
  - Duplicated logic: fallow `dupes` (`package.json`, `audit:dupes`), not a job check; reuse the helpers in the impact map.
  - Windows: the `windows` job of `.github/workflows/ci.yml` runs typecheck, lint and test; the local job tier covers Linux only.

## Acceptance
- A refresh with a Git that refuses an option and reports a version older than 2.29 fails with a message that names that version and 2.29.
- The same refusal from Git 2.29 or later, and any other failure, keeps the current message; a failure with another exit code starts no `git --version`.
- `install --scope project --manifest --portable-v1 --yes` with several Skills of one Source and ref refreshes it once; two refs of one URL are refreshed once each; a failed refresh stops the install and writes nothing.
- Both READMEs state the requirement.

## Checks
- Checks and expected evidence:
  - `pnpm test:single tests/light-copy.test.ts`
  - `pnpm test:single tests/cli.test.ts`
  - `node ~/Work/isSWF/tools/isswf-verify.mjs --project ~/Work/isSWF_worktrees/agent-depot-i0047-j008 --tier job`
  - `gh workflow run ci.yml --ref feat/i0047-j008`, every job green at the reviewed code

## Dependencies, risks, pending decisions
None pending. No Git older than 2.29 is installed here, so the tests use a stand-in executable; the minimum itself comes from Git's versioned documentation.

## Methodology
- Methodology considered:
  - isswf-writing: not selected: one sentence in each README and two CHANGELOG lines.
  - isswf-interview: not selected: the operator settled scope and behavior (Decisions 2026-12-24).
  - researcher: not selected: Git's versioned documentation settles the minimum (Decisions 2026-12-24).
  - planner: not selected: two small changes in known functions.
  - design principles: not selected: no contract or boundary changes.
  - execution principles: not selected: no change in locks, retries or migration.
  - verification principles: not selected: unit tests with a stand-in Git cover the acceptance.
  - isswf-debug: not selected: no defect to diagnose.
  - bug diagnosis: not selected: no defect to diagnose.
  - isswf-tdd: selected: cheap seams for both changes; RED commit before GREEN. Path: ~/Work/isSWF/.agents/skills/isswf-tdd/SKILL.md
  - isswf-e2e: not selected: no new journey.
  - isswf-security: not selected: the version text comes from the local Git and only its digits are printed.
  - isswf-performance: not selected: the saving is a count of refreshes, which a test checks.
  - isswf-observability: not selected: no instrumentation.
  - isswf-handoff: selected for the coordinator's review handoff. Path: ~/Work/isSWF/.agents/skills/isswf-handoff/SKILL.md

## Implementation units
1. The version message, with its tests and README sentences.
2. One refresh per Source and ref in a manifest install, with its tests. Closes when review and CI pass.
