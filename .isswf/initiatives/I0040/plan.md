# I0040: Symlinks de Skills en Windows sin privilegios

Type: maintenance
Status: in-progress

Decisión del operador (2026-12-06). Pendiente en `docs/research/host-resource-compatibility.md`: probar la creación de symlinks en una cuenta Windows estándar sin administrador y confirmar que Claude Code descubre la Skill enlazada; evaluar junction como alternativa. La política de fallo ya está decidida (parar con guía, sin copia duplicada).

## J001
- Status: in-progress
- Size: S
- Objective: Research y plan de verificación en Windows real (y lo que se pueda cubrir en CI).
- Depends on: None
- Brief: [brief-r1.md](jobs/J001/brief-r1.md)
- Blocker: None
- Next step: Researcher (Pi launch) runs the brief; the coordinator consumes the report.

### Acceptance
- Research report with evidence (files and lines) and a recommended plan for the following jobs.

## Decisions
- Operator 2026-12-13: start order I0041, then I0040, then I0038 ("despues del 41 el 40 y luego el 38"). I0040 J001 started while I0041 J005 waits on the reviewer usage limit.
