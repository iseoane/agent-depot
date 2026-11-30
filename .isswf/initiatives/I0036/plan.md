# I0036: Find where TUI page-load and post-action refresh time goes

Type: research

## J001
- Status: completed
- Objective: Measure first load and revisit of every main TUI page and the refresh after actions, attribute the time, and list reloads or recomputations that are not needed.
- Depends on: None
- Brief: [brief-r1.md](jobs/J001/brief-r1.md)
- Blocker: None
- Next step: None; optimizations planned as J002-J004.

### Acceptance
- Per-page cold and revisit timings (N>=3, median and spread) on current main against real user state, with no installs, updates, approvals or user-state writes.
- Time attributed to Git network, Git local, Host CLIs, App version checks, serial waits and local work, citing file:line.
- Post-action refresh decomposed from code and timed by invoking the same loaders; redundant reloads listed with estimated savings.
- Measured and inferred findings clearly separated.

### Evidence
- Operator (2026-11-30): «quiero que revises a nivel de velocidad… la app es lenta»; «sobre todo noto lentitud al cargar la de installations, y el de update… al cargar la pagina por primera vez»; «haz mediciones en cada una de las paginas de carga principales, y tras las acciones… dime donde va el tiempo porque igual hay cosas… que no es necesario volver a recargar».
- Budget: one read-only worker, no review (no code change).
- Worker report (main 4cdd527, code = 98a4939, Windows, N=3 PTY with real state, spawn/fetch hook): cold Sources ~3 s; Catalog 12.5-21 s (median 15.5); Installations ~8 s, revisit ~7.7 s; Updates 41-59 s (median 50.9), revisit ~48 s with 331 child processes, 300 of them `git cat-file blob`.
- Sinks: Updates Skill assessment reads each blob with its own serial `git cat-file blob` (src/git-source.ts:357, coordinator verified); Updates phases serial (src/tui/updates.ts refresh -> assessment -> App checks -> Package checks); package-owned Skill filter (src/package-owned-skills.ts:111-134) rereads every Source serially without the snapshot cache, ~5 s in both Installations and Catalog; loadInstallations awaits independent sections serially.
- Redundant reloads: Updates apply reloads the whole view (~51 s); Catalog Package action rediscovers all Sources (10-11 s); revisits rerun full loads behind retained data; startup fetches contend with first load.
- Raw data: .scratch/i0036-* (private, untracked).
- Operator (2026-11-30): «quiero hacer todos los jobs, los lotes como tu veas que se pueden».

## J002
- Status: completed
- Size: M
- Objective: Make the Updates view load fast by reading Skill tree blobs in one batched Git call and running independent Updates checks concurrently.
- Depends on: J001
- Brief: [brief-r1.md](jobs/J002/brief-r1.md)
- Blocker: None
- Next step: None. Merged PR #134 as 8ff2ca9 after exact-head CI green (check, windows, pack).

### Acceptance
- readSkillTreeSnapshot reads all blobs of a Skill tree with one `git cat-file --batch` call, keeping the per-file and total byte limits, file-count limit, mode/symlink/type rules and existing error messages.
- Updates runs the Skill assessment, App checks and Package checks concurrently where they do not depend on each other; result ordering and content unchanged.
- Regression tests with injected runners (spawn count, limits, failure semantics); isolated-env.
- Before/after Updates cold load, N=3, same method as J001; complete outputs equal.

### Evidence
- Operator (2026-11-30): «tienes todos las integraciones aprobadas a no ser que sean de criticidad alta». I0036 PRs of low or medium risk merge after independent review PASS and exact-head CI green; high risk waits for the operator. No release implied.
- Worker A001: RED b3cd11d -> GREEN b2512e7 (one cat-file --batch per Skill tree); RED b763057 -> GREEN 37069e4 (App/Package checks beside the Skill assessment). typecheck/lint clean; pnpm test 1506 pass, 26 skip, 1 fail (pre-existing load-sensitive tui-package-journey timeout, passes alone). Updates loader cold, refresh=false, N=3: before 44.7/33.9/37.3 s, after 3.6/3.1/4.2 s, identical output digest.
- Review V001 (opus): Standards PASS, Spec PASS, risk LOW; F1-F4 dispositioned as known limits in V001.

## J003
- Status: completed
- Size: M
- Objective: Make Installations and Catalog's installed-state load fast by sharing the Source snapshot cache in the package-owned Skill filter and loading independent Installations sections concurrently.
- Depends on: J002
- Brief: [brief-r1.md](jobs/J003/brief-r1.md)
- Blocker: None
- Next step: None. Merged PR #135 as 865d0f3 after exact-head CI green (check, windows, pack).

### Acceptance
- package-owned-skills reuses the immutable snapshot cache and reads Sources concurrently, with no change to ownership results.
- loadInstallations awaits independent sections concurrently; output unchanged.
- Before/after Installations and Catalog cold load, N=3.

### Evidence
- Worker A001: snapshot cache already shared across content-access instances at base (module-level runner), so no cache change; RED 14f1d52 -> GREEN f80ecba (concurrent package-owned Source reads; concurrent loadInstallations sections); test fix 0081903 to the J002 Updates test; V001 F4 Updates tests added. typecheck/lint clean; pnpm test 1511 pass, 26 skip, 2 fail (two TUI journeys that pass alone). Loaders cold, N=3: Installations 14.9/9.0/9.1 s -> 3.7/3.6/4.0 s; Catalog installed 7.1/6.8/7.7 s -> 2.6/2.9/2.8 s; identical digests. Remaining: one git rev-parse per Source read (~350 ms).
- Review V001 (opus): Standards PASS, Spec PASS, risk LOW; F1-F6 dispositioned in V001 (F1 comment and F3 cache size deferred to J004).

## J004
- Status: completed
- Size: M
- Objective: Reload after an action only the data kinds that action can change.
- Depends on: J003
- Brief: [brief-r1.md](jobs/J004/brief-r1.md)
- Blocker: None
- Next step: None. Merged PR #136 as 346ec10 after exact-head CI green (check, windows, pack).

### Acceptance
- Each action declares the data kinds it can change (Skills installed, Package state, App state, Sources); views reload only those, others stay in memory.
- Updates apply refreshes only the applied items plus what they affect, not the whole evaluation.
- Catalog Package actions no longer rediscover Source content.
- Previews and confirmations still read fresh state; memory only drives display.
- J003 review F1 comment corrected.

### Evidence
- Worker A001: RED fa7b7aa -> GREEN 79c0651; new src/tui/reload-scope.ts (skill -> skills; app -> apps; package -> packages + skills; empty/unknown -> all); Catalog Package actions recompute ownership without rediscovery; partial retention invalidation. typecheck/lint clean; pnpm test 1520 pass, 26 skip, 3 fail (known load-sensitive tui-package-journey plus teardown; pass on rerun). Post-action reload N=3 (ms): Catalog Package 10089-11852 -> 1689-1974; Updates Skill 4272-5459 -> 835-1149; Updates Package ~4400 -> 1544-2090; Installations App ~2200 -> ~32; Catalog App ~5000 -> ~4000; Installations Skill ~2300 -> ~1800.
- Review V001 (opus): Standards PASS, Spec PASS, risk LOW; S1-S3 and I1 deferred to J005, I2 not material.
- Exact-head CI 46468278894 failed on Linux in the new test tests/tui-action-reload.test.tsx:276 (test race: App check count taken after a fast Apps read). Correction cycle 1/1, test-only 20557db; delta review V002 PASS (root cause confirmed, assertion still fails for sequential reload). CI 46471044856 green on the final head.

## J005
- Status: completed
- Size: M
- Objective: Keep startup Source fetches from competing with the first page load, and avoid full reloads on tab revisit when nothing changed.
- Depends on: J004
- Brief: [brief-r1.md](jobs/J005/brief-r1.md)
- Blocker: None
- Next step: None. Merged PR #137 as 96f2527; released 0.6.17 (PR #138 merge 80342a0, publish run 46503834895: verify, publish, tag success; npm latest 0.6.17; tag v0.6.17; GitHub Release Agent Depot 0.6.17).

### Acceptance
- Startup fetches do not delay the first page paint (measured with the J001 PTY method).
- Revisiting Catalog or Installations without an intervening change does not rerun the full load; a Source refresh or action still invalidates as today (J003 review F3: 8-entry snapshot cache considered).
- J004 review follow-ups: S1 Catalog App exception expressed in reload-scope.ts and Installations Unmanaged gap decided; S2 Source content refreshed by an action preview is redisplayed or the comment corrected; S3 failing-reload retention test restored with a Skill action; I1 Updates checkedAt kept when kinds are kept.

### Evidence
- Operator (2026-11-30): «Si todo sale ok, saca release patch y publicala».
- Worker A001: startup hold (view Source reads pause background refreshes, resume after 500 ms quiet; user refreshes and previews never held); refresh records whether the commit moved; Catalog and Installations revisits show retained data until an action, a Sources/Updates/Profile capture or a moved commit; snapshot cache sized by Source count, clamped 8-16; J004 S1, S2, S3, I1 done. PTY N=3 (ms): cold Catalog 11424-12146 -> 5270-5487; stable revisit Catalog 7.6-9.8 s -> ~32; stable revisit Installations 2.2-2.4 s -> 15-33; cold Installations and Updates not demonstrably different.
- Review V001 fail (F1: Installations Package rows stale after a moved commit); correction A002 (RED 18f2169, GREEN f6f58ca); V002 fail (F2: partial reload after action stamped stale Package rows current); correction A003 (RED e265663, GREEN 34d7660); V003 pass, risk low. Correction cycles 2/2 and review rounds 3/3 used.
- Exact-head CI on PR #137 then failed on Linux: unit teardown ENOTEMPTY (run 46493261612) and E2E journeys timing out because withRefreshSession detached the methods of the real operations ("Cannot read properties of undefined (reading 'selectSources')", run 46494409961). Operator authorized an extra cycle («1»). Coordinator correction A004: 06b6c54 teardown, RED 4290823, GREEN 2541f49. CI 46497611170 green (Linux incl. E2E, windows, pack). Delta review V004 pass (product risk low, test reliability medium); S1, S2, I1, I2 known limits in V004.
- Known limit: changes made outside the TUI are not seen on revisit until an invalidation or restart.
