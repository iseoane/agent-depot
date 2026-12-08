# I0039: Comandos extra en las recetas de Apps

Type: enhancement
Integration: per-job-pr

Decisión del operador (2026-12-06): permitir que una receta de App ejecute comandos adicionales (p. ej. pasos posteriores a la instalación).

## J001
- Status: in-progress
- Size: S
- Objective: Research sobre `src/app-recipes.ts` y `src/app-flow.ts`: modelo de pasos, preview y confirmación (los comandos delegados van por `process-runner.ts` y quedan fuera de la garantía de preview), plataforma y desinstalación; después, plan.
- Depends on: None
- Brief: [brief-r1.md](jobs/J001/brief-r1.md)
- Blocker: None.
- Next step: Run the Pi researcher on brief-r1.

### Acceptance
- Research report with evidence (files and lines) and a recommended plan for the following jobs.

## Decisions
- Operator 2026-12-08: initiative start ("la más pequeña y la atacamos, con patch release incluida"); grants all jobs, integration and the patch release.
