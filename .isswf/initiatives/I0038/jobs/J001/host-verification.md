# I0038 J001 — Host facts verified by the coordinator

Observer: coordinador, 2026-12-18, through a web-fetch of first-party docs (research-r1.md left questions 2 and 3 unverified). Short quotes are from the pages; items marked *summary* came from a truncated page.

## Agent definitions
- Claude Code (https://code.claude.com/docs/en/sub-agents): Markdown with YAML frontmatter; "Only `name` and `description` are required"; user `~/.claude/agents/`, project `.claude/agents/`, scanned recursively; name from the `name` field ("The filename doesn't have to match"), no `:`; on a shared name "Claude Code uses the one from the higher-priority location" (project over user). Symlinks not mentioned.
- Codex (https://developers.openai.com/codex/subagents → learn.chatgpt.com, *summary*): one TOML file per agent; required `name`, `description`, `developer_instructions`; user `~/.codex/agents/`, project `.codex/agents/`; `name` is authoritative; user/project collision undocumented.
- OpenCode (https://opencode.ai/docs/agents): Markdown with frontmatter (or JSONC config); user `~/.config/opencode/agents/`, project `.opencode/agents/`; ID derived from the path (`team/reviewer.md → team/reviewer`) unless a `name` field overrides it; no required field; collisions undocumented.
- Pi (https://pi.dev/docs/latest/extensions): no native standalone agent definition file documented; extensions only.

## MCP servers (for the later MCP jobs)
- Claude Code (https://code.claude.com/docs/en/mcp): `claude mcp add|add-json|list|get|remove`, `--scope local|project|user` ("Each command writes to [local scope] unless you add `--scope project` or `--scope user`").
- Codex (https://developers.openai.com/codex/extend/mcp, *summary*): `codex mcp add|list|login`; no `remove` documented; config is TOML `[mcp_servers.<name>]`.
