# I0041 J003 brief r1 — Package update when the installed commit is gone from the Source

Trusted factory root: /home/iseoane/.claude/plugins/cache/isswf/isswf/1.12.1. Project /home/iseoane/Work/agent-depot. Read AGENTS.md and CONTEXT.md. Role: worker (isswf:isswf-worker, sonnet/medium) in its own worktree and branch given in the dispatch prompt. Reviewer: isswf:isswf-reviewer (opus/medium), up to 3 rounds with up to 2 correction cycles.

## Context
`classifyUpdate` (src/package-host-plans.ts:217) returns "unknown" when the installed bundle has a commit that is not an ancestor of the Source commit (history rewritten). Observed with isSWF in Pi: installed `d51e46f` (1.12.0), available 1.12.1.

## Do
1. In `classifyUpdate`, when the installed commit is known, differs from the Source commit and is not a proven ancestor, fall back to the manifest versions when both are comparable (installed version and the available manifest version, through the existing `compareAppVersions`/`sameAppVersion`): newer available -> "update available"; equal -> "current"; otherwise or without versions -> "unknown". Keep Claude's explicit-version rule and the ancestry rule unchanged. Find what evidence carries the available manifest version for this case (callers of classifyUpdate) and pass it if it is not already available.
2. Tests in the existing package update tests: unknown commit + newer manifest version -> update available; unknown commit + same version -> current; unknown commit without versions -> unknown; ancestor case unchanged.
3. CHANGELOG `## [Unreleased]` entry.

## Acceptance
1. With an installed commit unknown to the Source and comparable manifest versions, the state is "update available" or "current" by version; without versions it stays "unknown".
2. pnpm typecheck, lint, test pass; `tests/package-boundaries.test.ts` still passes.

## Methodology considered
isswf-tdd: selected (pure function seam; commit RED before GREEN). design principles: considered (classifyUpdate contract; no new data shape expected). Others: trigger does not apply.

## Checks
`isswf-verify --tier job` (typecheck, lint, test, script-tests, skills). Commit on the assigned branch only; do not push.
