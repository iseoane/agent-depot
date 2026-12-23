# CI misses of I0047

- Kind: ci-only
- Observer and evidence: the coordinator, manual CI run 51460108113 of `initiative/I0047` at 01c9dde69db9b03aa918935f3cdc67ceced9b075, job `windows`: 21 tests failed, every other job passed
- Candidate SHA that passed and passing review (verdict quoted): `fd3fcf2568ff73f6209b808f09c87b49b53145d9`, J003 V002, "pass"; the third dumb HTTP test came with J004, V002, "pass"
- Local checks on that candidate: job tier passed at `484f08f2e1f587614074e517fd05968b07af89f4` (1857 passed, 0 failed), on Linux
- Missed defect (path:line, class, origin): `src/git-source.ts:425`, ref names of 64 digits make a path longer than Git for Windows accepts, introduced by J003; `tests/light-copy.test.ts`, `serveDumbHttp` builds a file path with the separators of the platform, introduced by J003
- Why not caught: the job tier runs on the coordinator's Linux host, and no job ran the Windows CI job before the integration; `.isswf/verification.json` already lists `win32` for the tests
- Attribution: none
- Fix and regression, with status: fixed in J007, `b301cd5c8a4e8bc790ec44cfbf3a20de804627f0`, with a test of the name length in `tests/light-copy.test.ts`
