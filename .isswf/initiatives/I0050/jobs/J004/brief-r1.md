# I0050 J004 brief r1 — The Catalog fits the terminal, and E2E expects the current screens

Trusted factory root: ~/Work/isSWF. Project: ~/Work/agent-depot.

- Target codebase base (full Git SHA): 671c1d7d8c9cfdd588ca2238347d9773899b1dc2

Read `AGENTS.md` first.

- Owner: coordinador, in worktree `~/Work/isSWF_worktrees/agent-depot-i0050-j004` on branch `feat/i0050-j004`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Operation ownership: the coordinator implements inline (A001), because it reproduced the defect and knows the code; it also reviews the result with an independent reviewer and integrates into `initiative/I0050`.
- Size: S (the rows of one screen, one shared component and three journeys)
- Budget: up to 3 review rounds with 2 correction cycles. If U1 needs a second correction round, the operator is asked whether to release without it, as the retrospective recommends.
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session). Codegraph indexes the primary checkout, which lacks the code of this initiative: read files in the worktree.

## Outcome and reason
Operator, 2026-12-26: "Ok y saca release minor", on the proposals U1 and U2 of `.isswf/retrospectives/I0050.md`. At 80x24 the Host step of a Skill install overwrites the header and rows of the list; with two marks it does not show its first option, `1 pi`. 0.8.2 does the same. CI run 52016189681 also failed on three journeys that expect the screens from before J002 and J003.

## Design settled by the coordinator
1. **Steps of an action.** While an action is not browsing, the Catalog draws only its panel, as the confirmation, the Packages and the Apps already do. Leaving the action shows the list again with its position and marks.
2. **Browsing.** The list takes the rows that the other parts leave: refresh line, warnings, header, filter line, help, window indicator, selected count and result. One function counts them from the texts that are drawn. The list keeps at least three rows.
3. **Too many rows.** When a result or the warnings do not fit, their middle is left out and one row says how many rows are missing. The first and the last row stay.
4. **Footer.** The key hints of the App can take two rows; the Catalog counts them.
5. **Sources.** The built-in row and the column titles take one row each at any width.
6. **React keys.** `Text` in `src/tui/safe-text.tsx` passes its children as separate arguments, as JSX does. No view adds keys for this.
7. **Shared check.** One test helper reads a frame of the App and fails when the header, a panel border or the footer is cut or overwritten, or when the window indicator does not match the rows drawn. A count of 24 lines proves nothing, because Ink cuts the frame. Run it once on Sources, Installations, Updates, Profile and Agents with a full list; a small failure there is corrected, a larger one is reported to the operator.
8. **E2E.** Only expectations change: `tests/e2e/tui.e2e.test.ts:349` (the start of a long URL is cut), `:710` and `:715` (the filter has to match the Package), `:1027` (a long App name is cut). Each keeps what it checks.

Excluded: other views' layouts beyond point 7, terminals below 80x24 beyond what the present tests cover, and any change to what a step does.

## Inputs to read
- `src/tui/catalog-view.tsx`, `src/tui/catalog-panel.tsx`, `src/tui/panel-parts.tsx` (`BorderPanel`, `ListFooter`), `src/tui/window.ts`, `src/tui/text-wrap.ts`, `src/tui/app.tsx`, `src/tui/safe-text.tsx`, `src/tui/sources-view.tsx` (rows).
- `tests/e2e/tui.e2e.test.ts`, `tests/preview-footer.ts`.

## Impact map
- Impact map:
  - Consumers of what changes: `ListFooter` is drawn by `catalog-view.tsx` and `installations-view.tsx`; `Text` of `safe-text.tsx` by every view; `useListHeight` by six views.
  - Existing guards: zones in `.fallowrc.json`.
  - Reusable helpers: `wrapText`, `elideMiddle` (`src/tui/text-wrap.ts`), `wrappedLineCount`, `useListHeight`.
  - Tests that exercise the area: `tests/tui-catalog-view.test.tsx`, `tests/tui-catalog-batch.test.tsx`, `tests/tui-catalog-install.test.tsx`, `tests/tui-catalog-categories.test.tsx`, `tests/tui-window.test.tsx`, `tests/tui-escape-control-text.test.tsx`, `tests/tui-sources-view.test.tsx`.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json`, `lint`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json`, `test`), job check.
  - Build: `tsc` and `pnpm typecheck` (`package.json`), job checks.
  - Dead code: fallow `dead-code` (`package.json`, `audit:dead-code`), not a job check; runs in CI.
  - Duplicated logic: fallow `dupes` (`package.json`, `audit:dupes`), not a job check; reuse the helpers in the impact map.

## Acceptance
- At 80x24 with a full list, the shared check passes for: browsing, two marks, marks with a one-line result, a result of several lines, an active filter, two Source warnings, and more warnings than fit.
- The Host, scope and version steps, with and without marks, show every option and the title; `Esc` returns to the same row and marks.
- At 40 columns the built-in row of Sources takes one terminal row.
- Rendering Sources and Catalog logs no React `unique key` warning.
- Control characters in warnings and results are still shown as escapes, once.
- The E2E suite passes at the candidate, run locally on Linux and in CI.

Coverage: new rendering tests cover every criterion but the last, which the existing journeys cover. Review is semantic and combined with the job checks: the risk is a part that is drawn and not counted. It stops at a pass with no open finding.

## Checks
- Checks and expected evidence: report each with the full candidate SHA, one per bullet:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test:single tests/tui-screen-fit.test.tsx` (new)
  - `pnpm test:single tests/tui-catalog-view.test.tsx`
  - `pnpm test:single tests/tui-catalog-batch.test.tsx`
  - `pnpm test:single tests/tui-catalog-install.test.tsx`
  - `pnpm test:single tests/tui-catalog-categories.test.tsx`
  - `pnpm test:e2e`
  - `node ~/Work/isSWF/tools/isswf-verify.mjs --project ~/Work/isSWF_worktrees/agent-depot-i0050-j004 --tier job` (once on the final commit)
- In the worktree do not run pnpm: call the same tools with `node node_modules/...`, as `.isswf/project-setup.md` explains.
- Tests inject their operations or use temporary directories. No test uses the network, the real cache or the real state.

## Dependencies, risks, pending decisions
Depends on J003, merged in `initiative/I0050`. Main risk: a test that expects the list beside an install step. No path or file handling changes, so no Windows run before integration; the CI run on the initiative branch includes Windows. No pending decision.
`.isswf/project-setup.md` has no Start recipe; the view is exercised by its rendering tests and the E2E journeys.

## Methodology
- Methodology considered:
  - isswf-writing: not selected: short additions in both READMEs and one CHANGELOG entry.
  - isswf-interview: not selected: the operator accepted U1 and U2 as the retrospective describes them (Decisions 2026-12-26).
  - researcher: not selected: the coordinator read the code; results are in the design section.
  - planner: not selected: the coordinator designed the job from its own code reading.
  - design principles: selected: one place decides how many rows each part of the view takes. Path: ~/Work/isSWF/.agents/roles/references/design-principles.md
  - execution principles: not selected: no parallel ownership, retry or migration.
  - verification principles: selected: a defect that returned three times needs a check that can fail. Path: ~/Work/isSWF/.agents/roles/references/verification-principles.md
  - isswf-debug: not selected: the cause is known and reproduced.
  - bug diagnosis: not selected: the cause is known and reproduced.
  - isswf-tdd: selected: defects with a cheap rendering seam; RED commit before GREEN. Path: ~/Work/isSWF/.agents/skills/isswf-tdd/SKILL.md
  - isswf-e2e: not selected: three expectations of existing journeys change; no journey is new.
  - isswf-security: not selected: texts keep their escaping; an acceptance line covers it.
  - isswf-performance: not selected: the row count reads texts already in memory.
  - isswf-observability: not selected: no instrumentation.
  - isswf-handoff: selected for the coordinator's review handoff, not for the worker. Path: ~/Work/isSWF/.agents/skills/isswf-handoff/SKILL.md

## Implementation units
1. The check, the layout of the Catalog, the Sources row, the React keys and the three journeys. Closes when review passes.
