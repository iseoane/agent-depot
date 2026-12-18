# I0038 J001 brief r1 — Research: agent definitions and MCP servers as managed categories

Trusted factory root: /home/iseoane/Work/isSWF. Project: /home/iseoane/Work/agent-depot. Examined base: 172699abb115038c66b31611b887ee090f3ad28b (`main`). Read `AGENTS.md` and `CONTEXT.md` first and use their vocabulary.

- Owner: coordinador. Role: `isswf-researcher` (read-only; returns the report in its final answer, writes nothing). The coordinator saves it as `research-r1.md` next to this brief.
- Operation ownership: researcher dispatched with `isswf dispatch --agent claude` (opus, low). No reviewer for a research report; the coordinator consumes it.
- Budget: one researcher run; no correction rounds.
- Memory and index: Engram project key `agent-depot`; Engram and Codegraph are available in the coordinator session. A headless child may not have them; report which ones you used.

## Outcome and reason
The operator decided (2026-12-06, plan I0038) to give agent definitions and MCP servers their own managed category; CLI applications stay Apps. This research grounds the design before any code job is planned.

## Scope
In: each Host's native format and locations for agent definitions and MCP servers (Pi, Claude Code, Codex, OpenCode); how Agent Depot models Skills, Packages and their `host-only` components today; what adapters would be explicit; a recommended job plan and ADR outline.
Out: any file change, any install, any provider call beyond reading public documentation.

## Questions
1. Current model: how do Skills (discovery from Sources, install, Host links, project manifest, state) and Packages (`host-only` components, `package-owned-skills.ts`) work today? Which modules, types and state files would a new category reuse or touch? Cite files, symbols and lines.
2. Agent definitions per Host, from first-party docs (re-verify `docs/research/host-resource-compatibility.md:10` and `:18`): file format, frontmatter/TOML fields, user and project locations, name collisions, whether Pi has any native equivalent now.
3. MCP servers per Host (re-verify `docs/research/host-resource-compatibility.md:12` and `:20`): config file and format, user vs project scope, how a server entry is keyed, how editing that file safely could work (shared files such as `~/.claude.json`, `~/.codex/config.toml`, OpenCode JSONC), and Pi's adapter situation. Note which Hosts offer a CLI to add/remove servers (for example `claude mcp add`, `codex mcp`), because delegating to a Host CLI matches the Package model.
4. How a Source would carry these resources (directory conventions, manifest needs), how they would be discovered, and how a Package that already carries them relates (`host-only` today).
5. Risks: writing into shared Host config files (atomicity, comments in JSONC/TOML, concurrent edits), secrets in MCP env/headers, Windows paths, preview-then-confirm and `path-safety.ts`/`atomic-file.ts` constraints.
6. Recommendation: proposed category model and terms for `CONTEXT.md`, per-Host adapter strategy (file write vs Host CLI), and follow-up jobs sized S/M with acceptance each, plus an ADR outline. List product questions for the operator separately, each with a recommended option.

## Acceptance
- Research report with evidence (files and lines, source URLs with access date) and a recommended plan for the following jobs; product questions listed separately with a recommended option.

## Checks
None executable: the report is read by the coordinator. Every claim about code cites `path:line` at the examined base; every Host claim cites a first-party URL.

## Dependencies, risks, pending decisions
Depends on nothing. Risk: Host docs change; report access dates. Pending decisions are expected outputs (question 6).

## Methodology
- Methodology considered:
  - isswf-writing: not selected: the report is an internal research handoff, not documentation.
  - isswf-interview: not selected: the operator questions come out of the report; an interview can follow it.
  - researcher: selected: Host formats are facts beyond the target code.
  - design principles: selected: the follow-up plan changes data shapes, contracts and module boundaries. Path: /home/iseoane/Work/isSWF/.agents/roles/references/design-principles.md
  - execution principles: not selected: no parallel ownership, retries or migrations in a read-only job.
  - verification principles: not selected: no defect or evidence-beyond-tests acceptance in this job.
  - isswf-debug: not selected: no bug.
  - bug diagnosis: not selected: no bug.
  - isswf-tdd: not selected: no code.
  - isswf-e2e: not selected: no journey.
  - isswf-security: selected: MCP entries can carry secrets and shared Host config files are a trust boundary; cover them in question 5. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-security/SKILL.md
  - isswf-performance: not selected: no slowness.
  - isswf-observability: not selected: no instrumentation question.
  - isswf-handoff: not selected: no review.

## Implementation units
1. Research report (this job). Closes when the coordinator has saved `research-r1.md` and checked its citations at the base.
