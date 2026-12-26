# I0050 J002 brief r2 — Categories in the Sources view

Trusted factory root: ~/Work/isSWF. Project: ~/Work/agent-depot.

- Target codebase base (full Git SHA): 1ccbdbeea368cfc6e85057365dc73a69583f554c

Read `AGENTS.md` first.

- Owner: coordinador. Role: `isswf-worker` (Claude, sonnet medium), in worktree `~/Work/isSWF_worktrees/agent-depot-i0050-j002` on branch `feat/i0050-j002`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Revision r2: every list row takes one terminal row, and paging counts displayed lines (review V001, F1 and F2). Nothing else changes.
- Operation ownership: worker writes and commits on the job branch (A001); coordinator inline for the r2 correction (A002), because it is one row's layout and one paging function; the coordinator reviews and integrates into `initiative/I0050`.
- Size: M (one screen with two related flows: grouping and picker)
- Budget: one worker run, up to 3 review rounds with 2 correction cycles.
- Indicative time: about 13 minutes for the worker (the I0050 J001 worker run, also M, 2026-12-26). A guide, not a limit.
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session; a headless child may lack them, report which you used). Codegraph indexes the primary checkout, which lacks J001: read changed files in the worktree.

## Outcome and reason
The operator wants to see the repositories grouped by purpose and to choose the category without leaving the TUI. J001 gave the state and the operations; this job uses them in the Sources view.

## Accepted decisions (plan, Decisions 2026-12-26)
- The user picks the category; nothing guesses it. One category per Source. With none assigned the view looks as before.
- The screens shown to the operator: Sources under category headers; `c` opens a picker for the highlighted or marked Sources; the picker shows the URL and Skill names, then the categories with their description, "New category…" and "No category"; after adding a repository the picker opens by itself and Esc skips it.
- Rename and remove stay in the CLI.

## Design settled by the coordinator
1. **State.** The view reads the categories with `readSourceCategories` together with the Sources, and again after each change. When the operation is absent (embedders, existing fakes) the view behaves as today and `c` says that categories are not available.
2. **Grouping.** With at least one listed Git Source in a category, the Git Sources appear in the order of `groupSourcesByCategory`, each group under a header line such as `Development (4)`, `Uncategorized` last. The built-in Source stays the fixed first row and App recipes stay after all Git Sources, under no category header; give them a header only if the list would otherwise read as part of Uncategorized. With no assignment: no header and today's order.
3. **Navigation.** Headers are never highlighted and never marked. The order that the keys use (`rowsRef`) is the order displayed. The highlight follows the Source by id when its group changes (`resolveIndex`).
4. **Height.** Headers take terminal rows, so the window is computed over the displayed lines, headers included: the list never exceeds the height it has, and the highlighted row is always visible. Every row, grouped or not, takes one terminal row: a URL that does not fit loses its beginning, so the repository name and the refresh mark stay. PageUp and PageDown move by displayed lines, so paging shows every row. The position indicator may count lines or rows, but its numbers must agree with each other. Prefer a pure function that builds the displayed lines, tested without rendering.
5. **`c`.** Opens the picker for the marked Sources, or for the highlighted one when none is marked; on an App row it says that only Git Sources take a category. Marks are cleared after a successful change, as `r` does.
6. **Picker.** It replaces the list, as the confirmation previews do.
    - Top: for one Source, its repository name and URL, and up to 6 Skill names; for several, how many and their names, cut to one line.
    - Skill names load after the picker is shown and never delay or block a choice. When there is no local copy or the read fails, it says that `r` in Sources downloads the repository. It must not start a refresh.
    - List: the categories in their order, with the description beside or under the highlighted one, then `New category…` and `No category`. The highlight starts at the current category when all the chosen Sources share one, otherwise at the first.
    - Keys: `j`/`k`, arrows, PageUp and PageDown move; Enter chooses; Esc leaves without a change. The list is windowed: at 24 rows, and in the smallest height the list supports, the highlighted row stays visible.
    - `New category…` opens a text input; Enter creates and assigns, Esc returns to the list. A refused name (too long, reserved, invisible characters) shows the reason and keeps the text.
    - Enter on a category applies at once: the picker already names the Sources and the category, and the change is undone the same way. `No category` clears.
7. **After adding.** When `n` registers a new Git Source, the picker opens for it with the "Added Git Source" message kept visible. Esc leaves it without a category. It does not open when that Source already has a category or when the operation is absent.
8. **Failures.** When the categories cannot be read, the view lists the Sources ungrouped with one warning that carries the reason, and `c` shows that reason. A failed change shows its message and changes nothing.
9. **Text.** Names, URLs and Skill names go through the safe `Text` on one line each. Category names come from a file the user can edit.
10. **Hints and capture.** The footer hint of a Git Source row gains `c category`. The picker and its input report capturing, so `q` and the digits do nothing global there.
11. **Size of the view.** `src/tui/sources-view.tsx` is already 468 lines: put the picker and the displayed-lines function in their own modules under `src/tui/`.

## Scope
In: the design above; README.md and README.es.md (Sources view keys and behavior in the TUI section); CHANGELOG `[Unreleased]`.
Out: the Catalog (J003); rename and remove in the TUI; Updates, Installations, Agents and Profile views; the CLI and the state, unless a defect blocks this job, which you report.

## Inputs to read
- `src/tui/sources-view.tsx` whole, `src/tui/sources-mode.ts`, `src/tui/sources-recipes.tsx` (`handleKey`).
- `src/source-categories.ts` and the category members of `SourceOperations` in `src/sources.ts`.
- `src/tui/window.ts`, `src/tui/tree-navigation.ts` (paging), `src/tui/keys.ts`, `src/tui/panel-parts.tsx`, `src/tui/app.tsx:95` (capture and hints).
- `src/tui/catalog-tree.ts:52` (`sourceLabel`, the repository name).

## Impact map
- Impact map:
  - Consumers of what changes: `SourcesView` is rendered by `src/tui/app.tsx:149`; `sourceRowHints` is used by the shell for the first footer; `modeReducer` by the view only.
  - Existing guards: zones in `.fallowrc.json` (`src/tui/**` may import application, core and infrastructure).
  - Reusable helpers: `groupSourcesByCategory`, `categoryDescription` (`src/source-categories.ts`), `sourceLabel` and `singleLine` (`src/tui/catalog-tree.ts`), `computeWindow` and `pageStep` (`src/tui/window.ts`), `BorderPanel` and `Working` (`src/tui/panel-parts.tsx`).
  - Tests that exercise the area: `tests/tui-sources-view.test.tsx`, `tests/tui-sources-actions.test.tsx`, `tests/tui-sources-multiselect.test.tsx`, `tests/tui-sources-recipes.test.tsx`, `tests/tui-sources-app-groups.test.tsx`, `tests/tui-sources-removal.test.tsx`, `tests/tui-source-refresh.test.tsx`, `tests/tui-escape-control-text.test.tsx`, `tests/tui-app.test.tsx`.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json`, `lint`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json`, `test`), job check.
  - Build: `tsc` and `pnpm typecheck` (`package.json`), job checks.
  - Dead code: fallow `dead-code` (`package.json`, `audit:dead-code`), not a job check; runs in CI.
  - Duplicated logic: fallow `dupes` (`package.json`, `audit:dupes`), not a job check; reuse the helpers in the impact map.

## Acceptance
- With Sources in two categories and one without, the view shows three headers with their counts in category order and `Uncategorized` last; no key highlights or marks a header.
- `c` on one Source, and with several marked, assigns a listed category, a new one and none, and the groups change at once with the highlight on the same Source.
- After adding a repository the picker opens for it; Esc leaves it registered and uncategorized.
- With no assignment the frame equals the one at the base, except for the footer hint and for the rows that wrapped onto a second line at the base, which now take one.
- In a small terminal the list with headers and the picker fit in the rows available, and the highlighted row is visible, at 80x24 with a refresh session too.
- Paging down and up through grouped Sources shows every one of them.
- An invalid category file shows a warning and still lists the Sources; every other key works.
- A slow or failing Skill read does not delay a choice, and opening the picker refreshes nothing.
- A name or category with a control character or a line break stays on one row and is not printed raw.

Coverage: the new tests cover every criterion; no E2E journey does, because the PTY journeys check start and navigation. Review is semantic and combined with the job checks: the risk is a key that acts on another Source than the one shown, which needs reading the state handling. It stops at a pass with no open finding.

## Checks
- Checks and expected evidence: report each with the full candidate SHA, one per bullet:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test:single tests/tui-sources-categories.test.tsx` (new)
  - `pnpm test:single tests/tui-sources-view.test.tsx`
  - `pnpm test:single tests/tui-sources-actions.test.tsx`
  - `pnpm test:single tests/tui-sources-multiselect.test.tsx`
  - `pnpm test:single tests/tui-sources-recipes.test.tsx`
  - `pnpm test:single tests/tui-sources-app-groups.test.tsx`
  - `pnpm test:single tests/tui-sources-removal.test.tsx`
  - `pnpm test:single tests/tui-source-refresh.test.tsx`
  - `pnpm test:single tests/tui-app.test.tsx`
  - `node ~/Work/isSWF/tools/isswf-verify.mjs --project ~/Work/isSWF_worktrees/agent-depot-i0050-j002 --tier job` (foreground, 10 minute timeout, once on the final commit)
- In the worktree do not run pnpm: call the same tools with `node node_modules/...` (for one test: `node node_modules/typescript/bin/tsc`, then `node scripts/test-single.mjs <file>`), as `.isswf/project-setup.md` explains.
- Tests inject their operations or use temporary directories. No test uses the network, the real cache or the real state.

## Dependencies, risks, pending decisions
Depends on J001, integrated. Main risk: the highlighted row and the row a key acts on differ once headers exist; points 3 and 4 cover it. No path or file handling changes, so no Windows run before integration. No pending decision.
`.isswf/project-setup.md` has no Start recipe; the view is exercised by its rendering tests.

## Methodology
- Methodology considered:
  - isswf-writing: not selected: short additions in both READMEs and one CHANGELOG entry.
  - isswf-interview: not selected: the operator saw the screens (Decisions 2026-12-26).
  - researcher: not selected: the coordinator read the code; results are in the design section.
  - planner: not selected: the coordinator designed the job from its own code reading.
  - design principles: selected: the view gains a mode and a displayed-lines model. Path: ~/Work/isSWF/.agents/roles/references/design-principles.md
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
1. The displayed-lines function and the grouped list. Closes when its tests pass.
2. The picker, the prompt after adding, and the documentation. Closes when review passes.
