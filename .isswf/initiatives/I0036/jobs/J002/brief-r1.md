# I0036 J002 brief r1 — fast Updates load

Trusted factory root: C:/Users/iseoane/.claude/plugins/cache/isswf/isswf/1.11.2 (role `.agents/roles/worker.md`; skills `isswf-performance`, `isswf-tdd`). Project C:/0-BackupVF/WorkSpace/agent-depot; read AGENTS.md, CONTEXT.md, docs/adr/ (ADR 0004, 0006).

## Workspace
Shared checkout, dedicated branch `perf/i0036-updates` (already created by the coordinator). Commit only there, conventional commits, no AI attribution. No push, PR, merge or release.

## Evidence (I0036 J001, plan.md)
Updates cold ~51 s on Windows, ~45 s of it in the Skill assessment: `readSkillTreeSnapshot` (src/git-source.ts:324-370) spawns one `git cat-file blob` per file serially (line 357), ~300 spawns. The batched path already exists for Source snapshots (src/git-source.ts:425-452, `cat-file --batch` + `decodeSnapshotBatch`). Updates phases run serially in src/tui/updates.ts (refreshSources, then Promise.all scopes of loadUpdates, then `checkAppUpdates`, then `packages.checkUpdates()`).

## Do
1. RED test first (test-only commit): with an injected runner, reading a Skill tree of N files makes one `cat-file --batch` call, not N. Then GREEN.
2. Change `readSkillTreeSnapshot` to list with ls-tree as today and read all blobs with one `cat-file --batch` call. Keep every safety rule: SKILL_TREE_LIMITS maxFiles/maxFileBytes/maxTotalBytes, mode and symlink handling, parse rules, same error messages for oversize/too many files, truncated or malformed batch output rejected, missing objects fail. Reuse/extend the existing batch decoder rather than writing a second one.
3. In src/tui/updates.ts run App checks and Package checks concurrently with the Skill scope loads (they do not depend on each other). Keep the source refresh before the Skill assessment if the assessment needs fresh Sources; App/Package checks may start immediately. Results, ordering, error isolation (one failing group must not hide the others) unchanged.
4. Tests for limits/failure semantics and for concurrency not changing results. Tests inject their own state paths (isolated-env alone is not enough).
5. Checks: `pnpm typecheck`, `pnpm lint`, `pnpm test` (report Windows-skipped counts honestly).
6. Measure Updates cold load before (main) and after (branch), N=3, reusing the J001 harness in .scratch (i0036-*); confirm Updates output equal. Raw data only in .scratch.

## Out of scope
Installations/package-owned filter (J003), post-action invalidation and startup fetches (J004), any UI copy change.

## Report (English, under 300 words)
Commits (RED/GREEN SHAs), files changed, check results, before/after table, residual risks.
