# I0036 J001 brief r1 — read-only load-time diagnosis

Trusted factory root: C:/Users/iseoane/.claude/plugins/cache/isswf/isswf/1.11.2 (role `.agents/roles/worker.md`, methodology `.agents/skills/isswf-performance/SKILL.md`). Project: C:/0-BackupVF/WorkSpace/agent-depot; read AGENTS.md and CONTEXT.md.

## Constraints
- READ-ONLY: no edits under src/ or tests/, no commits, no branch changes. Scripts and raw results only under `.scratch/` (untracked), named `i0036-*`.
- No install/update/uninstall/approval or other writes to real user state. Git fetches the app normally performs on load are allowed and part of the measurement; record them.
- Machine idle while measuring (no concurrent builds).

## Context
I0018 (`.isswf/initiatives/I0018/plan.md`): batched Git reads and immutable snapshot cache cut Catalog/Installations loaders ~30 s -> ~2.4 s; J004 PTY paint on 0.6.9: cold Catalog ~4 s, cold Installations ~2-3.6 s; J005 retains data on tab revisit. Updates view never measured; post-action refresh never decomposed. Reusable probes: `.scratch/measure-tui-paint.mjs`, `.scratch/measure-tui-paint-j005.mjs`, `.scratch/measure-installations.mjs`, `.scratch/measure-view-loads.mjs`, `.scratch/measure-catalog-combined.mjs`.

Operator: slowest is the FIRST load of Installations and Updates; actions themselves are fine, the reload after them feels slow; suspects Git or serial refreshes.

## Tasks
1. `pnpm build`; measure `node dist/src/cli.js` with real user state, N>=3: cold open, first load of every main tab (Sources, Catalog, Installations, Updates, others), revisit.
2. Decompose each load: per-phase wall time; count and duration of child processes (git network vs local, Host CLIs, npm, App recipe version checks); serial vs parallel waits; local CPU. Instrument via a `.scratch` harness or `NODE_OPTIONS --import` hook, not by editing src/.
3. Post-action refresh: from code, list what each action triggers afterwards; time those loaders directly. Identify redundant work (data an action cannot change, network refreshes repeated within seconds, independent sequential awaits, Updates re-fetching Sources refreshed at startup). Cite file:line.

## Report (English, under 400 words)
Per-page table (cold/revisit median and spread, N); top time sinks with file:line; unnecessary reloads with estimated savings; 2-4 ranked optimization proposals. Mark measured vs inferred. Raw results in `.scratch/i0036-*.json`.
