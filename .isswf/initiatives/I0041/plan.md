# I0041: Conflicto de Skill con mismo nombre y distinto contenido

Type: enhancement
Status: in-progress

Decisión del operador (2026-12-06). Pendiente en `docs/research/host-resource-compatibility.md`: definir la comparación exacta y la resolución del conflicto cuando ya existe una Skill con el mismo nombre y distinto contenido (hoy no se sobrescribe sin confirmación explícita).

## J001
- Status: in-progress
- Size: S
- Objective: Research sobre `src/skill-install.ts` (adopción en sitio y detección de conflictos); después, interview si hacen falta decisiones de producto y plan.
- Depends on: None
- Brief: [brief-r1.md](jobs/J001/brief-r1.md)
- Blocker: None.
- Next step: Dispatch the researcher with brief-r1.

### Acceptance
- Research report with evidence (files and lines) and a recommended plan for the following jobs.

## J002
- Status: pending
- Size: S
- Objective: Skills con ficheros grandes: hoy un fichero de más de 2 MB (`SKILL_TREE_LIMITS.maxFileBytes`, src/git-source.ts:70) deja la Skill como "cannot be checked" (archify: `archify/modules/code-analysis/vendor/typescript.cjs`, 9,9 MB). Decidir y aplicar un límite por fichero mayor dentro del total de 32 MB, con mensaje claro cuando se supere.
- Depends on: None
- Brief: [brief-r1.md](jobs/J002/brief-r1.md) (pending until prepared)
- Blocker: None
- Next step: Prepare the brief once the operator prioritizes this initiative.

### Acceptance
- archify se puede comprobar y actualizar; el límite elegido queda documentado y cubierto por tests; pnpm typecheck, lint, test pasan.

## J003
- Status: pending
- Size: S
- Objective: Updates de Packages cuando el commit instalado ya no existe en la Source (historial reescrito; observado con isSWF en Pi: instalado `d51e46f`, 1.12.0, disponible 1.12.1): `classifyUpdate` (src/package-host-plans.ts:217) devuelve "unknown"; usar la comparación de versiones del manifiesto como respaldo.
- Depends on: None
- Brief: [brief-r1.md](jobs/J003/brief-r1.md) (pending until prepared)
- Blocker: None
- Next step: Prepare the brief once the operator prioritizes this initiative.

### Acceptance
- Con commit instalado desconocido para la Source y versiones de manifiesto comparables, el estado es "update available" o "current" según la versión; sin versiones sigue "unknown"; tests y pnpm typecheck, lint, test pasan.

## Decisions
- Operator 2026-12-08: add J002 (large Skill files, archify) and J003 (Package update with an installed commit missing from the Source) to I0041; not started. The isSWF package update was handled by the operator.
- Operator 2026-12-12: initiative start ("/isswf-coordinator I0044, I004", clarified by answer "I0041"); grants J001-J003 through brief, dispatch, review, corrections and integration. No release is granted.
