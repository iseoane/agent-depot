# I0043: `self update` reconoce instalaciones de mise

Type: enhancement
Integration: per-job-pr

Decisión del operador (2026-12-08): cuando Agent Depot se instaló con el backend npm de mise, `agent-depot self update` debe detectarlo y mostrar el comando de mise para actualizar, en lugar de solo las alternativas npm/pnpm/npx.

## J001
- Status: completed
- Size: S
- Objective: Detectar en `src/self-update.ts` que el paquete vive bajo el directorio de instalaciones npm de mise y que `self update` lo diga con el comando de mise para actualizar; sin cambiar el rechazo (mise sigue sin actualizarse desde Agent Depot).
- Depends on: None
- Brief: [brief-r1.md](jobs/J001/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- Criterios 1-4 de brief-r1.md.

### Evidence
- V001 fail (F1-F3 fixed in A002), V002 pass at 0341f6e3576bfade96b9453cfa4e73b8c7d4eb79; PR #4 check, windows, identities, pack green at e9ce7120e6080e62c211dea920747b6c168f55b9, merged as 71935c9c80b191172d40507ce50d630156921707; initiative close suite (typecheck, lint, test, script-tests, skills, e2e, pack) passed at 71935c9, close-verification.json.

## Decisions
- Operator 2026-12-08: initiative start ("lo apunto como issue o como iniciativa, e implementalo coordinador"); grants J001 through review, PR, CI and integration. No release is granted.
- Coordinator 2026-12-08: the hint command is `mise use --global npm:@iseoane/agent-depot@latest` (also moves a pinned global version, unlike `mise upgrade`).
- Operator 2026-12-08: "cuando acabes saca patch release": grants the 0.6.21 patch release after the initiative closes, per docs/releasing.md.
- Coordinator 2026-12-08: V001 F4 (UNC paths) and F5 (README reflow) not-material; `@latest` re-pin of the mise command is intended.
- Coordinator 2026-12-08: run https://github.com/iseoane/agent-depot/actions/runs/48068098187 published 0.6.21 (PR #5, independent code-only review pass, CI green at 332b942): npm latest 0.6.21, tag v0.6.21 at 264a1aee9122740c43c24c5850abc85d5160c498, GitHub release "Agent Depot 0.6.21".
