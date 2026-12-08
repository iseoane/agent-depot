# I0039 J002 brief r1 — campo `then` en las recetas de Apps

Trusted factory root: /home/iseoane/.claude/plugins/cache/isswf/isswf/1.12.0. Project /home/iseoane/Work/agent-depot (work in the assigned worktree checkout and branch). Read AGENTS.md, CONTEXT.md, docs/adr/0007-delegate-app-lifecycle-to-user-recipes.md and .isswf/initiatives/I0039/jobs/J001/research-r1.md (§3, §4, §7 J002, §8). Owner: coordinador. Role: worker.

## Design (decided by the operator, 2026-12-08)
- `AppStep` gains optional `then: readonly { argv: [string, ...string[]] }[]` (minItems 1). Allowed in install, update, uninstall, setup.<host>, teardown.<host>.
- `then` requires `argv` in the main step; entries accept only `argv` (no `manual`, no nested `then`); every argv follows the existing user-method argv rules.
- Labels: `<step>.then[n]` (1-based), e.g. `install.then[1]`, `setup.pi.then[2]`.
- Execution: main argv, then each `then` in order, then `version`. First failure (exit != 0, signal, output too large, or missing/blocked executable) stops: no `version`, no tracking write, result `failed` whose reason names the sub-command and keeps the bounded output. If the main step falls back to manual, `then` does not run. `--manual-done` never runs `then`.
- `cwd` stays home; no per-project steps.
- Approval preview, lifecycle plan (CLI showPlan and TUI appPlanLines) and the Updates batch preview list every `then` command; `recheckPlan` compares the full list (count, order, argv, executable).
- Recipes without `then` behave exactly as today.

## Do
- TDD (isswf-tdd): first commit only the failing tests (RED), run them and keep the failing output; then the implementation (GREEN). Tests: tests/app-recipes.test.ts (accept + each rejection, parser/schema agreement), tests/app-lifecycle.test.ts (call order main→then→version with tracking; failure in then[1] with no version and no tracking; recheck rejects a changed then; manual-done runs no then), tests/app-cli.test.ts (preview lines, exit 1 on a failing then), tests/tui-apps.test.tsx and tests/tui-updates-apps.test.tsx (commands listed).
- Implement in src/app-recipes.ts, src/app-schema.ts, src/app-flow.ts, src/app-cli.ts, src/tui/app-actions.tsx, src/tui/updates.ts (reuse stepBlockLines and the package-flow sequence precedent).
- Do not change README, skills, ADR, CHANGELOG or version (J003).
- Run `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm test:skills` before the GREEN commit; all must pass.
- Commit messages in Conventional Commits; no attribution trailers of any kind.

## Methodology considered
isswf-tdd: selected (cheap behavioral seams with injected runner). design principles: selected (format contract). isswf-security: considered; no new trust boundary (same runner, same argv rules, all commands previewed and confirmed). isswf-e2e: declined; the e2e ci tier runs on code changes.

## Report
RED commit SHA and failing test names with output excerpt; GREEN commit SHA; check results; files changed; deviations.
