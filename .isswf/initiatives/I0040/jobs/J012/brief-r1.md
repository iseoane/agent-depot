# I0040 J012 brief r1 — Windows-safe path regex in the install-failure wording tests

## Objective
`tests/project-installation.test.ts` "the win32 install failure names the directory junction..." and "the linux install failure names the symlink..." fail on Windows: the message embeds the path through `JSON.stringify`, which doubles backslashes, and the regex separator `[/\\]` accepts one. Accept one or more separators inside the quoted path so both tests pass on Windows and Linux.

## Authorization
Operator start for I0040 J012, 2026-12-14 ("Ok" to start J012 and then prepare the close). Coordinator-owned implementation, review, merge into `initiative/I0040` and push.

## Inputs
- Target codebase base (full Git SHA): 4a8daf786e2343b6f07758bccd2dcb6e88162751
- Checks and expected evidence: `git diff --check`; typecheck, lint, full test suite with 0 failures on Windows.

## Scope
The two regex literals only. No source change.

## Acceptance
Both tests pass on Windows; the regexes still require the `.claude`, `skills` and `demo` path components and the full message text.

## Methodology considered
- verification principles: applied; the failure is reproduced at the base before the fix.
- isswf-tdd: not applicable (test-only fix).
