# I0037 J003 brief r3 — review corrections (cycle 1)

Same scope, workspace and rules as brief-r2 (branch feat/i0037-doctor, no push). Fix review V001 suggestions with TDD (real RED first where behavior changes):
- S2: in src/doctor.ts checkSources/checkPackages, stale-lock findings must survive when the state read throws a non-store error (report both lock warning and check-failed).
- S3: replace literals with existing constants: PACKAGE_HOSTS (src/package-model.ts), HOST_PROJECT_DIRECTORIES (src/project-manifest.ts), the package-name source used by project-manifest.ts, and the packageRoot derivation from src/cli.ts (share it instead of duplicating).
- S4: tests for host-in-use via ~/.pi, .lock cache leftover, win32 suffix loop in findOnPath.
- S5: findOnPath accepts only regular files (stat().isFile()) plus X_OK; test with a directory named like the binary.
- S1: make the no-writes test also run against a pristine home (no state dir) so a lock or mkdir would be detected; retain the sensitivity harness and its failing log under tooling/.local/J003/ (untracked) and cite it in A002.
Run pnpm typecheck, lint, test. Write A002 with RED evidence. Report under 250 words.
