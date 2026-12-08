# I0039 J003 brief r1 — documentación de `then` y patch release 0.6.20

Trusted factory root: /home/iseoane/.claude/plugins/cache/isswf/isswf/1.12.0. Project /home/iseoane/Work/agent-depot. Read AGENTS.md, docs/releasing.md and .isswf/initiatives/I0039/jobs/J001/research-r1.md §7 J003. Owner: coordinador (writer). Role: worker.

## Do
- README.md "User-global App recipes": document `then` (shape, order, requires argv, preview labels `<step>.then[n]`, stop on first failure leaves the App possibly installed and untracked, recover by re-running the step, `--manual-done` never runs `then`, a missing then executable fails the step).
- skills/agent-depot-apprecipe/SKILL.md: replace "ordered steps only if present" guidance with `then`; keep the ban on invented fields and on concatenating commands; update "Representing preparation" and Execution step 2. Add `then` to assets/example.md only if the example stays parseable (tests/apprecipe-skill.test.ts).
- docs/adr/0007: add the decision (step is one unit, stop at first failure without version or tracking, uniform across the five actions, user-global with cwd = home).
- CHANGELOG `## [0.6.20] - 2026-12-08` (Added) and package.json version 0.6.20; no dependency changes.
- V002 F8: move the `describeManualCompletion` doc comment back above it in src/app-cli.ts.
- Release after merge: dispatch publish.yml for 0.6.20 from main and verify npm latest, tag and GitHub release.

## Methodology considered
isswf-writing: selected (user docs, skill, ADR). isswf-tdd: declined (no behavior change; F8 is a comment move). isswf-e2e: declined.

## Checks
pnpm typecheck, lint, test, test:skills, test:pack, `node dist/src/cli.js --version` prints 0.6.20.
