# I0041 J002 brief r1 — Skills with large files

Trusted factory root: /home/iseoane/.claude/plugins/cache/isswf/isswf/1.12.1. Project /home/iseoane/Work/agent-depot. Read AGENTS.md and CONTEXT.md. Role: worker (isswf:isswf-worker, sonnet/medium) in its own worktree and branch given in the dispatch prompt. Reviewer: isswf:isswf-reviewer (opus/medium), up to 3 rounds with up to 2 correction cycles.

## Context
A Skill file larger than 2 MB (`SKILL_TREE_LIMITS.maxFileBytes`, src/git-source.ts:70; same value in src/source-snapshot.ts:4) makes the Skill "cannot be checked". Observed: archify, `archify/modules/code-analysis/vendor/typescript.cjs`, 9.9 MB. The total limit is 32 MB.

## Decision (coordinator, 2026-12-12)
Raise the per-file limit to 16 MiB in both places, keeping the 32 MiB total and every other limit. When a file still exceeds it, the message names the file path, its size and the limit.

## Do
1. Change `maxFileBytes` to `16 * 1024 * 1024` in src/git-source.ts and src/source-snapshot.ts (share one constant if that fits the existing modules; do not add a new module unless needed, and register any new module in `.fallowrc.json` boundaries).
2. Make the oversized-file error clear (path, size, limit) wherever it reaches the user (CLI and TUI "cannot be checked" reason). Check that buffers sized from these limits (for example src/git-source.ts:362 `maxOutputBytes`) still hold.
3. Document the limits in README.md and README.es.md where Skill/Source limits are described (add a short note if none exists). CHANGELOG `## [Unreleased]` entry.
4. Tests: a Skill with a file between 2 MiB and 16 MiB is accepted; one above 16 MiB is refused with the clear message; total above 32 MiB still refused.

## Acceptance
1. A Skill like archify (9.9 MB file) can be checked and updated.
2. The limit is documented and covered by tests; the over-limit message names the file and the limit.
3. pnpm typecheck, lint, test pass.

## Methodology considered
isswf-tdd: selected (cheap seam in the existing git-source / snapshot tests; commit RED before GREEN). isswf-writing: selected for README lines. isswf-performance: declined (limit is a bound, not a measured slowness). Others: trigger does not apply.

## Checks
`isswf-verify --tier job` (typecheck, lint, test, script-tests, skills). Commit on the assigned branch only; do not push.
