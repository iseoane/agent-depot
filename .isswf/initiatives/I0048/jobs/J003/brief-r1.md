# I0048 J003 brief r1 — Install loose agents and MCP servers from the Catalog

Trusted factory root: ~/.claude/plugins/cache/isswf/isswf/1.14.0. Project: ~/Work/agent-depot. Examined base: f3fdaf4bd62fd109d912f3acdd7518f9a57176c7 (`initiative/I0048` with J002).

- Target codebase base (full Git SHA): f3fdaf4bd62fd109d912f3acdd7518f9a57176c7

Read `AGENTS.md` first.

- Owner: coordinador. Role: `isswf-worker` (Claude, sonnet medium), in worktree `~/Work/isSWF_worktrees/agent-depot-i0048-j003` on branch `feat/i0048-j003`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Operation ownership: worker writes and commits on the job branch; the coordinator reviews and integrates into `initiative/I0048`.
- Size: M (two related install flows, one of which runs a Host command)
- Budget: one worker run, up to 3 review rounds with 2 correction cycles.
- Indicative time: about 30 minutes for the worker (the J002 worker run, also M, 2026-12-24). A guide, not a limit.
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session; a headless child may lack them, report which you used). Codegraph indexes the primary checkout, which lacks this initiative's code: read changed files in the worktree.

## Outcome and reason
Since J002 the Catalog lists loose agents and MCP servers, but `i` only says where to install them. After this job `i` installs them there, with the same preview and confirmation as the rest.

## Accepted decisions (plan, Decisions 2026-12-24)
- Loose agents and MCP servers are installed from the Catalog. Those that only a Package brings are installed only with that Package: their message does not change.

## Design settled by the coordinator
1. **Agents, one flow.** The Agents view already refreshes the Source, finds the definition again, plans, previews and confirms (`src/tui/agents-view.tsx`, `startInstall` and `confirmInstall`). Move that sequence, its preview chrome and its result texts to one module that both views use. A conflict keeps its explicit overwrite question. An unchanged definition says so and writes nothing.
2. **MCP servers.** `i` refreshes a Git Source, then calls `McpOperations.planInstall` for Host `claude`, shows the preview, and on `y` calls `execute`. The preview text that `describePlan` builds in `src/mcp-cli.ts` moves to the core beside the flow (`src/mcp-flow.ts`), so the CLI and the TUI show the same lines; the CLI output does not change. It shows the Host, user scope, command or URL, variable names and the risk line, never a variable value.
3. **Panel.** Both use the shared paged preview and `answerPaged`: `y` works only when the whole preview has been shown, `n` and `Esc` cancel and change nothing. While one is open or running the Catalog captures the keys, as for a Package. A step in progress shows what it does.
4. **One row at a time.** `i` acts on the highlighted row and never on marked Skills; marks stay as they were. `space` and `a` do not change.
5. **After an install.** An agent that is installed from that Source and path leaves the Catalog, as an installed Skill does; the Agents view manages it. One whose file is missing stays listed. When the installed agents cannot be read, all stay listed and the Catalog still works. An MCP server stays listed, because its state needs a Host command; the result message says what the Host answered. The list keeps its position.
6. **Kept data.** Installed agents are loaded with the other installed state and dropped from `ViewRetention` after an agent action here or in the Agents view, so a revisit is never stale (`src/tui/reload-scope.ts`, `src/tui/view-retention.ts`).
7. **Refresh.** When the refresh moved the commit, the Catalog reads its content again, as after a Package action. A definition or server that the refreshed Source no longer offers, or a Source that cannot be refreshed, gives an error that says it; nothing is installed.
8. **Untrusted text.** Names, paths, commands and Host output are escaped as in the existing previews.

## Scope
In: the design above, README.md and README.es.md (Catalog keys and views), CHANGELOG `[Unreleased]`.
Out: the Package approval files, which J004 changes in another worktree (`src/package-*.ts`, `src/tui/package-rows.ts`, `src/tui/installations-rows.tsx`, `src/tui/updates.ts`); removing agents or MCP servers from the Catalog, other Hosts for MCP servers, batch install, showing whether an MCP server is installed, any change in the CLI.

## Inputs to read
- `src/tui/agents-view.tsx`, `src/agent-flow.ts:66`, `src/mcp-flow.ts:42`, `src/mcp-cli.ts` (`confirmAndRun`, `describePlan`).
- `src/tui/catalog-browse.ts` (`memberInstallHint`, `chooseHosts`), `src/tui/catalog-view.tsx`, `src/tui/catalog-members.ts`, `src/tui/catalog-actions.ts` (`ActionMode`), `src/tui/catalog-panel.tsx` (`ActionPanel`).
- `src/tui/package-actions.tsx` as the pattern for modes shared between views; `src/tui/mode-keys.ts:86`.
- `src/tui/reload-scope.ts`, `src/tui/view-retention.ts`, `src/tui/catalog-installs.ts` (`loadInstalledSkills`, `isInstalled`).

## Impact map
- Impact map:
  - Consumers of what changes: `src/tui/app.tsx` (Agents view and retention), `src/mcp-cli.ts` (preview lines), `src/tui/catalog-view.tsx`.
  - Existing guards: `AgentOperations.install` plans again before it writes and refuses a conflict without overwrite; `McpOperations.execute` runs nothing without confirmation; zones in `.fallowrc.json`.
  - Reusable helpers: `describeAgentInstallPlan`, `answerPaged`, `PagedPreview`, `busy`, `installedChangedBy`, `invalidateRetention`.
  - Tests that exercise the area: `tests/tui-agents.test.tsx`, `tests/tui-catalog-agents-mcp.test.tsx`, `tests/tui-catalog-members.test.ts`, `tests/tui-catalog-packages.test.tsx`, `tests/tui-catalog-batch.test.tsx`, `tests/tui-retention.test.tsx`, `tests/tui-action-reload.test.tsx`, `tests/mcp-cli.test.ts`, `tests/mcp-flow.test.ts`.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json`, `lint`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json`, `test`), job check.
  - Build: `tsc` and `pnpm typecheck` (`package.json`), job checks.
  - Dead code: fallow `dead-code` (`package.json`, `audit:dead-code`), not a job check; runs in CI.
  - Duplicated logic: fallow `dupes` (`package.json`, `audit:dupes`), not a job check; the two views must share the agent flow.

## Acceptance
- `i` on a loose agent refreshes its Source, shows the preview that `agent-depot agent install` shows, and writes the same file and record on `y`. `n`, `Esc` and a `y` before the end of the preview change nothing.
- A conflicting agent file is replaced only through the overwrite question.
- `i` on a loose MCP server refreshes its Source, shows the lines of `agent-depot mcp install`, and only on `y` runs the same Host command. A Host failure shows its reason.
- The output of `agent-depot mcp install`, `mcp remove` and `agent install` is the same as at the base.
- With marked Skills, `i` on one of these rows installs only that row and keeps the marks.
- An installed agent leaves the Catalog without a restart, also when it was installed in the Agents view, and returns after it is removed there.
- The Agents view lists, installs and removes as before.
- An agent or MCP server that only a Package brings still cannot be installed alone.
- A definition that disappeared with the refresh, and a Source that cannot be refreshed, give an error and install nothing.

Coverage: the new tests cover every criterion with injected operations and, for agents, a temporary home; no E2E journey does, because the PTY journeys do not register a Source with agents. Review is semantic, combined with the job checks: the risk is a write or Host command without the confirmation. It stops at a pass with no open finding.

## Checks
- Checks and expected evidence: report each with the full candidate SHA, one per bullet:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test:single tests/tui-agents.test.tsx`
  - `pnpm test:single tests/tui-catalog-agents-mcp.test.tsx`
  - `pnpm test:single tests/tui-catalog-packages.test.tsx`
  - `pnpm test:single tests/tui-catalog-batch.test.tsx`
  - `pnpm test:single tests/tui-retention.test.tsx`
  - `pnpm test:single tests/tui-action-reload.test.tsx`
  - `pnpm test:single tests/mcp-cli.test.ts`
  - `pnpm test:single tests/mcp-flow.test.ts`
  - `node ~/.claude/plugins/cache/isswf/isswf/1.14.0/tools/isswf-verify.mjs --project ~/Work/isSWF_worktrees/agent-depot-i0048-j003 --tier job` (foreground, 10 minute timeout, once on the final commit)
- In the worktree do not run pnpm: call the same tools with `node node_modules/...` (for one test: `node node_modules/typescript/bin/tsc`, then `node scripts/test-single.mjs <file>`), as `.isswf/project-setup.md` explains.
- Tests inject their operations or use temporary directories. No test uses the network, the real cache, the real state or a real Host command.

## Dependencies, risks, pending decisions
Depends on J002, integrated. Main risk: two copies of the agent flow that drift apart; point 1 covers it. No pending decision.

## Methodology
- Methodology considered:
  - isswf-writing: not selected: small corrections in both READMEs and CHANGELOG entries.
  - isswf-interview: not selected: the operator settled scope and behavior with drawings (Decisions 2026-12-24).
  - researcher: not selected: the coordinator read the code; results are in the design section.
  - planner: not selected: the coordinator designed the job from its own code reading.
  - design principles: selected: a flow moves to a module shared by two views. Path: ~/.claude/plugins/cache/isswf/isswf/1.14.0/.agents/roles/references/design-principles.md
  - execution principles: not selected: no parallel ownership, retry or migration.
  - verification principles: not selected: component tests give the evidence.
  - isswf-debug: not selected: no defect with an unknown cause.
  - bug diagnosis: not selected: no defect with an unknown cause.
  - isswf-tdd: selected: new behavior with cheap seams; RED commit before GREEN. Path: ~/.claude/plugins/cache/isswf/isswf/1.14.0/.agents/skills/isswf-tdd/SKILL.md
  - isswf-e2e: not selected: no new journey; the E2E suite runs in CI on the initiative PR.
  - isswf-security: selected: a repository's declaration leads to a Host command, and the preview is the control. Path: ~/.claude/plugins/cache/isswf/isswf/1.14.0/.agents/skills/isswf-security/SKILL.md
  - isswf-performance: not selected: the coordinator measures the Catalog load at the initiative close.
  - isswf-observability: not selected: no instrumentation.
  - isswf-handoff: selected for the coordinator's review handoff, not for the worker. Path: ~/.claude/plugins/cache/isswf/isswf/1.14.0/.agents/skills/isswf-handoff/SKILL.md

## Implementation units
1. The shared agent flow and the shared MCP preview, with both existing callers unchanged in behavior. Closes when their tests pass.
2. `i` in the Catalog for both kinds, with the installed state and the documentation. Closes when review passes.
