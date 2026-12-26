# I0050 J003 brief r2 — Categories in the Catalog

Trusted factory root: ~/Work/isSWF. Project: ~/Work/agent-depot.

- Target codebase base (full Git SHA): 8821b423b6c93c6d4888a24b680ba292b98022a6

Read `AGENTS.md` first.

- Owner: coordinador. Role: `isswf-worker` (Claude, sonnet medium), in worktree `~/Work/isSWF_worktrees/agent-depot-i0050-j003` on branch `feat/i0050-j003`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Revision r2, after review V001 and a repeated test run: a revisit shows the kept list at once, grouped by the categories last read (design point 6, wrong in r1); a category choice in Sources keeps what the Catalog loaded (F1); the level stays while a Source of the Catalog has a category (F2); a filter also applies to Packages (F3).
- Operation ownership: worker writes and commits on the job branch (A001); coordinator inline for the r2 correction (A002), because the cause and the change of each finding are known and small; the coordinator reviews and integrates into `initiative/I0050`.
- Size: S (one more tree level on one screen)
- Budget: one worker run, up to 3 review rounds with 2 correction cycles.
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session; a headless child may lack them, report which you used). Codegraph indexes the primary checkout, which lacks J001 and J002: read changed files in the worktree.

## Outcome and reason
The operator browses the Catalog by purpose: the categories given to the repositories in Sources are its first level. J001 gave the state and J002 the choice in Sources.

## Accepted decisions (plan, Decisions 2026-12-26)
- The screen shown to the operator: the first level is `Development (4)`, then its repositories, then their groups as today. Without any category assigned, the Catalog looks as before.
- The category is chosen in Sources or in the CLI, not in the Catalog.

## Design settled by the coordinator
1. **Tree.** `buildTree` in `src/tui/catalog-tree.ts` receives the categories. When a Git Source of this Catalog has one, whether or not it has rows left to list, the roots are category nodes, a new kind of `NodeData` with the name and the number of its Sources shown, in the order of `groupSourcesByCategory`, `Uncategorized` last; their children are the Source nodes, unchanged. The built-in Source goes under `Uncategorized`. The Apps group stays a root, at the end. When none has a category there is no category level.
2. **One Source.** A Catalog opened for one Source shows no category level; when `s` widens it to all Sources, the level appears.
3. **What the tree feeds.** `skillNodesOf` looks for the Skills groups directly under the roots, so it must find them under the categories too. It serves `leavesOf` and `looseLeavesOf`, and through them the selected count, `a` and the batch install.
4. **Keys.** `a` on a Source or any row below it works as today. On a category row, `a`, `space` and `i` change nothing and say truly what to do from there. With Skills marked, `i` on a category row installs them, as it does on a Source row.
5. **Filter.** A filter opens every level, categories included, and a category without a match is not listed. A Package matches by its name, also without categories; a hidden Package still owns its Skills.
6. **Reading.** The categories are read on each visit. The first list waits for them, so that the tree does not change shape after it appears. The Catalog keeps the ones it read last, apart from `Discovery`, and a revisit shows its kept list with them at once, as before, while it reads them again. The category picker of Sources drops only those, so the visit after it waits for the read and shows the change, without a new discovery and without dropping anything else. Reading them never starts a refresh.
7. **Failures.** When the operation is absent the Catalog is as today. When the read fails, the Catalog lists the Sources without categories and shows one warning with the reason.
8. **Text.** Category names come from a file the user can edit: one line each, through `singleLine` and the safe `Text`. The list never exceeds its height at 80x24, the warning included: a line break or a wrapped line counts as the rows it takes (the reviews of J002 found this three times).

## Scope
In: the design above; README.md and README.es.md (Catalog in the TUI section); CHANGELOG `[Unreleased]`.
Out: choosing a category from the Catalog; Updates, Installations, Agents and Profile views; the Sources view, the CLI and the state, unless a defect blocks this job, which you report.

## Inputs to read
- `src/tui/catalog-tree.ts`, `src/tui/catalog-browse.ts`, `src/tui/catalog-view.tsx`, `src/tui/catalog-panel.tsx` whole; `src/tui/catalog-state.ts` (`useCatalogSkills`, retention).
- `src/source-categories.ts`, `src/tui/tree.ts`, `src/tui/tree-navigation.ts`.
- How J002 reads the categories and words its warning, in `src/tui/sources-view.tsx` (`readCategories`, `Categories unavailable: …`): share one reader instead of writing a second.

## Impact map
- Impact map:
  - Consumers of what changes: `buildTree` is called by `src/tui/catalog-view.tsx`; `NodeData` is read in `catalog-browse.ts`, `catalog-panel.tsx`, `catalog-view.tsx` and `catalog-tree.ts`; `CatalogRowLine` colors rows by kind.
  - Existing guards: zones in `.fallowrc.json` (`src/tui/**` may import application, core and infrastructure).
  - Reusable helpers: `groupSourcesByCategory`, `UNCATEGORIZED` (`src/source-categories.ts`), `singleLine` (`src/tui/catalog-tree.ts`).
  - Tests that exercise the area: `tests/tui-catalog-view.test.tsx`, `tests/tui-catalog-labels.test.ts`, `tests/tui-catalog-skills-group.test.ts`, `tests/tui-catalog-batch.test.tsx`, `tests/tui-catalog-install.test.tsx`, `tests/tui-catalog-packages.test.tsx`, `tests/tui-catalog-apps.test.tsx`, `tests/tui-catalog-agents-mcp.test.tsx`.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json`, `lint`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json`, `test`), job check.
  - Build: `tsc` and `pnpm typecheck` (`package.json`), job checks.
  - Dead code: fallow `dead-code` (`package.json`, `audit:dead-code`), not a job check; runs in CI.
  - Duplicated logic: fallow `dupes` (`package.json`, `audit:dupes`), not a job check; reuse the helpers in the impact map.

## Acceptance
- With Sources in two categories and one without, the first level shows the two categories in order, then `Uncategorized`, then the Apps group, and each opens to its Sources.
- With no category assigned, and in a Catalog opened for one Source, the frame equals the one at the base.
- Under a category: `space`, `a`, the selected count and a batch install act on the same Skills as without categories.
- `a`, `space` and `i` on a category row change nothing and say what to do.
- A filter shows its matches under their category, already open, also when all of them are uncategorized, and lists no Package that does not match.
- A category changed between two visits to the Catalog shows in the second visit, without a new discovery, through the App with the picker too.
- A revisit without a change in between shows the list at once, with no loading line, also when the read of the categories is slow.
- An invalid category file shows a warning and the Catalog works without categories, within 24 rows at 80x24 with a full list.
- A category name with a control character or a line break stays on one row and is not printed raw.

Coverage: the new tests cover every criterion; no E2E journey does, because the PTY journeys check start and navigation. Review is semantic and combined with the job checks: the risk is a key that finds fewer Skills than those shown, which needs reading every use of the tree. It stops at a pass with no open finding.

## Checks
- Checks and expected evidence: report each with the full candidate SHA, one per bullet:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test:single tests/tui-catalog-categories.test.tsx` (new)
  - `pnpm test:single tests/tui-catalog-view.test.tsx`
  - `pnpm test:single tests/tui-catalog-labels.test.ts`
  - `pnpm test:single tests/tui-catalog-skills-group.test.ts`
  - `pnpm test:single tests/tui-catalog-batch.test.tsx`
  - `pnpm test:single tests/tui-catalog-install.test.tsx`
  - `pnpm test:single tests/tui-catalog-packages.test.tsx`
  - `pnpm test:single tests/tui-catalog-apps.test.tsx`
  - `pnpm test:single tests/tui-catalog-agents-mcp.test.tsx`
  - `node ~/Work/isSWF/tools/isswf-verify.mjs --project ~/Work/isSWF_worktrees/agent-depot-i0050-j003 --tier job` (foreground, 10 minute timeout, once on the final commit)
- In the worktree do not run pnpm: call the same tools with `node node_modules/...` (for one test: `node node_modules/typescript/bin/tsc`, then `node scripts/test-single.mjs <file>`), as `.isswf/project-setup.md` explains.
- Tests inject their operations or use temporary directories. No test uses the network, the real cache or the real state.

## Dependencies, risks, pending decisions
Depends on J002, integrated. Main risk: a function that walks the tree and expects the Sources at its first level; point 3 names the known one, look for others. No path or file handling changes, so no Windows run before integration. No pending decision.
`.isswf/project-setup.md` has no Start recipe; the view is exercised by its rendering tests.

## Methodology
- Methodology considered:
  - isswf-writing: not selected: short additions in both READMEs and one CHANGELOG entry.
  - isswf-interview: not selected: the operator saw the screens (Decisions 2026-12-26).
  - researcher: not selected: the coordinator read the code; results are in the design section.
  - planner: not selected: the coordinator designed the job from its own code reading.
  - design principles: selected: the tree gains a level that several functions walk. Path: ~/Work/isSWF/.agents/roles/references/design-principles.md
  - execution principles: not selected: no parallel ownership, retry or migration.
  - verification principles: not selected: component tests give the evidence.
  - isswf-debug: not selected: no defect.
  - bug diagnosis: not selected: no defect.
  - isswf-tdd: selected: new behavior with cheap seams; RED commit before GREEN. Path: ~/Work/isSWF/.agents/skills/isswf-tdd/SKILL.md
  - isswf-e2e: not selected: no new journey; the E2E suite runs in CI on the initiative PR.
  - isswf-security: not selected: names only, through the sanitizing `Text`; an acceptance line covers it.
  - isswf-performance: not selected: one small local file is read with the Sources.
  - isswf-observability: not selected: no instrumentation.
  - isswf-handoff: selected for the coordinator's review handoff, not for the worker. Path: ~/Work/isSWF/.agents/skills/isswf-handoff/SKILL.md

## Implementation units
1. The tree level, its keys, the reading of the categories and the documentation. Closes when review passes.
