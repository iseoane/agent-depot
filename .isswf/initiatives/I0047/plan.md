# I0047: Copias ligeras de Sources y refresco en paralelo

Type: enhancement

Integration: initiative-branch

## J001

- Status: completed
- Size: M (two refresh flows plus one concurrency and credential-prompt risk)
- Objective: Refreshing several Git Sources from the TUI (Sources view and Updates check) runs a bounded number of refreshes at once instead of one by one, without two repositories ever asking for credentials at the same time.
- Depends on: None
- Brief: [brief-r1.md](jobs/J001/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance

- With a fake access whose refresh is held open, refreshing five Sources reaches 4 concurrent refreshes and never more, in both the Sources view and the Updates check; result lines keep the listed order and one failure never stops the others.
- The concurrent pass cannot prompt in the terminal; each Source that fails in it is retried once, one at a time, in the normal foreground mode, and only the final outcome is reported.
- Selections that share one cached repository are never refreshed at the same time.

### Evidence

- Merged into initiative/I0047; review V001 passed; job tier passed at 21d28db00726717a2e198463bd7cfebb5d04e4e1 (1834 passed, 0 failed, 8 skipped)
- merge risk: low (V001)

## J002

- Status: completed
- Size: M (one module, several read paths, one network and concurrency risk)
- Objective: Every read of a cached Git Source works when the cache holds the file listing but not all file contents: missing contents are downloaded in one explicit batch, and reads never trigger Git's implicit one-by-one download.
- Depends on: None
- Brief: [brief-r1.md](jobs/J002/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance

- On a cache without file contents, reading a Skill tree, a single file and the Source snapshot returns the same bytes as on a full mirror, each with at most one successful content download.
- On a full mirror no read starts a download, and the size limits still refuse oversized files by name.
- Detecting repeated identical Skills in discovery needs no file contents beyond the manifests.

### Evidence

- Merged into initiative/I0047; reviews V001 and V002 passed; job tier passed at 47b5ae738229582b53bcb62a0874ec484de26fe1 (1835 passed, 0 failed, 8 skipped)
- merge risk: low (V002)

## J003

- Status: completed
- Size: M (one refresh flow, with migration of existing caches as its special risk)
- Objective: A Source refresh stores only the latest commit's file listing and the manifests discovery reads, replaces an old full mirror with that light copy, and downloads a pinned version only when something selects it.
- Depends on: J001, J002
- Brief: [brief-r1.md](jobs/J003/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance

- After a refresh, discover, agent discover, mcp discover and package discover give the same results as before and need no network.
- Installing a Skill from the default branch, a tag, a branch, a full commit SHA and a pull-request ref works; a refresh of one ref never makes another ref count as refreshed.
- An existing full mirror is replaced only after the light copy is complete; a failed refresh leaves the old copy usable.
- A server without partial or shallow support still works with a larger copy.

### Evidence

- Merged into initiative/I0047; reviews V001 and V002 passed; job tier passed at 484f08f2e1f587614074e517fd05968b07af89f4 (1857 passed, 0 failed, 8 skipped)
- merge risk: medium (V002)

## J004

- Status: completed
- Size: M (two update flows)
- Objective: Update checks work on light copies: installed Skills' current contents are downloaded in one batch per Source, and a Pi Package still learns whether its commit is older than the Source's.
- Depends on: J003
- Brief: [brief-r1.md](jobs/J004/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance

- Update checks report the same statuses on a light copy as on a full mirror for Skills and for versioned and unversioned Packages.
- Commit history is downloaded only by an update check, and only for an installed Package whose commit differs from the Source's and whose versions do not already prove an update; without file contents.

### Evidence

- Merged into initiative/I0047; reviews V001 and V002 passed; job tier passed at 1b268b7ad48224e4c89d93f0fc179c3489621b4a (1873 passed, 0 failed, 8 skipped)
- merge risk: medium (V002)

## J005

- Status: completed
- Size: M (two related flows with a deletion risk)
- Objective: Removing a Source also deletes its cached copy unless something installed still uses it, and agent-depot source prune previews and, with --yes, deletes cached copies that nothing uses.
- Depends on: J003
- Brief: [brief-r1.md](jobs/J005/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance

- Without --yes nothing is deleted; the preview lists each copy, its URL and its size, and says that projects that use it must refresh it again.
- A copy used by a registered Source, a user-global Skill, a Package selection or a managed Agent definition is kept; unreadable state refuses the operation.
- Only real directories with a valid cache name inside the cache are deleted, each rechecked under its lock just before removal.

### Evidence

- review V003 passed after V001 and V002 were corrected; job tier passed at f56795fe258beeeebb0511ed5996105784a17093 (1897 passed, 0 failed, 8 skipped)
- merge risk: medium (V003)

## J006

- Status: completed
- Size: XS (one line at the entry point plus a test)
- Objective: The CLI enables Node's compile cache at startup so the TUI's modules load faster.
- Depends on: None
- Brief: [brief-r1.md](jobs/J006/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance

- NODE_DISABLE_COMPILE_CACHE is respected, a failure to enable the cache never stops the CLI, and importing runCli in tests does not enable it.

### Evidence

- Merged into initiative/I0047; review V001 passed; job tier passed at 4096cdfdec0363e97797f131e3fa503169114c73 (1836 passed, 0 failed, 8 skipped)
- merge risk: low (V001)

## J007

- Status: completed
- Size: S (one name format and one test server, both for Windows)
- Objective: The light copies work on Windows: Git no longer refuses their ref names as too long, and the tests that serve a repository over dumb HTTP run there.
- Depends on: J005
- Brief: [brief-r1.md](jobs/J007/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance

- No ref a light copy or its history creates for a selection has a longer path than the pack files that a copy already holds.
- The Windows CI job passes on the initiative branch.

### Evidence

- Merged into initiative/I0047; review V001 passed; job tier passed at 3210856f7c7277bec237bc085ae79b9e548efa0c (1898 passed, 0 failed, 8 skipped)
- CI run 51462865418 of the initiative branch at 3bd3cfae27ba6581106cee595bdad03f88474ec9 passed every job, Windows included

## J008

- Status: completed
- Size: M (two small related flows of Git Sources: the failure with an old Git and the manifest install)
- Objective: A Git too old for the light copies is named with the version Agent Depot needs, and a manifest install refreshes each Source once instead of once per Skill.
- Depends on: J007
- Brief: [brief-r1.md](jobs/J008/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance

- When Git refuses an option Agent Depot uses and its version is older than 2.29, the error names the installed version and the one needed; other failures keep their message and start no extra process.
- Both READMEs state that Git 2.29 or later is required for Git Sources.
- `install --manifest --yes` refreshes each Source and ref once, however many Skills use it; two refs of one Source are still refreshed separately, and a failed refresh still stops the install.

### Evidence

- Merged into initiative/I0047; review V001 passed without findings; job tier passed at 70dfe52285e23b839cfa22e64d6c9f9e8f2ee401 (1900 passed, 0 failed, 8 skipped)
- merge risk: low (V001)
- Initiative pull request #21 merged as 130906613b9974bbc461fabc8bc48fb62f85ea75 with green CI at 01870eedb668991b022310172761c98138340469; local initiative tier passed at that commit, script tests and skills included
- Full CI run on main: https://github.com/iseoane/agent-depot/actions/runs/51538108110, every job passed, Windows, end-to-end, package and audits included

## Proposals

- `install --manifest` refreshes the same Source once per selection (`src/cli.ts`, `resolveManifestSelections`); refreshing each Source once would save most of that time. Accepted 2026-12-24 by the operator; I0047 J008: "ok a lo del manifest", "Y hazlas ya".

## Decisions

- 2026-12-23: Operator start: "vamos con las mejoras de rendimiento y espacio, todas no solo el refresco en paralelo", then "Si saca iniciativa nueva" to the plan described below. Showing agents and MCP servers better in the TUI is excluded ("Lo de la visibilidad ya lo hablaremos").
- 2026-12-23: Operator: Sources and Catalog need only information about what a repository offers; files are downloaded at install time. This replaces the earlier proposal of trimming the full mirrors. Accepted consequences, shown before the answer: a preview may need network, update checks download the installed Skills' current files, servers without partial downloads use a larger copy.
- 2026-12-23: Operator asked that uninstalling also cleans the cache. Agreed rule: removing a Source deletes its copy unless something installed uses it; removing one Skill keeps it while the Source is registered.
- 2026-12-23: Coordinator: a refresh replaces an old full mirror with the light copy, so `source prune` only deletes unused copies. The cache can always be downloaded again.
- 2026-12-23: Coordinator measurements on the operator's 10 Git Sources: cache 4.5 GB (12 mirrors, 2 of them not registered); latest version complete 224 MB; listing plus 408 manifests 3 MB. A refresh with nothing new takes 0.7-1 s per Source with either copy. `discover` over all Sources takes 0.46 s warm and 1.36 s on the first run. The compile cache saves about 36 ms of 472 ms when loading the TUI.
- 2026-12-23: Operator asked "Antes de pr hacemos la retro?". Agreed: the retrospective runs once J004 and J005 are integrated and before the initiative pull request opens; findings of that CI run are added to it.
- 2026-12-23: Coordinator measurements of J003 at 215ed8c92555d42488325f0631fe049a5cbca1ca, on a temporary cache with the operator's 10 Git Sources: 2.7 MB in total; first refresh, four at a time, 7.4 s; second refresh 4.1 s; `discover` over all Sources lists the same 266 lines as the old mirrors, in 0.52 s (old mirrors 0.47 s, 1.34 s on the first run).
- 2026-12-23: Coordinator: J004's acceptance named only unversioned Packages, but a Pi Package whose new commit keeps its version needs the history too (`assessUpdate`); objective and acceptance corrected before the brief.
- 2026-12-23: Operator: "Después de integrar todo y las comprobaciónes saca release minor". This grants the 0.8.0 release (the next minor after 0.7.0) once the initiative pull request is merged and its checks are green, following `docs/releasing.md`. The retrospective still runs before that pull request.
- 2026-12-24: Coordinator: a manual CI run of `initiative/I0047` at 01c9dde69db9b03aa918935f3cdc67ceced9b075 (run 51460108113), before opening the pull request, passed every job except Windows, where 21 tests failed. Two causes: ref names that make a path longer than Windows accepts (product, J003) and a test server that builds file paths from `\`-normalized URLs (tests, J003 and J004). J007 corrects both under the initiative start.
- Operator 2026-12-24: retrospective accepted. Record .isswf/retrospectives/I0047.md; asked which proposals to apply and what to do with the `install --manifest` item. Answer: "La 3 deberían estar resueltas, admito todas las demás, y ok a lo del manifest", then "Y hazlas ya". S1, S2, the manifest item and the coordinator's proposal S4 (Windows CI before integrating jobs that touch paths or files) are done now, before the pull request; S3 is discarded because isSWF#85 and #88 are closed as completed since 2026-12-20.
- 2026-12-24: Coordinator: the minimum is Git 2.29. Git's documentation at tag v2.28.0 has no `fetch --stdin` and no `--no-write-fetch-head`, and at v2.29.0 has both; every light copy refresh uses them. Newer versions that ignore `GIT_NO_LAZY_FETCH` (before 2.45, except security backports) stay supported: J003 and J004 already handle them.
- 2026-12-24: Coordinator final measurement of the finished initiative, on a temporary cache with the operator's 10 Git Sources: 2.7 MB in total; first refresh, four at a time, 5.0 s; second refresh 2.8 s; `discover` over all Sources lists the same 266 lines as the old mirrors in 0.42 s (old mirrors 0.45 s).
