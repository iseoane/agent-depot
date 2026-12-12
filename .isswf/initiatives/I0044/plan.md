# I0044: Aviso de `minimum_release_age` en la pista de mise de `self update`

Type: enhancement
Integration: per-job-pr

Propuesta del coordinador aceptada por el operador (2026-12-08): con mise, `mise use --global npm:@iseoane/agent-depot@latest` respeta `minimum_release_age` y puede resolver a una versión antigua (observado: 0.6.19 con 0.6.21 publicada). La pista de `self update` debería mencionarlo y cómo evitarlo (`minimum_release_age = "0s"` en la entrada de la herramienta).

## J001
- Status: completed
- Size: S
- Objective: Ampliar el mensaje de mise de `self update` (src/cli.ts) y el README con el caso de `minimum_release_age`; tests de la salida.
- Depends on: None
- Brief: [brief-r1.md](jobs/J001/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- La salida para instalaciones de mise añade una línea sobre `minimum_release_age`; README y README.es lo explican; pnpm typecheck, lint, test pasan.
### Evidence
- V001 pass (F1, F2 fixed; F3 resolved by coordinator mise check), V002 pass at a4e3ca5be1c83c66444bf160c99d40ec3d5f428f; PR #6 check, windows, identities green at 78eb836e9c1be1f588dd36270b07a14c62db0d91, merged as fa2acc6; initiative close suite (typecheck, lint, test, script-tests, skills, e2e, pack) passed, close-verification.json.

## Decisions
- Operator 2026-12-08: "ok" to the proposal to record it; not started.
- Operator 2026-12-12: initiative start ("/isswf-coordinator I0044, I004", clarified as I0044 and I0041); grants J001 through review, PR, CI and integration. No release is granted.
- Coordinator 2026-12-12: asked "¿Cuál querías arrancar junto a I0044?" (options I0040, I0041, solo I0044) because "I004" names no open initiative; operator answered I0041.
- Coordinator 2026-12-12: refreshed .isswf/verification.json derivedFrom hash of .github/workflows/ci.yml after c46d88c (pack only in workflow_dispatch runs); checks unchanged, pack stays a ci check run at initiative close.
- Operator 2026-12-12: retrospective skipped at close ("No mejor para cuando acabemos la sesión"); deferred to the session-close retrospective.
