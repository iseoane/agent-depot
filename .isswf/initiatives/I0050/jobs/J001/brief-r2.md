# I0050 J001 brief r2 — Source categories: state and CLI

Change from r1: one more starter category, Testing and quality, and the Development description without tests and debugging (Decisions 2026-12-26). Attempt A001 ran with r1; everything else is the same.

Trusted factory root: ~/Work/isSWF. Project: ~/Work/agent-depot.

- Target codebase base (full Git SHA): 7b78454aa2e01cf9d1b077621beace8e24cc020d

Read `AGENTS.md` first.

- Owner: coordinador. Role: `isswf-worker` (Claude, sonnet medium), in worktree `~/Work/isSWF_worktrees/agent-depot-i0050-j001` on branch `feat/i0050-j001`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Operation ownership: worker writes and commits on the job branch (A001); coordinator inline for the r2 change (A002), because it is one constant and its documentation; the coordinator reviews and integrates into `initiative/I0050`.
- Size: M (one state file with its CLI commands, plus one bounded risk: concurrent and invalid state)
- Budget: one worker run, up to 3 review rounds with 2 correction cycles.
- Indicative time: about 15 minutes for the worker (the I0048 J001 worker run, also M, 2026-12-24). A guide, not a limit.
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session; a headless child may lack them, report which you used). Codegraph indexes the primary checkout.

## Outcome and reason
The operator has many Git Sources and wants to group them by purpose. After this job a category can be stored for each Git Source and managed from the CLI. The TUI (J002, J003) uses the same operations.

## Accepted decisions (plan, Decisions 2026-12-26)
- The user picks the category; nothing guesses it. One category per Source.
- Only Git Sources take a category; not the built-in Source, Apps or Packages.

## Design settled by the coordinator
1. **File.** `source-categories.json` beside `sources.json`, never a field in `sources.json`: `parseState` and `parseGitSource` refuse unknown fields (`src/source-state.ts:66`, `src/source-state.ts:128`), so an earlier version could not read it. Shape: `version: 1`, an ordered list of category names, and the category of each Source by Source id. Its path comes from the directory of the injected `stateStore.path` (`src/sources.ts:177`), so a test with its own state never reaches the real file.
2. **Module.** A new core module `src/source-categories.ts`, registered in the `core` zone of `.fallowrc.json`: the store, name validation, and one pure function that groups Sources by category (list order, only categories that have a listed Source, uncategorized last). The CLI list and both TUI views share that function.
3. **Operations.** Optional members of `SourceOperations` (`src/sources.ts:115`), so existing fakes and embedders behave as today: read; assign one category to several Sources; clear several Sources; rename; remove. `withRefreshSession` (`src/source-refresh-session.ts:275`) spreads the operations, so confirm they reach the TUI; if `this` is lost there, bind them.
4. **Starter list.** A missing file means these ten categories, in this order, and no assignment. Each has a description that helps to choose:
   - Development: code generation, repository analysis, frontend, backend and mobile.
   - Testing and quality: tests, end-to-end journeys, code review, debugging and performance.
   - DevOps and infrastructure: deployment, containers, environment automation, databases and systems.
   - Data and analytics: dataset cleaning, queries, visualization, metrics and reports.
   - Research: search backed by sources, document analysis and conclusions.
   - Writing and content: texts, summaries, technical documentation, copywriting and multimedia.
   - UI/UX design: interfaces, visual systems, diagrams and creative work.
   - Productivity and automation: working methods for agents, connecting tools, task management and repetitive work.
   - Business and marketing: strategy, SEO, customer support, CRM and communications.
   - Security and compliance: code and configuration audits, risk detection and regulations.

   Descriptions are a constant of the module, not stored: a category shows one while its name is a starter name, ignoring case; a renamed or user-made category has none. The first change writes the whole list, so a starter category that was removed does not come back. Reading never writes.
5. **Names.** Trimmed, 1 to 40 characters, no control, bidirectional or invisible format characters (reuse `src/control-text.ts`), unique ignoring case. A name that matches an existing category ignoring case means that category. "Uncategorized" is reserved, ignoring case. The user may write any other text.
6. **Changes.** Each one is one locked read-modify-write through `writeFileAtomically`. Assigning checks first that every id is a registered Git Source and changes nothing when one is not. Assigning an unknown name creates that category at the end of the list. Renaming keeps the position and the assignments; renaming to the name of another category is refused; a change of letter case only is allowed. Removing a category leaves its Sources uncategorized.
7. **Lock.** `src/source-state.ts`, `src/package-state.ts` and `src/agent-state.ts` each hold a copy of the same lock loop. Do not write a fourth: extract one shared helper and use it in the new store and in `src/agent-state.ts` and `src/source-state.ts`, with their messages and timing unchanged. `package-state.ts` may use it too when it fits without a behavior change.
8. **Source removal.** `removeGitSource` drops the category of that Source after its state is saved, because the id derives from the URL and a later re-add would bring the old category back. When only that cleanup fails, the removal still succeeds. Ids that are not registered are ignored on read.
9. **Data removal.** `removeCatalogData` (`uninstall --data`) also deletes this file, and the preview line in `src/cli.ts:972` says so. An absent file is not an error.
10. **Invalid file.** A read gives an error that names the file and says it was not modified, as `SourceStateError` does. A change refuses and leaves the file as it is. Every command that does not manage categories keeps working.
11. **Doctor.** The Sources check of `src/doctor.ts:95` reports an invalid category file and its stale lock as it does for `sources.json`; the repair advice is to repair or delete the file. Check that `doctor --fix` treats that lock as the others.
12. **CLI**, under `source category`, in the usage text:
    - `list`: each category with its description, if it has one, its number of Sources and, below it, their id and URL; then the uncategorized Sources. Categories without Sources are listed too.
    - `set <category> <source-id>...`: says which category each Source has now, and says when it created the category.
    - `clear <source-id>...`
    - `rename <category> <new-name>`
    - `remove <category> [--yes]`: previews the Sources that lose their category and changes nothing without `--yes`.
    `set`, `clear` and `rename` run without `--yes`, as `source add` does: they are named by the user, touch no managed file and are undone with one command. The output of `source list` does not change. Names print through `escapeControlText`. Put the handlers in their own module if `src/cli.ts` would grow by more than the dispatch entry; register it in its zone.

## Scope
In: the design above; README.md and README.es.md (Concepts row "Category", command summary, Sources section, configuration files); CHANGELOG `[Unreleased]`.
Out: any TUI change; Profile export and import; Updates; categories for Apps or the built-in Source; suggestions of a category; migrating a category with `source migrate`.

## Inputs to read
- `src/source-state.ts:112` (`parseState`), `src/source-state.ts:192` (store and lock), `src/agent-state.ts:34` (sibling store).
- `src/sources.ts:115` (`SourceOperations`), `src/sources.ts:175` (`createSourceOperations`), `removeGitSource`, `removeCatalogData`.
- `src/cli.ts:232` (`SOURCE_SUBCOMMANDS`), `src/cli.ts:971` (uninstall preview), `src/doctor.ts:86`.

## Impact map
- Impact map:
  - Consumers of what changes: `SourceOperations` is implemented by `createSourceOperations` and by the fakes of many tests, and wrapped by `src/source-refresh-session.ts:275`; the lock helper serves the Source and agent stores; `removeCatalogData` is called at `src/cli.ts:1095`.
  - Existing guards: zones in `.fallowrc.json`; `tests/package-boundaries.test.ts`; `tests/source-state-isolation.test.ts` (no test reaches the real state); `tests/source-text-guard.test.ts`.
  - Reusable helpers: `writeFileAtomically` and `isLockContention` (`src/atomic-file.ts`), `escapeControlText` (`src/control-text.ts`), `defaultSourceStatePath` (`src/source-state.ts:149`), `requireConfirmation` and `findSource`.
  - Tests that exercise the area: `tests/sources.test.ts`, `tests/lock-contention.test.ts`, `tests/agent-flow.test.ts`, `tests/doctor.test.ts`, `tests/cli.test.ts`, `tests/source-refresh-session.test.ts`, `tests/source-state-isolation.test.ts`.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json`, `lint`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json`, `test`), job check.
  - Build: `tsc` and `pnpm typecheck` (`package.json`), job checks.
  - Dead code: fallow `dead-code` (`package.json`, `audit:dead-code`), not a job check; runs in CI.
  - Duplicated logic: fallow `dupes` (`package.json`, `audit:dupes`), not a job check; point 7 removes copies instead of adding one.

## Acceptance
- `source category set` gives one category to several Sources, `list` shows them under it, and `clear`, `rename` and `remove` act as designed.
- `sources.json` is byte-identical before and after assigning a category.
- An unregistered id in `set` changes nothing for the others.
- `remove` without `--yes` changes nothing and names the affected Sources.
- A removed starter category stays removed.
- An invalid category file stays byte-identical after a refused change, `source list` still works, and `doctor` reports it.
- Two changes at the same time are both kept.
- A Source removed and added again has no category; `uninstall --data --yes` deletes the file.
- The Source and agent stores keep their busy messages.

Coverage: the new tests cover every criterion; no E2E journey does, because the PTY journeys check TUI start and navigation. Review is semantic and combined with the job checks: the risk is lost or overwritten state. It stops at a pass with no open finding.

## Checks
- Checks and expected evidence: report each with the full candidate SHA, one per bullet:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test:single tests/source-categories.test.ts` (new)
  - `pnpm test:single tests/sources.test.ts`
  - `pnpm test:single tests/lock-contention.test.ts`
  - `pnpm test:single tests/agent-flow.test.ts`
  - `pnpm test:single tests/doctor.test.ts`
  - `pnpm test:single tests/cli.test.ts`
  - `pnpm test:single tests/source-refresh-session.test.ts`
  - `pnpm test:single tests/source-state-isolation.test.ts`
  - `node ~/Work/isSWF/tools/isswf-verify.mjs --project ~/Work/isSWF_worktrees/agent-depot-i0050-j001 --tier job` (foreground, 10 minute timeout, once on the final commit)
- In the worktree do not run pnpm: call the same tools with `node node_modules/...` (for one test: `node node_modules/typescript/bin/tsc`, then `node scripts/test-single.mjs <file>`), as `.isswf/project-setup.md` explains.
- Tests use temporary directories and inject their state paths. No test uses the network, the real cache or the real state.

## Dependencies, risks, pending decisions
No dependency. Risks: lost state under concurrent writers (points 6 and 7) and a new state file on Windows, so the coordinator requires the Windows CI job on this branch before integration. No pending decision.
`.isswf/project-setup.md` has no Start recipe; the CLI is exercised by its tests through `runCli`.

## Methodology
- Methodology considered:
  - isswf-writing: not selected: short additions in both READMEs and one CHANGELOG entry.
  - isswf-interview: not selected: the operator saw the scope and the screens and started the work (Decisions 2026-12-26).
  - researcher: not selected: the coordinator read the code; results are in the design section.
  - planner: not selected: the coordinator designed the jobs from its own code reading.
  - design principles: selected: a new state contract and shared operations. Path: ~/Work/isSWF/.agents/roles/references/design-principles.md
  - execution principles: not selected: one lock pattern that already exists; no retry or migration.
  - verification principles: not selected: unit and CLI tests give the evidence.
  - isswf-debug: not selected: no defect.
  - bug diagnosis: not selected: no defect.
  - isswf-tdd: selected: new behavior with cheap seams; RED commit before GREEN. Path: ~/Work/isSWF/.agents/skills/isswf-tdd/SKILL.md
  - isswf-e2e: not selected: no new journey; the E2E suite runs in CI on the initiative PR.
  - isswf-security: not selected: local names typed by the user, escaped on output.
  - isswf-performance: not selected: one small local file.
  - isswf-observability: not selected: no instrumentation.
  - isswf-handoff: selected for the coordinator's review handoff, not for the worker. Path: ~/Work/isSWF/.agents/skills/isswf-handoff/SKILL.md

## Implementation units
1. The shared lock helper and the category store with its grouping function. Closes when its tests pass.
2. Operations, CLI, Source and data removal, doctor and documentation. Closes when review passes.
