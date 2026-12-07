# I0042 J001 brief r1 — preparación de la migración

Trusted factory root: /home/iseoane/.claude/plugins/cache/isswf/isswf/1.11.4. Project /home/iseoane/Work/agent-depot; read AGENTS.md and I0042/plan.md. Base: e627c0a. Owner: coordinador.

## Do
- `git clone --mirror` del repo antiguo y exportación JSON (`gh api --paginate`) de issues, PRs, comentarios de issues/PRs/reviews y releases, en un directorio fuera del repo; registrar la ruta.
- PR que integra los cambios pendientes de `.isswf/initiatives` (I0037 plan, I0038–I0042).
- En el mismo PR o uno aparte: convertir las 22 URLs `github.com/iseoane/agent-depot/(pull|issues)/N` (19 ficheros en `.isswf/initiatives`) a texto "PR #N (repo anterior)" / "issue #N (repo anterior)".

## Methodology considered
isswf-writing: no aplica (cambio mecánico de enlaces). isswf-tdd/e2e: no aplica (sin código).

## Report
Ruta del backup, PR(s), `git grep` vacío para esas URLs.
