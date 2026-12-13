# I0040 J004 brief r1 — Windows-aware link identity

Trusted factory root: /home/iseoane/Work/isSWF. Project /home/iseoane/Work/agent-depot. Read AGENTS.md, CONTEXT.md and .isswf/initiatives/I0040/jobs/J001/research-r1.md (G4). Role: worker (Pi route). Reviewer: isswf-reviewer (Pi route, openai-codex/gpt-6.2-sol medium), up to 3 rounds with up to 2 correction cycles.

## Context
Managed Claude links are recognized by comparing the link target, resolved against the link's parent, with the canonical Skill path as exact strings (src/project-installation.ts: linkNamesCanonicalSkill and its callers for inspection, removal, Host add, adoption and overwrite). On Windows a spelling difference (drive-letter case, path case, 8.3 short names such as RUNNER~1, trailing separators) makes a managed junction look foreign and blocks the user. src/path-safety.ts and src/self-update.ts already use realpath and case folding. The I0041 link rule stays: a link is kept only when its text names the canonical Skill directly (no ".." after a named component).

## Do
1. One comparison key for link identity used by every caller: on win32 (injected platform from I0040 J002) compare case-insensitively after normalizing separators and, when both paths exist, their realpath (which expands 8.3 names); elsewhere keep exact comparison. Do not loosen the "no .. after a named component" rule.
2. Tests with the injected platform on Linux (case and separator differences) and, on Windows, a fixture whose link text differs only by case or short name from the canonical path; foreign links still refused.
3. CHANGELOG `## [Unreleased]`.

## Acceptance
1. A managed link whose target differs only by Windows spelling is recognized as managed; foreign-link refusal unchanged.
2. POSIX behavior unchanged.
3. pnpm typecheck, lint, test pass.

## Methodology considered
isswf-tdd: selected. design principles: selected (one identity key for all callers). isswf-security: considered and declined (no new trust boundary; the comparison only widens recognition of the same canonical path, and realpath is the existing path-safety primitive). isswf-e2e: trigger does not apply.

## Checks
`isswf-verify --tier job`. Commit on the assigned branch only; do not push; no pnpm install.

## Size
S.
