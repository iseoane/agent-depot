# I0045 J002 brief r1 — Escape every agent and mcp CLI line built from Source text

Trusted factory root: /home/iseoane/Work/isSWF. Project: /home/iseoane/Work/agent-depot. Examined base: 220a728e5bd1eca52ea37930122b4b5d246485ab (`main`).

- Target codebase base (full Git SHA): 220a728e5bd1eca52ea37930122b4b5d246485ab

Read `AGENTS.md` first.

- Owner: coordinador. Role: `isswf-worker` (Claude, sonnet medium), in worktree `/home/iseoane/Work/isSWF_worktrees/agent-depot-i0045-j002` on branch `feat/i0045-j002`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Operation ownership: worker writes and commits on the job branch; the coordinator reviews, integrates into `initiative/I0045` and opens the initiative PR.
- Size: S
- Budget: one worker run, up to 3 review rounds with 2 correction cycles.
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session; a headless child may lack them, report which you used).
- Parallel work: the other I0045 jobs run at the same time; keep shared-file edits small.

## Outcome and reason
Proposals Q4/Q6 of `.isswf/retrospectives/I0038.md`, approved by the operator on 2026-12-20. See the plan `.isswf/initiatives/I0045/plan.md`.

## Scope
In: route every `agent` and `mcp` CLI output line that contains Source-provided text through `escapeControlText` (`src/control-text.ts:24`) or `commandLine`; escape the keys echoed in rejection reasons at `src/mcp-discovery.ts:162` and `:172`; add hostile-text tests for `agent discover`, `agent list`, `mcp discover` and install refusals. Out: TUI (already escaped), Skill and Package commands.

## Inputs to read
- `src/control-text.ts`, `src/agent-cli.ts`, `src/mcp-cli.ts`, `src/mcp-discovery.ts:150-175`, `src/mcp-flow.ts` (planInstall refusal), `src/preview-model.ts:41-77`.
- `tests/agent-cli.test.ts`, `tests/mcp-cli.test.ts`.

## Impact map
- Impact map:
  - Consumers: `src/cli.ts` `agent` and `mcp` entries.
  - Existing guards: `escapeControlText` and `UNSAFE_TEXT` refusal in `src/mcp-discovery.ts`.
  - Reusable helpers: `escapeControlText`, `commandLine`, `quoteText`.
  - Tests that exercise the area: `tests/agent-cli.test.ts`, `tests/mcp-cli.test.ts`, `tests/mcp-flow.test.ts`.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json:76`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json:77`), job check.
  - Build: `tsc` and `pnpm typecheck` (`package.json:74-75`), job checks.
  - Dead code: fallow `dead-code` (`package.json:80`), not a job check.
  - Duplicated logic: fallow `dupes` (`package.json:81`), not a job check; reuse `src/control-text.ts`.

## Acceptance
- A hostile env or headers key and a hostile unknown key (C1 U+009B, U+202E, U+2028) never reach `mcp discover` or the install refusal raw; hostile agent names, descriptions and paths never reach `agent discover`/`agent list` raw; tests build hostile strings with `String.fromCodePoint` (no literal).

## Checks
- Checks and expected evidence: report each with the full candidate SHA, one per bullet:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test:single tests/agent-cli.test.ts`
  - `pnpm test:single tests/mcp-cli.test.ts`
  - `pnpm test:single tests/mcp-flow.test.ts`
  - `node /home/iseoane/Work/isSWF/tools/isswf-verify.mjs --project /home/iseoane/Work/isSWF_worktrees/agent-depot-i0045-j002 --tier job` (foreground, long timeout)

## Dependencies, risks, pending decisions
None. Independent of the other I0045 jobs.

## Methodology
- Methodology considered:
  - isswf-tdd: selected: RED test before the fix. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-tdd/SKILL.md
  - isswf-security: selected: untrusted Source text reaches the terminal. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-security/SKILL.md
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
1. Escape every agent and mcp CLI line built from Source text on `feat/i0045-j002`. Closes when review passes.
