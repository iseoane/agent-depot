# I0042 J003 brief r1 — reescritura del historial

Trusted factory root: /home/iseoane/.claude/plugins/cache/isswf/isswf/1.11.4. Project /home/iseoane/Work/agent-depot; read AGENTS.md and I0042/plan.md. Base: e627c0a. Owner: coordinador. Requiere aprobación previa para instalar git-filter-repo.

## Do
- Clon nuevo (no el de trabajo) con solo `main` y los 24 tags.
- `git filter-repo --mailmap` que lleva los dos correos de empresa (y el nombre de la cuenta de empresa) a `iseoane <correo personal>` en autor y committer.
- Verificar: cero apariciones en autor/committer/tagger/mensajes; `^{tree}` de `main` y de cada tag igual al original; mismo número de commits.
- El fichero mailmap vive fuera del repo (contiene el correo de empresa).

## Report
Tabla de árboles antes/después, recuentos y salida de las búsquedas vacías.
