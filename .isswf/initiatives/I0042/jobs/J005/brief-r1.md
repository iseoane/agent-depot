# I0042 J005 brief r1 — verificación y cierre

Trusted factory root: /home/iseoane/.claude/plugins/cache/isswf/isswf/1.11.4. Project /home/iseoane/Work/agent-depot; read AGENTS.md and I0042/plan.md. Base: e627c0a. Owner: coordinador; pasos del operador marcados.

## Do
- API `repos/iseoane/agent-depot/contributors?anon=1`: solo la cuenta personal. Búsqueda de commits por la cuenta de empresa: vacía.
- Comprobar en npmjs el trusted publisher (owner/repo/workflow) contra el repo nuevo antes de la próxima release.
- Operador, en la otra máquina: `user.email` personal, `gh auth` con la cuenta personal, clon nuevo (un clon antiguo reintroduciría el historial).
- Reconciliar el clon local de este equipo con el repo nuevo.
- Tras el periodo de gracia y con aprobación: borrar `agent-depot-legacy`.
