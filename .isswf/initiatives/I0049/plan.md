# I0049: Caracteres invisibles en la previsualización de export y al rechazar una Skill de un Package

Type: bug

Integration: per-job-pr

## J001

- Status: in-progress
- Size: S (one rule at two CLI outputs, one review pass)
- Objective: The preview of `agent-depot export` and the refusal of a Skill that belongs to a Package show control, bidirectional and format characters as visible escapes.
- Depends on: None
- Brief: [brief-r2.md](jobs/J001/brief-r2.md)
- Blocker: None.
- Next step: Implement, review, open the pull request and merge it on green CI.

### Acceptance

- The preview of `export` shows those characters escaped once; the exported JSON keeps the original text.
- `install`, `uninstall` and `import` show the refusal of a Skill that a Package provides with those characters escaped once, on the same number of lines as an ordinary name.
- Ordinary names print as before.

### Evidence

None.

## Decisions

- 2026-12-24: Operator, through the director session: "esto deberiamos arreglarlo.. - Lo que queda sin corregir: la previsualización de export y un error al instalar una Skill que ya pertenece a un Package aún pueden mostrar caracteres invisibles. Ninguno de los dos aprueba comandos." This starts the correction of both texts (I0048 J005 V002-F6) and sets its scope and acceptance. It covers the pull request and, under `project-setup.md`, its merge at low or medium risk. It does not cover a release.
- 2026-12-24: Coordinator, after J001 review V001 (F1): usage errors of `install`, `uninstall` and `package` are escaped too, because `install --manifest` can quote a path of the project manifest raw. It is the same defect in the same function; brief r2 records it.
