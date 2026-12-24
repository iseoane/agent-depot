# I0049: Caracteres invisibles en la previsualización de export y al rechazar una Skill de un Package

Type: bug

Integration: per-job-pr

## J001

- Status: completed
- Size: S (one rule at two CLI outputs, one review pass)
- Objective: The preview of `agent-depot export` and the refusal of a Skill that belongs to a Package show control, bidirectional and format characters as visible escapes.
- Depends on: None
- Brief: [brief-r2.md](jobs/J001/brief-r2.md)
- Blocker: None.
- Next step: None.

### Acceptance

- The preview of `export` shows those characters escaped once; the exported JSON keeps the original text.
- `install`, `uninstall` and `import` show the refusal of a Skill that a Package provides with those characters escaped once, on the same number of lines as an ordinary name.
- Ordinary names print as before.

### Evidence

- V001 pass on 259409807d04ad16c64c8e246f16c749cd69afb5 (F1 fixed, F2 not material) and V002 pass on 185cb89f988feefd250b0acf40871bd08dc381dd (F1 not material); job tier passed at d322fa4b91275338a1000dc5bbae8bb74a4c8255
- Pull request https://github.com/iseoane/agent-depot/pull/25 merged as 15fc06f3112ce16ddc05e427236298d20d513759; CI run 51603964257 green at its head b77fc414215c8cfbbc2913fbe2af85b1e9b6f2bc, and run 51605227445 green on `main`, audits included. CI does not run `skills`; the coordinator ran it locally on the merge commit
- merge risk: low (V002)

## Decisions

- 2026-12-24: Operator, through the director session: "esto deberiamos arreglarlo.. - Lo que queda sin corregir: la previsualización de export y un error al instalar una Skill que ya pertenece a un Package aún pueden mostrar caracteres invisibles. Ninguno de los dos aprueba comandos." This starts the correction of both texts (I0048 J005 V002-F6) and sets its scope and acceptance. It covers the pull request and, under `project-setup.md`, its merge at low or medium risk. It does not cover a release.
- 2026-12-24: Coordinator, after J001 review V001 (F1): usage errors of `install`, `uninstall` and `package` are escaped too, because `install --manifest` can quote a path of the project manifest raw. It is the same defect in the same function; brief r2 records it.
- Coordinator 2026-12-24: retrospective skipped at close (no answer).
- 2026-12-24: Operator, through the director session, on the missing test of `import`: "incluyelo!!! no dejamos a poder ser deuda tecnica", and "integra y publica patch release". This adds tests of the `import` preview and of the refusal in `import`, and authorizes the merge and the publication of 0.8.2. Both go in the release pull request; the initiative stays closed, because no product code changes.
