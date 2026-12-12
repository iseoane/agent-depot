# I0041 J004 brief r1 — Record the Skill conflict rule and fix stale wording

Trusted factory root: /home/iseoane/.claude/plugins/cache/isswf/isswf/1.12.1. Project /home/iseoane/Work/agent-depot. Read AGENTS.md, CONTEXT.md and .isswf/initiatives/I0041/jobs/J001/research-r1.md. Role: worker (Pi route, nan/deepseek-v4-flash high) in the worktree and branch given in the task. Reviewer: isswf:isswf-reviewer (opus/medium), up to 3 rounds with up to 2 correction cycles.

## Context
Operator decisions 2026-12-12 (plan Decisions): keep the fail-closed rule (`--overwrite --yes` replaces with a retained backup); the TUI will warn and offer "skip" or "overwrite"; ambiguous Host locations and `install --manifest` will get the same overwrite model with every replaced path previewed and backed up (later jobs J005-J007); detection stays limited to `.agents/skills` and `.claude/skills`; empty directories are not compared; unsafe collisions (symlinks or special files inside an existing Skill) stay refused; "install under another name" is out of scope.

## Do
1. New ADR `docs/adr/0010-skill-install-conflicts.md`, following the format of the existing ADRs: the comparison (exact relative path set plus file bytes; mode bits and empty directories ignored), the locations inspected, the resolution rules above (current and decided-for-J005-J007), and what stays refused.
2. docs/research/host-resource-compatibility.md:33: replace "the exact comparison and conflict-resolution details remain open" with a short pointer to the ADR.
3. src/project-installation.ts:1440, 1539, 1818: replace "explicit confirmation would be required to overwrite it, but this safe install flow has no overwrite operation" with accurate text naming the real route (`--overwrite --yes` replaces the Skill and keeps a backup), keeping "No path was changed.". Update tests/project-installation.test.ts:472 (and any other assertion on that text) and the title of tests/cli.test.ts:1138 ("the future flag" -> "--overwrite").
4. README.md and README.es.md, in the existing "Preview, confirmation and conflicts" section: state that only `.agents/skills/<name>` and `.claude/skills/<name>` are inspected for an existing Skill. CHANGELOG `## [Unreleased]` entry for the corrected messages.

## Acceptance
1. ADR present and consistent with the plan Decisions.
2. `grep -r "no overwrite operation" src tests` returns nothing; changed messages covered by tests.
3. README/README.es state the inspected locations.
4. pnpm typecheck, lint, test pass.

## Methodology considered
isswf-writing: selected (ADR, research doc and README lines). isswf-tdd: declined (message text only; existing assertions are updated with the text). design principles: not applicable (no contract change). Others: trigger does not apply.

## Checks
`isswf-verify --tier job` (typecheck, lint, test, script-tests, skills). Commit on the assigned branch only; do not push; no pnpm install (node_modules is a symlink).
