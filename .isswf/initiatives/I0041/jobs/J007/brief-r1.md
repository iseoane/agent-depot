# I0041 J007 brief r1 — TUI catalog: skip or overwrite a colliding Skill

Trusted factory root: /home/iseoane/Work/isSWF. Project /home/iseoane/Work/agent-depot. Read AGENTS.md, CONTEXT.md and .isswf/initiatives/I0041/jobs/J001/research-r1.md (G6 and the TUI lines). Role: worker (Pi route) in the worktree and branch given in the task. Reviewer: isswf-reviewer (Pi route, openai-codex/gpt-6.2-sol medium), up to 3 rounds with up to 2 correction cycles.

## Context
The TUI catalog install hard-codes `overwrite: false` (src/tui/catalog-installs.ts `prepareInstall`) and `y` proceeds without a collision check (src/tui/catalog-flow.ts), then fails at execution (src/skill-install.ts). J005 (merged) added the shared overwrite plan (`planProjectSkillOverwrite`, `rejectInstallationCollision(inspection, hosts, overwrite)`, overwrite preview with paths and backups). Operator decision 2026-12-12: on a collision the TUI warns before confirming and lets the user choose "do not install" or "overwrite" (renaming is out of scope); same core flow as the CLI. The TUI never parses CLI output; new behavior lives in the core flow, the view only collects the choice and renders the preview.

## Do
1. Before confirmation, the catalog install preview detects a collision through the core inspection and shows the warning with two choices: skip (do not install that Skill) and overwrite (show the overwrite preview: every replaced path, its backup and link action, from the same plan as the CLI). A collision the plan refuses (unsafe) is shown as refused, with only the skip choice.
2. `y` alone never installs a colliding Skill: the user must choose. Overwrite runs the core install with overwrite enabled; skip leaves the filesystem unchanged. In a batch, the choice applies per colliding item; non-colliding items install as today.
3. Keybindings and hints follow the existing view conventions (`hintsOf` in src/tui/app.tsx); no new screen or tab.
4. README/README.es TUI section and CHANGELOG `## [Unreleased]`.
5. Tests (tests/tui-catalog-batch.test.tsx and related): fix the weak test at tui-catalog-batch.test.tsx ~121 (it must press the real confirmation, and must not match the preview's own COLLISION text); with a collision, `y` does not install without a choice; skip changes nothing; overwrite replaces with a backup; an unsafe collision only offers skip.

## Acceptance
1. With a collision, `y` does not install without a choice; skip changes nothing; overwrite replaces with a backup and the preview lists paths and backups like the CLI.
2. Unsafe collisions are refused and only offer skip.
3. README, README.es and CHANGELOG match.
4. pnpm typecheck, lint, test pass; no new module unless registered in .fallowrc.json.

## Methodology considered
isswf-tdd: selected (TUI tests first; commit RED before GREEN). design principles: selected (core plan is the single source; view collects the choice only). isswf-writing: selected (README, CHANGELOG). isswf-e2e: declined (ink-testing-library tests cover the view; PTY e2e is CI-only). isswf-security: trigger does not apply.

## Checks
`isswf-verify --tier job`. Commit on the assigned branch only; do not push; no pnpm install (node_modules is a symlink).

## Size
S.
