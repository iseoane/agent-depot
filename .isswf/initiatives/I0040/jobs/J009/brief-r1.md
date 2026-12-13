# I0040 J009 brief r1 — Alias lifecycle: update, removal, Hosts

Trusted factory root: /home/iseoane/Work/isSWF. Project /home/iseoane/Work/agent-depot. Read AGENTS.md and CONTEXT.md. Owner: coordinador. Role: worker. Reviewer: Pi openai-codex/gpt-6.2-sol medium.

## Context
J007 (persisted `alias`, split baseline: Source digest vs installed digest) and J008 (`install --as`: one owner for the install name, byte-safe rewrite of only the `name:` value with read-back, fail closed) are integrated. Operator decisions 2026-12-13 in the plan. Research: `.isswf/initiatives/I0040/jobs/J006/research-r1.md` Q2 (Update, Removal / Host change) and Q4 risks 1-3, 7.

## Objective
1. Update of an aliased record writes the new Source bytes into the alias folder and reapplies the alias with the J008 rewrite (same refusals; a refused rewrite leaves the installed Skill untouched and reports why). It records the new Source digest and the installed digest, so `update check` reports `current` right after.
2. A local edit of an aliased Skill still requires the overwrite confirmation (installed digest), exactly like a non-aliased Skill.
3. Removal and Host add/remove of an aliased record derive every path (canonical folder, Claude link) from the J008 install-name owner; they never touch a Skill folder named after the original.
4. No second basename computation in update, removal or Host flows.

## Acceptance
- Tests: update reapplies the alias and reports current; refused rewrite on update leaves the Skill untouched; local edit asks for overwrite; removal deletes only the alias folder and its link while an original-named Skill stays byte-identical; Host add/remove follow the alias; both scopes where the flow supports them.
- CHANGELOG entry under Unreleased.

## Methodology considered
isswf-tdd: selected. design principles: selected (reuse the J008 owner). verification principles: combined review; risks: original Skill touched, false "updateable", hidden local edits, writes outside the alias folder; stop when acceptance passes and job checks are green. isswf-security: declined (no new trust boundary; path-safety and existing guards apply).

## Checks
isswf-verify --tier job.
