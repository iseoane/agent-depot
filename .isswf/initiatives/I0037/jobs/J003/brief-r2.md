# I0037 J003 brief r2 — read-only `agent-depot doctor`

Trusted factory root: /home/iseoane/.claude/plugins/cache/isswf/isswf/1.11.3 (role `.agents/roles/worker.md`; skill `.agents/skills/isswf-tdd/SKILL.md`, mandatory: show a real RED before each GREEN). Project /home/iseoane/Work/agent-depot (Linux); read AGENTS.md, CONTEXT.md, docs/adr/ (0004, 0006). Supersedes r1 (Windows paths, open decisions).

## Workspace
Shared checkout, dedicated branch `feat/i0037-doctor` (already checked out by the coordinator). Commit only there, conventional commits, no AI attribution lines. No push, PR, merge or release.

## Operator decisions (2026-12-01)
1. v1 includes ALL plan checks: global install integrity (npm staging dirs left by an interrupted install, missing bin shims, multiple `agent-depot` on PATH), Source registry/state validity, Package state validity, Source cache integrity, broken Skill links in Hosts, invalid App recipes, missing Host CLIs.
2. Coordinator defaults: output grouped by area; each finding has severity `error` | `warning`, a message and a concrete next action. `--json` prints `{ "ok": boolean, "findings": [{ "area", "id", "severity", "message", "action" }] }`.
3. Exit 0 with no errors (warnings allowed), 1 when any `error`; TUI out of scope.
4. Strictly local: no network, no Source refresh, no spawning Host CLIs (only resolve executables on PATH).

## Do
- New core module (e.g. `src/doctor.ts`, optionally split per area) returning findings; reuse existing loaders/validators (src/source-state.ts, src/package-state.ts, src/app-flow.ts recipe validation, src/self-update.ts install-location logic, path-safety.ts). Each check isolated: a throwing check becomes a finding, never aborts others.
- CLI `doctor [--json]` in src/cli.ts (or `doctor-cli.ts`) that only renders. Help text and README/README.es entry.
- Register new modules in `.fallowrc.json` boundaries.
- Tests with injected paths/env/PATH and fakes: healthy + broken per check, JSON shape, exit codes, and a no-writes test (sandbox snapshot before/after).

## Checks
`pnpm typecheck`, `pnpm lint`, `pnpm test`. Report honestly.

## Out of scope
`doctor --fix` (J004), self-update (J002), TUI.

## Report
Under 300 words: commits, files, checks summary, RED evidence, open risks.
