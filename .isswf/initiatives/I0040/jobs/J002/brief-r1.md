# I0040 J002 brief r1 — Name the real Claude link type, with an injectable platform

Trusted factory root: /home/iseoane/Work/isSWF. Project /home/iseoane/Work/agent-depot. Read AGENTS.md, CONTEXT.md and .isswf/initiatives/I0040/jobs/J001/research-r1.md (Q1, G1-G3). Role: worker (Pi route) in the worktree and branch given in the task. Reviewer: isswf-reviewer (Pi route, openai-codex/gpt-6.2-sol medium), up to 3 rounds with up to 2 correction cycles.

## Context
On Windows the Claude Skill link is a directory junction (absolute target); elsewhere a relative directory symlink (src/project-installation.ts `createClaudeDirectoryLink`). The code reads `process.platform` directly there, in the link-type and traversal helpers, and in the `claude-symlink-failed` message, so the win32 branch cannot be tested on Linux. The previews say "symlink" on every platform (src/skill-install.ts install preview "exposes the canonical location by symlink", src/skill-hosts.ts "create ... as a symlink to"), the TUI shows no link type, and the additional-exposure failure (createAdditionalClaudeExposure) has no platform guidance. Operator decision 2026-12-13 (P2): name the real type, "directory junction" on Windows and "symlink" elsewhere, in CLI and TUI, with one actionable next step on failure. macOS stays unsupported (P3); do not add darwin handling.

## Do
1. Add an injectable platform (default `process.platform`) through the existing options/fileSystem seams of the install, Host-add and overwrite flows, and use it for the link type, the link-text traversal split and the failure messages. No new module unless registered in .fallowrc.json.
2. Preview wording: CLI install preview, overwrite preview link actions, Host-add preview and the TUI install/host previews name the real link type for the platform.
3. Failure messages: both creation sites (fresh install and additional exposure) name the link type, the path, and one next step: on Windows "check that the path is on a local NTFS volume and that the canonical directory exists"; elsewhere "check that this process can create directory symlinks in <dir>". Keep "No duplicate managed copy was created".
4. README/README.es where the Claude link is described, and CHANGELOG `## [Unreleased]`.
5. Tests on Linux with the injected platform `win32` and `linux`: preview wording (CLI install, Host add, TUI), both failure messages, link type chosen. POSIX behavior unchanged (existing tests stay green).

## Acceptance
1. With an injected win32 platform, every preview and both failure messages say "directory junction"; with linux they say "symlink"; asserted by tests that run on Linux.
2. Both failure messages give one actionable next step.
3. No POSIX behavior change; existing tests pass.
4. README, README.es and CHANGELOG match.
5. pnpm typecheck, lint, test pass.

## Methodology considered
isswf-tdd: selected (tests first with the injected platform). design principles: selected (one platform seam instead of scattered process.platform reads). isswf-writing: selected (messages, README, CHANGELOG). verification principles: declined (no Windows-only evidence needed; J003 covers native Windows). isswf-security, isswf-e2e: trigger does not apply.

## Checks
`isswf-verify --tier job`. Commit on the assigned branch only; do not push; no pnpm install (node_modules is a symlink).

## Size
S.
