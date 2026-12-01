# I0037 J004 brief r3 — Windows CI failures of doctor --fix

Same scope and rules as brief-r2 (branch feat/i0037-doctor-fix, no push). Skills: `.agents/skills/isswf-debug/SKILL.md` (diagnose cause first, with evidence) and `.agents/skills/isswf-tdd/SKILL.md`.

Observed: PR #143 CI run 46628365172 (head b5a1b89), job windows failed 5 tests in tests/doctor.test.ts; Linux check passed. Full log: tooling/.local/J004/ci-windows-46628365172.log (untracked). Failing tests:
- doctor --fix previews exactly the fixable findings and changes nothing without --yes
- doctor --fix --yes removes only the targeted paths and reports what remains
- doctor --fix --json reports the plan, then the repairs, without internal repair data
- a repair that escapes its root, lexically or through a linked parent, is refused
- a repair whose target changed type since the preview is refused and leaves the new entry alone
Symptoms: only install.staging-dir and skills.broken-link are planned; sources/packages stale-lock (under %APPDATA%\Agent Depot) and cache.* (under %LOCALAPPDATA%\Agent Depot\git-sources) are missing from the plan; temp paths contain the 8.3 short name `RUNNER~1`.

Do: determine the cause from code and the log (candidates: containment/realpath comparison against short vs long names; repair roots for state/cache resolved differently from where doctor finds them on win32; "no link in parent chain" check tripping on Windows; test fixture assumptions). State whether it is a product bug or a test bug, with file:line evidence. Fix the product if it is a product bug (Windows users run from such paths), keep containment strict. Make tests portable. Reproduce on Linux where possible (e.g. a parent-chain symlink mimicking the short-name alias, or forcing platform win32) for a real RED. Run pnpm typecheck, lint, test. Write A002 ("- Review round" not needed; no review yet) with cause, RED, GREEN. Report under 250 words.
