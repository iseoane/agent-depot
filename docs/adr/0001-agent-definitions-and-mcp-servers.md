# ADR 0001: Agent definitions and MCP servers as managed categories

- Status: accepted by the operator on 2026-12-18 (initiative I0038, plan Decisions).
- Implementation status: planned in I0038 jobs J003 to J005. No code in this repository manages these categories yet.

## Context

V1 manages three categories: Skills, user-global Apps and host-native Packages. Agent definitions and MCP servers were deferred (`docs/research/host-resource-compatibility.md`). Today a Package that carries them reports them as `host-only` components and leaves them to the Host (`DEFERRED_COMPONENT_KINDS` in `src/package-model.ts`).

On 2026-12-06 the operator decided to give agent definitions and MCP servers their own categories. CLI applications are not a category of their own because they are already Apps.

Verified Host facts (first-party documentation, accessed 2026-12-18; the compatibility document cites each URL):

- **Agent definitions** are Host-native files in different formats: Markdown with YAML frontmatter for Claude Code and OpenCode, TOML for Codex. Pi documents no standalone agent definition file.
- **MCP configuration** is not shared. Claude Code documents `claude mcp add|add-json|list|get|remove` with `--scope local|project|user`. Codex documents `codex mcp add|list|login` and no `remove`; its configuration is TOML `[mcp_servers.<name>]`. OpenCode configures MCP in JSON/JSONC; whether it documents an add/remove CLI was not verified. Pi documents no native MCP configuration. J001 did not re-verify the OpenCode and Pi MCP cells; they come from the earlier compatibility survey.
- The Host config files are shared with the Host: it rewrites them while running, and some hold comments that a parse and rewrite would drop.

## Decision

The operator accepted six options on 2026-12-18.

1. **Two categories, agent definitions first.** **Agent definition** and **MCP server** become Managed resource categories. The first release delivers Agent definitions; MCP servers follow in a later job.
2. **User-global scope only at first.** Project scope is out of the first release, which matches the removal scope in `CONTEXT.md`.
3. **A Host without an add/remove CLI is unsupported.** For MCP servers Agent Depot delegates writes to the Host CLI. It never edits a Host config file itself, so a Host that lacks a documented add and remove command is reported as unsupported with the reason. By the verified facts this means Codex while `remove` is undocumented, and Pi (decision 5). OpenCode stays unsupported until an add and remove CLI is verified in its documentation. Only the Claude Code adapter is planned.
4. **MCP secrets are environment-variable references only.** Agent Depot stores, previews and logs variable names, never values.
5. **Pi MCP is unsupported until Pi has native support.** The third-party `pi-mcp-adapter` package does not change this.
6. **No conversion between Hosts.** An Agent definition has one target Host and is installed in that Host's native format. Agent Depot never translates a Claude definition into Codex TOML or the reverse.

Design consequences of these decisions, which later jobs implement:

- **Agent definition.** A Host-native file with one target Host, discovered in a Source, validated against that Host's required fields and written below the Host's user-global agents directory (`~/.claude/agents`, `~/.codex/agents`, `~/.config/opencode/agents`). Its lifecycle mirrors Skills (preview, confirmation, removal of only the managed file) but has no cross-Host links. Pi is reported unsupported with a reason.
- **MCP server and MCP adapter.** An MCP adapter is the explicit per-Host module that turns Agent Depot's MCP server declaration into the arguments of the Host CLI. Installed state is read from the Host, with `unknown` as a first-class status, as for Packages.
- **Package-carried components stay `host-only`.** An agent or MCP server inside a Package belongs to the Package and the Host; the new categories apply to what a Source offers on its own.
- **Boundaries.** Source files are untrusted input, parsed and validated at the boundary. Writes use `path-safety.ts` and `atomic-file.ts`. A same-name definition with different content is refused unless the user confirms an overwrite.

## Alternatives considered

- **Keep them `host-only`.** This needs no work, but a Source that offers a lone agent or MCP server stays invisible and the user manages it by hand, which is what the operator decided against.
- **Convert formats between Hosts.** One definition would serve every Host, but the Host formats differ in required fields and semantics (Codex requires `developer_instructions`; OpenCode derives an ID from the file path). A conversion would guess meaning, so it is rejected (decision 6).
- **Treat them as Apps.** An App recipe delegates a lifecycle to user-declared commands and owns what it creates. An Agent definition is a file Agent Depot can validate and track itself, and an MCP server is Host configuration that Agent Depot should show and manage directly, so an App recipe would hide both from the preview and from state tracking.
- **Edit Host config files when no CLI exists.** This would support more Hosts. It risks a lost update against the Host's own writes and drops comments in TOML and JSONC, so it is rejected (decision 3).

## Consequences

- The Package component inventory keeps `agents` and `mcp-servers` as `host-only`; `DEFERRED_COMPONENT_KINDS` and the manifest schema change in the code jobs, not here.
- A Source and the persisted state need new resource shapes and a manifest version bump (J003, J004).
- MCP coverage starts narrow: Claude Code only. Codex becomes eligible only when it documents a `remove` command, and OpenCode and Pi only when they provide a documented add and remove path.
- Agent definitions have no project scope and no Pi support in the first release.
- Windows behavior is not asserted: Host path rules and whether the Host CLI shims run without a shell are not validated.

## Security notes

- An MCP server starts a process, so its effect is `executable` and its preview carries a risk line like Package previews.
- MCP `env` and `headers` can hold tokens. Only variable names reach state, Profiles, previews and logs.
- A Source's MCP entry is untrusted: reject shell strings and require an argument array.
- Agent definition files are written under the Host agents directory only, with symlink and containment checks.
- The Host CLI is the only writer of Host MCP configuration, which avoids concurrent-write corruption of files Agent Depot does not own.

## Evidence

- `docs/research/host-resource-compatibility.md`: Host facts with URLs and access date 2026-12-18.
- I0038 J001 research report and host verification, and the plan Decisions (the operator's six answers).
