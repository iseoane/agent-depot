# I0036 J003 review brief r1

Coordinator focus notes for the independent review of perf/i0036-installations (base 8ff2ca9936e85d63eafec5c0ca884a0cfb24196e, candidate e7bd5473bf834668b0a1091f940c7e53ed8f3204). Job brief: brief-r1.md; attempt: A001.md.

1. Brief deviation: the worker found the snapshot cache already shared across content-access instances at base (module-level runner), so no cache change was made and test (a) is a regression guard that never went RED. Verify that claim in src/git-source.ts / src/skill-discovery.ts.
2. Concurrency in src/package-owned-skills.ts (Promise.all over Sources; bundles and warnings kept in Source order; selections and host view loaded together) and src/tui/installations.ts (sections concurrent, per-section error isolation): ordering, error isolation, no unhandled rejections, no shared mutable state races.
3. Unbounded concurrent git processes (no cap): judge risk for many Sources.
4. Test fix 0081903 to the J002 Updates test (lost backslash, unbounded wait loop): correct and not weakening J002 coverage.
5. Full suite: 2 failures (tui-package-journey "n adds a Git Source…", "a Claude install disappears from Catalog…"), both pass alone. Judge whether plausibly related to concurrent Installations/package-owned loading.

Report Standards/Spec verdicts, blocking findings with file:line, suggestions, risk low/medium/high.
