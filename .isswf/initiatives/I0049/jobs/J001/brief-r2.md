# I0049 J001 brief r2 — Escape repository text in the export preview and in the Package-owned Skill refusal

Trusted factory root: ~/.claude/plugins/cache/isswf/isswf/1.14.1. Project: ~/Work/agent-depot. Examined base: 1361e904ee7e878c3e08ccd0bf78acd9e7aae89a (`main`).

- Target codebase base (full Git SHA): 1361e904ee7e878c3e08ccd0bf78acd9e7aae89a

- Owner: coordinador. Role: coordinator inline, shared-sequential in the primary checkout, on branch `fix/i0049-invisible-text`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Operation ownership: coordinator inline, because the change is a few lines whose causes are already located; the coordinator also owns push, pull request, CI and merge.
- Size: S
- Budget: up to 3 review rounds with 2 correction cycles.
- Indicative time: unknown (no timing recorded for this size in this project).
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session only).

## Outcome and reason
I0048 J005 escaped the Package output of the CLI and left two texts raw (V002-F6). A name with U+202E or U+009B can still change how they look on the terminal. Neither approves a command.

Changed from [r1](brief-r1.md): usage errors are escaped too (design 4, review V001-F1). The rest is the same.

## Accepted decisions (plan, Decisions 2026-12-24)
- Operator: correct both texts.

## Design settled by the coordinator
1. **Export preview.** `runProfileExport` escapes each preview line where it prints it, as `runProfileImport` does. `profileExportPreview` stays plain, because the TUI escapes it.
2. **Exported JSON.** Standard output and `--out` are the artifact and keep the original text.
3. **Refusal text.** `assertSkillNotPackageOwned` quotes both names with `quoteName`: control characters stay for the view to escape once, and a line break does not start a line.
4. **Where the CLI escapes it.** The final handler of `runCli` cannot escape, because the `package`, `agent` and `mcp` errors arrive escaped. The error rule of `runPackageCommand` becomes a shared function, also applied to `install` and `uninstall`, the commands that reach the refusal. A usage error is escaped too and keeps its class: `install --manifest` can quote a Skill path of the project manifest in one (`src/cli.ts:1943`, `src/skill-install.ts:411` and `:456-460`).

## Scope
In: the design above, tests, CHANGELOG `[Unreleased]`.
Out: other Skill, App and Source lines of the CLI, the TUI, wording changes, a release.

## Inputs to read
- `src/profile-cli.ts:17-37` and `:87-101`; `src/package-owned-skills.ts:189-199`.
- `src/package-cli.ts:40-70`; `src/package-model.ts:222-233`; `src/control-text.ts`.
- `src/cli.ts:258-310` (command table) and `:429-432` (final handler).

## Impact map
- Impact map:
  - Consumers of what changes: the refusal is raised from `src/skill-install.ts:638` and `:667` (CLI `install`, profile import, TUI install) and from `src/user-global-skill-inventory.ts:440` and `:556` (CLI `uninstall --unmanaged-skill` at `src/cli.ts:959`, TUI removal).
  - Existing guards: `src/profile-cli.ts:100` escapes import results; `src/tui/safe-text.tsx` escapes the TUI.
  - Reusable helpers: `escapeControlText`, `quoteName`, the error rule at `src/package-cli.ts:47-52`.
  - Tests that exercise the area: `tests/package-owned-skills.test.ts`, `tests/profile.test.ts`, `tests/package-cli.test.ts`, `tests/skill-install.test.ts`, `tests/cli.test.ts`.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json`, `lint`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json`, `test`), job check.
  - Build: `tsc` and `pnpm typecheck` (`package.json`), job checks.
  - Dead code: fallow `dead-code` (`package.json`, `audit:dead-code`), not a job check; runs in CI.
  - Duplicated logic: fallow `dupes` (`package.json`, `audit:dupes`), not a job check; runs in CI.

## Acceptance
- With U+202E and U+009B in a Package name, no preview line of `export` has a raw one, each appears as one visible escape, and the JSON on standard output still parses to the original name.
- With U+202E, U+009B, ESC and a line break in the name of the Package that provides a Skill, `install` and `uninstall --unmanaged-skill` fail with an error without raw characters, each escaped once, and with no added line.
- `import` shows the same refusal escaped once.
- A usage error of `install`, `uninstall` or `package` shows U+202E as a visible escape and is still a usage error.
- Ordinary names print as at the base.

Coverage: new tests cover `export`, `install` and `uninstall` through `runCli`; the escape of `import` results has a test, and its text comes from the same function. No E2E journey does, because the output is plain text. Review is semantic, combined with the job checks: the risk is a line that stays raw or is escaped twice. It stops at a pass with no open finding.

## Checks
- Checks and expected evidence:
  - `pnpm test:single tests/package-owned-skills.test.ts`
  - `pnpm test:single tests/profile.test.ts`
  - `pnpm test:single tests/package-cli.test.ts`
  - `pnpm test:single tests/skill-install.test.ts`
  - `pnpm test:single tests/cli.test.ts`
  - `node ~/.claude/plugins/cache/isswf/isswf/1.14.1/tools/isswf-verify.mjs --project ~/Work/agent-depot --tier job`

## Dependencies, risks, pending decisions
No dependency. No path handling changes, so no Windows run before integration. No pending decision.

## Methodology
- Methodology considered:
  - isswf-writing: not selected: one CHANGELOG entry.
  - isswf-interview: not selected: the operator named both texts and the outcome (Decisions 2026-12-24).
  - researcher: not selected: the code names both causes.
  - planner: not selected: one small correction.
  - design principles: selected: the escape belongs at the output boundary. Path: ~/.claude/plugins/cache/isswf/isswf/1.14.1/.agents/roles/references/design-principles.md
  - execution principles: not selected: no parallel ownership, retry or migration.
  - verification principles: not selected: unit tests give the evidence.
  - isswf-debug: not selected: the cause is known.
  - bug diagnosis: not selected: the cause is known.
  - isswf-tdd: selected: cheap regression seam; RED commit before GREEN. Path: ~/.claude/plugins/cache/isswf/isswf/1.14.1/.agents/skills/isswf-tdd/SKILL.md
  - isswf-e2e: not selected: no new journey.
  - isswf-security: selected: repository text printed on the terminal. Path: ~/.claude/plugins/cache/isswf/isswf/1.14.1/.agents/skills/isswf-security/SKILL.md
  - isswf-performance: not selected: no performance change.
  - isswf-observability: not selected: no instrumentation.
  - isswf-handoff: selected for the coordinator's review handoff. Path: ~/.claude/plugins/cache/isswf/isswf/1.14.1/.agents/skills/isswf-handoff/SKILL.md

## Implementation units
1. Both texts with their tests. Closes when review passes.
