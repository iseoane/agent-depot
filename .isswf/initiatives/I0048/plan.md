# I0048: Agentes y MCP visibles en el Catálogo y en los Packages

Type: enhancement

Integration: initiative-branch

## J001

- Status: pending
- Size: M (one core inventory with its preview, plus one offline risk for existing copies)
- Objective: The preview and inspection of a Claude Package name the agents and MCP servers it brings, also when they sit in the plugin's default locations or inline in its manifest.
- Depends on: None
- Brief: [brief-r1.md](jobs/J001/brief-r1.md)
- Blocker: None.
- Next step: Wait for the operator's start instruction and the answer about hooks.

### Acceptance

- The preview of a Claude Package lists its agents and MCP servers by name, in the CLI and the TUI.
- A copy made by 0.8.0 still gives its Skills and Packages without network.
- No agent or MCP server of a Package becomes installable on its own.

## J002

- Status: pending
- Size: M (one screen with two new groups)
- Objective: The Catalog shows, under each Source, its Packages, Skills, agents and MCP servers, and says which ones come with a Package.
- Depends on: J001
- Brief: [brief-r1.md](jobs/J002/brief-r1.md)
- Blocker: None.
- Next step: Prepare the brief on the integrated J001.

### Acceptance

- A Source that offers only agents or only MCP servers appears in the Catalog, and the filter finds both by name.
- An agent or MCP server of a Package says which Package brings it, and pressing install on it says to install that Package.
- An agent offered both loose and by a Package appears once, as loose, and names the Package.
- A failure reading agents or MCP servers never hides the Skills or the Packages.

## J003

- Status: pending
- Size: M (two related install flows, one of which runs a Host command)
- Objective: Loose agents and MCP servers are installed from the Catalog with the same key, preview and confirmation as the rest.
- Depends on: J002
- Brief: [brief-r1.md](jobs/J003/brief-r1.md)
- Blocker: None.
- Next step: Prepare the brief on the integrated J002.

### Acceptance

- Installing a loose agent or MCP server from the Catalog refreshes its Source, shows the preview and changes nothing without confirmation.
- The result is the same as with `agent-depot agent install` and `agent-depot mcp install`, which keep working as today.
- The agents view keeps listing and removing installed agents.

## Proposals

- P1: Also show the hooks a Claude Package brings. They run on their own on the user's computer and today the preview does not mention them (observed in `impeccable` and `pstack-claude`, which have a hooks folder). Same reading and same preview as J001. Recommended: yes, inside J001.
- P2: The approval of a Package covers its manifests only (`src/package-model.ts:59`), so a change in a separate `.mcp.json` does not ask for approval again. Including it would make users approve some Packages once more.

## Decisions

- 2026-12-24: Operator answered "ok dale!" to the proposal shown with drawings: (1) a Package's preview lists its agents and MCP servers; (2) the Catalog groups Packages, Skills, agents and MCP servers by repository; (3) those of a Package are visible with a "comes with Package X" note and are installed only with it. Files in any other folder stay hidden. The offer was to prepare the initiative, so this is recorded as approval of the scope and not as a start.
- 2026-12-24: Coordinator, observed in the operator's cached copies: `isSWF` declares an MCP server inline in its plugin manifest, `pstack-claude` has 4 agents in its plugin, and `impeccable` offers the same 5 agent names loose and in its plugin (4 files identical, 1 different).
- 2026-12-24: Coordinator, from the Claude Code plugin reference: a plugin's agents are in `agents/`, recursively, and a manifest `agents` value replaces that folder; its MCP servers are in `.mcp.json`, and what the manifest declares is added to it, as a path, an inline object or a list of both.
- 2026-12-24: Question for the operator: start the whole initiative, and include P1 (hooks) in J001? Recommended: yes to both.
