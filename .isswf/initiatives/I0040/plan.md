# I0040: Symlinks de Skills en Windows sin privilegios

Type: maintenance
Status: completed

Decisión del operador (2026-12-06). Pendiente en `docs/research/host-resource-compatibility.md`: probar la creación de symlinks en una cuenta Windows estándar sin administrador y confirmar que Claude Code descubre la Skill enlazada; evaluar junction como alternativa. La política de fallo ya está decidida (parar con guía, sin copia duplicada).

## J001
- Status: completed
- Size: S
- Objective: Research y plan de verificación en Windows real (y lo que se pueda cubrir en CI).
- Depends on: None
- Brief: [brief-r1.md](jobs/J001/brief-r1.md)
- Blocker: None
- Next step: None.

### Acceptance
- Research report with evidence (files and lines) and a recommended plan for the following jobs.

### Evidence
- Research report [research-r1.md](jobs/J001/research-r1.md) (researcher run pi session=01a26e9e-c8a9-75bf-8352-d15f6bdbd43d, nan/deepseek-v4-flash high, base 0c5351ac2c1323309d5a5d1aa1e5d0572cbcd7f9); operator answers P2/P3 in Decisions; follow-up jobs J002-J005.

## J002
- Status: completed
- Size: S
- Objective: Windows wording and platform seam: inject the platform for the Claude link type and its messages (src/project-installation.ts createClaudeDirectoryLink, createClaudeSkillSymlink, createAdditionalClaudeExposure); CLI and TUI previews and both failure messages name the real link type ("directory junction" on Windows, "symlink" elsewhere) with one actionable next step.
- Depends on: None
- Brief: [brief-r1.md](jobs/J002/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- Linux tests assert the win32 wording through the injected platform; CLI and TUI previews and both creation-failure messages name the real link type; no POSIX behavior change.

### Evidence

- V001-V002 findings fixed in A002-A003; V003 inconclusive only for historical RED/GREEN, reproduced by the coordinator; job tier green at 0dda0a43926d8b413f354cd729a10bcae5a9b0d2

## J003
- Status: completed
- Size: S
- Objective: Windows junction lifecycle coverage: install, repeat/adopt, host add, alias-only removal and full removal over a junction, with canonical sentinel assertions; tests must run, not skip, in the Windows CI job.
- Depends on: J002
- Brief: [brief-r1.md](jobs/J003/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- Green Windows CI job with the new tests listed as run; full removal never deletes through a junction.

### Evidence

- V001 F1-F2 fixed in A002 (test-only); V002 inconclusive only because native Windows execution is observed on the initiative PR CI; job tier green at 25e5ee1a11ce32817d2731482dbb8416cad4bcfc

## J004
- Status: completed
- Size: S
- Objective: Link identity normalization on Windows: compare link targets with a Windows-aware key (realpath and case folding) where a managed link is recognized, so a spelling difference does not make a managed junction look foreign.
- Depends on: J002
- Brief: [brief-r1.md](jobs/J004/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- New fixtures for differing case and path spelling pass; foreign-link refusal unchanged.

### Evidence

- V004 pass at cf263fc37e70f0e180d30cc743a830e782259136 (operator-granted extra round); V005 pass on the merge 3407356f5a2e4d00d9304e258314bfdc3d15c410 (CHANGELOG-only conflict, both entries kept); job tier green at the merge; V003 F2 dismissed and F4 not-material by operator 2026-12-13

## J005
- Status: completed
- Size: S
- Objective: Real-account verification record: the operator runs the checklist from research-r1.md Q5 on a standard Windows account without admin and Developer Mode off (symlink EPERM, junction created, Claude Code discovers the Skill, removal keeps the canonical copy); results go into docs/research/host-resource-compatibility.md and SPEC.md.
- Depends on: J002
- Brief: [brief-r1.md](jobs/J005/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- Recorded evidence; the open item closed or re-scoped.

### Evidence

- V001 fail (F1-F3) fixed in A001 at b0b0f19a9da20d133f9c198657c2ed38709379b4; V002 pass; merged into initiative/I0040 at 676aa64; validation under the operator-approved re-scope (non-elevated admin session), standard account and Skill invocation not observed

## J006
- Status: completed
- Size: S
- Objective: Research installing a colliding Skill under another name as a managed alias (folder and `name:` rewritten, Source identity kept, rename reapplied on updates) and recommend follow-up jobs.
- Depends on: None
- Brief: [brief-r1.md](jobs/J006/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- Research report with evidence and a recommended job plan; product questions listed separately.

### Evidence

- [research-r1.md](jobs/J006/research-r1.md); Host naming confirmed from first-party docs 2026-12-13: Claude Code uses frontmatter `name` when set, else the folder; Pi uses `name`; OpenCode uses the path. Codex docs moved (not read).

## J007
- Status: completed
- Size: S
- Objective: Persisted Skill alias: an optional `alias` on the installed record (project manifest, user-global state, Profile export) and a split baseline (Source digest for update detection, installed digest for local-modification detection), with no behavior change for records without alias.
- Depends on: J006
- Brief: [brief-r1.md](jobs/J007/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- Parsers accept and round-trip `alias` and still reject unknown keys; existing records parse unchanged; update detection and the local-edit guard use the right digest; tests cover both scopes.

### Evidence

- V001 F1-F2 fixed in A002; V002 spec pass, standards inconclusive only for implementer-reported historical RED/GREEN; coordinator job tier green at 6bd8eb9b6639a6f03467f3c738f4ab1712cdf3ca

## J008
- Status: completed
- Size: S
- Objective: `install --as <name>`: one owner for the install name (`alias ?? basename(path)`), installs `.agents/skills/<alias>` with the `name:` field of SKILL.md rewritten to the alias and the Claude link named after it; previewed and confirmed; refuses unsafe or non-kebab names, a name already managed, and App-owned names under either the original or the alias.
- Depends on: J007
- Brief: [brief-r1.md](jobs/J008/brief-r1.md) (pending until prepared)
- Blocker: None.
- Next step: None.

### Acceptance
- CLI install with `--as` creates the alias folder and link, rewrites only `name:`, records the alias, and the preview shows alias, folder and link; refusals tested; no second basename computation.

### Evidence

- V003: F2-F5 resolved, F1 resolved except the comment-only name: case, dismissed by the operator 2026-12-13 (plan Decisions); F6 not-material; coordinator job tier green at 8977443d50a1cac78bfc64f53ae88a74d92519ef

## J009
- Status: completed
- Size: S
- Objective: Alias lifecycle: update reapplies the alias (folder and `name:`) and reports `current` right after; removal and Host add/remove derive paths from the alias and never touch the original Skill folder.
- Depends on: J008
- Brief: [brief-r1.md](jobs/J009/brief-r1.md) (pending until prepared)
- Blocker: None.
- Next step: None.

### Acceptance
- After update the Skill keeps its alias and `update check` reports current; a manual edit still asks for overwrite confirmation; removal deletes only the alias folder and its link; Host changes follow the alias.

### Evidence

- V002 pass at 3b868b82313ce4035ed5f687d34fa1b2e688a50c; coordinator isswf-verify --tier job passed (typecheck, lint, test); e2e and pack are CI

## J010
- Status: completed
- Size: S
- Objective: TUI collision choice "install under another name": a third key `r` next to skip `s` and overwrite `o` asks for the name, then shows the previewed plan before confirmation.
- Depends on: J008
- Brief: [brief-r1.md](jobs/J010/brief-r1.md) (pending until prepared)
- Blocker: None.
- Next step: None.

### Acceptance
- The collision step lists the three choices; `r` prompts for a valid name, previews and installs the alias, leaving the colliding Skill byte-identical; invalid names are refused in the prompt.

### Evidence

- V002 pass at b264bdd34d283719a08d34f41840a56b438b2844; V003 delta pass at merge 5138cdd89f83cc86591dda2ff6b165db539adcc5; coordinator isswf-verify --tier job passed (typecheck, lint, test); e2e and pack are CI

## J011
- Status: completed
- Size: S
- Objective: Host-removal preview names the real link type: `src/skill-hosts.ts` removal preview says "managed Claude symlink" on every platform; use the J002 `claudeLinkTypeName` seam so Windows says "directory junction" (found by J005 on 2026-12-14).
- Depends on: J002
- Brief: [brief-r1.md](jobs/J011/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- Linux tests assert the win32 removal-preview wording through the injected platform; no POSIX wording change.

### Evidence

- V001 pass; merged into initiative/I0040 at 4a8daf7; PR #14 merged at bbe73d8 with green CI run 49314472351

## J012
- Status: completed
- Size: S
- Objective: Windows-safe path regex in the two install-failure wording tests of tests/project-installation.test.ts (JSON.stringify doubles backslashes on Windows); found by J011 V001 F2.
- Depends on: J002
- Brief: [brief-r1.md](jobs/J012/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- Both tests pass on Windows and Linux; the regexes still require the path components and the full message.

### Evidence

- V001 pass; merged into initiative/I0040 at 656a98b; PR #14 merged at bbe73d8 with green CI run 49314472351

## J013
- Status: completed
- Size: S
- Objective: Runner-independent win32 link identity tests: three J004 tests fail on the windows-latest runner (8.3 TEMP, normalized symlink text); found by PR #14 CI.
- Depends on: J002
- Brief: [brief-r1.md](jobs/J013/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- The three tests pass or skip with a reason on the Windows runner; the Windows CI job is green.

### Evidence

- V001 pass; branch CI run 49312138865 green at f658d1c; merged at 6869847; PR #14 merged at bbe73d8 with green CI run 49314472351

## Decisions

- 2026-12-14 J005 re-scope. Question: the operator cannot create user accounts on any machine; run the checklist in the non-elevated session of the admin account (filtered token, symlink EPERM verified) instead of a standard account, including user-global? Answer: yes, including user-global. Evidence and residual gap recorded in docs/research/host-resource-compatibility.md.
- 2026-12-14 J005 incident: `skill remove` (user-global only) was run with --yes from a scratch project and removed the user-global doctor-md-skill and agent-depot-apprecipe; both reinstalled at once with hosts claude and pi (from the sibling record), 9 Claude junctions restored.
- Operator 2026-12-13: start order I0041, then I0040, then I0038 ("despues del 41 el 40 y luego el 38"). I0040 J001 started while I0041 J005 waits on the reviewer usage limit.
- Operator 2026-12-13, P2: previews name the real link type ("directory junction" on Windows, "symlink" elsewhere) in CLI and TUI, with an actionable next step on failure. Answer: "Tipo real".
- Operator 2026-12-13, P3: macOS stays unsupported; no changes or tests for it. Answer: "Dejarlo fuera".
- Pending P1 (asked only if J005 shows Claude Code does not follow a junction): prompt Developer Mode/elevation for a symlink, keep the junction and document it as unsupported, or refuse Claude on Windows with guidance.
- Operator 2026-12-13: add "Instalar con otro nombre" (install a colliding Skill under another name as a managed alias) to I0040 as J006, research first.
- Operator 2026-12-13: I0038 is not started; finish I0040 first.
- Operator 2026-12-13, J004: extra correction round granted for V003 F5 (test fixtures). V003 F2 dismissed: case-sensitive Windows storage with only a case variant present is an extreme condition. V003 F4 not-material.
- Operator 2026-12-13, J006 product answers: rename both the folder and the `name:` field ("Carpeta y name:"); CLI `install --as <name>`; TUI third key plus name prompt on collision; one alias per record (identity stays Source and path).
- Coordinator defaults 2026-12-13 (from J006, revisable by the operator): alias names follow lowercase kebab-case, 1-64 characters; the alias travels in Profile exports; App-owned exclusion applies to both the original and the alias name; Catalog and Installations show the alias with the Source path.
- Operator 2026-12-13, J008: V003 F1 residual dismissed (a Source Skill whose `name:` holds only a comment is malformed; the reader already takes that comment as the name before J008, and an alias install leaves a valid `name:` with the chosen alias). V001 F6 not-material. Integrate J008.
- 2026-12-14 Process gap: jobs were validated only on the operator's Windows machine (non-elevated, long TEMP) and the Windows runner first ran at the initiative PR #14, which surfaced J012 and J013. Operator raised that jobs keep piling up. Coordinator rule from now on: run CI on the job branch (workflow_dispatch) before merging a job into the initiative.
- 2026-12-14 Close: operator authorized merging PR #14 (merged by iseoane at bbe73d8). Close record source ci = run 49314472351 at bbe73d8 (typecheck, lint, test, script-tests, e2e; Linux and Windows). skills and pack are not in the push run (pack skipped, skills absent from CI): the coordinator ran `node scripts/test-skills.mjs` and `pnpm test:pack` on Windows at bbe73d8, both exit 0.
- Operator 2026-12-14: retrospective skipped at close. Branches feat/i0040-* and initiative/I0040 deleted (all merged into main) on operator request.
