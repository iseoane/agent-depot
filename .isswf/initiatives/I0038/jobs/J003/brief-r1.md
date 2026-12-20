# I0038 J003 brief r1 — Discover Agent definitions in Sources

Trusted factory root: /home/iseoane/Work/isSWF. Project: /home/iseoane/Work/agent-depot. Examined base: 936fca2f6f6cdc7c179eb4907d42f54d4aefd2c7 (`initiative/I0038`).

- Target codebase base (full Git SHA): 936fca2f6f6cdc7c179eb4907d42f54d4aefd2c7

Read `AGENTS.md`, `CONTEXT.md` and `docs/adr/0001-agent-definitions-and-mcp-servers.md` first.

- Owner: coordinador. Role: `isswf-worker` (Claude, sonnet medium), in worktree `/home/iseoane/Work/isSWF_worktrees/agent-depot-i0038-j003` on branch `feat/i0038-j003`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Operation ownership: worker writes and commits on the job branch; the coordinator reviews, integrates into `initiative/I0038` and opens the initiative PR.
- Size: M (new core module, three Host formats, tests)
- Budget: one worker run, up to 3 review rounds with 2 correction cycles.
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session; a headless child may lack them, report which you used).

## Outcome and reason
ADR 0001 makes Agent definitions a managed category. Install and removal (J004) need a read-only discovery model first: which Agent definitions a Source offers, for which Host, and why a file was rejected.

## Scope
In: a new core module (suggested `src/agent-discovery.ts`) that, from the same immutable Source snapshot Skills use (`SourceContentAccess.readSnapshot`), discovers Agent definitions in the Host-native directories chosen by the operator (plan Decisions, 2026-12-20, option A):
- Claude Code: `.claude/agents/**/*.md`, Markdown with YAML frontmatter; `name` and `description` required.
- Codex: `.codex/agents/*.toml` (not recursive); `name`, `description` and `developer_instructions` required.
- OpenCode: `.opencode/agents/**/*.md`, Markdown; the ID is the path below `agents/` without `.md` unless frontmatter sets `name`; `description` required.
The path fixes the Host; no file is converted or offered to another Host. Each candidate carries Source id, POSIX path, Host, name, description and a content digest. A file in those directories that fails its Host's rules is reported as a rejection with a reason, never as a candidate. Pi is reported as unsupported with a reason (no native agent file). Register the module in a `.fallowrc.json` boundary zone; unit tests in `tests/`.
Out: any install, removal, state or manifest change (J004); CLI and TUI exposure (J004); MCP servers (J005); Package plugin `agents/` folders, which stay `host-only` (do not change `DEFERRED_COMPONENT_KINDS` in `src/package-model.ts:43` beyond what a test needs to prove they are not discovered as loose Agent definitions).

## Inputs to read
- `src/skill-discovery.ts:34-50` (excluded segments; `.claude`, `.codex`, `.opencode` are deliberately not mirrors), `:52-90` (candidate and content access types), `:216-250` (`discoverSkillsFromSources`), and its frontmatter parser `parseSkillFrontmatter`.
- `src/package-model.ts:23-43`, `src/package-bundles.ts:130-199` (how Package components are classified, so loose discovery does not claim Package-carried agents).
- `.isswf/initiatives/I0038/jobs/J001/host-verification.md` (Host formats, verified 2026-12-18).
- `.fallowrc.json` boundaries; `tests/package-boundaries.test.ts`.

## Impact map
- Impact map:
  - Consumers: none yet; the new module is only read by its tests in this job. J004 will consume it. Skill discovery consumers stay untouched: `src/sources.ts:384` (`discoverSkillsFromSources`), `src/tui/catalog-state.ts:96-138` (`discover`).
  - Existing guards and checks: `src/skill-discovery.ts:34-50` (lifecycle, mirror and test-tree exclusions to reuse); `.fallowrc.json:71-76` (`core` zone, where `src/skill-discovery.ts` lives); `tests/package-boundaries.test.ts` (package modules must not reach the install engine).
  - Reusable helpers and contracts: `SourceContentAccess.readSnapshot` and `SourceContentFile` (`src/skill-discovery.ts:60-90`); `parseSkillFrontmatter` (YAML frontmatter, reused at `src/user-global-skill-inventory.ts:294` and `src/project-installation.ts:2584`); `normalizeSourcePath` used at `src/skill-discovery.ts:226`.
  - Tests that exercise the area: `tests/skill-discovery.test.ts`, `tests/package-model.test.ts`, `tests/package-bundles.test.ts`.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi` and `tests` (`package.json:76`), job check. No gap.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json:77`), job check. New behavior needs a new test file.
  - Build: `tsc` (`package.json:74`) and `pnpm typecheck` (`package.json:75`), job checks.
  - Dead code: fallow `dead-code` (`package.json:80`) with layer boundaries in `.fallowrc.json`; not a job check. Recommendation: register the new module in the `core` zone so the audit stays green.
  - Duplicated logic: fallow `dupes` (`package.json:81`), not a job check. Recommendation: reuse the Skill exclusion sets and the frontmatter parser rather than copying them.
  - `isswf-verify --stale` reported no stale verification entries on 2026-12-20.

## Acceptance
- Tests cover discovery per Host format (Claude nested directory, Codex flat TOML, OpenCode nested path ID and `name` override); rejection with a reason of a file missing a required field, of malformed frontmatter or TOML, and of a Codex `.toml` in a subdirectory; a file outside the three directories is ignored; the same file is never offered to another Host; Pi is reported unsupported with a reason; a Package plugin `agents/` file is not a loose candidate.
- Discovery is read-only and deterministic (sorted by path) and reuses the Skill exclusions for lifecycle and test trees.
- If TOML needs a parser, prefer a small zero-dependency, maintained package (for example `smol-toml`) and state the choice and its size in the attempt; no hand-written TOML parser beyond what the required string keys need.
- `pnpm typecheck`, `pnpm lint`, `pnpm test` and `isswf-verify --tier job` pass; new module registered in a fallow zone.

## Checks
- Checks and expected evidence: Code path class: typecheck, lint, test, script-tests, skills (job); e2e and pack run in CI. Report each with the commit SHA:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test:single tests/agent-discovery.test.ts` (new) and `pnpm test:single tests/skill-discovery.test.ts` (consumer of the shared exclusions and parser)
  - `node /home/iseoane/Work/isSWF/tools/isswf-verify.mjs --project /home/iseoane/Work/isSWF_worktrees/agent-depot-i0038-j003 --tier job`
  New tests must name these behaviors: per-Host format acceptance, rejection with a reason, no cross-Host offer, Pi unsupported, Package `agents/` not a loose candidate. TDD evidence: a test-only RED commit before the module, then GREEN.

## Dependencies, risks, pending decisions
Depends on J002 (completed). Risks: claiming Package-carried agents as loose ones; accepting files the Host would not load. No pending decisions.

## Methodology
- Methodology considered:
  - isswf-tdd: selected: discovery rules are cheap, local, behavioral tests. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-tdd/SKILL.md
  - design principles: selected: a new core module and data shape J004 builds on. Path: /home/iseoane/Work/isSWF/.agents/roles/references/design-principles.md
  - isswf-security: selected: parsing untrusted Source files; reject on doubt, no execution, no path escape. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-security/SKILL.md
  - isswf-writing: not selected: no user-facing docs in this job.
  - isswf-interview: not selected: the operator settled the layout.
  - planner: not selected: the plan and ADR already split the jobs; the coordinator wrote the impact map.
  - researcher: not selected: Host formats verified in J001.
  - execution principles: not selected: no parallel ownership, retries or migrations.
  - verification principles: not selected: the job checks cover the evidence.
  - isswf-debug: not selected: no bug.
  - bug diagnosis: not selected: no bug.
  - isswf-e2e: not selected: no user journey changes.
  - isswf-performance: not selected: no slowness.
  - isswf-observability: not selected: no instrumentation.
  - isswf-handoff: selected for the coordinator's review handoff, not for the worker.

## Implementation units
1. Agent discovery module, fallow registration and tests on `feat/i0038-j003`. Closes when review passes.
