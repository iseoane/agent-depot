# I0038 J004 brief r1 — Install and remove Agent definitions user-global

Trusted factory root: /home/iseoane/Work/isSWF. Project: /home/iseoane/Work/agent-depot. Examined base: ae33983424fda88d0bc7d3049a06d27c9b8e03ce (`initiative/I0038`, J003 integrated).

- Target codebase base (full Git SHA): ae33983424fda88d0bc7d3049a06d27c9b8e03ce

Read `AGENTS.md`, `CONTEXT.md` and `docs/adr/0001-agent-definitions-and-mcp-servers.md` first.

- Owner: coordinador. Role: `isswf-worker` (Claude, sonnet medium), in worktree `/home/iseoane/Work/isSWF_worktrees/agent-depot-i0038-j004` on branch `feat/i0038-j004`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Operation ownership: worker writes and commits on the job branch; the coordinator reviews, integrates into `initiative/I0038` and opens the initiative PR.
- Size: M (new write flow with preview, confirmation, state and removal, exposed in CLI and TUI)
- Budget: one worker run, up to 3 review rounds with 2 correction cycles.
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session; a headless child may lack them, report which you used).
- Parallel work: J005 (MCP servers, `src/mcp-*.ts`, an `mcp` entry in `src/cli.ts`) is in review on `feat/i0038-j005`. Do not create or edit those modules; keep shared-file edits (`src/cli.ts`, `.fallowrc.json`, `CHANGELOG.md`) small.

## Outcome and reason
J003 discovers Agent definitions (`src/agent-discovery.ts`). The user can now install one user-global into its Host and remove it again, with the same preview-then-confirm guarantee as Skills (ADR 0001 decisions 1, 2 and 6).

## Scope
In:
- A core flow module (suggested `src/agent-flow.ts`) that plans, previews and executes install and removal of one `AgentCandidate` for its own Host only:
  - Destination: Claude `~/.claude/agents/<path below .claude/agents/>`, Codex `~/.codex/agents/<file>.toml`, OpenCode `~/.config/opencode/agents/<path below .opencode/agents/>` (relative to the injected home directory). The file content is copied byte for byte from the Source snapshot; no conversion.
  - Writes use `writeFileAtomically` (`src/atomic-file.ts:59`); the destination and every ancestor below the Host root are checked with `src/path-safety.ts` (`assertNoSymlinkPath`, `assertContainedBelow`).
  - State: a small Agent Depot state file next to the Package state (`defaultPackageStateDirectory`, `src/package-state.ts:305`) recording Source id, Source path, Host, destination and the installed content digest, written atomically.
  - Conflicts: an existing destination with identical content is adopted as managed; one with different content is refused unless the user confirms overwrite (`--overwrite` in the CLI, an explicit choice in the TUI); a destination not recorded as managed is never removed.
  - Removal deletes only the recorded file and only while its content digest still matches the record; a modified file is refused with a reason (overwrite-removal only with explicit confirmation). Empty parent directories created by the install may be removed; Host roots are never removed.
- CLI: `agent-depot agent discover <source-id>` (candidates, rejections with reasons, unsupported Hosts), `agent list`, `agent install <source-id> <path> [--overwrite] [--yes]`, `agent remove <host> <name-or-destination> [--yes]`; without `--yes` they only preview. Register next to `package` in `src/cli.ts` (around `:238-239`).
- TUI: show Agent definitions of the selected Source and installed ones, and run install and removal through the same core preview with confirmation (follow the existing catalog flow pattern, e.g. `src/tui/catalog-flow.ts`); the TUI never parses CLI output.
- Register new modules in `.fallowrc.json` zones; tests; a `CHANGELOG.md` Unreleased line.
Out: project scope; MCP servers (J005); converting between Hosts; Package-carried agents (stay `host-only`); Profiles export/import of Agent definitions.

## Inputs to read
- `src/agent-discovery.ts:15-70` (`AgentCandidate`, `AgentDiscovery`, `discoverAgentsFromSources`).
- `src/path-safety.ts:1-57`, `src/atomic-file.ts:59-89`.
- `src/package-state.ts:305-340` (state directory and store pattern with locking).
- `src/user-global-skill-inventory.ts:433-520` (inspect-then-remove pattern for user-global files).
- `src/package-cli.ts:9`, `:35` (usage and command runner), `src/cli.ts:238-239`.
- `src/tui/catalog-flow.ts`, `src/tui/catalog-state.ts:96-138` (how the catalog discovers and previews).
- `.isswf/initiatives/I0038/jobs/J001/host-verification.md` (Host directories).

## Impact map
- Impact map:
  - Consumers: `src/cli.ts:238-239` command table (new `agent` entry); the TUI catalog (`src/tui/catalog-state.ts:96-138`, `src/tui/catalog-flow.ts`); `discoverAgentsFromSources` (`src/agent-discovery.ts:67`) gains its first src consumer.
  - Existing guards and checks: `src/path-safety.ts:17` and `:46`; `src/atomic-file.ts:59`; `tests/isolated-env.ts` sandbox (tests must inject home and state paths); `tests/package-boundaries.test.ts`; fallow zones in `.fallowrc.json`.
  - Reusable helpers and contracts: `writeFileAtomically`, `assertNoSymlinkPath`, `assertContainedBelow`, `defaultPackageStateDirectory`, the package state lock pattern (`src/package-state.ts:337`), `SourceContentAccess.readSnapshot`.
  - Tests that exercise the area: `tests/agent-discovery.test.ts`, `tests/user-global-skill-inventory.test.ts`, `tests/package-cli.test.ts`, `tests/tui-*.test.tsx` for the catalog.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json:76`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json:77`), job check; write tests must assert every write stays in the sandbox.
  - Build: `tsc` and `pnpm typecheck` (`package.json:74-75`), job checks.
  - Dead code: fallow `dead-code` (`package.json:80`), not a job check; register new modules in zones.
  - Duplicated logic: fallow `dupes` (`package.json:81`), not a job check; reuse path-safety, atomic-file and CLI helpers.
  - E2E: TUI journeys in `tests/e2e/` run in CI only.

## Acceptance
- Sandbox tests show install and removal stay below the Host directory of the injected home, for each of the three Hosts; a symlinked ancestor or a destination escaping the Host root is refused.
- A same-name destination with different content is refused unless overwrite is confirmed; identical content is adopted; removal deletes only the recorded file and refuses a modified one; an unmanaged file is never removed.
- The CLI previews without `--yes` and changes nothing; with `--yes` it installs or removes; the TUI shows the core preview and asks before writing.
- No file is ever written for another Host than the candidate's; Pi answers unsupported.

## Checks
- Checks and expected evidence: Code path class: typecheck, lint, test, script-tests, skills (job); e2e and pack run in CI. Report each with the commit SHA:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test:single tests/agent-flow.test.ts` (new) and `pnpm test:single tests/agent-discovery.test.ts` (its source)
  - `node /home/iseoane/Work/isSWF/tools/isswf-verify.mjs --project /home/iseoane/Work/isSWF_worktrees/agent-depot-i0038-j004 --tier job` (run in the foreground with a long timeout)
  New tests must name these behaviors and risks: sandbox containment, symlink refusal, overwrite confirmation, adoption of identical content, removal only of the managed unmodified file, preview-only without confirmation, no cross-Host write. TDD evidence: test-only RED commit before the flow, then GREEN.

## Dependencies, risks, pending decisions
Depends on J003 (completed). Risks: writing outside the Host root, deleting a user-modified or unmanaged file, merge conflicts with J005 in `src/cli.ts`. No pending decisions.

## Methodology
- Methodology considered:
  - isswf-tdd: selected: write-flow behaviors are local tests. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-tdd/SKILL.md
  - isswf-security: selected: writes into user Host directories from untrusted Source content. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-security/SKILL.md
  - design principles: selected: new core write flow and state. Path: /home/iseoane/Work/isSWF/.agents/roles/references/design-principles.md
  - isswf-handoff: selected for the coordinator's review handoff, not for the worker. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-handoff/SKILL.md
  - planner: not selected: the plan and ADR define the job; the coordinator wrote the impact map.
  - isswf-writing: not selected: only a changelog line.
  - isswf-interview: not selected: decisions settled in the plan and ADR.
  - researcher: not selected: Host directories verified in J001.
  - execution principles: not selected: no parallel ownership inside the job, retries or migrations.
  - verification principles: not selected: the job checks cover the evidence.
  - isswf-debug: not selected: no bug.
  - bug diagnosis: not selected: no bug.
  - isswf-e2e: not selected: E2E journeys run in CI; no new journey required in this job.
  - isswf-performance: not selected: no slowness.
  - isswf-observability: not selected: no instrumentation.

## Implementation units
1. Agent definition core flow, state, CLI, TUI and tests on `feat/i0038-j004`. Closes when review passes.
