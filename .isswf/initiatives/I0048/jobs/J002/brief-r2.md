# I0048 J002 brief r2 — Agents and MCP servers in the Catalog

Change from r1: only the base field, which the review tool needs as a bare SHA. Attempt A001 ran with r1; outcome, design, scope, acceptance and checks are the same.

Trusted factory root: ~/.claude/plugins/cache/isswf/isswf/1.14.0. Project: ~/Work/agent-depot. Examined base: 2c3233e211b0a4890c80a1c053d2667b90a57320 (`initiative/I0048` with J001 and `main` merged).

- Target codebase base (full Git SHA): 2c3233e211b0a4890c80a1c053d2667b90a57320

Read `AGENTS.md` first.

- Owner: coordinador. Role: `isswf-worker` (Claude, sonnet medium), in worktree `~/Work/isSWF_worktrees/agent-depot-i0048-j002` on branch `feat/i0048-j002`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Operation ownership: worker writes and commits on the job branch; the coordinator reviews and integrates into `initiative/I0048`.
- Size: M (one screen with two new groups)
- Budget: one worker run, up to 3 review rounds with 2 correction cycles.
- Indicative time: about 15 minutes for the worker (the J001 worker run, also M, 2026-12-24). A guide, not a limit.
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session; a headless child may lack them, report which you used). Codegraph indexes the primary checkout, which lacks J001: read changed files in the worktree.

## Outcome and reason
The Catalog lists Packages and Skills by Source, but not the agents and MCP servers a Source offers, so the operator cannot see them. After this job each Source also shows its agents and its MCP servers, and those that come with a Package say so. Installing the loose ones from here is J003.

## Accepted decisions (plan, Decisions 2026-12-24)
- The Catalog groups Packages, Skills, agents and MCP servers by repository.
- Those of a Package are visible with a "comes with Package X" note and are installed only with it.
- Files in any other folder stay hidden.

## Design settled by the coordinator
1. **What is loose.** Agents: `AgentOperations.discover` (`src/agent-flow.ts:67`). MCP servers: `McpOperations.discover` (`src/mcp-flow.ts:42`). The TUI parses nothing itself. Rejected files are not listed, as today; `agent discover` and `mcp discover` report them. Never call `McpOperations.status` here: it runs a Host command.
2. **What comes with a Package.** The `memberNames` of the `agents` and `mcp-servers` components of the installable bundles already discovered (`src/package-model.ts:42`). Bundles that are not installable contribute nothing. Members of a Package the Host already has installed stay listed, as its Skills do, although its Package row is hidden: use the bundles from discovery, not the list that `ready` filters (`src/tui/catalog-state.ts`).
3. **Once per name.** Within one Source, a loose Claude agent and a Package agent with the same name are one row, as loose, that also names the Package. Codex and OpenCode agents never merge with a Package's agents, which are Claude's. The same rule holds for MCP servers, where a plugin at the repository root shares its `.mcp.json` with the loose discovery. A name that several Packages bring is one row that names them all. Loose agents of the same name in one Source stay separate rows and show their Host, and their path when the Host is the same too.
4. **Pure function.** The merge is a pure function in a module under `src/tui/`, tested without rendering.
5. **Tree.** Under each Source, after Packages and Skills: groups `Agents (N)` and `MCP servers (N)`, present only when they have rows. Node ids stay unique across Sources, Hosts, paths and Packages. A Source that offers only agents or only MCP servers appears. The number on the Source row counts its Skills, agents and MCP servers listed.
6. **Rows.** An agent shows its name, Host and, when loose, its description; an MCP server its name and, when loose, its transport. Do not show a command, URL, argument or variable value. A row that a Package brings carries the same badge as a Package-owned Skill (`packageOwnerBadge`), and the help line below the list names the Package in full. That help line counts in the reserved height (`helpLines` in `src/tui/catalog-view.tsx`), so the list never overflows. Every text from a repository passes through `singleLine` and the safe `Text`.
7. **Keys.** `i` on one of these rows acts on that row and ignores marked Skills, as a Package row does. Only from a Package: it says to install that Package from its Package row, or, when the Host already has it installed, that it is already installed with it. Loose: until J003 it says where to install it today, the Agents view (`6`) or `agent-depot mcp install <source-id> <name> --host claude`. `space` and `a` keep working on Skills only, with a message that is true for these rows.
8. **Filter.** The query matches the name of both kinds, and the description of a loose agent, as it does for Skills. The lines "No skills" and "No matching skills" do not appear while an agent or MCP server is listed.
9. **Failures.** Read each Source on its own. A failure adds one warning that names the Source and what could not be read, and never hides Skills, Packages or other Sources. When the Skills or Packages of that Source already gave a warning for the same missing copy, do not add another.
10. **State.** Both lists are part of `Discovery`, so they are kept and reloaded with the rest of the Source content (`src/tui/view-retention.ts`), and Sources are read together, not one after another, to keep the load time.
11. **Injection.** `TuiEnvironment` gains an optional MCP operations field beside `agents` (`src/tui/environment.ts`). Both defaults are built in one place each, with the view's home directory and Source operations, and the Agents view uses the same one for agents.

## Scope
In: the design above, README.md and README.es.md (Catalog behavior, views and keys), CHANGELOG `[Unreleased]`.
Out: installing, and hiding or marking installed agents and MCP servers (J003); the approval digest (J004); hooks in the Catalog; Profile; any change in discovery rules, the CLI or the Agents view beyond point 11.

## Inputs to read
- `src/tui/catalog-tree.ts:22` (node kinds), `src/tui/catalog-tree.ts:61` (`buildTree`), `openByDefault`, `describeRow`.
- `src/tui/catalog-state.ts:55` (`useCatalogSkills`, `ready`, `discover`).
- `src/tui/catalog-browse.ts:36` (marks), `chooseHosts`, `handleCatalogBrowseKey`.
- `src/tui/catalog-view.tsx`, `src/tui/catalog-panel.tsx`, `src/tui/catalog-filter.ts`, `src/tui/catalog-ownership.ts`.
- `src/agent-discovery.ts:17`, `src/mcp-discovery.ts:5` for the fields available.

## Impact map
- Impact map:
  - Consumers of the changed model: `NodeData` and `buildTree` are read by `src/tui/catalog-view.tsx`, `src/tui/catalog-panel.tsx`, `src/tui/catalog-browse.ts` and their tests; `Discovery` and `LoadState` by `src/tui/view-retention.ts`.
  - Existing guards: zones in `.fallowrc.json` (`src/tui/**` may import application, core and infrastructure).
  - Reusable helpers: `packageOwnerBadge` and its neighbors in `src/tui/catalog-ownership.ts`, `singleLine` and `truncateDescription` in `src/tui/catalog-tree.ts`, `packageOperationsOf` in `src/tui/environment.ts` as the pattern for defaults.
  - Tests that exercise the area: `tests/tui-catalog-view.test.tsx`, `tests/tui-catalog-packages.test.tsx`, `tests/tui-catalog-labels.test.ts`, `tests/tui-catalog-skills-group.test.ts`, `tests/tui-catalog-batch.test.tsx`, `tests/tui-retention.test.tsx`, `tests/tui-agents.test.tsx`, `tests/tui-escape-untrusted-text.test.tsx`.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json`, `lint`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json`, `test`), job check.
  - Build: `tsc` and `pnpm typecheck` (`package.json`), job checks.
  - Dead code: fallow `dead-code` (`package.json`, `audit:dead-code`), not a job check; runs in CI.
  - Duplicated logic: fallow `dupes` (`package.json`, `audit:dupes`), not a job check; reuse the helpers in the impact map.

## Acceptance
- A Source that offers only agents or only MCP servers appears in the Catalog, and the filter finds both by name.
- An agent or MCP server of a Package says which Package brings it, and `i` on it says to install that Package, also while some Skills are marked.
- An agent offered both loose and by a Package appears once, as loose, and names the Package. A Codex agent with the name of a Package's agent stays its own row without the Package.
- A failure reading the agents or MCP servers of one Source shows a warning and hides neither Skills, Packages nor other Sources.
- With a Source whose copy is missing, the Catalog shows no more warnings than at the base.
- Opening the Catalog runs no Host command.
- A name with control characters or a line break stays on one row and does not reach the terminal unescaped.
- In a small terminal the list and the help line fit in the available rows.

Coverage: the new tests cover every criterion; no E2E journey does, because the PTY journeys check start and navigation. Review is semantic and combined with the job checks: the risk is a wrong or hidden row, which needs reading the merge rules. It stops at a pass with no open finding.

## Checks
- Checks and expected evidence: report each with the full candidate SHA, one per bullet:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test:single tests/tui-catalog-view.test.tsx`
  - `pnpm test:single tests/tui-catalog-packages.test.tsx`
  - `pnpm test:single tests/tui-catalog-labels.test.ts`
  - `pnpm test:single tests/tui-catalog-skills-group.test.ts`
  - `pnpm test:single tests/tui-catalog-batch.test.tsx`
  - `pnpm test:single tests/tui-retention.test.tsx`
  - `pnpm test:single tests/tui-agents.test.tsx`
  - `pnpm test:single tests/tui-escape-untrusted-text.test.tsx`
  - `node ~/.claude/plugins/cache/isswf/isswf/1.14.0/tools/isswf-verify.mjs --project ~/Work/isSWF_worktrees/agent-depot-i0048-j002 --tier job` (foreground, 10 minute timeout, once on the final commit)
- In the worktree do not run pnpm: call the same tools with `node node_modules/...` (for one test: `node node_modules/typescript/bin/tsc`, then `node scripts/test-single.mjs <file>`), as `.isswf/project-setup.md` explains.
- Tests inject their operations or use temporary directories. No test uses the network, the real cache, the real state or a real Host command.

## Dependencies, risks, pending decisions
Depends on J001, integrated. Main risk: a Catalog that loads slower or shows repeated warnings; points 9 and 10 cover it. No pending decision.

## Methodology
- Methodology considered:
  - isswf-writing: not selected: small corrections in both READMEs and CHANGELOG entries.
  - isswf-interview: not selected: the operator settled scope and behavior with drawings (Decisions 2026-12-24).
  - researcher: not selected: the coordinator read the code; results are in the design section.
  - planner: not selected: the coordinator designed the job from its own code reading.
  - design principles: selected: the Catalog model gains two kinds. Path: ~/.claude/plugins/cache/isswf/isswf/1.14.0/.agents/roles/references/design-principles.md
  - execution principles: not selected: no parallel ownership, retry or migration.
  - verification principles: not selected: component tests give the evidence.
  - isswf-debug: not selected: no defect with an unknown cause.
  - bug diagnosis: not selected: no defect with an unknown cause.
  - isswf-tdd: selected: new behavior with cheap seams; RED commit before GREEN. Path: ~/.claude/plugins/cache/isswf/isswf/1.14.0/.agents/skills/isswf-tdd/SKILL.md
  - isswf-e2e: not selected: no new journey; the E2E suite runs in CI on the initiative PR.
  - isswf-security: not selected: names only, through the sanitizing the Catalog already uses; an acceptance line covers it.
  - isswf-performance: not selected: the coordinator measures the Catalog load at the initiative close.
  - isswf-observability: not selected: no instrumentation.
  - isswf-handoff: selected for the coordinator's review handoff, not for the worker. Path: ~/.claude/plugins/cache/isswf/isswf/1.14.0/.agents/skills/isswf-handoff/SKILL.md

## Implementation units
1. The merge function and the state that feeds it. Closes when its tests pass.
2. Tree, rows, filter, keys and help line, with the documentation. Closes when review passes.
