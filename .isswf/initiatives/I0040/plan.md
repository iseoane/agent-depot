# I0040: Symlinks de Skills en Windows sin privilegios

Type: maintenance
Status: in-progress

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
- Status: pending
- Size: S
- Objective: Real-account verification record: the operator runs the checklist from research-r1.md Q5 on a standard Windows account without admin and Developer Mode off (symlink EPERM, junction created, Claude Code discovers the Skill, removal keeps the canonical copy); results go into docs/research/host-resource-compatibility.md and SPEC.md.
- Depends on: J002
- Brief: [brief-r1.md](jobs/J005/brief-r1.md)
- Blocker: None.
- Next step: Prepare the checklist brief after J002; needs the operator on a real Windows account.

### Acceptance
- Recorded evidence; the open item closed or re-scoped.

## J006
- Status: in-progress
- Size: S
- Objective: Research installing a colliding Skill under another name as a managed alias (folder and `name:` rewritten, Source identity kept, rename reapplied on updates) and recommend follow-up jobs.
- Depends on: None.
- Brief: [brief-r1.md](jobs/J006/brief-r1.md)
- Blocker: None.
- Next step: Pi researcher run; then plan the follow-up jobs and ask the product questions.

### Acceptance
- Research report with evidence and a recommended job plan; product questions listed separately.

## Decisions
- Operator 2026-12-13: start order I0041, then I0040, then I0038 ("despues del 41 el 40 y luego el 38"). I0040 J001 started while I0041 J005 waits on the reviewer usage limit.
- Operator 2026-12-13, P2: previews name the real link type ("directory junction" on Windows, "symlink" elsewhere) in CLI and TUI, with an actionable next step on failure. Answer: "Tipo real".
- Operator 2026-12-13, P3: macOS stays unsupported; no changes or tests for it. Answer: "Dejarlo fuera".
- Pending P1 (asked only if J005 shows Claude Code does not follow a junction): prompt Developer Mode/elevation for a symlink, keep the junction and document it as unsupported, or refuse Claude on Windows with guidance.
- Operator 2026-12-13: add "Instalar con otro nombre" (install a colliding Skill under another name as a managed alias) to I0040 as J006, research first.
- Operator 2026-12-13: I0038 is not started; finish I0040 first.
- Operator 2026-12-13, J004: extra correction round granted for V003 F5 (test fixtures). V003 F2 dismissed: case-sensitive Windows storage with only a case variant present is an extreme condition. V003 F4 not-material.
