# I0048 J001 brief r2 — Name the agents, MCP servers and hooks a Claude Package brings

Change from r1: the operator added hooks (plan, Decisions 2026-12-24). Nothing was dispatched with r1.

Trusted factory root: ~/Work/isSWF. Project: ~/Work/agent-depot. Examined base: 555e7139e59fa74a9daa6c9131738f67d53e6e70 (`main`, 0.8.0).

- Target codebase base (full Git SHA): 555e7139e59fa74a9daa6c9131738f67d53e6e70

Read `AGENTS.md` first.

- Owner: coordinador. Role: `isswf-worker` (Claude, sonnet medium), in worktree `~/Work/isSWF_worktrees/agent-depot-i0048-j001` on branch `feat/i0048-j001`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Operation ownership: worker writes and commits on the job branch; the coordinator reviews, integrates into `initiative/I0048` and opens the initiative PR.
- Size: M
- Budget: one worker run, up to 3 review rounds with 2 correction cycles.
- Indicative time: unknown (no timing recorded for this size in this project). A guide, not a limit.
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session; a headless child may lack them, report which you used). Codegraph indexes the primary checkout.

## Outcome and reason
Installing a Claude Package also installs its agents, MCP servers and hooks, but its preview names only the Skills. The inventory reads the manifest keys as paths and never looks at the plugin's default locations, so `pstack` hides 4 agents and its hooks, and `isswf` hides an MCP server that runs a process. After this job the operator sees all three before confirming.

## Design settled by the coordinator
1. **Agents of a plugin.** Without an `agents` key: every `.md` below `<plugin root>/agents/`, in subfolders too. With an `agents` key: only what it declares, because it replaces the default folder. The name is the frontmatter `name`, or the file name when it is missing or its content is not available.
2. **MCP servers of a plugin.** The names in `<plugin root>/.mcp.json`, with or without the `mcpServers` wrapper, plus those the manifest's `mcpServers` declares: an inline object, a path, or a list of both. A declared path whose content the snapshot does not carry is shown as its path. Show names only, never commands, arguments, headers or variable values.
3. **Hooks of a plugin.** The event names (for example `PreToolUse`) in `<plugin root>/hooks/hooks.json` plus those the manifest's `hooks` declares: an inline object, a path, or a list of both. Read the existing files of `isSWF`, `impeccable` and `pstack-claude` only as shape examples; the file wraps the events in a `hooks` object. Show event names only, never the commands. A plugin with a `hooks` folder but no readable `hooks/hooks.json` and no declaration has no hooks.
4. **One model.** Extend `PackageComponent` (`src/package-model.ts:35`) with the member names, as `skillNames` does, filled in the same snapshot pass as `populateSkillNames`. The CLI and the TUI only render it. The three kinds stay `host-only`: Agent Depot never installs them on their own.
5. **What a snapshot carries.** `isSourceSnapshotFile` decides from one path (`src/git-source.ts:112`), but a plugin root is known only from the whole listing: the directories that hold `.claude-plugin/plugin.json`. Add the agents folder, `.mcp.json` and `hooks/hooks.json` below those roots only, so other folders are not downloaded. The built-in Source reader (`src/skill-discovery.ts:717`) follows the same rule. The existing size and count limits apply.
6. **Copies made by 0.8.0 lack these files.** `withBlobSizes` (`src/git-source.ts:568`) downloads what is missing and fails without network, which would hide every Skill of the Source. The added files are optional: when they are missing and cannot be downloaded, the read succeeds without their contents agents are named from their file names, and MCP servers and hooks whose file could not be read are shown as present with their file path. A result that lacks contents is not kept as the final snapshot of that commit. Missing Skill manifests and other existing files fail as today.
7. **Untrusted text.** Names come from a repository: they pass through the terminal sanitizing already used for names, and a malformed `.mcp.json`, `hooks/hooks.json` or agent file adds a warning and never hides the Package.
8. **Unchanged.** The `manifestDigest` and the approvals (J004 changes them), `agent discover`, `mcp discover`, and which Skills a Package owns.

## Scope
In: the design above, README.md and README.es.md where they describe the Package preview, CHANGELOG `[Unreleased]`.
Out: the Catalog tree (J002), installing from it (J003), the approval digest (J004), other component kinds, Pi Packages, agents, MCP servers and hooks that a marketplace entry adds to a plugin that has its own manifest, `.mcpb` contents.

## Inputs to read
- `src/package-bundles.ts:130`, `src/package-bundles.ts:147`, `src/package-bundles.ts:343`, `src/package-bundles.ts:622` and `populateSkillNames` in the same file.
- `src/git-source.ts:89`, `src/git-source.ts:568`, `src/git-source.ts:661` (what a refresh downloads), `src/git-source.ts:931`, `src/git-source.ts:956`.
- `src/source-snapshot.ts:6` and `reuseSourceSnapshot` in the same file.
- `src/agent-discovery.ts:60` and `src/mcp-discovery.ts:45` for the existing parsing rules.

## Impact map
- Impact map:
  - Consumers of the inventory: `src/package-cli.ts:428`, `src/tui/package-rows.ts:126`, `src/tui/updates.ts:419`, `src/package-owned-skills.ts:127`.
  - Consumers of the snapshot: Skill, agent, MCP and Package discovery; the added files must not become loose agents or MCP servers (`src/agent-discovery.ts:60`, `src/mcp-discovery.ts:45`).
  - Existing guards: the snapshot limits in `src/source-snapshot.ts:6`, zones in `.fallowrc.json`, `tests/package-boundaries.test.ts`.
  - Reusable helpers: `parseFrontmatterValues` in `src/skill-discovery.ts`, `escapeControlText` in `src/control-text.ts`, `matchesBundlePath` in `src/package-bundles.ts`.
  - Tests that exercise the area: `tests/package-bundles.test.ts`, `tests/package-cli.test.ts`, `tests/package-labels.test.ts`, `tests/package-content.test.ts`, `tests/light-copy.test.ts`, `tests/git-source.test.ts`, `tests/source-snapshot-batch.test.ts`, `tests/mcp-source.test.ts`, `tests/agent-discovery.test.ts`.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json`, `lint`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json`, `test`), job check.
  - Build: `tsc` and `pnpm typecheck` (`package.json`), job checks.
  - Dead code: fallow `dead-code` (`package.json`, `audit:dead-code`), not a job check; runs in CI.
  - Duplicated logic: fallow `dupes` (`package.json`, `audit:dupes`), not a job check; reuse the helpers in the impact map.

## Acceptance
- For a plugin in a subfolder with agents in `agents/` and in a subfolder of it, `package inspect` and the TUI preview name each agent; with an `agents` key they name only the declared ones.
- MCP servers are named for an inline object, for `.mcp.json` with and without wrapper, and for both together without repeating a name; no command, argument or variable value is shown.
- Hook events are named for `hooks/hooks.json`, for an inline object and for both together without repeating an event; no command is shown, and the line keeps the existing notice that the Host runs it.
- A copy that lacks the added files, with its remote unavailable, still gives the same Skills and Packages as before, with agents named from their files; once the remote is available again, the next read names them from their contents.
- After a refresh, the inventory needs no network.
- `agent discover` and `mcp discover` give the same results as at the base for a repository whose plugin is in a subfolder.
- A malformed `.mcp.json`, `hooks/hooks.json` or agent file, and a name with control characters, do not hide the Package or reach the terminal unescaped.

## Checks
- Checks and expected evidence: report each with the full candidate SHA, one per bullet:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test:single tests/package-bundles.test.ts`
  - `pnpm test:single tests/package-cli.test.ts`
  - `pnpm test:single tests/package-labels.test.ts`
  - `pnpm test:single tests/package-content.test.ts`
  - `pnpm test:single tests/light-copy.test.ts`
  - `pnpm test:single tests/git-source.test.ts`
  - `pnpm test:single tests/source-snapshot-batch.test.ts`
  - `pnpm test:single tests/mcp-source.test.ts`
  - `pnpm test:single tests/agent-discovery.test.ts`
  - `node ~/Work/isSWF/tools/isswf-verify.mjs --project ~/Work/isSWF_worktrees/agent-depot-i0048-j001 --tier job` (foreground, 10 minute timeout, once on the final commit)
- In the worktree do not run pnpm: call the same tools with `node node_modules/...`, as `.isswf/project-setup.md` explains.
- Tests use temporary directories and local repositories through `file://`. No test uses the network, the real cache or the real state.

## Dependencies, risks, pending decisions
No dependency. Main risk: a copy made by 0.8.0 without network losing its Skills; point 6 and its test cover it. No pending decision.

## Methodology
- Methodology considered:
  - isswf-writing: not selected: small corrections in both READMEs and CHANGELOG entries.
  - isswf-interview: not selected: the operator settled scope and behavior (Decisions 2026-12-24).
  - researcher: not selected: the coordinator read the code, the cached copies and the plugin reference; results are in the plan and the design section.
  - planner: not selected: the coordinator designed the jobs from its own code reading.
  - design principles: selected: a shared model and the snapshot contract change. Path: ~/Work/isSWF/.agents/roles/references/design-principles.md
  - execution principles: not selected: no parallel ownership, retry or migration beyond point 6.
  - verification principles: not selected: tests on real local repositories give the evidence.
  - isswf-debug: not selected: no defect with an unknown cause.
  - bug diagnosis: not selected: no defect with an unknown cause.
  - isswf-tdd: selected: new behavior with cheap seams; RED commit before GREEN. Path: ~/Work/isSWF/.agents/skills/isswf-tdd/SKILL.md
  - isswf-e2e: not selected: no new journey; the E2E suite runs in CI on the initiative PR.
  - isswf-security: selected: text from untrusted repositories reaches the preview the operator confirms. Path: ~/Work/isSWF/.agents/skills/isswf-security/SKILL.md
  - isswf-performance: not selected: the coordinator measures cache size and refresh time at the initiative close.
  - isswf-observability: not selected: no instrumentation.
  - isswf-handoff: selected for the coordinator's review handoff, not for the worker. Path: ~/Work/isSWF/.agents/skills/isswf-handoff/SKILL.md

## Implementation units
1. The snapshot carries the plugin files and tolerates copies that lack them. Closes when its tests pass.
2. The inventory names agents, MCP servers and hooks, and the CLI and TUI show them, with the documentation. Closes when review passes.
