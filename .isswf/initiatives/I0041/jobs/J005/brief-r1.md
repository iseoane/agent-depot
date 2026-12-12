# I0041 J005 brief r1 — CLI overwrite for ambiguous Host locations; honest overwrite preview

Trusted factory root: /home/iseoane/.claude/plugins/cache/isswf/isswf/1.12.1. Project /home/iseoane/Work/agent-depot. Read AGENTS.md, CONTEXT.md, docs/adr/0006-shared-core-module-per-write-flow.md, docs/adr/0010-skill-install-conflicts.md and .isswf/initiatives/I0041/jobs/J001/research-r1.md. Role: worker (Pi route) in the worktree and branch given in the task. Reviewer: isswf:isswf-reviewer (opus/medium), up to 3 rounds with up to 2 correction cycles.

## Context
`assertOverwriteCollision` (src/project-installation.ts:1039-1074) refuses `--overwrite --yes` with `ambiguous-target` when more than one Host location conflicts or another location is present (research G1 cases A, B, C). The preview (`outputInstallPreview`, src/skill-install.ts:250-290) still says "target will be replaced" for those cases and for unsafe targets (symlink, not-directory, unsafe-file), which `rejectInstallationCollision` (skill-install.ts:336-349) or the transaction then refuse (V002 F6 of J004). Operator decision 2026-12-12: ambiguous Host locations get the same overwrite model as a single conflict, with every replaced path previewed and backed up; unsafe collisions stay refused.

## Target behavior (single install, CLI, project and user-global roots)
With `--overwrite --yes`, after a successful overwrite:
- `<root>/.agents/skills/<name>` holds the selected Source Skill.
- If the Claude location existed (real directory, identical or different, or a symlink), `<root>/.claude/skills/<name>` becomes the managed directory link to the canonical path, as a normal install would create it.
- Every replaced real directory (canonical or Claude) is moved to its own retained `.agent-depot-backup-*` beside it, exactly as the existing single overwrite does. A Claude symlink is replaced without a backup (no data moves); the preview names its old target.
- A Claude symlink that already points to the canonical path is kept.
Still refused, with no path changed: unsafe trees (a symlink or special file inside an existing Skill), a path that is not a directory, and anything outside the two inspected locations.

## Do
1. Core (src/project-installation.ts): replace the single-target eligibility in `assertOverwriteCollision` with one function that returns the overwrite plan for an inspection: the ordered list of path actions (replace with backup, replace link, keep link) or a refusal with its reason. The transaction executes exactly that plan with the existing backup, rollback and race-recheck primitives (path-safety.ts, atomic writes); a failure rolls back every completed step.
2. Preview (src/skill-install.ts `outputInstallPreview` and the no-`--yes` branch): use the same plan function. List each path with its action and backup, or state the refusal and its reason. The preview never announces a replacement that execution refuses (ambiguous or unsafe).
3. `rejectInstallationCollision` and the CLI keep their current gating (`--overwrite` without `--yes` changes nothing).
4. ADR 0010: move the ambiguous-layout overwrite from "Scope decided for the following jobs" into the current rules, and replace the "Today, with `--overwrite --yes`, the preview of an ambiguous layout ..." sentence and its Consequences bullet with the new behavior (unsafe targets: preview states the refusal). README/README.es "Preview, confirmation and conflicts": same update. CHANGELOG `## [Unreleased]`.
5. Tests (tests/project-installation.test.ts, tests/cli.test.ts): research cases A, B and C, plus a Claude symlink pointing elsewhere: preview lists each path and backup; nothing changes without `--yes`; `--overwrite --yes` produces the target state above with one backup per replaced real directory; an injected failure in the second replacement rolls back the first; unsafe targets: preview states the refusal and nothing changes. Keep the existing single-conflict tests green.

## Acceptance
1. Cases A, B, C and a foreign Claude symlink are replaced as above, with backups and a matching preview; nothing changes without `--yes`.
2. Unsafe targets keep refusing, and their preview says so.
3. A failure mid-overwrite leaves the original paths in place (rollback test).
4. ADR 0010, README, README.es and CHANGELOG match the behavior.
5. pnpm typecheck, lint, test pass; fallow boundaries respected (no new module unless registered in .fallowrc.json).

## Methodology considered
isswf-tdd: selected (behavioral tests first per case; commit RED before GREEN). design principles: selected (one plan function as the single source for preview and execution). execution principles: selected (multi-step filesystem replacement with rollback; read /home/iseoane/.claude/plugins/cache/isswf/isswf/1.12.1/.agents/roles/references/execution-principles.md). verification principles: selected (rollback and race evidence). isswf-writing: selected (ADR and README). isswf-security: declined (no new trust boundary; path-safety primitives reused). isswf-e2e: declined (CLI behavior covered by integration tests).

## Checks
`isswf-verify --tier job` (typecheck, lint, test, script-tests, skills). Commit on the assigned branch only; do not push; no pnpm install (node_modules is a symlink).

## Size
M (one flow, two Host locations, transactional; fits one review pass). Coordinator decision 2026-12-12.
