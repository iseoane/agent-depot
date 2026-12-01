# I0037 J001 brief r1 — why Windows self update broke the install

Trusted factory root: C:/Users/iseoane/.claude/plugins/cache/isswf/isswf/1.11.2. Project C:/0-BackupVF/WorkSpace/agent-depot; read AGENTS.md, CONTEXT.md, docs/adr/ (0004, 0006). Base: 611090c. Role `.agents/roles/diagnostician.md`; skill `isswf-debug`.

## Observed (operator machine, 2026-12-01)
After `agent-depot self update --yes`: package 0.6.17 present in %APPDATA%\npm\node_modules\@iseoane\agent-depot, npm staging dir `node_modules/@iseoane/.agent-depot-fRZ7ejdW` left behind, shims agent-depot / .cmd / .ps1 missing from %APPDATA%\npm. Original error text not captured.

## Reading map
- src/self-update.ts:98-170 — `npmGlobalExecutable`, `apply` (npm install -g run from inside the running CLI, COMMAND_TIMEOUT_MS 30 s at :11, `--ignore-scripts` at :162).
- src/cli.ts — self update dispatch (search `createSelfUpdateOperations`).
- src/process-runner.ts — timeout/kill behavior.

## Do
Reproduce against a temporary npm prefix (`npm_config_prefix`), never the operator's real global install. Discriminate EBUSY/EPERM vs timeout kill vs other. No product code change; no global installs.

## Report
Cause with evidence, reproduction steps, recommendation for J002.
