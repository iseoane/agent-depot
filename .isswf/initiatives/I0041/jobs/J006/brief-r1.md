# I0041 J006 brief r1 — `install --manifest` accepts `--overwrite`

Trusted factory root: /home/iseoane/Work/isSWF. Project /home/iseoane/Work/agent-depot. Read AGENTS.md, CONTEXT.md and .isswf/initiatives/I0041/jobs/J001/research-r1.md (G2). Role: worker (Pi route) in the worktree and branch given in the task. Reviewer: isswf-reviewer (Pi route, openai-codex/gpt-6.2-sol medium), up to 3 rounds with up to 2 correction cycles.

## Context
J005 (merged) made `install --overwrite --yes` for a single Skill plan a transactional replacement across `.agents/skills` and `.claude/skills` through `planProjectSkillOverwrite` (src/project-installation.ts) and `rejectInstallationCollision(inspection, hosts, overwrite)` (src/skill-install.ts). `install --manifest` still rejects `--overwrite` at parse time (src/cli.ts `finalizeInstallOptions`, "--manifest cannot be combined with ... or --overwrite") and calls `rejectInstallationCollision(..., false)` for every selection (src/cli.ts manifest install, around "Inspect every physical destination"). Operator decision 2026-12-12: the manifest gets the same overwrite model as a single install.

## Do
1. CLI parsing: `--manifest` accepts `--overwrite` (it still refuses the other single-Skill flags).
2. Manifest install: pass the overwrite flag to the preview (`outputInstallPreview`) and to `rejectInstallationCollision`, and execute each selection with the same overwrite plan, backups and rollback as a single install. Without `--overwrite` a collision is refused as today. A failure in one selection keeps the existing manifest behavior for already installed selections (do not widen the transaction); document what the CLI reports.
3. The collision refusal message for a manifest selection names the real colliding path (research G2), not a generic target.
4. README/README.es (install --manifest usage and conflicts) and CHANGELOG `## [Unreleased]`.
5. Tests (tests/cli.test.ts, plus core tests where needed): a manifest with a colliding selection refuses without `--overwrite --yes` (exit 1, nothing changes) and with `--overwrite` but no `--yes`; with both it replaces with a backup like a single install; the refusal message names the path.

## Acceptance
1. Manifest with a collision: refused without `--overwrite --yes` (exit 1, nothing changes); replaced with backup with both; preview matches the single-install overwrite preview.
2. The refusal names the real path.
3. README, README.es and CHANGELOG match the behavior.
4. pnpm typecheck, lint, test pass; no new module unless registered in .fallowrc.json.

## Methodology considered
isswf-tdd: selected (CLI behavior tests first; commit RED before GREEN). design principles: selected (reuse the single-install plan; no second overwrite path). isswf-writing: selected (README, CHANGELOG). execution principles: declined (no new transaction; reuses J005's). isswf-security, isswf-e2e: trigger does not apply.

## Checks
`isswf-verify --tier job`. Commit on the assigned branch only; do not push; no pnpm install (node_modules is a symlink).

## Size
S.
