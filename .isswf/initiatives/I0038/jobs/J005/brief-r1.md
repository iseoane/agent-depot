# I0038 J005 brief r1 — MCP servers through the Claude Code CLI

Trusted factory root: /home/iseoane/Work/isSWF. Project: /home/iseoane/Work/agent-depot. Examined base: 936fca2f6f6cdc7c179eb4907d42f54d4aefd2c7 (`initiative/I0038`).

- Target codebase base (full Git SHA): 936fca2f6f6cdc7c179eb4907d42f54d4aefd2c7

Read `AGENTS.md`, `CONTEXT.md` and `docs/adr/0001-agent-definitions-and-mcp-servers.md` first.

- Owner: coordinador. Role: `isswf-worker` (Claude, sonnet medium), in worktree `/home/iseoane/Work/isSWF_worktrees/agent-depot-i0038-j005` on branch `feat/i0038-j005`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Operation ownership: worker writes and commits on the job branch; the coordinator reviews, integrates into `initiative/I0038` and opens the initiative PR.
- Size: M (Source discovery of MCP declarations, a Claude adapter, a core flow and a CLI command)
- Budget: one worker run, up to 3 review rounds with 2 correction cycles.
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session; a headless child may lack them, report which you used).
- Parallel work: J003 (Agent definition discovery, `src/agent-discovery.ts`) runs at the same time on `feat/i0038-j003`. Do not create or edit that module; keep shared-file edits (`src/cli.ts`, `.fallowrc.json`, `CHANGELOG.md`) small so the coordinator can merge both.

## Outcome and reason
ADR 0001 makes MCP servers a managed category, Claude Code only, with the Host CLI as the only writer and secrets only as environment-variable references. The operator moved this job ahead to run in parallel (plan Decisions, 2026-12-20).

## Scope
In:
- Discovery (read-only, from `SourceContentAccess.readSnapshot`): a Source declares MCP servers in its root `.mcp.json`, key `mcpServers` (Claude Code's project format; coordinator decision 2026-12-20 following layout A). Accept stdio entries with `command` (string, no shell metacharacters needed) and `args` (string array), optional `env` whose values are only `${VAR}` references; accept `type: "http"|"sse"` entries with `url` and optional `headers` whose values contain secrets only as `${VAR}`. Reject, with a reason, an entry with a literal secret-looking value in `env`/`headers` (any value that is not exactly a `${NAME}` reference), a shell string instead of an argument array, or an unknown shape.
- A Claude Code MCP adapter: builds `claude mcp add-json --scope user <name> <json>` and `claude mcp remove --scope user <name>` argument arrays (no shell), and reads installed state with `claude mcp get <name>` / `claude mcp list`, mapping unparseable or failed output to `unknown`.
- A core flow (new module, for example `src/mcp-flow.ts`) with preview then confirm: preview names the server, the Host, the command or URL, the variable names (never values) and an `executable` risk line; install and remove run through `process-runner.ts` `runProcess`. A missing `claude` executable fails with a reason (resolve it like `src/package-flow.ts` does with `createPortableExecutableResolver`, `src/executable-resolution.ts:39`).
- CLI: `agent-depot mcp discover <source-id>`, `mcp install <source-id> <name> --host claude [--yes]`, `mcp remove <name> --host claude [--yes]`, `mcp status <name> --host claude`, registered next to `package` at `src/cli.ts:238-239`. Other Hosts answer unsupported with the ADR reason.
- Register new modules in `.fallowrc.json` zones; tests; a `CHANGELOG.md` Unreleased line.
Out: TUI exposure; project or local scope; Codex, OpenCode and Pi adapters; editing any Host config file directly; storing MCP state of our own beyond what the flow needs (prefer reading the Host).

## Inputs to read
- `docs/adr/0001-agent-definitions-and-mcp-servers.md` (decisions 3-5, security notes lines 53-57).
- `src/process-runner.ts:198-320` (`runProcess`, no shell, output limits).
- `src/package-flow.ts:60-120` (environment injection: runner, resolveExecutable, homeDirectory) and `src/package-host-plans.ts:141-160`, `:329-331` (delegated Host command guards).
- `src/package-cli.ts:9`, `:35` (usage string and command runner pattern), `src/cli.ts:238-239`.
- `src/skill-discovery.ts:60-90` (`SourceContentFile`, `SourceContentAccess`).
- `.isswf/initiatives/I0038/jobs/J001/host-verification.md` (Claude MCP CLI facts).

## Impact map
- Impact map:
  - Consumers: `src/cli.ts:238-239` command table (new `mcp` entry); nothing else consumes the new modules yet.
  - Existing guards and checks: `src/process-runner.ts:198` (no shell, size limits, timeout); `src/package-host-plans.ts:141-160` (Host command assertions to mirror); `.fallowrc.json` zones (`src/package-cli.ts:53`, `src/package-flow.ts:86` show where CLI and flow modules go); `tests/package-boundaries.test.ts`.
  - Reusable helpers and contracts: `runProcess` and its `ProcessRunOptions`; `createPortableExecutableResolver` (`src/executable-resolution.ts:39`); `SourceContentAccess.readSnapshot`; the preview/confirm and `--yes` conventions of `src/package-cli.ts`.
  - Tests that exercise the area: `tests/package-cli.test.ts`, `tests/package-flow.test.ts`, `tests/child-output.test.ts` (runner), `tests/package-boundaries.test.ts`.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json:76`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json:77`), job check; tests must inject a fake runner and executable resolver, never call a real `claude`.
  - Build: `tsc` and `pnpm typecheck` (`package.json:74-75`), job checks.
  - Dead code: fallow `dead-code` (`package.json:80`), not a job check; register new modules in zones.
  - Duplicated logic: fallow `dupes` (`package.json:81`), not a job check; reuse runner, resolver and CLI helpers instead of copying.
  - `isswf-verify --stale` reported no stale entries on 2026-12-20.

## Acceptance
- Tests show: a valid stdio and a valid http entry are discovered; an entry with a literal value in `env` or `headers`, a shell-string command, or an unknown shape is rejected with a reason; no secret value (a literal or the resolved value of a referenced variable) appears in the preview, the CLI output, any state written or any log line; the adapter passes argument arrays (no shell) with `--scope user`; a missing `claude` executable fails with a reason; `claude mcp get` failure or unparseable output reports `unknown`; Codex, OpenCode and Pi answer unsupported with their reason; install and remove without `--yes` only preview.
- No direct write to any Host config file (`~/.claude.json` and others).

## Checks
- Checks and expected evidence: Code path class: typecheck, lint, test, script-tests, skills (job); e2e and pack run in CI. Report each with the commit SHA:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test:single tests/mcp-flow.test.ts` (new), `pnpm test:single tests/package-cli.test.ts` and `pnpm test:single tests/package-boundaries.test.ts` (neighbours of the shared CLI and boundaries)
  - `node /home/iseoane/Work/isSWF/tools/isswf-verify.mjs --project /home/iseoane/Work/isSWF_worktrees/agent-depot-i0038-j005 --tier job`
  New tests must name these behaviors and risks: secret never leaks, no shell, unsupported Hosts, `unknown` state, preview-only without `--yes`. TDD evidence: test-only RED commit before the modules, then GREEN.

## Dependencies, risks, pending decisions
Depends on J002 (completed). Runs in parallel with J003. Risks: leaking a secret through preview or error text; a Source entry abusing `command`; merge conflicts in `src/cli.ts` with J004 later. No pending decisions.

## Methodology
- Methodology considered:
  - isswf-tdd: selected: flow, adapter and parser behaviors are cheap local tests. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-tdd/SKILL.md
  - isswf-security: selected: untrusted Source entries, process execution and secret handling. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-security/SKILL.md
  - design principles: selected: new adapter boundary and core flow. Path: /home/iseoane/Work/isSWF/.agents/roles/references/design-principles.md
  - isswf-handoff: selected for the coordinator's review handoff, not for the worker. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-handoff/SKILL.md
  - planner: not selected: the plan and ADR already define the job; the coordinator wrote the impact map.
  - isswf-writing: not selected: only a changelog line.
  - isswf-interview: not selected: decisions settled in the plan and ADR.
  - researcher: not selected: Claude MCP CLI verified in J001.
  - execution principles: not selected: no parallel ownership inside the job, retries or migrations.
  - verification principles: not selected: the job checks cover the evidence.
  - isswf-debug: not selected: no bug.
  - bug diagnosis: not selected: no bug.
  - isswf-e2e: not selected: no TUI journey in this job.
  - isswf-performance: not selected: no slowness.
  - isswf-observability: not selected: no instrumentation.

## Implementation units
1. MCP discovery, Claude adapter, core flow, CLI command and tests on `feat/i0038-j005`. Closes when review passes.
