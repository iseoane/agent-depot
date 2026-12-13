# I0040 J006 brief r1 — Research: install a colliding Skill under another name

Trusted factory root: /home/iseoane/Work/isSWF. Project /home/iseoane/Work/agent-depot. Read AGENTS.md and CONTEXT.md. Owner: coordinador. Role: researcher (read-only; returns a report, writes nothing). Reviewer: none for a research report; the coordinator consumes it.

## Context
Operator decision 2026-12-13 ("Instalar con otro nombre", added to I0040): besides skip and overwrite (I0041 J005-J007), a Skill whose name collides with an existing one can be installed under another name. Proposal: a managed alias, where the installed folder and the `name:` field of SKILL.md are rewritten to the chosen name, the original Source identity is kept in managed state, and the rename is reapplied on every update. Nothing of this exists yet; the I0041 collision flow refuses, skips or overwrites.

## Questions
1. How are Skill identity and install location derived today (Catalog name, folder, `name:` frontmatter, manifest and state keys, Host exposure links, package-owned Skills)? Cite files and lines for install, update, removal, Host add, adoption and the collision flow (CLI `--overwrite`, `install --manifest`, TUI skip/overwrite).
2. What would a managed alias need to change in each of those flows so the alias survives updates, removal and Host changes, and stays previewed and confirmed (AGENTS.md "Preview then confirm", path-safety, atomic-file)? Which modules own it (one core module per write flow)?
3. How do the Hosts (Pi, Claude Code, Codex, OpenCode) discover a Skill: does the folder name, the `name:` field or both decide the name the agent sees, and do they require them to match? Primary sources (Host docs or code).
4. Risks: content hashing and update detection after rewriting `name:`, references inside the Skill to its own name or folder, Packages that reserve the original name, two aliases of one Source Skill, uninstall of the original.
5. Recommend the follow-up jobs (size S each, with acceptance) and list product questions separately (for example: CLI flag and TUI prompt shape, naming rules, whether an alias can be renamed later).

## Acceptance
Research report with evidence (files and lines, source URLs) and a recommended plan for the following jobs; product questions listed separately.

## Methodology considered
researcher: selected (Host behavior beyond the code). design principles: selected for the plan (one core module per write flow). isswf-interview: deferred until the report shows product gaps. Others: trigger does not apply.
