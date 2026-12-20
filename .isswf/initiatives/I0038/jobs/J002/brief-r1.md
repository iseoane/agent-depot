# I0038 J002 brief r1 — ADR, glossary and compatibility doc for Agent definitions and MCP servers

Trusted factory root: /home/iseoane/Work/isSWF. Project: /home/iseoane/Work/agent-depot. Examined base: 7c78d2e1fb69f81a6c5f1f352c458de54ed7aff1 (`initiative/I0038`).

- Target codebase base (full Git SHA): 7c78d2e1fb69f81a6c5f1f352c458de54ed7aff1

Read `AGENTS.md` and `CONTEXT.md` first.

- Owner: coordinador. Role: `isswf-worker` (Claude, sonnet medium), in worktree `/home/iseoane/Work/isSWF_worktrees/agent-depot-i0038-j002` on branch `feat/i0038-j002`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Operation ownership: worker writes and commits on the job branch; the coordinator reviews, merges into `initiative/I0038` and opens the initiative PR.
- Budget: one worker run, up to 3 review rounds with 2 correction cycles.
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session; a headless child may lack them, report which you used).

## Outcome and reason
The operator decided (plan I0038, Decisions, 2026-12-18) to manage Agent definitions and MCP servers as their own categories with six settled options. This job records that decision and its vocabulary before code jobs J003-J005.

## Scope
In: a new `docs/adr/0001-agent-definitions-and-mcp-servers.md` (create `docs/adr/`; the repository has no ADR yet); new glossary terms in `CONTEXT.md`; the agent-definition and MCP rows and the V1-scope paragraphs of `docs/research/host-resource-compatibility.md`; a `CHANGELOG.md` entry under Unreleased if the file has that section.
Out: any `src/` or test change; changing the Skill or Package entries beyond the sentences that call these categories deferred.

## Inputs to read
- `.isswf/initiatives/I0038/plan.md` (Decisions), `.isswf/initiatives/I0038/jobs/J001/research-r1.md` (sections 1, 5, 6), `.isswf/initiatives/I0038/jobs/J001/host-verification.md` (verified Host facts; use these, not the older doc text, where they differ).
- `CONTEXT.md:23-52` (terms mentioning `host-only`, Package components and deferred categories) and the removal-scope text near `CONTEXT.md:101`.
- `docs/research/host-resource-compatibility.md:10`, `:12`, `:18`, `:20`, `:26`, `:30`.
- `src/package-model.ts:23-43` (`DEFERRED_COMPONENT_KINDS`) — read only, to describe the current state accurately.

## Acceptance
- The ADR states context, decision, alternatives considered (keep them `host-only`, convert formats, treat them as Apps), consequences and security notes, and reflects all six operator decisions: Agent definitions first, MCP later; user-global only first; a Host without an add/remove CLI is unsupported rather than editing its config file; MCP secrets only as environment-variable references, never stored; Pi MCP unsupported until native; no conversion of Agent definitions between Hosts.
- `CONTEXT.md` defines **Agent definition**, **MCP server**, **MCP adapter** and **Host config entry** in its existing style (definition plus `_Avoid_` line), and existing entries that call these categories deferred are updated so the glossary is consistent; a Package-carried agent or MCP server stays `host-only`.
- The compatibility doc's agent-definition and MCP cells match host-verification.md, each citing its URL with access date 2026-12-18; Pi has no native agent file; Codex documents `codex mcp add` but no `remove`. The V1-scope text says these categories are now planned in I0038 (not shipped).
- No claim that code supports these categories yet.

## Checks
Docs or records only: the project check rule requires none. Run `git diff --check` and report it with the commit SHA.

## Dependencies, risks, pending decisions
Depends on J001 (completed). Risk: overstating support; every statement is about the plan or about verified Host docs. No pending decisions.

## Methodology
- Methodology considered:
  - isswf-writing: selected: the job writes documentation for humans and agents. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-writing/SKILL.md
  - isswf-interview: not selected: the operator settled the six decisions.
  - researcher: not selected: facts were verified in J001.
  - design principles: selected: the ADR fixes data shapes and module boundaries for later jobs. Path: /home/iseoane/Work/isSWF/.agents/roles/references/design-principles.md
  - execution principles: not selected: no parallel ownership, retries or migrations.
  - verification principles: not selected: no defect or evidence beyond review.
  - isswf-debug: not selected: no bug.
  - bug diagnosis: not selected: no bug.
  - isswf-tdd: not selected: no code.
  - isswf-e2e: not selected: no journey.
  - isswf-security: not selected: the secret policy is already decided; the ADR only records it.
  - isswf-performance: not selected: no slowness.
  - isswf-observability: not selected: no instrumentation.
  - isswf-handoff: selected for the coordinator's review handoff, not for the worker.

## Implementation units
1. ADR, glossary, compatibility doc and changelog in one commit (or a few) on `feat/i0038-j002`. Closes when review passes.
