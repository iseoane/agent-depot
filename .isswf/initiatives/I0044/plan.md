# I0044: Aviso de `minimum_release_age` en la pista de mise de `self update`

Type: enhancement
Integration: per-job-pr

Propuesta del coordinador aceptada por el operador (2026-12-08): con mise, `mise use --global npm:@iseoane/agent-depot@latest` respeta `minimum_release_age` y puede resolver a una versión antigua (observado: 0.6.19 con 0.6.21 publicada). La pista de `self update` debería mencionarlo y cómo evitarlo (`minimum_release_age = "0s"` en la entrada de la herramienta).

## J001
- Status: pending
- Size: S
- Objective: Ampliar el mensaje de mise de `self update` (src/cli.ts) y el README con el caso de `minimum_release_age`; tests de la salida.
- Depends on: None
- Brief: [brief-r1.md](jobs/J001/brief-r1.md) (pending until prepared)
- Blocker: None.
- Next step: Esperar inicio del operador.

### Acceptance
- La salida para instalaciones de mise añade una línea sobre `minimum_release_age`; README y README.es lo explican; pnpm typecheck, lint, test pasan.

## Decisions
- Operator 2026-12-08: "ok" to the proposal to record it; not started.
