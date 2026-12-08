# I0039 J001 brief r1 — research: comandos extra en las recetas de Apps

Trusted factory root: /home/iseoane/.claude/plugins/cache/isswf/isswf/1.12.0. Project /home/iseoane/Work/agent-depot; read AGENTS.md, CONTEXT.md and .isswf/initiatives/I0039/plan.md. Base: 746a1db864c8e0d5d2d95337cdb99cf5ffe6e873. Owner: coordinador. Role: researcher (read-only).

## Objective
Proponer el diseño más pequeño que permita a una receta de App declarar comandos adicionales (p. ej. pasos posteriores a la instalación) y dejar un plan de jobs implementables (tamaño S/M) que acabe en una patch release.

## Do
- Leer `src/app-recipes.ts` (formato y validación de recetas), `src/app-flow.ts` (plan, preview, confirmación, ejecución, desinstalación), `src/process-runner.ts`, `docs/adr/0007-delegate-app-lifecycle-to-user-recipes.md`, la documentación de recetas (README, `skills/` como `agent-depot-apprecipe`) y los tests de recetas/app-flow.
- Responder con evidencia (fichero:línea): cómo se modelan hoy los pasos por plataforma; dónde mostrar los comandos extra en el preview; cómo se confirman; qué pasa si fallan (después de instalar ¿la App queda instalada?); si aplican a update y remove; compatibilidad hacia atrás del formato.
- Recomendar un formato concreto (nombre del campo, forma) y el comportamiento ante fallo, con las alternativas descartadas.
- Proponer los jobs siguientes con objetivo, ficheros, criterios de aceptación y tests (RED esperable), incluyendo documentación y la skill de recetas si cambia el formato.
- Señalar cualquier decisión de producto que solo pueda tomar el operador, con opciones y recomendación.

## Methodology considered
design principles: aplica (cambia el formato de receta). isswf-security: aplica de forma acotada (comandos escritos por el usuario ejecutados por el runner; sin escaneos). isswf-tdd/e2e: no aplica a research; se pedirá en los jobs de implementación.

## Report
Informe en Markdown con hallazgos y evidencia, formato recomendado, plan de jobs y preguntas para el operador.
