# I0038: Agentes y servidores MCP como categorías gestionadas

Type: enhancement
Status: completed

Decisión del operador (2026-12-06): dar categoría propia a las definiciones de agentes y a los servidores MCP; las aplicaciones CLI no son categoría propia porque ya son Apps. Origen: `docs/research/host-resource-compatibility.md` (aplazados de V1).

## J001
- Status: completed
- Size: S (read-only research; verification is reading the report, no code checks)
- Objective: Research: formatos nativos de cada Host (Pi, Claude Code, Codex, OpenCode) para agentes y MCP, adaptadores explícitos y relación con los componentes `host-only` de los Packages; después, plan y ADR.
- Depends on: None
- Brief: [brief-r1.md](jobs/J001/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- Research report with evidence (files and lines) and a recommended plan for the following jobs.

### Evidence
- research-r1.md (A001, dispatch 79bc2a60, opus low, partial: questions 2 and 3 unverified) plus host-verification.md (coordinator, first-party docs 2026-12-18); operator accepted the six recommended product options on 2026-12-18.

## J002
- Status: completed
- Size: S (documentation only; verified by reading and the docs check rule)
- Objective: ADR for agent definitions and MCP servers as managed categories (two categories, Host-native formats with no conversion, explicit per-Host adapter, Host CLI preferred, user-global first, secrets only as environment-variable references); add the glossary terms to `CONTEXT.md` and update `docs/research/host-resource-compatibility.md` with the verified facts of J001 host-verification.md.
- Depends on: J001
- Brief: [brief-r1.md](jobs/J002/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- An ADR under `docs/adr/` records the decision, the alternatives and the consequences of the six operator decisions; `CONTEXT.md` defines Agent definition, MCP server, MCP adapter and Host config entry; the compatibility doc cites each verified fact with its URL and access date.

### Evidence
- V001 fail (F1 blocking: unsourced OpenCode no-CLI claim), A002 coordinator correction, V002 pass at 0da9c7dd2fd4cdee79210528f1479bf481eb1779; job tier at 860ab9160a050109051056e6c576c699eae64a9c (docs-only, no checks required); merged by hand into initiative/I0038 as 936fca2 because isswf-integrate crashes (iseoane/isSWF#79).

## J003
- Status: completed
- Size: M (new resource model and Source discovery across three Host formats; several modules and tests)
- Objective: Discover Agent definitions in Sources for Claude Code (Markdown), Codex (TOML) and OpenCode (Markdown) from the Host-native Source directories (`.claude/agents/**/*.md`, `.codex/agents/*.toml`, `.opencode/agents/**/*.md`) and model them as a managed category; Pi reports unsupported with a reason; a Package-carried agent stays `host-only`.
- Depends on: J002
- Brief: [brief-r1.md](jobs/J003/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- Tests cover discovery per Host format, rejection of a file that is not a recognized Host-native definition (for example a missing required field), no conversion between Hosts, and Pi reported as unsupported.

### Evidence

- V001 fail F1 fixed in A003; V002 delta pass with coordinator override (flaky unrelated TUI test, full suite rerun 0 failures at 7a7d4b48626640e5ef21346cc0b4e0dfd8de6b25); job tier stamp passed
- merge risk: medium (V002)

## J004
- Status: completed
- Size: M (new write flow with preview, confirmation and removal)
- Objective: Install and remove an Agent definition user-global (`~/.claude/agents`, `~/.codex/agents`, `~/.config/opencode/agents`) through a core flow with preview then confirm, using `path-safety.ts` and `atomic-file.ts`, exposed in the CLI and TUI.
- Depends on: J003
- Brief: [brief-r1.md](jobs/J004/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- Sandbox tests show install and removal stay in the Host directory; a same-name definition with different content is refused unless the user confirms overwrite; removal deletes only the managed file; the CLI needs `--yes` and the TUI shows the preview.

### Evidence
- V001 inconclusive (S1 CLI escaping, S2 managed-copy update) fixed in A003; V002 pass with S1 literal U+202E in comments and S2 other-Source replace fixed in A004; V003 pass at the J004 head; coordinator merged initiative/I0038 into the job before review (A002) and replayed the A001 TDD pairs; merged into initiative/I0038 as f8401e7; initiative PR #16 merged after manual CI run 50630531519 (check with e2e, windows, audit, pack, identities all green); close verification at 2d323f3523ff42372d76fa12e3a0563c6ffc7a6c: all seven checks passed.

## J005
- Status: completed
- Size: M (delegated Host CLI adapter plus a secret-handling boundary)
- Objective: MCP servers as a managed category, declared in a Source's root `.mcp.json` (Claude Code's own project format), with the Claude Code adapter delegating to `claude mcp add/remove --scope user`; state read from the Host with `unknown` as first-class; secrets only as environment-variable references, never stored or logged; Hosts without an add/remove CLI (OpenCode, Pi, Codex while `remove` is undocumented) are unsupported with a reason.
- Depends on: J002
- Brief: [brief-r1.md](jobs/J005/brief-r1.md)
- Blocker: None.
- Next step: None.

### Acceptance
- Tests show no secret value reaches state, preview or logs; a missing `claude` CLI fails with a reason; unsupported Hosts are reported with their reason.

### Evidence

- V001 fail S1 fixed in A003; V002 pass; V003 pass on the J003 merge 1727864; coordinator replayed all TDD pairs; full suite 1772 pass 0 fail after merge
- merge risk: medium (V003)

## Decisions
- Operator 2026-12-18: start I0038 ("ataca el I0038"), every role through Claude ("todo con claude"); the researcher runs on opus low.
- Coordinator question 2026-12-18, from research-r1.md (recommended option first): (1) first release scope: agent definitions first, MCP later; (2) scope: user-global only first; (3) a Host without an MCP CLI: unsupported rather than editing its config file; (4) MCP secrets: environment-variable references only, never stored; (5) Pi MCP via pi-mcp-adapter: unsupported until native; (6) converting agent definitions between Hosts: never. Answer (operator 2026-12-18, "ok a tus recomendaciones"): all six recommended options accepted. Also 2026-12-18: keep dispatch-selection.json as pushed in 0e8b9f4 ("dejalo asi").
- Coordinator question 2026-12-18 (J002 review blocked): the bound review evidence refuses `core.hooksPath` in .git/config. Options: (A, recommended) unset `core.hooksPath` only while a Claude review runs and restore it right after (`pnpm prepare` also restores it); (B) change isSWF so a refused binding falls back to the unbound handoff review; (C) run reviews on Pi. Answer (operator 2026-12-18): C, reviews run on Pi.
- Coordinator 2026-12-18: option C failed the same way on Pi; asking the operator for A or B. Answer (operator 2026-12-18): A, and open an isSWF issue (iseoane/isSWF#78).
- Coordinator question 2026-12-18 (J002 integration): isswf-integrate crashes on the identity allowlist schema. Options: (A, recommended) merge J002 into `initiative/I0038` by hand with a merge commit (what the command would do) and close the job in the plan, plus a second isSWF issue; (B) add isSWF's key names to `.github/allowed-identities.json` (touches the I0042 identity guard); (C) fix isSWF first. Answer (operator 2026-12-18): A, with a separate isSWF issue (iseoane/isSWF#79).
- Coordinator question 2026-12-18 (J003): where does a Source keep Agent definitions? (A, recommended) the Host-native directories, as a repository already commits them: `.claude/agents/**/*.md`, `.codex/agents/*.toml`, `.opencode/agents/**/*.md`; the path fixes the Host, and Package plugin `agents/` folders stay `host-only`. (B) a neutral layout `agents/<host>/...`. (C) both. Answer (operator 2026-12-20): A.
- Operator 2026-12-18: pause I0038 until isSWF fixes #78 and #79 ("paramos hasta que isswf no tenga eso arreglado").
- Operator 2026-12-20: resume I0038; isSWF fixed #78 (aee8040d) and #79 (90de2ce7) in iseoane/isSWF PR #80; leave closing those issues to isSWF.
- Operator 2026-12-20: run in parallel where possible ("tenemos capacidad"); J005 now depends on J002 instead of J004 ("dale"), so it runs alongside J003; conflicts in shared CLI files are resolved at integration.
- Coordinator 2026-12-20, following layout A: a Source declares MCP servers in its root `.mcp.json` (`mcpServers`), the Host-native project file of Claude Code; `${VAR}` references carry secrets.
- Operator 2026-12-20: retrospective accepted ("3 ok").
