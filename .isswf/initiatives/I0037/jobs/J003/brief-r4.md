# I0037 J003 brief r4 — review corrections (cycle 2 of 2)

Same scope and rules as brief-r2 (branch feat/i0037-doctor, no push). Fix review V002 findings:
- N1 (blocking): make tests/doctor.test.ts portable to win32 (CI runs pnpm test on windows-latest): derive cacheDirectory via defaultGitSourceCachePath(process.env, process.platform, home) after isolateUserState; build expected paths with path.join and escape them for regexes; use tests/link-helpers.ts or the existing `skip: process.platform === "win32"` pattern for symlink cases (prefer helpers that keep coverage). Check whether src/doctor.ts itself has any similar POSIX assumptions and fix them.
- N2: add a test where a check escapes into runDoctor's generic catch (src/doctor.ts:278-284) and other findings are still reported; show it RED by temporarily removing the catch, record the result in A003.
- N3: remove dead setup at tests/doctor.test.ts:355-361.
Run pnpm typecheck, lint, test. Write A003 (use the record skeleton tool if available). Report under 200 words.
