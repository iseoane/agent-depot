# I0036: Find where TUI page-load and post-action refresh time goes

Type: research

## J001
- Status: in-progress
- Objective: Measure first load and revisit of every main TUI page and the refresh after actions, attribute the time, and list reloads or recomputations that are not needed.
- Depends on: None
- Brief: [brief-r1.md](jobs/J001/brief-r1.md)
- Blocker: None
- Next step: Worker measures and reports; coordinator proposes ranked optimizations to the operator.

### Acceptance
- Per-page cold and revisit timings (N>=3, median and spread) on current main against real user state, with no installs, updates, approvals or user-state writes.
- Time attributed to Git network, Git local, Host CLIs, App version checks, serial waits and local work, citing file:line.
- Post-action refresh decomposed from code and timed by invoking the same loaders; redundant reloads listed with estimated savings.
- Measured and inferred findings clearly separated.

### Evidence
- Operator (2026-11-30): «quiero que revises a nivel de velocidad… la app es lenta»; «sobre todo noto lentitud al cargar la de installations, y el de update… al cargar la pagina por primera vez»; «haz mediciones en cada una de las paginas de carga principales, y tras las acciones… dime donde va el tiempo porque igual hay cosas… que no es necesario volver a recargar».
- Budget: one read-only worker, no review (no code change).
