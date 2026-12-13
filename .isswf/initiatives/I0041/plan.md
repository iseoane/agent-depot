# I0041: Conflicto de Skill con mismo nombre y distinto contenido

Type: enhancement
Integration: per-job-pr
Status: in-progress

Decisión del operador (2026-12-06). Pendiente en `docs/research/host-resource-compatibility.md`: definir la comparación exacta y la resolución del conflicto cuando ya existe una Skill con el mismo nombre y distinto contenido (hoy no se sobrescribe sin confirmación explícita).

## J001
- Status: completed
- Size: S
- Objective: Research sobre `src/skill-install.ts` (adopción en sitio y detección de conflictos); después, interview si hacen falta decisiones de producto y plan.
- Depends on: None
- Brief: [brief-r1.md](jobs/J001/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- Research report with evidence (files and lines) and a recommended plan for the following jobs.

### Evidence
- Research report [research-r1.md](jobs/J001/research-r1.md) (researcher run claude agent=a7df0db53fc47a7a9, base 48bbce3885d0ae2e6851fffcba8c4c4ab2ea0094); operator product answers in Decisions; follow-up jobs J004-J007.

## J002
- Status: completed
- Size: S
- Objective: Skills con ficheros grandes: hoy un fichero de más de 2 MB (`SKILL_TREE_LIMITS.maxFileBytes`, src/git-source.ts:70) deja la Skill como "cannot be checked" (archify: `archify/modules/code-analysis/vendor/typescript.cjs`, 9,9 MB). Decidir y aplicar un límite por fichero mayor dentro del total de 32 MB, con mensaje claro cuando se supere.
- Depends on: None
- Brief: [brief-r1.md](jobs/J002/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- archify se puede comprobar y actualizar; el límite elegido queda documentado y cubierto por tests; pnpm typecheck, lint, test pasan.

### Evidence

- V003 pass at 7ca0a9e; PR #7 check, windows, identities green at 86def96; medium risk, integration granted by operator 2026-12-12

## J003
- Status: completed
- Size: S
- Objective: Updates de Packages cuando el commit instalado ya no existe en la Source (historial reescrito; observado con isSWF en Pi: instalado `d51e46f`, 1.12.0, disponible 1.12.1): `classifyUpdate` (src/package-host-plans.ts:217) devuelve "unknown"; usar la comparación de versiones del manifiesto como respaldo.
- Depends on: None
- Brief: [brief-r1.md](jobs/J003/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- Con commit instalado desconocido para la Source y versiones de manifiesto comparables, el estado es "update available" o "current" según la versión; sin versiones sigue "unknown"; tests y pnpm typecheck, lint, test pasan.

### Evidence

- V003 pass at dd773b6; PR #8 check, windows, identities green at f39fea8; low risk

## J004
- Status: completed
- Size: S
- Objective: Registrar la regla de conflicto: ADR en `docs/adr/` con las decisiones del operador 2026-12-12; actualizar docs/research/host-resource-compatibility.md:33 (comparación y resolución ya definidas); corregir los mensajes obsoletos "this safe install flow has no overwrite operation" (src/project-installation.ts:1440, 1539, 1818) y sus tests (project-installation.test.ts:1276, título cli.test.ts:1138); README/README.es documentan que solo se inspeccionan `.agents/skills` y `.claude/skills`.
- Depends on: J001
- Brief: [brief-r1.md](jobs/J004/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- ADR presente; `grep -r "no overwrite operation" src` vacío; README/README.es explican el alcance; pnpm typecheck, lint, test pasan.

### Evidence

- V002 pass at fd8f418; PR #9 check, windows, identities green at 15178b7; low risk

## J005
- Status: completed
- Size: M
- Objective: CLI `--overwrite --yes` en ubicaciones de Host ambiguas (research G1, casos A, B y C): reemplazar todas las rutas en conflicto (canónica y `.claude`) con backup de cada una, mostrando cada ruta en el preview; el preview nunca promete un reemplazo que la ejecución rechace. Los conflictos inseguros (symlinks o ficheros especiales dentro de la Skill) siguen rechazados.
- Depends on: J004
- Brief: [brief-r1.md](jobs/J005/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- Tests para A, B y C: preview con cada ruta y su backup, reemplazo con `--overwrite --yes`, nada cambia sin `--yes`; pnpm typecheck, lint, test pasan.

### Evidence

- V001-V004 findings fixed in A002-A005; V005 F17 resolved wrong (rule wording, plan Decisions); job tier and CI (check, windows) green at b3830b475b0c4906c51e6f988c55e9f34ea44379

## J006
- Status: completed
- Size: S
- Objective: `install --manifest` acepta `--overwrite` con el mismo preview y backups (research G2); el mensaje de rechazo (src/cli.ts:1551) nombra la ruta real.
- Depends on: J005
- Brief: [brief-r1.md](jobs/J006/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- Test: manifiesto con colisión rechaza sin `--overwrite --yes` (exit 1, nada cambia) y reemplaza con backup con ambos; pnpm typecheck, lint, test pasan.

### Evidence

- V003 pass; V004 delta (Windows test fix) inconclusive only for missing candidate checks, now covered: job tier and CI (check, windows) green at 1df1388

## J007
- Status: completed
- Size: S
- Objective: TUI catálogo: ante una colisión, avisar antes de confirmar y dejar elegir "no instalar" o "sobrescribir" (preview de rutas y backups, mismo flujo core que el CLI); `tests/tui-catalog-batch.test.tsx:121` pulsa de verdad la confirmación.
- Depends on: J005
- Brief: [brief-r1.md](jobs/J007/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- Tests TUI: con colisión, `y` no instala sin elegir; "no instalar" no cambia nada; "sobrescribir" reemplaza con backup; pnpm typecheck, lint, test pasan.

### Evidence
- Reviews V001-V004 in jobs/J007 (V004 pass; V003 RED/GREEN reproduced by the coordinator); PR #13 merged at 9b5f262 on green CI (check, windows) at head 0821328466d04820cebadd75c5a4327ff9d3f2c6; close verification close-verification.json (all seven checks passed).

## Decisions
- Operator 2026-12-08: add J002 (large Skill files, archify) and J003 (Package update with an installed commit missing from the Source) to I0041; not started. The isSWF package update was handled by the operator.
- Operator 2026-12-12: initiative start ("/isswf-coordinator I0044, I004", clarified by answer "I0041"); grants every job of I0041 (J001-J003 at start; J004-J007 added after J001) through brief, dispatch, review, corrections and integration. No release is granted.
- Coordinator 2026-12-12: asked four product questions after J001 research (conflict rule; TUI; ambiguous/manifest; detection scope). Answers: keep the current rule (fail-closed; `--overwrite --yes` replaces with backup); TUI: "¿podriamos avisar y que el usuario decida si no se instala, sobreescribe, instalar con otro nombre?"; ambiguous/manifest: "depende de la pregunta que te he hecho en el punto anterior"; scope: only `.agents/skills` and `.claude/skills`.
- Coordinator 2026-12-12: follow-up questions: "install under another name" (rewrite folder and `name:`, alias reapplied on updates) -> operator: leave it out for now; ambiguous cases and `--manifest` get the same skip/overwrite model with every replaced path previewed and backed up -> operator: yes.
- Coordinator 2026-12-12: not asked, kept as today (research Q4.6, Q4.7): empty directories are not compared (Git cannot carry them in a Source) and unsafe collisions (symlinks or special files inside an existing Skill) stay refused; profile import keeps refusing collisions.
- Coordinator 2026-12-12: J002 per-file Skill limit raised to 16 MiB (total stays 32 MiB); fits archify's 9.9 MB file with margin.
- Coordinator 2026-12-12: Integration: per-job-pr, as in I0043/I0044; worker attempt records are committed on the job branches.
- Coordinator 2026-12-12: J004 V002 F6 (an unsafe target's overwrite preview also announces a refused replacement) added to J005 scope; J005 sized M (transactional two-location replacement with rollback).
- Operator 2026-12-13: J005 V003 failed with its budget spent (3 reviews, 2 corrections). Question: one more correction limited to F12 with F11/F9-Windows as known limits, correct everything, or park J005? Answer: "Corregir todo" — one extra correction (A004) for F9 (Windows relative symlinks), F11 and F12, and one extra review (V004).
- Operator 2026-12-13: J005 V004 (extra round) failed again (F11 legacy/.. variant, F13 Claude-only target-changed, F14 Windows fixture, F15 CHANGELOG overclaim, F16 dangling ADR link). Question: simplify the keep-link rule, correct case by case, or park J005? Answer: "Simplificar la regla" — one more correction (A005): keep a Claude link only when its text, with no `..` segment, names the canonical Skill; otherwise replace it; fix F13-F16; one more review (V005).
- Coordinator 2026-12-13 (clarifying the operator rule above, after V005 F17): "no `..` segment" means no `..` after a named component; the leading `../` hops of agent-depot's own relative POSIX link (`../../.agents/skills/<name>`) are allowed, otherwise overwrite would replace the product's own managed link. A005 implements this reading.

## Proposals
- Install a conflicting Skill under another name (managed alias: folder and `name:` rewritten, reapplied on updates). Operator 2026-12-12: left out for now.
