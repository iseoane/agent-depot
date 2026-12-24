# I0048 J005 brief r1 — Escape repository text in the Package output of the CLI

Trusted factory root: ~/.claude/plugins/cache/isswf/isswf/1.14.0. Project: ~/Work/agent-depot. Examined base: 88725fe71e4dbc3feb1dd3075831806350c80978 (`initiative/I0048` with J001 to J004).

- Target codebase base (full Git SHA): 88725fe71e4dbc3feb1dd3075831806350c80978

- Owner: coordinador. Role: coordinator inline, in worktree `~/Work/isSWF_worktrees/agent-depot-i0048-j005` on branch `feat/i0048-j005`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Size: S
- Budget: up to 3 review rounds with 2 correction cycles.
- Indicative time: unknown (no timing recorded for this size in this project).
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes, but its index holds `main`, not the initiative branch (coordinator session only).

## Outcome and reason
A plugin name with U+202E and U+009B reaches four lines of the install preview raw: the heading, `origin`, the Host command and `affects`. A repository can so change how the lines look that the user reads before approving. Each line has to remember to escape its text, and new lines miss it.

## Accepted decisions (plan, Decisions 2026-12-24)
- Operator: correct it in one more job before the pull request and release 0.8.1.

## Design settled by the coordinator
1. **One place.** `runPackageCommand` and `describeLifecyclePlan`, the two entries that receive a raw `print`, wrap it once with `escapeControlText`. The helpers below them print plain text and do not escape, because the function is not idempotent.
2. **Error messages.** An error that leaves `runPackageCommand` has its message escaped line by line. A usage error stays as it is: its text is ours.
3. **Refusal reason.** `unreadableReason` in `src/package-flow.ts` returns plain text; the CLI and the TUI row escape it where they show it.
4. **`update`.** The Package lines that `src/cli.ts` prints pass through the same function.
5. **Host output.** A result may hold several lines of Host output. They stay separate lines, each one escaped. A line break in a name does not make a new line.
6. **Progress.** `Progress.run` escapes its label, for every command.

## Scope
In: the design above, tests, CHANGELOG `[Unreleased]`.
Out: Skill, App and Source lines of other commands, the TUI apart from the refusal row, wording changes.

## Inputs to read
- `src/package-cli.ts`, `src/control-text.ts`, `src/progress.ts` (`run`).
- `src/cli.ts`, the update command and the final error handler.
- `src/package-flow.ts` (`unreadableReason`), `src/tui/installations-rows.tsx`.

## Impact map
- Impact map:
  - Consumers of what changes: `src/cli.ts` (`describeLifecyclePlan`, `describePackageResult`, `describePackageUpdateCheck`), `src/tui/installations-rows.tsx` (`approvalReason`), every caller of `Progress.run`.
  - Existing guards: `describeDescriptor` and the warnings already escape; the TUI escapes in `src/tui/safe-text.tsx`.
  - Reusable helpers: `escapeControlText`.
  - Tests that exercise the area: `tests/package-cli.test.ts`, `tests/package-flow.test.ts`, `tests/light-copy.test.ts`, `tests/tui-packages.test.tsx`, `tests/cli-progress.test.ts`, `tests/cli.test.ts`.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json`, `lint`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json`, `test`), job check.
  - Build: `tsc` and `pnpm typecheck` (`package.json`), job checks.
  - Dead code: fallow `dead-code` (`package.json`, `audit:dead-code`), not a job check; runs in CI.
  - Duplicated logic: fallow `dupes` (`package.json`, `audit:dupes`), not a job check; runs in CI.

## Acceptance
- With U+202E, U+009B, ESC and a line break in a plugin name, no raw character and no extra line appears in `discover`, `inspect`, `approve`, the previews and results of `install`, `update`, `uninstall` and `forget`, `list`, their error messages, the Package lines of `agent-depot update` and the progress label.
- Nothing is escaped twice: a character appears as one visible escape.
- Ordinary names print as at the base, and Host output of several lines keeps its lines.

Coverage: the new tests cover every criterion with injected operations; no E2E journey does, because the output is plain text. Review is semantic, combined with the job checks: the risk is a line that stays raw or is escaped twice. It stops at a pass with no open finding.

## Checks
- Checks and expected evidence:
  - `pnpm test:single tests/package-cli.test.ts`
  - `pnpm test:single tests/package-flow.test.ts`
  - `pnpm test:single tests/light-copy.test.ts`
  - `pnpm test:single tests/tui-packages.test.tsx`
  - `pnpm test:single tests/cli-progress.test.ts`
  - `pnpm test:single tests/cli.test.ts`
  - `node ~/.claude/plugins/cache/isswf/isswf/1.14.0/tools/isswf-verify.mjs --project ~/Work/isSWF_worktrees/agent-depot-i0048-j005 --tier job`

## Dependencies, risks, pending decisions
Depends on J004, integrated. No path handling changes, so no Windows run on the job branch; the initiative branch runs it. No pending decision.

## Methodology
- Methodology considered:
  - isswf-writing: not selected: one CHANGELOG entry.
  - isswf-interview: not selected: the operator accepted the proposal (Decisions 2026-12-24).
  - researcher: not selected: the retrospective and a reproduction name the cause.
  - planner: not selected: one small correction.
  - design principles: selected: the responsibility to escape moves to the output boundary. Path: ~/.claude/plugins/cache/isswf/isswf/1.14.0/.agents/roles/references/design-principles.md
  - execution principles: not selected: no parallel ownership, retry or migration.
  - verification principles: not selected: unit tests give the evidence.
  - isswf-debug: not selected: the cause is known.
  - bug diagnosis: not selected: the cause is known.
  - isswf-tdd: selected: cheap regression seam; RED commit before GREEN. Path: ~/.claude/plugins/cache/isswf/isswf/1.14.0/.agents/skills/isswf-tdd/SKILL.md
  - isswf-e2e: not selected: no new journey.
  - isswf-security: selected: repository text in the preview that authorizes Host commands. Path: ~/.claude/plugins/cache/isswf/isswf/1.14.0/.agents/skills/isswf-security/SKILL.md
  - isswf-performance: not selected: no performance change.
  - isswf-observability: not selected: no instrumentation.
  - isswf-handoff: selected for the coordinator's review handoff. Path: ~/.claude/plugins/cache/isswf/isswf/1.14.0/.agents/skills/isswf-handoff/SKILL.md

## Implementation units
1. The boundary and its callers, with their tests. Closes when review passes.
