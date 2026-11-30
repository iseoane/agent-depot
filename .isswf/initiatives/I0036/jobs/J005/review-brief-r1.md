# I0036 J005 review brief r1

Coordinator focus notes for the independent review of perf/i0036-startup (base 346ec1002a1cc08a3fafbc4c2947ec3eb0691f37). Job brief: brief-r1.md; attempt: A001.md.

1. Startup hold in src/source-refresh-session.ts: view Source reads pause the background queue, resuming after 500 ms quiet. Verify user refreshes and previews are never held (ADR 0004), no starvation (queue always resumes, including after errors/unmount), no deadlock with waits for running refreshes (source-refresh-session.ts:~107), and the new "commit moved" signal is correct.
2. Revisit retention: Catalog/Installations show retained data without reloading until an action, a Sources/Updates/Profile capture, or a moved commit. Main risk: stale display of changes made outside the TUI (worker-disclosed). Judge whether this is acceptable product behavior versus I0018 J005 design ("then swaps in fresh data") and whether it changes risk level; retained data must never feed previews or confirmations.
3. S2: rediscover a Source only when its commit moved; S1 Catalog App exception now in reload-scope.ts; S3 restored with an App action (relies on S1) instead of a Skill action as asked; I1 checkedAt.
4. Snapshot cache size clamped 8–16 by Source count (src/source-snapshot.ts): bounded memory (worst 64 MiB), correctness of the key.
5. Tests: two guards never RED (disclosed); deterministic timing (J004 had a Linux-only race) — look for poll-based baselines or wall-clock assumptions in new tests. Worker ran the suite with --test-timeout=240000 rather than plain pnpm test; one known load-sensitive journey failed.

Report Standards/Spec verdicts, blocking findings with file:line, suggestions, risk low/medium/high.
