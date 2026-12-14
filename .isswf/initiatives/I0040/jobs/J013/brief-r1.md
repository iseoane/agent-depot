# I0040 J013 brief r1 — Runner-independent win32 link identity tests

## Objective
Three J004 tests in `tests/project-installation.test.ts` fail on the GitHub `windows-latest` runner (PR #14, run 49309240816) and pass on the operator's machine:
- "keeps a managed Claude link whose win32 target differs only in separator style": the runner can create directory symlinks and its volume stores the target already normalized, so `readlink` equals the canonical path.
- "keeps a managed Claude link whose win32 target is a spelling-only short name" and "plans a replace-link when a win32 link is kept only by a non-literal target spelling": the runner's `TEMP` is an 8.3 short path (`C:\Users\RUNNER~1\...`), and the `windowsSpellingVolume` mock returns the unresolved canonical path while the code compares resolved paths.

Make the tests independent of the runner: the mock resolves the canonical path through `realpath`; the separator test skips with a reason when the volume normalizes the stored text.

## Authorization
Operator start for I0040 J013, 2026-12-14 ("ok"). Coordinator-owned implementation, review, branch CI, merge into `initiative/I0040` and push.

## Inputs
- Target codebase base (full Git SHA): 656a98bc616e6a1672aaf6f84f16d2c0aa6cab57
- Checks and expected evidence: `git diff --check`; typecheck, lint, full suite locally, plus the project tests with `TEMP` on an 8.3 path; CI on `feat/i0040-j013` (Linux and Windows) green before merge.

## Scope
Test file only; no source change.

## Acceptance
The three tests pass or skip with a stated reason on the Windows runner; the Windows CI job is green.

## Methodology considered
- verification principles: applied; the two short-name failures are reproduced locally with `TEMP` on an 8.3 path before and after the fix.
- isswf-tdd: not applicable (test-only fix).
