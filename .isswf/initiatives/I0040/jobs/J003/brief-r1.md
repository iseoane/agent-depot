# I0040 J003 brief r1 — Windows junction lifecycle coverage

Trusted factory root: /home/iseoane/Work/isSWF. Project /home/iseoane/Work/agent-depot. Read AGENTS.md, CONTEXT.md and .isswf/initiatives/I0040/jobs/J001/research-r1.md (Q1, Q2, G5, G7). Role: worker (Pi route). Reviewer: isswf-reviewer (Pi route, openai-codex/gpt-6.2-sol medium), up to 3 rounds with up to 2 correction cycles.

## Context
On Windows the Claude Skill link is a directory junction. Native junction tests exist only for a junction ancestor refusal and overwrite rollback (tests/project-installation.test.ts, Windows-only). The full lifecycle over a junction is not covered: install, repeat install/adoption, Host add, alias-only removal (Host remove) and full removal. Full removal deletes the alias with a recursive rm (src/project-installation.ts removal paths); whether that can delete through a junction is unverified (research G5). Tests that need file-symlink privileges skip on Windows; junctions need none.

## Do
1. Add one lifecycle test (tests/project-installation.test.ts or a new tests/windows-junction-lifecycle.test.ts) that runs on every platform with the native directory link (tests/link-helpers.ts), and on win32 asserts the Claude entry is a junction: install, repeat install/adoption, Host add, Host remove (alias only), full removal. After each removal a sentinel file in the canonical Skill directory (or its intended survivor) is checked, and no copy is created.
2. Full removal must never delete through a junction: if the test shows recursive rm over the junction removes target contents, fix removal to unlink the link instead (lstat first), with the fix covered by the same test.
3. The test must not skip on Windows (no symlink privileges needed); name it so it is easy to spot in the CI log.
4. CHANGELOG `## [Unreleased]` only if behavior changes.

## Acceptance
1. Lifecycle test passes locally on Linux and runs (not skipped) on the Windows CI job of the initiative pull request.
2. Full removal never deletes through a junction; canonical sentinel assertions hold.
3. pnpm typecheck, lint, test pass.

## Methodology considered
isswf-tdd: selected (lifecycle test first). verification principles: selected (evidence on the Windows CI job). design principles: declined unless removal changes. isswf-security, isswf-e2e: trigger does not apply.

## Checks
`isswf-verify --tier job`; Windows evidence comes from the initiative pull request CI. Commit on the assigned branch only; do not push; no pnpm install.

## Size
S.
