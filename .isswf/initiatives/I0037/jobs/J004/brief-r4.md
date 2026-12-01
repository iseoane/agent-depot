# I0037 J004 brief r4 — review V001 corrections (cycle 1)

Same scope and rules as brief-r2 (branch feat/i0037-doctor-fix, no push). TDD with real RED where behavior changes. Fix review V001 (same folder):
- S1 (blocking): move the containment check from src/doctor-fix.ts into src/path-safety.ts as an exported, documented helper (e.g. `assertContainedBelow(root, target)`: target lexically inside root, no link between root and the target's parent, root itself may be a link, Windows short names/case handled via realpath of both sides). doctor-fix.ts must call it; no duplicate containment logic left. Unit tests for the helper in the existing path-safety test file.
- S2: make the escape test exercise the lexical guard with a path that resolves to an existing directory outside the root; show it RED by disabling the lexical check in a disposable copy (keep harness and log under tooling/.local/J004/).
- I1: print the "no other agent-depot process running" warning also with --yes (text) and include it in --json output; reword README.md/README.es.md so they do not overstate the guarantee (changes are re-checked between planning and removal within one run; a concurrent agent-depot process is not detected).
- Keep everything Windows-portable (CI runs windows-latest).
Run pnpm typecheck, lint, test. Write A003 with "- Review round: 2", leave "- Run:" for the coordinator. Report under 200 words.
