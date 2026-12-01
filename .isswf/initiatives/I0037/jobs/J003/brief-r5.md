# I0037 J003 brief r5 — Windows CI fixture fix (cycle 3, operator extension 2026-12-01)

Same scope and rules as brief-r2 (branch feat/i0037-doctor, no push). Operator authorized one extra correction cycle and one extra review round.

Observed in PR #142 CI windows-latest (run 46616509967): "doctor accepts a complete npm global install and ignores a non-global checkout" fails with install.missing-shim for `...\npm-global\lib\agent-depot.cmd`. Cause: `npmGlobalInstall` fixture (tests/doctor.test.ts:255) builds the POSIX layout but tests do not pin `platform`, so on win32 doctor expects the cmd shim.
Do: pin `platform: "linux"` (or the right platform) in every test that uses the POSIX npm fixture, keep the dedicated win32 test; audit the rest of tests/doctor.test.ts for any other implicit dependence on process.platform. RED: demonstrate on Linux by running the failing test with platform forced to win32 in a disposable copy, or state why not possible. Run pnpm typecheck, lint, test. Write A004 with "- Review round: 3". Report under 150 words.
