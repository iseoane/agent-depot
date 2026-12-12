# I0041 J001 brief r1 — Research: Skill with the same name and different content

Trusted factory root: /home/iseoane/.claude/plugins/cache/isswf/isswf/1.12.1. Project /home/iseoane/Work/agent-depot. Read AGENTS.md and CONTEXT.md. Owner: coordinador. Role: researcher (read-only; returns a report, writes nothing). Reviewer: none for a research report; the coordinator consumes it.

## Context
docs/research/host-resource-compatibility.md:33 leaves open the exact content comparison and the conflict resolution when an installed Skill has the same name as a selected Source Skill but different content (today it is never overwritten without explicit confirmation; matching content is adopted in place).

## Questions
1. How does the current install flow (src/skill-install.ts and the modules it calls: project-installation, skill-discovery, path-safety) detect an existing Skill at the target, decide "adopt in place" versus "conflict", and what does it compare (file tree hash, names, sizes, symlinks, mode bits)? Cite files and lines.
2. What does the user see today in CLI and TUI for a same-name, different-content Skill (message, exit code, options)? Which tests cover it?
3. Which gaps remain against the research doc's rule: cases not detected, cases refused without a way forward, mismatches between CLI and TUI, noncanonical locations.
4. Which product decisions, if any, only the operator can make (for example: offer overwrite with backup, adopt as unmanaged, rename). List them as concrete questions with options.
5. Recommend the following jobs (size S each, with acceptance), or state that no implementation is needed.

## Acceptance
Research report with evidence (files and lines) and a recommended plan for the following jobs; product questions listed separately.

## Methodology considered
researcher: selected (facts beyond reading a single function). isswf-interview: deferred until the report shows product gaps. design principles: considered for the recommendation (contracts of the install plan). Others: trigger does not apply.
