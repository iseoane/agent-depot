# I0036 J003 brief r1 — fast Installations and Catalog installed-state load

Trusted factory root: C:/Users/iseoane/.claude/plugins/cache/isswf/isswf/1.11.2 (role `.agents/roles/worker.md`; skills `isswf-performance`, `isswf-tdd`). Project C:/0-BackupVF/WorkSpace/agent-depot; read AGENTS.md, CONTEXT.md, docs/adr/ (ADR 0004, 0006).

## Workspace
Shared checkout, dedicated branch `perf/i0036-installations` (created by the coordinator from main after J002 merged). Commit only there, conventional commits, no AI attribution. No push, PR, merge or release.

## Evidence (I0036 plan.md J001)
Installations cold ~8 s, revisit ~7.7 s; 5.3-6.0 s of it is `loadPackageOwnedSkillFilter` (src/package-owned-skills.ts:107-135), also ~5 s in Catalog's installed load. It builds a fresh `createSourceOperations` and `createSourceContentAccess()` per call and reads every Source snapshot serially. The immutable snapshot cache `reuseSourceSnapshot(owner, key, …)` (src/source-snapshot.ts:55, used at src/git-source.ts:429) is keyed by the runner object, so a fresh content access never hits it; three calls in one process each cost ~5-6 s. `loadInstallations` (src/tui/installations.ts) awaits independent sections one after another (Packages ~1.4 s).

## Do
1. RED test first (test-only commit), then GREEN, for each behavior:
   a. Two consecutive package-owned filter loads in one process for unchanged Sources at the same commits read each Source snapshot once (cache hit), not twice.
   b. Source snapshots in the filter are read concurrently (a gated fake proves overlap), with per-Source warnings and results unchanged.
   c. Independent sections of `loadInstallations` run concurrently; output identical and one failing section still isolated as today.
2. Make the snapshot cache reachable across content-access instances in one process, keyed by enough identity (Source id/URL, cache path, resolved immutable commit, scope) so it stays correct: never serve content for a different commit; keep the existing bounded size/lifetime. Do not cache mutable Host, approval or package-selection state.
3. Keep `loadPackageOwnedSkillFilter` semantics: unreadable Source warns and contributes no exclusions; selections and host view as today.
4. Also add the test the J002 review asked for (V001 F4): in src/tui/updates.ts, an `apps.load()` / App check failure keeps Skill and Package rows, and the App check overlaps the Skill assessment.
5. Tests inject their own state paths. Checks: `pnpm typecheck`, `pnpm lint`, `pnpm test` (report skips and any failure honestly; the tui-package-journey "n adds a Git Source…" timeout is a known load-sensitive pre-existing failure — say whether it occurred).
6. Measure before (main 8ff2ca9) and after: Installations loader cold and Catalog installed-skills loader cold, N=3 alternating, reusing .scratch/i0036-* harnesses; confirm outputs equal. Raw data only in .scratch.

## Out of scope
Post-action invalidation, revisit reload and startup fetches (J004); UI copy.

## Report (English, under 300 words)
Commits (RED/GREEN SHAs), files changed, check results, before/after table, residual risks.
