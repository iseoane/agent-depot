# I0042 J002 brief r2 — protecciones por lista de permitidos

Trusted factory root: /home/iseoane/.claude/plugins/cache/isswf/isswf/1.12.0. Project /home/iseoane/Work/agent-depot; read AGENTS.md and I0042/plan.md. Base: 1910fa2 (main). Role `.agents/roles/worker.md`; skill `isswf-tdd` (evidencia roja obligatoria de la lógica de comprobación).

## Contexto
La cuenta de empresa del operador no debe poder crear commits, PRs ni merges en el repo; sí issues. Ningún fichero puede nombrar esa cuenta ni su dominio: todo se basa en una lista de permitidos.

## Do
- Fichero versionado de permitidos (p. ej. `.github/allowed-identities.json`): correos de autor/committer permitidos (correo personal, `93334778+iseoane@users.noreply.github.com`; `noreply@github.com` solo como committer) y cuentas autoras de PR (`iseoane` y bots usados: `github-actions[bot]`, dependabot si existe).
- Script Node (sin dependencias nuevas) que valida un rango de commits contra la lista; lo usan hooks y CI.
- `.githooks/pre-commit` (identidad de `git var`) y `.githooks/pre-push` (commits a subir + `gh api user` si `gh` está disponible); `prepare` en `package.json` fija `core.hooksPath` sin fallar fuera de un checkout git (p. ej. instalación desde npm).
- Job en `ci.yml` que valida los commits del PR (base..head) y de pushes a `main`.
- Workflow `pull_request_target` que cierra con comentario los PRs de autores no permitidos; sin checkout del código del PR, permisos mínimos.
- Registrar los nuevos scripts en fallow (`.fallowrc.json`) si aplica; tests en `tests/`.

## Methodology considered
isswf-tdd: seleccionado. isswf-security: seleccionado para revisar `pull_request_target` (sin checkout ni ejecución de código del PR). isswf-e2e: no aplica (no afecta journeys de la TUI).

## Checks
typecheck, lint, test, pack (`prepare` cambia el empaquetado).

## Execution (r2)
- Checkout: /home/iseoane/Work/agent-depot, branch `feat/i0042-identity-guard` (already created from main). Commit there; do not push, open PRs or touch remote GitHub.
- The allowed personal author email is the one used by commit 1910fa2 (`git log -1 --format=%ae 1910fa2`).
- Report: files changed, red-then-green test evidence, check results, commits.
