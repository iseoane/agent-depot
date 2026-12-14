# I0040 J011 brief r1 — Host-removal preview names the real link type

## Objective
`planHostRemoval` in `src/skill-hosts.ts` previews `delete <path> (managed Claude symlink)` on every platform. Use the J002 seam `claudeLinkTypeName(options.platform ?? process.platform)` so the line names "directory junction" on Windows and "directory symlink" elsewhere, as host add already does.

## Authorization
Operator job start for I0040 J011, 2026-12-14 ("coordinador j011"). Coordinator-owned implementation, review, merge into `initiative/I0040` and push of the job and initiative branches. No release.

## Inputs
- Target codebase base (full Git SHA): 676aa643e731537f0c28dec0df8396e52173ab03
- Checks and expected evidence: `git diff --check`; job tier (typecheck, lint, test) green.

## Scope
- `src/skill-hosts.ts` removal preview line only.
- Test: extend `tests/cli-skill-hosts.test.ts` with the platform-injected removal preview (win32 and linux wording), like the host-add test.

## Exclusions
Error messages in `src/project-installation.ts` that say "symlink" (adoption/inspection), and any behavior change.

## Acceptance
Linux tests assert the win32 removal-preview wording through the injected platform; no POSIX wording change beyond "managed Claude directory symlink".

## Methodology considered
- design/execution/verification principles: not applicable (one-line wording, existing seam).
- isswf-tdd: declined; the platform-injected test is added with the change.
