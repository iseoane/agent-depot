# I0040 J010 brief r1 — TUI: install under another name on collision

Trusted factory root: /home/iseoane/Work/isSWF. Project /home/iseoane/Work/agent-depot. Read AGENTS.md and CONTEXT.md. Owner: coordinador. Role: worker. Reviewer: Pi openai-codex/gpt-6.2-sol medium.

## Context
Operator decision 2026-12-13: in the TUI collision step, a third key next to skip `s` and overwrite `o` installs the Skill under another name. J008 (integrated) provides `install --as` in the core: one owner for the install name, alias validation (lowercase kebab-case 1-64), guards and the previewed plan. I0041 J007 added the TUI skip/overwrite collision step (`src/tui/catalog-flow.ts`, `src/tui/catalog-installs.ts`). The TUI never parses CLI output; it calls the core module.

## Objective
1. The collision step lists three choices: `s` skip, `o` overwrite, `r` install under another name.
2. `r` opens a name prompt (prefilled suggestion optional), validates with the core rule as the user types or on submit, and shows the refusal reason inline; Esc returns to the collision step.
3. On a valid name, the TUI builds the alias plan through the core and shows the same preview as other installs (alias, folder, Claude link, `name:` rewrite) before confirmation; the colliding Skill stays byte-identical.
4. Bulk/batch collision flows: `r` applies to the current Skill only.

## Acceptance
- TUI tests: three choices rendered; `r` prompt; invalid name refused inline with no writes; valid name previews then installs the alias; Esc returns; colliding Skill untouched.
- CHANGELOG entry under Unreleased.

## Methodology considered
isswf-tdd: selected. design principles: selected (TUI only collects input and renders the core preview). verification principles: combined review; risks: writes without preview, colliding Skill touched, key conflicts with existing bindings; stop when acceptance passes and job checks are green. isswf-security: declined (no new trust boundary).

## Checks
isswf-verify --tier job.
