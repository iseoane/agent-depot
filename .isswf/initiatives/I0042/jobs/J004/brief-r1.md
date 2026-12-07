# I0042 J004 brief r1 — retirada del antiguo y publicación del nuevo

Trusted factory root: /home/iseoane/.claude/plugins/cache/isswf/isswf/1.11.4. Project /home/iseoane/Work/agent-depot; read AGENTS.md and I0042/plan.md. Base: e627c0a. Owner: coordinador. Pasos irreversibles con aprobación separada del operador: renombrar/privatizar el antiguo; crear y empujar el nuevo.

## Do
1. Renombrar el repo a `agent-depot-legacy`, hacerlo privado y quitar la cuenta de empresa de colaboradores.
2. Crear `iseoane/agent-depot` público; desactivar Actions por API.
3. Empujar `main` y `refs/tags/*` explícitamente (nunca `--mirror`: el mirror trae `refs/pull/*`).
4. Recrear las 24 releases desde la exportación de J001 (título, notas, prerelease/latest).
5. Restaurar descripción, topics, issues on, wiki off.
6. Ruleset en `main`: PR obligatorio + check de identidades requerido. Probar por API la restricción nativa de correo de autor y la limitación de PRs a colaboradores; registrar si están disponibles.
7. Reactivar Actions y comprobar CI en verde.
