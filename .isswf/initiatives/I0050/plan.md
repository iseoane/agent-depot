# I0050: Categorías para agrupar las Sources

Type: enhancement

Integration: initiative-branch

## J001

- Status: completed
- Size: M (one state file with its CLI commands, plus one bounded risk: concurrent and invalid state)
- Objective: Agent Depot stores one category per Git Source, and the CLI lists, assigns, clears, renames and removes categories.
- Depends on: None
- Brief: [brief-r2.md](jobs/J001/brief-r2.md)
- Blocker: None.
- Next step: None.

### Acceptance

- A user assigns a category to one or several Git Sources with the CLI, sees them grouped, and renames or removes a category.
- An earlier Agent Depot version still reads `sources.json` after categories are used.
- An invalid category file is never overwritten and never stops the other commands.

### Evidence

None.
- Merged into initiative/I0050; reviews V001 and V002 passed; job-tier stamp on ecd119e12b749e09ac00e7a24f9fc07f08917b30; CI run 52004752453 green, Windows included
- merge risk: medium (V002)

## J002

- Status: completed
- Size: M (one screen with two related flows: grouping and picker)
- Objective: The Sources view groups the repositories by category and assigns one with a key, also right after adding a repository.
- Depends on: J001
- Brief: [brief-r2.md](jobs/J002/brief-r2.md)
- Blocker: None.
- Next step: None.

### Acceptance

- With `c` the user assigns a listed or new category to the highlighted Source or to every marked one.
- After adding a Git Source the picker opens for it, and Esc skips it.
- With no category assigned the view looks as before.

### Evidence

None.
- Merged into initiative/I0050; review V003 passed after V001 and V002 were corrected; job-tier stamp on f944ef5b69c1e77444d757616b7822a34cd3a994
- merge risk: low (V003)

## J003

- Status: completed
- Size: S (one more tree level on one screen)
- Objective: The Catalog shows the categories as its first level when a Source has one.
- Depends on: J002
- Brief: [brief-r2.md](jobs/J003/brief-r2.md)
- Blocker: None.
- Next step: None.

### Acceptance

- Sources with a category appear under it, the rest under Uncategorized, and Apps stay at the end.
- Marks, batch install, filter and single install work as before inside a category.
- A category changed in Sources shows in the Catalog on the next visit.
- With no category assigned the Catalog looks as before.

### Evidence

- V003 pass at c890461b8913dabbe28bc1d7b36a0e85fd84614f; merged into `initiative/I0050` as 671c1d7d8c9cfdd588ca2238347d9773899b1dc2.
- Pull request https://github.com/iseoane/agent-depot/pull/27 merged as 6e2d8e338c954091a56dbfbc0714c0ec9d8aa109, with CI run 52030079565 green at its head.
- Close verification: CI run 52032066733 on `main` at c722bee262992bbd9c3189a4119061bdb0f0fa52 (0.9.0). The skill tests, which CI does not run, passed locally at the same commit.
- merge risk: medium (V003)

## J004

- Status: completed
- Size: S (the rows of one screen, one shared component and three journeys)
- Objective: The Catalog fits the terminal in every step, and the E2E journeys expect the current screens.
- Depends on: J003
- Brief: [brief-r1.md](jobs/J004/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance

- At 80x24 with a full list, the Catalog shows its header, scope, highlighted row, whole panel and footer while browsing, with marks, with a result, with a filter and with Source warnings.
- Every step of a Skill install shows all its options.
- At 40 columns each row of Sources takes one terminal row.
- Rendering the views logs no React key warning.
- The E2E suite passes.

### Evidence

None.
- V003 pass at b61c18536defbe7152a6d1a54395dc9841f68255; job tier passed at f425b98669e726e8d1db194ac6250552494bf103; E2E 17 passed on Linux
- merge risk: medium (V003)

## J005

- Status: completed
- Size: XS (one assertion of one test)
- Objective: The test of the invalid category file passes with any temporary path.
- Depends on: J004
- Brief: [brief-r1.md](jobs/J005/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance

- `tests/tui-catalog-categories.test.tsx` passes with a short and with a long temporary directory.
- The Windows job of CI passes on the initiative pull request.

### Evidence

None.
- V001 pass at 138806646b0cb9ac7efb9f9e67fd51cebee1696f; job tier passed at 129dd92
- merge risk: low (V001)

## Decisions

- 2026-12-26: Operator asked for a level above the repositories to categorize them, and said that the hard part is knowing the category. Coordinator, observed on the operator's 10 Sources: 4 have no GitHub topics and keywords mislead (`codebase-design` is architecture). Proposal shown: the user picks the category; Agent Depot never guesses it. One category per Source; Apps, Updates and Profile left out; no category level while none is assigned.
- 2026-12-26: Operator: "Prepáralo y atacalo". This starts every job of this initiative, with its pull request and its merge on green CI. It does not include publishing a release.
- 2026-12-26: Operator asked for proposals for the initial categories. Coordinator proposed six, in English as the rest of the interface: Workflows, UI design, Testing and quality, Security, Docs and diagrams, Tools and integrations. The operator then wrote "UX?"; the coordinator read it as a category and as a question about the screens, renamed the second to "UI/UX design" and showed the screens. The next entry replaces these names.
- 2026-12-26: Operator gave the initial categories, each with a description: development, DevOps and infrastructure, data and analytics, research, writing and content, UI/UX design (with diagrams), productivity and automation, business and marketing, security and compliance. Accepted, with English names, and the descriptions are shown when choosing. Coordinator added Workflows first, because the operator's first request named it and four of the 10 Sources belong there; the operator was told and can drop it.
- 2026-12-26: Operator, on the repositories meant for Workflows: "Bueno también estarían bien en productividad y automatizacion". Coordinator: Workflows is dropped before any code exists; the nine categories of the operator remain, and the description of Productivity and automation names working methods for agents. The operator was told and can create Workflows at any time.
- 2026-12-26: Operator: "Ok a testing etc..". Testing and quality becomes the tenth starter category, after Development, which no longer names tests and debugging. Applied by the coordinator after A001, because the worker was active.
- 2026-12-26: Operator: "Además clasifica las que tengo en mi instalación". After the release the coordinator classifies the operator's 10 Sources with the CLI. Assignment shown to the operator: Productivity and automation for mattpocock/skills, pstack-claude, cursor/plugins (pstack) and isSWF; UI/UX design for emilkowalski/skills, taste-skill, impeccable and archify; Testing and quality for playwright; Security and compliance for security-audit-skill.
- 2026-12-26: Question to the operator: publish 0.9.0 at the end when everything is green? Answer: "Y actualkzas mi instalaciin". Read as a yes, stated back to the operator without objection: publish 0.9.0 and update the operator's installation.
- 2026-12-26: Operator: "Si aunque antes de publicar retro y me dices que sale.. Y decidimos si atacarlo antes de sacar release o no." The retrospective is accepted. It runs when the three jobs are in `initiative/I0050`; the coordinator reports it and waits for the decision before the pull request and the release.
- 2026-12-26: Coordinator: the initiative has three jobs instead of the two announced, because storage, CLI and the Sources screen together do not fit one review pass.
- 2026-12-26: Coordinator: the picker shows the URL and, when a local copy exists, Skill names. The repository description that was offered first is not available, because Agent Depot does not download it; the operator was told. Rename and remove are CLI only.
- 2026-12-26: Coordinator: the built-in Source takes no category; with categories in use, the Catalog lists it under Uncategorized.
- 2026-12-26: Coordinator: every row of the Sources list takes one terminal row, also without categories. At 80 columns a row wrapped onto two lines that the list did not count, so rows lost their URL; the same happens in 0.8.2. A long URL loses its beginning.
- 2026-12-26: Coordinator: a Catalog filter also hides the Packages whose name does not match, with or without categories. They stayed listed, which kept categories without a match on screen.
- 2026-12-26: Coordinator: J002 and J003 are sizing misses, with two correction rounds each. The rounds of J002 came from one defect class, rows that the height does not count. The second round of J003 added one test. No resize follows.
- 2026-12-26: Question to the operator: the retrospective proposes U1 (the Catalog fits its height at 80x24) and U2 (React key warning) as one small job before 0.9.0, and U3 as an issue in isSWF. Do them before the release? CI run 52016189681 also failed on three E2E journeys that expect the earlier screens; that correction is needed in any case. Evidence: `.isswf/retrospectives/I0050.md`. Answer: "Ok y saca release minor". U1 and U2 are done before the release in J004, together with the E2E correction; U3 becomes an issue in isSWF; then 0.9.0 is published, a minor release.
- 2026-12-27: Coordinator: J004 corrected Sources, Installations, Agents and Updates besides the Catalog, and gave Updates a new layout, because each was the same uncounted result. The operator was told when the pull request opened.
- Operator 2026-12-26: retrospective accepted. Record: `.isswf/retrospectives/I0050.md`; U1 and U2 done in J004, U3 is https://github.com/iseoane/isSWF/issues/129.
