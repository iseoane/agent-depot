# I0040 J005 brief r1 — Real-account Windows verification record

## Objective
Record operator-run evidence, on a standard local Windows account without admin rights and with Developer Mode off, for the Claude Code directory link behavior. Close or re-scope `SPEC.md` open item 5 and the "future validation work" sentence in `docs/research/host-resource-compatibility.md` (Windows symlink constraints).

## Authorization
Operator job start for I0040 J005, 2026-12-14 ("dale"). Coordinator-owned: this brief, the checklist, and the documentation edits from the recorded results. No release, no code change.

## Inputs
- Target codebase base (full Git SHA): ed45a8a86072f970e8dc6a649cb0d01521a8bd01 (initiative/I0040)
- Checks and expected evidence: `git diff --check ed45a8a86072f970e8dc6a649cb0d01521a8bd01 HEAD` (docs only; check tier none)
- Checklist source: `.isswf/initiatives/I0040/jobs/J001/research-r1.md` Q5 "Manual on a real standard Windows account".
- Build under test: repository `dist/` built from current `main` (package version 0.6.21 + Unreleased), run with `node <repo>/dist/cli.js`. The globally installed 0.6.19 is not the build under test.
- Host machine facts observed by the coordinator: Developer Mode registry value `AllowDevelopmentWithoutDevLicense` absent (off); repository folder grants `BUILTIN\Usuarios` read/execute.

## Checklist (operator, in the non-admin account)
1. Account: local standard user (not in Administradores); `whoami /groups` shows no Administrators SID enabled.
2. Symlink probe: `node -e "require('fs').promises.symlink(process.env.TEMP, process.env.TEMP+'\\ad-probe','dir').then(()=>console.log('created'),e=>console.log(e.code))"` — expected `EPERM`.
3. User-global install with host `claude` of a builtin Skill, preview then `--yes`.
4. `dir /AL %USERPROFILE%\.claude\skills` shows `<JUNCTION>` pointing at `%USERPROFILE%\.agents\skills\<name>`.
5. Start Claude Code in that account; the Skill is listed (`/skills` or skill list) and invocable.
6. Remove the Claude host or the Skill as allowed; the junction is gone and, for host-only removal, `%USERPROFILE%\.agents\skills\<name>` remains.
7. Repeat 3–6 in project scope in a scratch project folder.

## Acceptance
Recorded evidence (command output or screenshots summarized) for steps 2–7; research doc and `SPEC.md` item 5 updated to state the observed result, or the item re-scoped with the failing step named. If Claude Code does not discover the junction, J006 (conditional) is the follow-up and is a product decision.

## Methodology considered
- isswf-writing: selected for the documentation edits.
- verification principles: selected; evidence is operator-observed on a real account.
- Others: not applicable (no code change).
