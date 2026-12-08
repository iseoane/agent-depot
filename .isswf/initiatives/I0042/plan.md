# I0042: Retirar del repositorio público toda huella de la cuenta de GitHub de empresa

Type: maintenance
Integration: per-job-pr

Objetivo (operador, 2026-12-07): que el repositorio público `iseoane/agent-depot` no contenga ninguna referencia a la cuenta de GitHub de empresa del operador (ni a su correo), sin modificar ni borrar esa cuenta. Solución elegida por el operador: crear un repositorio nuevo con el historial reescrito y retirar el antiguo, e impedir que esa cuenta vuelva a escribir commits, abrir PRs o fusionar (sí puede abrir issues).

Decisiones del operador (2026-12-07):
- Correo destino de la reescritura: el correo personal ya usado en 632 commits.
- Retirada: el repo antiguo pasa a `agent-depot-legacy` privado y se borra tras verificar.
- Ramas: solo `main` (y los 24 tags) pasan al repo nuevo.
- No se bloquea la cuenta de empresa (puede abrir issues); commits, PRs y merges se impiden con colaboradores, CI obligatoria, cierre automático de PRs y hooks locales.
- Ninguna protección nombra el dominio o la cuenta de empresa: se usa lista de permitidos.
- Cada paso irreversible (instalar git-filter-repo, renombrar/privatizar el antiguo, crear y empujar el nuevo, borrar el legacy) necesita aprobación explícita y separada.

Hallazgos de partida (2026-12-07, base e627c0a): 37 commits con autor de la cuenta de empresa (merges web) y 164 con el nombre personal pero el correo de empresa; 38 PRs, 5 issues, 1 comentario (PR #140) y 2 releases de esa cuenta en GitHub; la cuenta es colaboradora. Sin menciones en contenido de ficheros ni mensajes de commit, ni en npm. Sin wiki, sin assets en releases, 0 forks. `publish.yml` solo se lanza con `workflow_dispatch`. 22 URLs a `/pull/N` y `/issues/N` en 19 ficheros de `.isswf/initiatives`.

Riesgo residual aceptado: copias fuera de GitHub (GH Archive, Software Heritage, registro de provenance de npm) no se pueden reescribir; Software Heritage admite solicitudes de retirada. Los merges firmados por GitHub pierden el distintivo Verified.

## J001
- Status: completed
- Size: S
- Objective: Preparar la migración sin riesgo: copia de seguridad completa, trabajo pendiente integrado y enlaces a PRs/issues del repo antiguo convertidos a texto.
- Depends on: None
- Brief: [brief-r1.md](jobs/J001/brief-r1.md)
- Blocker: None
- Next step: None.

### Acceptance
- Mirror clone y exportación JSON de issues, PRs, comentarios y releases guardados fuera del repo, con ruta registrada.
- Cambios pendientes de `.isswf` (I0037 a I0042) integrados en `main` por PR.
- Ninguna URL `github.com/iseoane/agent-depot/(pull|issues)/N` en ficheros versionados; quedan como texto "PR #N (repo anterior)".

### Evidence
- Backup (2026-12-07) en /home/iseoane/Work/agent-depot-backup-2026-12-07: mirror `agent-depot.git` (164 refs) y `api/*.jsonl` (153 issues, 134 PRs, 26 comentarios, 24 releases; 0 reviews, comprobado en la API).
- Registros `.isswf` pendientes integrados por push directo de solo registros b6b4109 (permitido por el setup) en vez de PR.
- URLs al repo antiguo convertidas en texto: PR #154 (fusionado, CI verde); `git grep` vacío.
- Operador (2026-12-07): pasos de J003–J005 preautorizados; git-filter-repo ya instalado.

## J002
- Status: completed
- Size: M
- Objective: Añadir al repo las protecciones contra commits, PRs y merges de cuentas o correos no permitidos, basadas en una lista de permitidos versionada.
- Depends on: J001
- Brief: [brief-r2.md](jobs/J002/brief-r2.md)
- Blocker: None.
- Next step: None.

### Acceptance
- Un único fichero versionado de permitidos (correos de autor/committer y cuentas autoras de PR); ningún fichero nombra la cuenta o el dominio de empresa.
- Hooks versionados en `.githooks/` (`pre-commit` comprueba identidad de autor y committer; `pre-push` comprueba los commits a subir y la cuenta activa de `gh`), activados por `prepare` en `package.json`.
- Job de CI que falla si algún commit del PR tiene autor o committer fuera de la lista.
- Workflow `pull_request_target` que cierra PRs de autores no permitidos sin hacer checkout del código del PR.
- Tests de la lógica de comprobación con casos permitidos y rechazados; checks del proyecto en verde.

### Evidence
None.
- PR #155 merged; CI check/identities/windows/pack green on 7ef18fc; review V001-V003, code Spec pass, records closed by mechanical check (V003 override)

## J003
- Status: completed
- Size: S
- Objective: Reescribir el historial en una copia aparte sustituyendo los correos e identidad de empresa por la identidad personal, sin cambiar ningún árbol de ficheros.
- Depends on: J002
- Brief: [brief-r1.md](jobs/J003/brief-r1.md)
- Blocker: None
- Next step: None.

### Acceptance
- Cero apariciones de la cuenta o el correo de empresa en autor, committer, tagger y mensajes de `main` y los 24 tags.
- `^{tree}` de `main` y de cada tag idéntico antes y después.
- Mismo número de commits alcanzables desde `main` y los tags.

### Evidence
- 2026-12-07: fresh clone of main b244436 and 24 tags rewritten with git filter-repo --mailmap (mailmap kept outside the repo). main and all 24 tags keep identical ^{tree}; 943 commits before and after; 0 occurrences of the company account or email in author, committer, tagger, messages or file contents; remaining emails: personal, GitHub noreply of iseoane, noreply@github.com.
- Rewritten repo at /home/iseoane/Work/agent-depot-rewrite; from here records are committed there.

## J004
- Status: completed
- Size: M
- Objective: Retirar el repo antiguo como privado y publicar el nuevo `iseoane/agent-depot` con el historial reescrito, releases, ajustes y protecciones de GitHub.
- Depends on: J003
- Brief: [brief-r1.md](jobs/J004/brief-r1.md)
- Blocker: None
- Next step: None.

### Acceptance
- Repo antiguo renombrado a `agent-depot-legacy`, privado y sin la cuenta de empresa como colaboradora.
- Repo nuevo público `iseoane/agent-depot` con `main` y 24 tags empujados por refs explícitas (sin `--mirror`), Actions desactivadas durante el push.
- 24 releases recreadas con sus notas; descripción, topics y ajustes restaurados.
- Ruleset en `main`: PR obligatorio y check de identidades requerido; sin colaboradores salvo el propietario; PRs limitados a colaboradores si GitHub lo permite.
- CI en verde en el repo nuevo.

### Evidence
- 2026-12-07: company account removed as collaborator; old repo renamed to iseoane/agent-depot-legacy and made private (only collaborator: iseoane).
- New public iseoane/agent-depot: Actions disabled during the push; main and 24 tags pushed by explicit refs from the rewritten clone; 24 releases recreated with names and notes (latest v0.6.19, no assets in the originals); Actions re-enabled.
- Old repo had no description, topics, secrets, variables, environments, rulesets or branch protection; new repo keeps defaults, merge commits only.
- Ruleset `main`: PR required (merge method merge), required checks `identities` and `check`, no deletion or force push; bypass only for the repository admin (records-only direct pushes). Collaborators: iseoane only. Interaction limits to collaborators are temporary in GitHub, so the pull-request-authors workflow closes PRs from unlisted authors instead.

## J005
- Status: completed
- Size: S
- Objective: Verificar el resultado en GitHub y npm, reconciliar los clones del operador y cerrar retirando el legacy.
- Depends on: J004
- Brief: [brief-r1.md](jobs/J005/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- API de contribuidores (con anónimos) del repo nuevo muestra solo la cuenta personal; búsqueda de commits por la cuenta de empresa vacía.
- Trusted publisher de npm comprobado contra el repo nuevo (owner/repo/workflow) antes de la próxima release.
- Operador confirma en la otra máquina: `user.email` personal, `gh` en la cuenta personal y clon nuevo.
- Tras el periodo de gracia y con aprobación, `agent-depot-legacy` borrado.

### Evidence
- 2026-12-07: contributors API (anon=1) of the new repo lists only iseoane (945); commit search for the company account: 0.
- First CI on the new repo (run 47934951997 at 643cc69): check, audit, identities, windows, pack success.
- Primary checkout reset to the new history, reflog expired and gc run: 0 company identities in local objects.
- 2026-12-08: npm trusted publisher re-added by the operator and verified by the 0.6.20 publish (run 48058221354); agent-depot-legacy deleted by the operator; initiative close suite passed at d4437c06a6199b2347f56c8075a14cdace723804 (close-verification.json). Other machine reconciliation left to the operator outside this initiative (operator decision).

## Decisions
- Operator 2026-12-08: "cierra la I0042 de las otras maquinas ya me encargare": close J005 and I0042 now; the operator reconciles the other machines without coordinator follow-up. Retrospective: operator declined retrospectives in this session ("no voy a hacer retrospectiva").
