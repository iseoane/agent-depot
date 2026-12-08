# I0043 J001 brief r1 — `self update` reconoce instalaciones de mise

Trusted factory root: /home/iseoane/.claude/plugins/cache/isswf/isswf/1.12.0. Project /home/iseoane/Work/agent-depot. Read AGENTS.md. Owner: coordinador (writer). Role: worker. Reviewer: isswf:isswf-reviewer (opus/medium), 1 round budget plus up to 2 correction cycles (project-setup).

## Context
mise's npm backend installs `npm:@iseoane/agent-depot` under `<mise data dir>/installs/npm-iseoane-agent-depot/<version>/node_modules/@iseoane/agent-depot` (data dir default `~/.local/share/mise`, overridable with `MISE_DATA_DIR`). `npmGlobalInstallation()` in src/self-update.ts correctly refuses it, and src/cli.ts `runSelfUpdate` prints only npm/pnpm/npx alternatives.

## Do
1. src/self-update.ts: detect a mise npm-backend install from the real package root (segment `installs` whose parent is a `mise` directory or equals `MISE_DATA_DIR`, followed by a segment starting with `npm-`). When `check()` finds no verified npm global install and the package is a mise install, return `unsupported` with a reason naming mise and an `installer: "mise"` field. Injectable env for tests.
2. src/cli.ts: for `installer: "mise"`, print `Self-update is unavailable: <reason>` and `Update it with mise:` / `  mise use --global npm:<package>@latest`, exit 0; otherwise keep today's output.
3. README.md and README.es.md: mention the mise case where `self update` is documented. CHANGELOG `## [Unreleased]` entry. No version bump, no release.
4. Tests in tests/self-update.test.ts (mise path via realpath, MISE_DATA_DIR, non-mise unchanged) and the CLI output test where `self update` unsupported output is covered.

## Acceptance
1. A package root under `.../mise/installs/npm-*/...` (including through a `latest` symlink) yields `unsupported` with `installer: "mise"`.
2. `MISE_DATA_DIR=<dir>` installs are detected; unrelated paths and verified npm global installs behave as before.
3. CLI prints the mise command for mise installs and the existing npm/pnpm/npx guidance otherwise.
4. pnpm typecheck, lint, test pass.

## Methodology considered
isswf-tdd: selected (cheap behavioral seam in tests/self-update.test.ts; record red before green). isswf-writing: selected for the README lines. isswf-e2e: declined (non-interactive CLI message, unit-covered). Others: trigger does not apply. Existing tests cover acceptance once added; semantic review selected for the detection rule.

## Checks
pnpm typecheck, pnpm lint, pnpm test (job tier per verification.json).
