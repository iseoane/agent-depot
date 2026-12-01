# I0037 J003 brief r1 — read-only doctor

Trusted factory root: C:/Users/iseoane/.claude/plugins/cache/isswf/isswf/1.11.2. Project C:/0-BackupVF/WorkSpace/agent-depot; read AGENTS.md, CONTEXT.md, docs/adr/ (0004, 0006). Base: 611090c. Role `.agents/roles/worker.md`. Draft: open scope decisions below.

## Open decisions (operator)
1. Final check list and which are in v1.
2. Output: grouped by area, severity levels, `--json` shape.
3. Exit codes; whether the TUI shows doctor results.
4. Network allowed (e.g. Source remote reachability) or strictly local.

## Reading map
Error sources to reuse: src/source-state.ts:30, src/package-state.ts:32, src/app-flow.ts:144; src/self-update.ts `npmGlobalExecutable` (install location logic); path-safety.ts. Register the new module in .fallowrc.json boundaries.
