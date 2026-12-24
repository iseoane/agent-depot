# I0048: Agentes y MCP visibles en el Catálogo y en los Packages

Type: enhancement

Integration: initiative-branch

## J001

- Status: completed
- Size: M (one core inventory with its preview, plus one offline risk for existing copies)
- Objective: The preview and inspection of a Claude Package name the agents, MCP servers and hooks it brings, also when they sit in the plugin's default locations or inline in its manifest.
- Depends on: None
- Brief: [brief-r2.md](jobs/J001/brief-r2.md)
- Blocker: None.
- Next step: None.

### Acceptance

- The preview of a Claude Package lists its agents and MCP servers by name and its hooks by event, in the CLI and the TUI.
- A copy made by 0.8.0 still gives its Skills and Packages without network.
- No agent or MCP server of a Package becomes installable on its own.

### Evidence

- Merged into initiative/I0048; review V003 passed (merge risk medium), job-tier stamp on 221ef96514f0c6452c7fc699b5f042bd677da2ae, CI run 51561904928 green on the exact head with Windows
- merge risk: medium (V003)

## J002

- Status: completed
- Size: M (one screen with two new groups)
- Objective: The Catalog shows, under each Source, its Packages, Skills, agents and MCP servers, and says which ones come with a Package.
- Depends on: J001
- Brief: [brief-r2.md](jobs/J002/brief-r2.md)
- Blocker: None.
- Next step: None.

### Acceptance

- A Source that offers only agents or only MCP servers appears in the Catalog, and the filter finds both by name.
- An agent or MCP server of a Package says which Package brings it, and pressing install on it says to install that Package.
- An agent offered both loose and by a Package appears once, as loose, and names the Package.
- A failure reading agents or MCP servers never hides the Skills or the Packages.

### Evidence

- V002 pass on bb484b40152250110db939d594cc768ba1ff6c59 (V001-F1 fixed); job tier passed at e1b6da4da2c73172f4f791ca6ced7d1fbe535d44
- merge risk: low (V002)

## J003

- Status: completed
- Size: M (two related install flows, one of which runs a Host command)
- Objective: Loose agents and MCP servers are installed from the Catalog with the same key, preview and confirmation as the rest.
- Depends on: J002
- Brief: [brief-r1.md](jobs/J003/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance

- Installing a loose agent or MCP server from the Catalog refreshes its Source, shows the preview and changes nothing without confirmation.
- The result is the same as with `agent-depot agent install` and `agent-depot mcp install`, which keep working as today.
- The agents view keeps listing and removing installed agents.

### Evidence

- V002 pass on fa9218eb6d41032081dfa4e1a4ef74148ea1cc4a (V001-F1 fixed; F2 not material); job tier passed at 02cab4437093f9dcef29b3ed0a0d1925020733c6; CI run 51578203586 green on initiative/I0048 at 88725fe71e4dbc3feb1dd3075831806350c80978
- merge risk: low (V002)

## J004

- Status: completed
- Size: M (one approval check, with one well-bounded security risk)
- Objective: When the separate MCP or hook file of a Claude Package changes, Agent Depot asks for approval again before running its Host commands.
- Depends on: J001
- Brief: [brief-r1.md](jobs/J004/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance

- A change in a plugin's MCP or hook file invalidates its approval; a change in any other file does not.
- A Package without those files keeps its current approval.
- When those files cannot be read, the approval does not count as given, and the message says why.

### Evidence

- V002 pass on 3a7f764ce39a0f35527b284830b836fa1cc9428b (V001-F1 and F2 fixed; F3 and F4 not material); job tier passed at 89356737eb99f9dfd221134ffb3fce7f860fcb3f; Windows CI run 51576425798 green at 89356737eb99f9dfd221134ffb3fce7f860fcb3f
- merge risk: medium (V002)

## J005

- Status: completed
- Size: S (one rule applied to the Package lines of the CLI)
- Objective: No text that a repository controls reaches the terminal raw in the Package output of the CLI, above all in the preview that the user approves.
- Depends on: J004
- Brief: [brief-r1.md](jobs/J005/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance

- A Package or plugin name with control, bidirectional or line-break characters appears escaped in `package discover`, `inspect`, every lifecycle preview and result, their error messages and the Package lines of `update`.
- Ordinary names, and output that a Host prints on several lines, look as before.

### Evidence

- V002 pass on 62460e60c7b29c4da7b10071d64291753c3531ee (V001 F1 to F3 fixed; F6 and F7 known limits); job tier passed at aaa831720c6296f67028e0cb60f2980879ede55d
- Pull request https://github.com/iseoane/agent-depot/pull/23 merged as 5f7a805900f3a5b644bb696d3ea2ae2d7846531a; CI run 51592297625 green at its head a92ea5a405d4bd9590aebba628bc3a5067b71136, and run 51594824583 green on `main`
- merge risk: medium (V002)

## Decisions

- 2026-12-24: Operator answered "ok dale!" to the proposal shown with drawings: (1) a Package's preview lists its agents and MCP servers; (2) the Catalog groups Packages, Skills, agents and MCP servers by repository; (3) those of a Package are visible with a "comes with Package X" note and are installed only with it. Files in any other folder stay hidden. The offer was to prepare the initiative, so this is recorded as approval of the scope and not as a start.
- 2026-12-24: Coordinator, observed in the operator's cached copies: `isSWF` declares an MCP server inline in its plugin manifest, `pstack-claude` has 4 agents in its plugin, and `impeccable` offers the same 5 agent names loose and in its plugin (4 files identical, 1 different).
- 2026-12-24: Coordinator, from the Claude Code plugin reference: a plugin's agents are in `agents/`, recursively, and a manifest `agents` value replaces that folder; its MCP servers are in `.mcp.json`, and what the manifest declares is added to it, as a path, an inline object or a list of both.
- 2026-12-24: Question to the operator: start the whole initiative, include hooks in J001 (P1), and leave out the approval change (P2)? Answer: "1 si 2 ok incluyelos! y la mejora incluyela tambien!". This starts every job of the initiative, adds hooks to J001 and adds the approval change as J004. Accepted consequence, shown before the answer: some Packages must be approved once more. Publishing a version is not included.
- 2026-12-24: Operator: "cuando este todo ok, saca patch release" and "y haces retro". Order: the four jobs, the retrospective before the initiative PR (as in I0047), merge on green CI, close, then release 0.8.1. This accepts the retrospective and authorizes that publication; adopting each retrospective proposal is still the operator's decision.
- 2026-12-24: Coordinator, after J001 review V001 (three blocking findings, corrected in A002): a component folder declared with a trailing slash is now recognized for every kind, Skills included. The brief excluded changes to which Skills a Package owns; this one is accepted because the same line caused both faults and the old behavior was a fault.
- 2026-12-24: Coordinator, after J001 review V002: the same trailing slash correction lets a marketplace entry whose `source` ends in a slash find its plugin, which changes its `manifestDigest`, so such a Package must be approved again. Accepted: the earlier result was a fault and the change asks for approval, never skips it.
- 2026-12-24: Operator: "antes de arrancara el resto de jobs para y avisame". After J001 is integrated, stop and tell the operator; J002, J003 and J004 start only on a new instruction.
- 2026-12-24: Operator, through the director session: "director, activa isswf en agent-depot, y apruebo el resto de jobs de la inicitativa que tiene en curso." This lifts the pause above and starts J002, J003 and J004. The retrospective, the merge on green CI and release 0.8.1 stay as decided earlier the same day.
- 2026-12-24: Coordinator: agents and MCP servers of a Package the Host already has installed stay listed in the Catalog, as its Skills do. A name offered loose and by a Package is one row, as loose, for agents of Claude and for MCP servers.
- 2026-12-24: Coordinator: J004 also covers the MCP and hook files that a manifest or marketplace entry declares elsewhere, and plugins without `plugin.json`; without them a change there would stay approved. Its size goes from S to M. Its writer starts while J002 is in review, because no J002 writer is active.
- 2026-12-24: Coordinator, after J002 review V001 (F1): the Catalog's note on an agent or MCP server names three Packages at most and counts the rest, so that it cannot push the list out of a small terminal. The brief asked for all of them.
- 2026-12-24: Coordinator: the J003 writer starts on the integrated J002 while J004 is in review, because no J004 writer is active and both jobs change different source files.
- 2026-12-24: Coordinator, after J004 A001: a plugin manifest that the snapshot leaves out (a link, or a plugin in an excluded directory) is also covered by the approval. For a plugin in an excluded directory, a file that only that manifest declares outside the default locations stays uncovered: an extreme case, dismissed.
- 2026-12-24: Coordinator final measurement, on a temporary copy of the operator's cache with 11 Sources: Catalog discovery takes about 420 ms without and 465 ms with agents and MCP servers. Refreshing the 10 Git Sources with this version, four at a time, takes 3.5 s; the cache stays at 9.5 MB.
- 2026-12-24: Coordinator: J001 is a sizing miss under `project-setup.md`, with two correction rounds. The second one corrected suggestions only, so the size M stays.
- 2026-12-24: Question to the operator, from the retrospective ([I0048](../../retrospectives/I0048.md)): (T1) correct the unescaped Package names in the CLI preview in one more job before the pull request and release 0.8.1, or leave it for later? (T2) open an isSWF issue so that the record tools check finding resolutions alike? Evidence: T1 is reproduced and older than this initiative; T2 cost four extra commits in two initiatives. Answer, through the director session: "1. Si" and "2. si". T1 becomes J005, before the pull request and release 0.8.1; T2 authorizes one issue in `iseoane/isSWF`.
- Operator 2026-12-24: retrospective accepted. Record .isswf/retrospectives/I0048.md; T1 done as J005, T2 published as https://github.com/iseoane/isSWF/issues/113, T3 not asked.
