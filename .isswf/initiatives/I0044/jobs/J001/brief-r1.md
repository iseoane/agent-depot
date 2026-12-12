# I0044 J001 brief r1 — `minimum_release_age` en la pista de mise de `self update`

Trusted factory root: /home/iseoane/.claude/plugins/cache/isswf/isswf/1.12.1. Project /home/iseoane/Work/agent-depot. Read AGENTS.md. Owner: coordinador (writer). Role: worker. Reviewer: isswf:isswf-reviewer (opus/medium), up to 3 rounds with up to 2 correction cycles (project-setup).

## Context
I0043 added the mise hint to `agent-depot self update` (src/cli.ts `runSelfUpdate`, `installer: "mise"`). mise honors `minimum_release_age`, so `mise use --global npm:@iseoane/agent-depot@latest` can resolve an older release (observed: 0.6.19 while 0.6.21 was published).

## Do
1. src/cli.ts: after the mise command line, print one line saying that mise's `minimum_release_age` can keep an older version, and how to skip it for this tool: `minimum_release_age = "0s"` on the tool's entry in mise's config.
2. README.md and README.es.md: explain the same case next to the existing mise sentence. CHANGELOG `## [Unreleased]` entry. No version bump, no release.
3. tests/self-update.test.ts: update the mise CLI output test.

## Acceptance
1. The mise `self update` output adds the `minimum_release_age` line; non-mise output unchanged.
2. README.md and README.es.md explain it.
3. pnpm typecheck, lint, test pass.

## Methodology considered
isswf-tdd: selected (update the output assertion first, observe it fail, then change src). isswf-writing: selected for README lines. isswf-e2e: declined (non-interactive message, unit-covered). Others: trigger does not apply.

## Checks
Job tier per verification.json: typecheck, lint, test (plus script-tests and skills for the code class).
