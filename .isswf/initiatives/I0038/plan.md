# I0038: Agentes y servidores MCP como categorías gestionadas

Type: enhancement
Status: in-progress

Decisión del operador (2026-12-06): dar categoría propia a las definiciones de agentes y a los servidores MCP; las aplicaciones CLI no son categoría propia porque ya son Apps. Origen: `docs/research/host-resource-compatibility.md` (aplazados de V1).

## J001
- Status: in-progress
- Size: S (read-only research; verification is reading the report, no code checks)
- Objective: Research: formatos nativos de cada Host (Pi, Claude Code, Codex, OpenCode) para agentes y MCP, adaptadores explícitos y relación con los componentes `host-only` de los Packages; después, plan y ADR.
- Depends on: None
- Brief: [brief-r1.md](jobs/J001/brief-r1.md)
- Blocker: None.
- Next step: Verify the Host formats (research-r1.md left questions 2 and 3 unverified), then write the ADR and plan J002+.

### Acceptance
- Research report with evidence (files and lines) and a recommended plan for the following jobs.

## Decisions
- Operator 2026-12-18: start I0038 ("ataca el I0038"), every role through Claude ("todo con claude"); the researcher runs on opus low.
- Coordinator question 2026-12-18, from research-r1.md (recommended option first): (1) first release scope: agent definitions first, MCP later; (2) scope: user-global only first; (3) a Host without an MCP CLI: unsupported rather than editing its config file; (4) MCP secrets: environment-variable references only, never stored; (5) Pi MCP via pi-mcp-adapter: unsupported until native; (6) converting agent definitions between Hosts: never. Answer (operator 2026-12-18, "ok a tus recomendaciones"): all six recommended options accepted. Also 2026-12-18: keep dispatch-selection.json as pushed in 0e8b9f4 ("dejalo asi").
