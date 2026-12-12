> Researcher (isswf-researcher, haiku/high, read-only, run claude agent=a7df0db53fc47a7a9) report as condensed by the coordinator, 2026-12-12, base 48bbce3885d0ae2e6851fffcba8c4c4ab2ea0094, worktree /home/iseoane/Work/isSWF_worktrees/i0041-j001-research. Facts with paths/lines as reported; verify before relying on them.

# I0041 J001 research — same-name, different-content Skill

## Q1 Detection and decision
- planSingleInstall (src/skill-install.ts:509-526) -> inspectProjectSkillInstallation (src/project-installation.ts:667-717). Only `<root>/.agents/skills/<name>` and `<root>/.claude/skills/<name>` are inspected (686-705).
- Per location (738-773): missing; symlink identical only when the Claude link resolves to an identical canonical copy (776-784), else `symbolic-link` collision; not a directory -> `not-directory`; directory -> readExistingSkillTree (src/skill-adoption.ts:50-95) + compareSkillTrees (29-47); unreadable/special entries -> `unsafe-file`.
- Comparison: exact relative path set + file bytes (sameBytes, skill-adoption.ts:108-114); mode bits ignored (24-28, 92); sha256 baseline (src/skill-discovery.ts:191-212) is evidence and race recheck only. Empty directories are not compared (inference).
- Routing installProjectSkillTransaction (project-installation.ts:829-918): overwrite + collision -> assertOverwriteCollision (1039-1074) then backup transaction; identical -> adoptExistingProjectSkill (1503-1561), missing Host location needs --confirm-additional-host --yes; else create.

## Q2 What users see
- CLI (exit 1 on error, src/cli.ts:366-368): preview `COLLISION: <dir> (<reason>)`; `--yes` alone refused with "Explicit overwrite requires --overwrite --yes" (skill-install.ts:336-348); `--overwrite --yes` replaces with a retained backup (355-368); unsafe reasons refused with no route (342-343).
- TUI catalog: prepareInstall hard-codes overwrite false (src/tui/catalog-installs.ts:141); `y` proceeds without a collision check (src/tui/catalog-flow.ts:82-95) and fails on execution (skill-install.ts:548). Installations adoption refuses different content (src/tui/installations.ts:293-307; adoption-actions.ts:139-143).
- Tests: project-installation.test.ts 464, 480, 553, 581-801, 705, 1014, 1043, 1070, 1271-1276; cli.test.ts 1138, 1397, 1756; e2e-lifecycle.test.ts:309-322; skill-adoption.test.ts:25-37; tui-installations-view.test.tsx:334-347; tui-catalog-batch.test.tsx:121-134 is weak (never presses `y`; regex matches the preview's own COLLISION line).

## Q3 Gaps
- G1: `--overwrite --yes` preview says "target will be replaced" (skill-install.ts:266-268) but execution refuses ambiguous cases (project-installation.ts:1039-1074): A canonical identical + different real Claude dir (untested); B canonical different + Claude symlink to it (untested); C canonical different + identical Claude dir (tested, 705).
- G2: `--manifest` rejects --overwrite (cli.ts:1747-1748) while the refusal at cli.ts:1551 tells users to add it; single install refused as already recorded (skill-install.ts:514-515); only workaround is hand-editing agent-depot.json.
- G3: only canonical and Claude paths inspected (also src/user-global-skill-inventory.ts:18-21).
- G4: result names only the directory and first reason (skill-adoption.ts:19-22; project-installation.ts:729-736).
- G5: unsafe collisions have no route (documented fail-closed).
- G6: TUI `y` then fail; profile import hard-codes overwrite false (src/profile-import.ts:380-398) and shows the CLI-flag message.
- G7: stale "this safe install flow has no overwrite operation" at project-installation.ts:1440, 1539, 1818 (pinned by project-installation.test.ts:1276); cli.test.ts:1138 title mentions "the future flag".
- G8: docs/research/host-resource-compatibility.md:33 says comparison and resolution remain open; README.md:418-439 already settles them.
- G9: inspection and adoption compare trees separately (design observation, not S).

## Q4 Product questions (operator answers in plan Decisions)
1 conflict rule; 2 TUI parity; 3 ambiguous Host locations; 4 manifest collisions; 5 detection scope; 6 strictness (empty dirs, list differing files); 7 symlinks/special files inside an existing Skill. No ADR covers install conflicts yet.

## Q5 Recommended jobs
J-A stale record and wording; J-B characterize cases A/B and make the preview honest; J-C manifest collision truthful refusal and test; J-D TUI collision handling (depends on Q4.2).
