# I0043: `self update` reconoce instalaciones de mise

Type: enhancement
Integration: per-job-pr

Decisión del operador (2026-12-08): cuando Agent Depot se instaló con el backend npm de mise, `agent-depot self update` debe detectarlo y mostrar el comando de mise para actualizar, en lugar de solo las alternativas npm/pnpm/npx.

## J001
- Status: in-progress
- Size: S
- Objective: Detectar en `src/self-update.ts` que el paquete vive bajo el directorio de instalaciones npm de mise y que `self update` lo diga con el comando de mise para actualizar; sin cambiar el rechazo (mise sigue sin actualizarse desde Agent Depot).
- Depends on: None
- Brief: [brief-r1.md](jobs/J001/brief-r1.md)
- Blocker: None.
- Next step: Coordinator implements on feat/i0043-j001-mise-self-update, then independent review.

### Acceptance
- Criterios 1-4 de brief-r1.md.

### Evidence

## Decisions
- Operator 2026-12-08: initiative start ("lo apunto como issue o como iniciativa, e implementalo coordinador"); grants J001 through review, PR, CI and integration. No release is granted.
- Coordinator 2026-12-08: the hint command is `mise use --global npm:@iseoane/agent-depot@latest` (also moves a pinned global version, unlike `mise upgrade`).
