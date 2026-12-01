# I0037 J004 brief r2 — `agent-depot doctor --fix`

Trusted factory root: /home/iseoane/.claude/plugins/cache/isswf/isswf/1.11.3 (role `.agents/roles/worker.md`; skill `.agents/skills/isswf-tdd/SKILL.md`, mandatory real RED before each GREEN). Project /home/iseoane/Work/agent-depot (Linux); read AGENTS.md, CONTEXT.md, docs/adr/ (0004, 0006). J003 is merged (src/doctor.ts, src/doctor-cli.ts, tests/doctor.test.ts); see .isswf/initiatives/I0037/jobs/J003/V003.md for its known limits. Supersedes r1.

## Workspace
Shared checkout, branch `feat/i0037-doctor-fix` (already checked out). Commit only there, conventional commits, no AI attribution lines. No push, PR, merge or release.

## Coordinator decisions (operator delegated "do everything not 100% Windows", 2026-12-01)
Fixable subset (each a previewed repair; everything else keeps its manual action):
- Stale Source/Package state lock directories: remove the lock.
- `cache.leftover` (interrupted clone `.tmp` / `.lock` in the Source cache): remove.
- `cache.corrupt-mirror`: remove the mirror directory (the next Source refresh re-clones); never follow a symlinked mirror, remove only the link.
- `skills.broken-link`: remove the dangling link only (never a real directory), only inside the Host Skill roots doctor scanned.
- `install.staging-dir` (`.agent-depot-*` npm staging leftovers): remove.
Not fixable (manual action stays): invalid Source/Package state, invalid App recipe, missing shim, multiple on PATH, missing Host CLI.

## Do
- Core module (extend src/doctor.ts or add `src/doctor-fix.ts`) returning a repair plan (preview) and applying it; CLI `doctor --fix` renders the preview and requires confirmation, `--yes` to proceed non-interactively, `--json` keeps working. Re-run diagnosis after applying and report the remaining findings.
- Every removal goes through path-safety containment against the root it was found under (state dir, cache root, npm scope dir, Host Skill root); refuse and report anything that escapes or changed type between preview and apply. Use atomic-file if any state file is written (none expected).
- External recovery section in README.md and README.es.md: when the global shims are missing, run `npx @iseoane/agent-depot@latest doctor --fix` or `npm install --global @iseoane/agent-depot@latest`.
- Register new modules in `.fallowrc.json` boundaries.
- Tests with injected paths (never real user state): preview lists exactly the fixable findings; without confirmation nothing changes; with `--yes` each fix applies and only targeted paths disappear (sandbox snapshot); containment refusal (symlink escaping the root, type change between preview and apply); Windows-portable (use tests/link-helpers.ts, pin platform where fixtures are POSIX layouts, `path.join` in assertions — CI runs pnpm test on windows-latest).

## Checks
`pnpm typecheck`, `pnpm lint`, `pnpm test`. Report honestly.

## Out of scope
self-update changes (J002), TUI.

## Report
Under 300 words: commits, files, checks, RED evidence, open risks. Write A001 with a "- Run:" line left for the coordinator.
