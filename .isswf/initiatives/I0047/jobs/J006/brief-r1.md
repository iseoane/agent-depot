# I0047 J006 brief r1 — Compile cache at startup

Trusted factory root: /home/iseoane/Work/isSWF. Project: /home/iseoane/Work/agent-depot. Examined base: 8c6c48eda3a58b59b39f2c15dc7f5f2ac2dfc97c (`initiative/I0047`).

- Target codebase base (full Git SHA): 8c6c48eda3a58b59b39f2c15dc7f5f2ac2dfc97c

- Owner: coordinador. Role: coordinator inline, in worktree `/home/iseoane/Work/isSWF_worktrees/agent-depot-i0047-j006` on branch `feat/i0047-j006`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Size: XS
- Budget: up to 3 review rounds with 2 correction cycles.
- Indicative time: unknown (no timing recorded for this size in this project).
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session only).

## Outcome and reason
Node can keep compiled code between runs. Enabling it saves about 36 ms of 472 ms when loading the TUI (plan `## Decisions`).

## Scope
In: `enableCompileCache()` from `node:module` in the `isEntrypoint()` block of `src/cli.ts:1958`, before `runCli()`; a test; a CHANGELOG entry.
Out: a custom cache directory, caching the static imports of `cli.ts` itself (they are loaded before this line runs), README changes.

## Inputs to read
- `src/cli.ts:1947-1962` (entry point) and `src/cli.ts:316` (the TUI is a dynamic import, so it loads after the cache is enabled).
- `tests/version.test.ts`.

## Acceptance
- Running the compiled CLI enables the cache in Node's default directory (below the system temporary directory).
- With `NODE_DISABLE_COMPILE_CACHE=1` no cache directory is created.
- When the cache directory cannot be created, the command still prints its output and exits 0.
- Importing `runCli` does not enable the cache.

## Checks
- Checks and expected evidence:
  - `pnpm test:single tests/compile-cache.test.ts`
  - `pnpm test:single tests/version.test.ts`
  - `node /home/iseoane/Work/isSWF/tools/isswf-verify.mjs --project /home/iseoane/Work/isSWF_worktrees/agent-depot-i0047-j006 --tier job`

## Dependencies, risks, pending decisions
None pending. Node reports a cache failure in the returned status instead of throwing.

## Methodology
- Methodology considered:
  - isswf-writing: not selected: one CHANGELOG entry.
  - isswf-interview: not selected: the operator approved every performance improvement (Decisions 2026-12-23).
  - researcher: not selected: documented Node API, measured by the coordinator.
  - planner: not selected: one line of behavior.
  - design principles: not selected: no contract or boundary changes.
  - execution principles: not selected: no concurrency or migration.
  - verification principles: not selected: the focused test gives the evidence.
  - isswf-debug: not selected: no defect.
  - bug diagnosis: not selected: no defect.
  - isswf-tdd: selected: cheap behavioral seam; RED commit before GREEN. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-tdd/SKILL.md
  - isswf-e2e: not selected: no new journey.
  - isswf-security: not selected: Node's own default directory and format.
  - isswf-performance: not selected: the saving was already measured.
  - isswf-observability: not selected: no instrumentation.
  - isswf-handoff: selected for the coordinator's review handoff. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-handoff/SKILL.md

## Implementation units
1. Compile cache enabled at the entry point. Closes when review passes.
