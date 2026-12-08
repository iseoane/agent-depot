# I0039: Comandos extra en las recetas de Apps

Type: enhancement
Integration: per-job-pr

Decisión del operador (2026-12-06): permitir que una receta de App ejecute comandos adicionales (p. ej. pasos posteriores a la instalación).

## J001
- Status: completed
- Size: S
- Objective: Research sobre `src/app-recipes.ts` y `src/app-flow.ts`: modelo de pasos, preview y confirmación (los comandos delegados van por `process-runner.ts` y quedan fuera de la garantía de preview), plataforma y desinstalación; después, plan.
- Depends on: None
- Brief: [brief-r1.md](jobs/J001/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- Research report with evidence (files and lines) and a recommended plan for the following jobs.

### Evidence
- [research-r1.md](jobs/J001/research-r1.md) (Pi researcher, session 01a2544f-2fa6-7597-ba9b-21e78322e118, base 275ad60e0fad165883d338f62bf11db69e3eaff4; report truncated after §9 R1; claims spot-checked by the coordinator in src/app-recipes.ts and src/app-schema.ts).

## J002
- Status: completed
- Size: M
- Objective: Campo `then` en los pasos de receta: formato, validación, esquema, preview (aprobación, CLI, TUI, Updates), plan, recheck y ejecución en orden con parada al primer fallo.
- Depends on: J001
- Brief: [brief-r1.md](jobs/J002/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- Criterios 1-9 de research-r1.md §7 J002.

### Evidence

- V002 pass at 9ace377; PR #1 CI check, identities, pack, windows green at cc08554; operator initiative start 2026-12-08

## J003
- Status: completed
- Size: S
- Objective: README, skill agent-depot-apprecipe, ADR 0007, CHANGELOG 0.6.20 y bump. La publicación pasa a J004 (decisión del operador 2026-12-08).
- Depends on: J002
- Brief: [brief-r1.md](jobs/J003/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- Criterios 1-5 de research-r1.md §7 J003.

### Evidence

- V001 pass at 7458c56 (F1-F3 wording moved to J004); PR #2 CI check, identities, pack, windows green at e480bfd; operator initiative start 2026-12-08

## J004
- Status: completed
- Size: S
- Objective: Revisar README.md completo: estructura según la guía de documentación de isSWF (isswf-writing) y textos claros para quien lo lee por primera vez (isswf-understanding); después, publicar la patch release 0.6.20 según docs/releasing.md.
- Depends on: J003
- Brief: [brief-r1.md](jobs/J004/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- README reorganizado según isswf-writing y con textos revisados con isswf-understanding; sin cambiar el comportamiento descrito; pnpm test:skills y enlaces internos válidos; 0.6.20 publicada en npm con tag y GitHub release.

### Evidence
- V001-V003 pass (last candidate ea25e4f26e2ad8b7cd6e29b8353996349e128dcb); PR #3 CI check, identities, pack, windows green at 08395c105608b4f2895639f901edae292b04d491, merged as c5fb2adec788e4ae40949d3a545970aedf3ca80e; initiative close suite (typecheck, lint, test, script-tests, skills, e2e, pack) passed at c5fb2ad, close-verification.json. Publication of 0.6.20 follows.

## Decisions
- Operator 2026-12-08: initiative start ("la más pequeña y la atacamos, con patch release incluida"); grants all jobs, integration and the patch release.
- Operator 2026-12-08: question "¿Acepto este diseño?" (research-r1 §6 D1-D7: campo `then` dentro del paso, uniforme en las cinco acciones, solo user-global con cwd = home, fallo = paso fallido sin version ni tracking, solo argv, --manual-done no ejecuta extras, release 0.6.20). Answer: "Sí, tal cual". Optional J004 (e2e journey) not planned: the e2e ci tier already runs on code changes.
- Operator 2026-12-08: add a job to review README.md, structure based on isSWF and texts with isswf-understanding so they are clear (J004, after J003, which edits README).
- Operator 2026-12-08: question "¿quieres la revisión del README (J004) dentro de la 0.6.20?". Answer: "Así dentro". J003 merges docs and version without publishing; J004 ends with the 0.6.20 publication.
- Coordinator 2026-12-08: 0.6.20 publication run https://github.com/iseoane/agent-depot/actions/runs/48016521030 failed in the publish job with npm ENEEDAUTH (verify job passed; nothing published, npm latest still 0.6.19). Cause: the npm trusted publisher still points at the previous repository (see I0042 J005). Resume: after the operator re-adds the trusted publisher for iseoane/agent-depot, publish.yml, re-dispatch publish.yml with version 0.6.20.
- Coordinator 2026-12-08: after the operator re-added the npm trusted publisher, run 48057579904 failed with a Sigstore TLOG 409 (nothing published); run https://github.com/iseoane/agent-depot/actions/runs/48058221354 published 0.6.20: npm latest 0.6.20, tag v0.6.20 at 6eeb082e875e59583f8b18e4cb512649a604f55e, GitHub release "Agent Depot 0.6.20" marked latest.
- Operator 2026-12-08: retrospective skipped at close.
