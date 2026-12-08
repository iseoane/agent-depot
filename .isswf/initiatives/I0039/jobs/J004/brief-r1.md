# I0039 J004 brief r1 — revisión de README.md y README.es.md

Trusted factory root: /home/iseoane/.claude/plugins/cache/isswf/isswf/1.12.0. Project /home/iseoane/Work/agent-depot (work in the assigned worktree checkout and branch). Read AGENTS.md and CONTEXT.md (vocabulary). Owner: coordinador. Role: worker.

## Objective
The operator wants README.md reviewed so that its structure follows the isSWF documentation guidance and its texts are clear for someone reading it for the first time. README.es.md must end with the same structure and content, in Spanish.

## Required methodology (read in full before editing)
- `<factory root>/.agents/skills/isswf-writing/SKILL.md` and its `references/human-documents.md` (audience: humans who install and use the CLI/TUI).
- `<factory root>/.agents/skills/isswf-understanding/SKILL.md` and `references/explanation.md`: apply its "explain at the useful depth" rules to the text (direct answer first, define terms when they first matter, consistent names, mechanism over lists).

## Do
1. Reorganize README.md for a first-time reader. Today the order is mixed: App recipes come after Development and Static analysis; Profile export/import appear both under "Interactive TUI" and again at the end; Uninstall choices and Batch updates sit between Usage and installation scopes. Target order (adapt if the guidance justifies it): what it is and the safety guarantee → install and update Agent Depot → quick start → concepts (Source, Catalog, Host, Skill, App, Package, Profile, scopes, link to CONTEXT.md) → Skills (Sources, install user-global and project, user-provided methods, existing/unmanaged installations, uninstall) → Updates → Apps (recipes) → Packages → Profiles (one section) → Interactive TUI → Pi agents panel → configuration and cache → recovery/doctor → limitations → development and static analysis last.
2. Rewrite unclear passages: shorter sentences, who acts, conditions before actions, numbered steps for sequences, tables for alternatives. Keep every command, flag, path, environment variable and behavioral fact; do not invent behavior. When unsure whether a statement is true, check the source code instead of guessing.
3. Apply these accuracy fixes from review I0039/J003 V001:
   - F1: the `then` failure sentence must not say "installed but untracked" for every step: say that the step's effect may be partly applied and tracking stays as it was (update keeps the previous version tracked, uninstall stays tracked, setup/teardown track nothing), then run the step again.
   - F3: "Manual fallback occurs only when a process cannot launch" must say it applies to the step's own `argv`; a `then` command that cannot launch fails the step.
   - F2: in README (next to `--manual-done`) and in skills/agent-depot-apprecipe/SKILL.md (several-commands row), tell recipe authors that when a step has `argv`, `manual` and `then`, the `manual` text must also cover the `then` commands, because `--manual-done` never runs them.
4. Mirror the final structure and content in README.es.md (same sections, same order, same facts; natural Spanish, keep code and identifiers unchanged). Keep the language switch links at the top of both files.
5. Fix every internal link and anchor that the reorganization changes, in both files.

## Do not
Change code, tests, CHANGELOG, package.json or other docs; drop documented features; add marketing claims; add attribution trailers to commits.

## Methodology considered
isswf-writing: selected (operator request). isswf-understanding: selected (operator request). isswf-tdd/e2e: declined (documentation only).

## Checks
- `pnpm test:skills` and `pnpm test` pass.
- Every `](#anchor)` and relative link in both READMEs resolves (write and run a throwaway check; do not commit it).
- Report a section map old → new for README.md showing nothing was dropped.

## Report
Commit SHA(s), the section map, the link check result, checks run with results, and any statement you could not verify.
