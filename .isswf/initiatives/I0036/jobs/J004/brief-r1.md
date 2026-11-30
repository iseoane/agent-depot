# I0036 J004 brief r1 — reload after an action only what it can change

Trusted factory root: C:/Users/iseoane/.claude/plugins/cache/isswf/isswf/1.11.2 (role `.agents/roles/worker.md`; skills `isswf-performance`, `isswf-tdd`, reference `tdd.md` — read it). Project C:/0-BackupVF/WorkSpace/agent-depot; read AGENTS.md, CONTEXT.md, docs/adr/ (ADR 0004, 0006).

## Workspace
Shared checkout, dedicated branch `perf/i0036-reload` (created by the coordinator from main 865d0f3). Commit only there, conventional commits, no AI attribution. No push, PR, merge or release.

## Evidence (I0036 plan.md J001-J003)
After J002/J003: Updates cold ~3-4 s, Installations ~3.7 s, Catalog installed ~2.7 s. After an action each view still reloads everything:
- Catalog (src/tui/catalog-view.tsx:147-185): Skill finish reloads installed; App finish reloads installed then Apps sequentially; Package finish reloads installed and bumps `reloadKey`, rediscovering all Source content (J001: 10-11 s) although a Package action cannot change Source content.
- Installations (src/tui/installations-view.tsx:160-185): `finish` -> `refresh()` reloads every section via `reload()`.
- Updates (src/tui/updates-flow.ts:113-115): `apply` -> `load(false)` reruns every check (Skill assessment, App checks, Package checks) whatever was applied.

## Rule to implement
Define, in one place, which data kinds each action kind can change: Skill install/update/remove/host/adoption -> installed Skills (global/project) ; App action -> App state ; Package action -> Package state, plus installed Skills (Package-owned filter and Host-installed Skills). Source content changes only on Source refresh/add/remove, which keeps today's full reload. After an action, a view reloads only the kinds it shows that the action can change; other data stays in memory. Unknown or mixed actions reload everything (safe default).

## Do
1. RED test first (test-only commit), then GREEN, per view:
   a. Catalog: a Package action does not rediscover Sources (no Source snapshot/discovery call after finish) but does reload installed state; an App action reloads Apps and installed concurrently, not sequentially; a Skill action does not reload Apps.
   b. Installations: a Skill action reloads only Skill sections; an App action only Apps; a Package action Packages plus Skill sections; displayed data for other sections unchanged.
   c. Updates: applying only Skill items does not rerun App or Package checks; applying App items does not rerun the Skill assessment or Package checks; a mixed apply reloads the kinds involved.
2. Implement in the core/TUI state modules (not in views' render code; ADR 0006). Keep `invalidateRetention` semantics correct: retained data for a kind is invalidated when that kind reloads.
3. Previews and confirmations must keep reading fresh state; memory only drives display. Never cache mutable Host/approval/deletion decisions as truth.
4. Fix the J003 review F1: the comment at src/tui/installations.ts:195 must name only the sections that actually isolate their failure.
5. Tests inject their own state paths. Checks: `pnpm typecheck`, `pnpm lint`, `pnpm test` (report skips/failures honestly; two TUI journeys are known load-sensitive).
6. Measure post-action reload time per view before (main 865d0f3) and after by invoking the same finish/reload paths with injected or read-only operations (no real installs), N=3; raw data in .scratch/i0036-j004-*.

## Out of scope
Startup Source fetch contention and revisit reloads (J005); UI copy beyond progress labels strictly needed.

## Report (English, under 300 words)
Commits (RED/GREEN SHAs), files changed, the action-kind -> data-kind table as implemented, check results, before/after table, residual risks. Clean up any temporary worktrees, copies and processes you create before reporting.
