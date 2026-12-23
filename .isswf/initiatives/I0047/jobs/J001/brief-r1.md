# I0047 J001 brief r1 — Refresh several Sources at once

Trusted factory root: /home/iseoane/Work/isSWF. Project: /home/iseoane/Work/agent-depot. Examined base: d9fb14d37012a1e058722c983e240196a42d01b1 (`main`).

- Target codebase base (full Git SHA): d9fb14d37012a1e058722c983e240196a42d01b1

Read `AGENTS.md` first.

- Owner: coordinador. Role: `isswf-worker` (Claude, sonnet medium), in worktree `/home/iseoane/Work/isSWF_worktrees/agent-depot-i0047-j001` on branch `feat/i0047-j001`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Operation ownership: worker writes and commits on the job branch; the coordinator reviews, integrates into `initiative/I0047` and opens the initiative PR.
- Size: M
- Budget: one worker run, up to 3 review rounds with 2 correction cycles.
- Indicative time: unknown (no timing recorded for this size in this project). A guide, not a limit.
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session; a headless child may lack them, report which you used). Codegraph indexes the primary checkout; read changed files directly.
- Parallel work: J002 runs at the same time and changes the read side of `src/git-source.ts` (class `GitSourceSnapshotAccess`). Here touch only the refresh side of that file, with small edits.

## Outcome and reason
Refreshing N Sources from the TUI takes the sum of N network round trips (about 0.7-1 s each even with nothing new). The operator approved refreshing several at once.
See the plan `.isswf/initiatives/I0047/plan.md`; its `## Decisions` holds the operator's words and the measurements.

## Scope
In:
- One shared helper that refreshes a list of Git Sources with at most 4 at a time, used by `refreshEach` (`src/tui/sources-view.tsx:66`) and `refreshSources` (`src/tui/updates.ts:192`). It lives in a core module, not in a view.
- Two passes. Pass 1 is concurrent and cannot prompt in the terminal. Pass 2 retries each Source that failed in pass 1 once, one at a time, exactly as a foreground refresh runs today. Report only the final outcome of each Source.
- A new refresh option meaning "do not prompt", separate from `background`. `background` also carries a 60 s timeout (`BACKGROUND_REFRESH_OPTIONS`, `src/git-source.ts:196`), which would kill a large first clone, so do not reuse it. The option sets `GIT_TERMINAL_PROMPT=0` and no timeout.
- The option passes through `SourceRefreshSession.refresh` and `withRefreshSession` (`src/source-refresh-session.ts`). A call that may prompt must not be satisfied by joining a pending call that cannot prompt and then fails: it runs its own refresh after it.
- Items that share a Source id (same URL, different ref) share one cache directory and lock (30 s lock timeout): run them one after another inside their group.
- CHANGELOG `[Unreleased]` entry and, if the README describes serial refreshing, both READMEs.

Out: the CLI (`resolveManifestSelections`, `source refresh`), background refresh at startup and its concurrency of 2, what a refresh downloads (J003), any prompt that SSH itself opens on the terminal (SSH ignores `GIT_TERMINAL_PROMPT`; do not override the user's SSH command; state this limit in the attempt record).

## Inputs to read
- `src/source-refresh-session.ts` (whole file), `src/git-source.ts:18-33`, `:119-133`, `:190-253`.
- `src/tui/sources-view.tsx:60-78`, `:325-345`; `src/tui/updates.ts:178-225`, `:233-262`.
- `tests/source-refresh-session.test.ts`, `tests/tui-sources-multiselect.test.tsx`, `tests/tui-source-refresh.test.tsx`, `tests/tui-updates-view.test.tsx`.

## Impact map
- Impact map:
  - Consumers: `src/tui/sources-view.tsx:335` (`refreshEach`), `src/tui/updates.ts:253` (`refreshSources`), `src/tui/render.tsx:10` (creates the session), `src/tui/app.tsx` (wraps the operations).
  - Existing guards: the per-Source lock in `src/git-source.ts:238`; the session shares and serializes refreshes per Source id (`src/source-refresh-session.ts`, `userRuns`, `inFlight`).
  - Reusable helpers: `sourceIdForUrl` (`src/git-source.ts:1013`), `errorText` in each view, the session's `snapshot()` for `reusedAt`.
  - Tests that exercise the area: the four files listed above.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json`, `lint`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json`, `test`), job check.
  - Build: `tsc` and `pnpm typecheck` (`package.json`), job checks.
  - Dead code: fallow `dead-code` (`package.json`, `audit:dead-code`), not a job check; every new `src/` module goes in a `.fallowrc.json` zone.
  - Duplicated logic: fallow `dupes` (`package.json`, `audit:dupes`), not a job check; reuse the helpers in the impact map.

## Acceptance
- With refreshes held open, five Sources reach exactly 4 at once and never more, in the Sources view and in the Updates check.
- Result lines and the Updates report keep the listed order; a failing Source does not stop the others; `reusedAt` keeps its meaning.
- A Source that fails without prompts and succeeds in the foreground retry is reported as refreshed. One that fails twice is reported once, with the reason of the retry.
- No two retries overlap, and no retry starts while pass 1 still runs.
- Two selections with one URL and different refs never overlap.
- Existing session guarantees stay: one-hour reuse unless forced, forced runs share only forced runs, `settled` and `stop` unchanged.

## Checks
- Checks and expected evidence: report each with the full candidate SHA, one per bullet:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test:single tests/source-refresh-session.test.ts`
  - `pnpm test:single tests/tui-sources-multiselect.test.tsx`
  - `pnpm test:single tests/tui-source-refresh.test.tsx`
  - `pnpm test:single tests/tui-updates-view.test.tsx`
  - `pnpm test:single tests/git-source-lock.test.ts`
  - `node /home/iseoane/Work/isSWF/tools/isswf-verify.mjs --project /home/iseoane/Work/isSWF_worktrees/agent-depot-i0047-j001 --tier job` (foreground, 10 minute timeout, once on the final commit)

## Dependencies, risks, pending decisions
Independent of J002. Risk: credentials for several repositories requested at once; the two passes remove it for Git's own prompts. Offline, every Source is tried twice; this fails fast and is accepted. No pending decision.

## Methodology
- Methodology considered:
  - isswf-writing: not selected: one CHANGELOG entry and at most one README sentence.
  - isswf-interview: not selected: the operator settled scope and behavior (Decisions 2026-12-23).
  - researcher: not selected: the coordinator read the code and measured Git behavior; results are in the plan.
  - planner: not selected: the coordinator planned the initiative from its own code reading.
  - design principles: selected: a new refresh option crosses three modules. Path: /home/iseoane/Work/isSWF/.agents/roles/references/design-principles.md
  - execution principles: selected: concurrency, retries and repeated operations. Path: /home/iseoane/Work/isSWF/.agents/roles/references/execution-principles.md
  - verification principles: not selected: the focused tests and the job tier give the evidence.
  - isswf-debug: not selected: no defect.
  - bug diagnosis: not selected: no defect.
  - isswf-tdd: selected: new behavior with cheap test seams; RED commit before GREEN. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-tdd/SKILL.md
  - isswf-e2e: not selected: no new journey; the E2E suite runs in CI on the initiative PR.
  - isswf-security: not selected: no new trust boundary; credentials stay with Git.
  - isswf-performance: not selected: acceptance is the observed concurrency, not a time budget; the coordinator measures the real refresh at the close.
  - isswf-observability: not selected: no instrumentation.
  - isswf-handoff: selected for the coordinator's review handoff, not for the worker. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-handoff/SKILL.md

## Implementation units
1. Concurrent refresh with foreground retry in both TUI flows on `feat/i0047-j001`. Closes when review passes.
