# I0036 J002 review brief r1

Independent Standards and Spec review of branch perf/i0036-updates against base 41cb1e3a043d00c1a0d4b16a46e6b99ca4eb4d2b (origin/main). Candidate head: see dispatch prompt.

Read: .isswf/initiatives/I0036/plan.md (J002 acceptance), jobs/J002/brief-r1.md, jobs/J002/A001.md, AGENTS.md, docs/adr/ relevant to Source reads (ADR 0004, 0006). Use the git evidence tools for the diff and file content at the candidate head.

Changed code: src/source-snapshot.ts, src/git-source.ts, src/tui/updates.ts, tests/git-source.test.ts, tests/tui-updates-view.test.tsx.

Focus:
1. Safety parity of the batched blob read vs the old per-blob loop: SKILL_TREE_LIMITS (maxFiles, maxFileBytes, maxTotalBytes), mode/symlink/type rules, error messages, rejection of truncated/malformed/trailing/missing batch output. Worker-reported residual: an oversized blob is now buffered up to maxTotalBytes (32 MiB) before rejection, previously 2 MiB per blob — judge whether acceptable.
2. Concurrency in src/tui/updates.ts: results, ordering and error isolation unchanged; Package check correctly waits for Source refresh; no unhandled rejections.
3. Tests prove behavior (RED/GREEN pairs b3cd11d/b2512e7, b763057/37069e4) and use injected state.
4. Worker checks: 1506 pass, 26 skip, 1 fail (tui-package-journey "n adds a Git Source…" timeout under full-suite load, passes alone). Judge if plausibly related.

Report: Standards PASS/FAIL, Spec PASS/FAIL, blocking findings with file:line, non-blocking suggestions, risk (low/medium/high).
