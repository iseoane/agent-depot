# I0040 J008 brief r1 — `install --as <name>`

Trusted factory root: /home/iseoane/Work/isSWF. Project /home/iseoane/Work/agent-depot. Read AGENTS.md and CONTEXT.md. Owner: coordinador. Role: worker. Reviewer: Pi openai-codex/gpt-6.2-sol medium.

## Context
Operator decisions 2026-12-13 (plan Decisions): a Skill can be installed under another name; the folder and the `name:` field of SKILL.md are rewritten to the alias; CLI `install --as <name>`; one alias per record (identity stays `[source, path]`). Coordinator defaults: alias is lowercase kebab-case 1-64 characters (`^[a-z0-9]+(-[a-z0-9]+)*$`); App-owned exclusion applies to the original and the alias name. J007 (integrated) added the persisted `alias` field and the split baseline (Source digest vs installed digest). Research: `.isswf/initiatives/I0040/jobs/J006/research-r1.md` Q1, Q2 (Install), Q4 risks 5 and 8.

## Objective
1. One owner for the install name: `alias ?? basename(path)`, used by every install, inspection and preview call site that computes the folder or Claude link name today (no second basename computation in the install path).
2. `agent-depot install <skill> --as <name>` (project and user-global scopes as `install` supports them): installs `.agents/skills/<alias>` with only the `name:` frontmatter field of SKILL.md rewritten to the alias (other bytes unchanged), names the Claude link after the alias, records `alias`, the Source digest and the installed digest. Previewed (alias, folder, link, the `name:` rewrite) and confirmed with `--yes` like every install.
3. Refusals with actionable messages: invalid alias name; alias equal to a folder already present or managed; App-owned Skill under the original or the alias name; Package-owned Skills keep refusing as today. `--as` with a multi-Skill selection or `--manifest` is refused.

## Acceptance
- Tests: alias install creates the folder and link, rewrites only `name:`, records alias and both digests; preview shows them; each refusal; immediately after install the Skill reports `current`.
- CHANGELOG entry under Unreleased; SPEC.md and CONTEXT.md mention the alias where install naming is described.

## Methodology considered
isswf-tdd: selected. design principles: selected (one owner for the install name; core module returns the plan, CLI only renders). isswf-writing: selected for CHANGELOG/SPEC/CONTEXT. verification principles: combined review; risks: writes outside `.agents/skills`, original Skill touched, false "updateable", App guard bypass; stop when acceptance passes and job checks are green.

## Checks
isswf-verify --tier job.
