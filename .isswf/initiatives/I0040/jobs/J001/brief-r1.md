# I0040 J001 brief r1 — Research: Skill links on Windows without privileges

Trusted factory root: /home/iseoane/Work/isSWF. Project /home/iseoane/Work/agent-depot. Read AGENTS.md and CONTEXT.md. Owner: coordinador. Role: researcher (read-only; returns a report, writes nothing). Reviewer: none for a research report; the coordinator consumes it.

## Context
docs/research/host-resource-compatibility.md:34 leaves open: creating the Claude Code Skill symlink on a standard (non-admin) Windows account, whether Claude Code discovers the linked Skill, and junction as an alternative. Failure policy is settled: stop with actionable guidance, never a duplicate copy. The current code already creates junctions in some paths (src/project-installation.ts; I0041 J005 is changing link rollback there).

## Questions
1. How does Agent Depot create, inspect, recheck and remove the Claude Skill link today on Windows versus POSIX (link type `dir` / `junction`, absolute vs relative targets, error handling and the guidance shown on failure)? Cite files and lines, including user-global and project scopes and the TUI.
2. Which tests cover Windows link behavior, which are skipped on Windows and why, and what the Windows CI job (.github/workflows/ci.yml) actually exercises (account privileges, Developer Mode).
3. From primary sources (Node fs/libuv, Microsoft docs, Claude Code docs or issues): does a junction behave as a symlinked directory for Claude Code Skill discovery; what fails for an unprivileged symlink without Developer Mode; any known Claude Code issue with junctions or symlinks on Windows.
4. Gaps and risks: places where the code assumes POSIX symlink semantics, messages that do not guide a Windows user, cases not testable in CI.
5. Recommend a verification plan: what CI can prove (incl. an unprivileged-path probe if possible), what needs a manual check on a real Windows account (exact steps the operator can run), and the follow-up jobs (size S each, with acceptance). List product questions separately.

## Acceptance
Research report with evidence (files and lines, source URLs) and a recommended plan for the following jobs; product questions listed separately.

## Methodology considered
researcher: selected (platform facts beyond the code). verification principles: selected for the plan (evidence beyond existing tests). isswf-interview: deferred until the report shows product gaps. Others: trigger does not apply.
