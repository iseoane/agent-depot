# I0036 J005 brief r1 — startup fetch contention, revisit reloads and J004 follow-ups

Trusted factory root: C:/Users/iseoane/.claude/plugins/cache/isswf/isswf/1.11.2 (role `.agents/roles/worker.md`; skills `isswf-performance`, `isswf-tdd`, reference `tdd.md` — read it). Project C:/0-BackupVF/WorkSpace/agent-depot; read AGENTS.md, CONTEXT.md, docs/adr/ (ADR 0004, 0006) and `.isswf/initiatives/I0018/plan.md` J005 (retention design) and `.isswf/initiatives/I0031` (background Source refresh at startup).

## Workspace
Shared checkout, dedicated branch `perf/i0036-startup` (created by the coordinator from main 346ec10). Commit only there, conventional commits, no AI attribution. No push, PR, merge or release. Remove any temporary worktree, copy or process you create before reporting.

## Evidence (I0036 plan.md)
- J001: the startup background refresh (src/tui/app.tsx:90 -> `refreshSession.refreshInBackground`, src/source-refresh-session.ts) runs 9 Git fetches that finish 14-20 s after launch; cold Catalog was 12.5-21 s with them vs ~9.3 s without (one sample).
- J001: Catalog and Installations rerun their full load on every revisit; retention only paints stale data meanwhile.
- J003 review F3: the snapshot cache keeps 8 entries per runner (src/source-snapshot.ts:53-63); more than 8 Git Sources evict each other on a full scan.
- J004 review follow-ups (jobs/J004/V001.md): S1 Catalog App exception lives in catalog-view.tsx:128-139 instead of reload-scope.ts, and the Installations Unmanaged section is not reloaded after an App action; S2 a Package/Skill preview refreshes its Source but the Catalog keeps pre-refresh discovery (reload-scope.ts:3-7 comment inaccurate); S3 tests/tui-retention.test.tsx lost the "failed reload after an action leaves nothing stale" case; I1 updates.ts:317 resets checkedAt after a partial reload while kept rows are older.

## Do
1. Measure first (current main, J001 PTY method, N=3): cold first paint of Catalog, Installations and Updates with the startup refresh as today. Then decide, with evidence, how startup fetches stop delaying first paint without delaying freshness guarantees (ADR 0004: previews still refresh). Candidates: bound fetch concurrency, defer the background refresh until the first view has painted, or lower its priority. Pick the smallest change that the measurement supports.
2. Revisit: when no Source refresh, action or other invalidation happened since the last load, revisiting Catalog or Installations shows retained data without rerunning the full load. A Source refresh finishing (background or user) invalidates as today; retained data never drives previews or confirmations. If >8 Git Sources defeat the snapshot cache in the remaining reload paths, size the cache from the Source count with a bounded maximum.
3. J004 follow-ups S1, S2 (when a preview refreshes a Source to a new commit, the Catalog rediscovers that Source after the action; otherwise keep the no-rediscovery path), S3, I1.
4. RED test first (test-only commit), then GREEN, per behavior. Tests inject their own state paths.
5. Checks: `pnpm typecheck`, `pnpm lint`, `pnpm test` (report skips/failures honestly; tui-package-journey has two known load-sensitive journeys). Make any timing-based test deterministic (J004 had a Linux-only race).
6. Measure after with the same method, N=3; raw data in .scratch/i0036-j005-*.

## Out of scope
New UI copy beyond existing stale/refreshing indicators; changes to Source refresh semantics in previews.

## Report (English, under 300 words)
Commits (RED/GREEN SHAs), files changed, chosen startup strategy with its evidence, check results, before/after table, residual risks.
