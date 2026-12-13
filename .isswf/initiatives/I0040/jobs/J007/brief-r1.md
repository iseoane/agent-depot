# I0040 J007 brief r1 — Persisted Skill alias and split baseline

Trusted factory root: /home/iseoane/Work/isSWF. Project /home/iseoane/Work/agent-depot. Read AGENTS.md and CONTEXT.md. Owner: coordinador. Role: worker. Reviewer: Pi openai-codex/gpt-6.2-sol medium.

## Context
Operator decisions 2026-12-13 (plan Decisions): a colliding Skill can be installed under another name; both the folder and the `name:` field of SKILL.md are rewritten to the alias; one alias per record (record identity stays `[source, path]`); the alias travels in Profile exports. Research: `.isswf/initiatives/I0040/jobs/J006/research-r1.md` (Q1, Q2 record schema, Q4 risks 1-3). This job is data only: no CLI flag and no alias install yet (J008).

## Objective
1. An optional `alias` field on the installed Skill record, accepted and round-tripped by the project manifest parser, the user-global state parser and the Profile export/import, still rejecting unknown keys. Records without alias parse and serialize unchanged.
2. A split baseline: the Source digest used to decide whether an update is available, and the installed digest used to detect local modifications. For records without alias both are the same value, and existing stored records keep working without migration (read the old single baseline as both). Update detection and the local-modification guard each use the right one.

## Acceptance
- Round-trip and unknown-key tests for manifest, state and Profile, both scopes.
- Tests prove that a record whose installed digest differs from its Source digest by design is reported `current` when the Source is unchanged, and that a later local edit still requires overwrite confirmation.
- Existing tests pass unchanged.

## Methodology considered
isswf-tdd: selected (RED first). design principles: selected (one owner for the baseline rule). verification principles: combined review; risks: breaking stored records, false "updateable", hidden local edits; stop when acceptance passes and job checks are green.

## Checks
isswf-verify --tier job.
