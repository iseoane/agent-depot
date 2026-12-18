# Research report — I0038 J001

**Acknowledgement.** I worked in `/home/iseoane/Work/agent-depot` as the read-only `isswf-researcher` (role file `/home/iseoane/Work/isSWF/.agents/roles/researcher.md`). The task was I0038 J001, brief `.isswf/initiatives/I0038/jobs/J001/brief-r1.md`. Document checkpoint `731898decdd88ca0824c225b1c53b705cb19ac26`; code base `172699abb115038c66b31611b887ee090f3ad28b`. I return findings only and wrote no files.

**Outcome: `partial`.**
- **Questions 2 and 3 are blocked.** I could not re-check the Host facts against first-party docs. This launch said Read, Grep and Glob were available, but only Read worked: Grep and Glob returned "No such tool available", and no web tool was available. The Host facts below come from `docs/research/host-resource-compatibility.md` (from now on, "the compat doc") and its URLs. I did not open those URLs, so there is no access date. **Not re-verified.**
- **Questions 1, 4 and 5 are only partly covered.** Without search I could read only files whose paths I already knew. Sources were read in the primary checkout, which is at the base plus a modified `.isswf/dispatch-selection.json`; no `src/` changes are visible.

## 1. Current model (observed facts)
- **Package component model.** Component kinds include `"agents"` and `"mcp-servers"` (`src/package-model.ts:23-26`). Ownership is either `"skill-category"` or `"host-only"` (`:29`). Effect is `executable`, `instruction` or `data` (`:32`). A component carries `kind`, `ownership`, `effect`, `paths` and optional `skillNames` (`:34-40`).
- **Deferred categories have one source of truth.** `DEFERRED_COMPONENT_KINDS = ["agents","mcp-servers"]` (`src/package-model.ts:43`) is the place a new category would flip, together with the glossary entries at `CONTEXT.md:24`, `:27` and `:49`.
- **Package Hosts.** `PACKAGE_HOSTS` covers only pi and claude (`src/package-model.ts:4`).
- **Package selections and state.** The selection identity is `selectionKey`, computed from Source plus coordinates (`src/package-model.ts:249-254`). Persisted state is `PersistedPackageState` version 1 (`:82-85`). Host install evidence is `installed`, `absent` or `unknown` (`:68-71`).
- **Package ownership of Skills.** `activeBundles` decides which bundles are active: those selected, or proven installed by the Host (`src/package-owned-skills.ts:60-83`). Ownership matching works by Skill path or bare Skill name (`:91-98`). Loading combines Sources, selection state and the Host view, warning without failing (`:107-141`). Conflicts with portable Skills are found at `:174-183`. Today only `skill-category` components reserve anything; `host-only` components (agents, MCP) reserve nothing.
- **Project manifest.** It contains only `skills` (`src/project-manifest.ts:138-141`). Unknown fields are rejected (`assertKeys`, `:171-177`). **Inference:** adding a new top-level key such as `agents` or `mcpServers` makes older Agent Depot builds reject the manifest, so it needs a version decision.
- **Shared pieces a new category can reuse:**
  - `PROJECT_HOSTS` and `HOST_PROJECT_DIRECTORIES` (`src/project-manifest.ts:19-28`).
  - `ProjectSource` and `VersionPolicy` (`:30-60`).
  - `normalizeRelativePath` (`:189-199`).
- **Safety primitives:**
  - `writeFileAtomically` writes a temp file, fsyncs it, renames it, then fsyncs the directory (`src/atomic-file.ts:59-89`). It has no lock and no compare-before-replace. The Windows fallback that overwrites in place is allowed only for locked state writers (`:8-9`, `:76-82`).
  - `assertContainedBelow` and `assertNoSymlinkPath` are at `src/path-safety.ts:17-57`.
- **Architecture rules** (`AGENTS.md:36-40`):
  - One core module per write flow.
  - Every change is previewed, then confirmed.
  - Every new `src/` module must be registered in a `.fallowrc.json` zone.
  - `package-*` modules must not reach the Skill install engine.
- **Not read** (no search tool): `skill-discovery.ts`, `package-bundles.ts`, `package-host-state.ts`, `package-flow.ts`, `skill-install.ts`, `sources.ts`. The worker must open these. The likeliest touch points are `discoverBundlesInSnapshot` / component inventory in `package-bundles.ts` and `readHostInstallView` in `package-host-state.ts`.

## 2. Agent definitions per Host — from the compat doc, not re-verified
Compat doc `:10`, `:18`:
- **Claude Code:** Markdown with YAML frontmatter in `.claude/agents/` and `~/.claude/agents/` (https://code.claude.com/docs/en/sub-agents).
- **Codex:** TOML in `.codex/agents/` and `~/.codex/agents/` (https://developers.openai.com/codex/subagents).
- **OpenCode:** Markdown in `.opencode/agents/` and `~/.config/opencode/agents/`, or entries inside its config (https://opencode.ai/docs/agents).
- **Pi:** no native agent-definition file is documented (https://pi.dev/docs/latest/extensions).

**Unknown:** the exact frontmatter and TOML fields, how name collisions are handled, and whether Pi has added native support. All need a re-fetch.

## 3. MCP servers per Host — from the compat doc, not re-verified
Compat doc `:12`, `:20`:
- **Claude Code:** project file `.mcp.json`; user entries live inside `~/.claude.json` (https://code.claude.com/docs/en/mcp).
- **Codex:** `[mcp_servers.<name>]` tables in `~/.codex/config.toml` or a trusted project's `.codex/config.toml` (https://developers.openai.com/codex/extend/mcp).
- **OpenCode:** a `mcp` key in its JSON/JSONC config (https://opencode.ai/docs/mcp-servers).
- **Pi:** only through the third-party `pi-mcp-adapter` package.

**Unknown (needs a re-fetch):** whether `claude mcp add/remove` and `codex mcp add/remove` exist and their exact flags and scopes. Both are plausible but unconfirmed.

## 4. Source carriage (inference)
- Use one file per resource, mirroring Skills: `agents/<host>/<name>.(md|toml)` and `mcp/<name>.json`.
- **Agent definitions:** discover only recognized Host-native formats and never convert between Hosts (compat doc `:18`).
- **MCP servers:** use one neutral entry (`command`/`args`/`env` names or `url`) plus explicit per-Host adapters, because the protocol is shared but each Host's config format differs (compat doc `:20`).
- **Packages:** a Package that carries these components keeps them `host-only`. Mirror `activeBundles`: an active Package reserves its agent and MCP names against a loose install, the same way it reserves Skills.

## 5. Risks (security mode: read-only assessment)
- **Shared Host config files.** Agent Depot does not own `~/.claude.json`, `config.toml` or OpenCode JSONC, and the Host rewrites them while running. `writeFileAtomically` makes each write atomic, but it cannot stop a lost update between Agent Depot's read and its rename. Re-parsing and rewriting also drops comments in TOML and JSONC.
  - **Controls:** prefer the Host CLI. Otherwise make a minimal edit at the key level, re-read and compare a digest just before the rename, and refuse if the file changed. Preview a diff.
- **Secrets.** MCP `env` and `headers` may hold tokens.
  - Never store their values in a Source, the manifest, a Profile or Agent Depot state; store variable names or references only.
  - Redact them in previews and logs.
  - Treat an MCP server as `executable` (it starts a process), shown with a risk line like Package previews.
- **Path containment.** Agent-definition files are written below the Host agents directory, so use `assertContainedBelow` / `assertNoSymlinkPath`.
- **Windows.** The `%USERPROFILE%` path rules (compat doc `:22`) and whether Host CLI shims run when spawned without a shell are unvalidated, so assert no Windows behavior yet.
- **Trust.** A Source's MCP entry is untrusted input. Validate it at the boundary: reject shell strings and require an argv array.

## 6. Recommendation
**Category model.** Add two categories, **Agent definition** and **MCP server**, as Managed resources.
- **Agent definition:** a host-native file with one target Host. It is installed as a file. Its lifecycle mirrors Skills, but with no cross-Host links.
- **MCP server:** a neutral server declaration that is translated through an explicit per-Host adapter into the Host's config.
- **Glossary changes for `CONTEXT.md`:** add "Agent definition", "MCP server", "MCP adapter" and "Host config entry". Revise `:24`, `:27` and `:49` (`host-only` stays for Package-carried components).

**Per-Host adapter strategy.**
| Host | Agent definitions | MCP servers |
|---|---|---|
| Claude Code | write the file | `claude mcp` CLI (verify first) |
| Codex | write the file | `codex mcp` CLI if verified; otherwise no adapter at first |
| OpenCode | write the file | none at first (writing JSONC is risky) |
| Pi | unsupported, with a reason shown | unsupported unless the adapter is installed |

**Jobs** (each a separate write flow, previewed then confirmed):
1. **J002 (S) — re-verify Host docs** for agents and MCP: fields, scopes, CLIs, with access dates; update the compat doc. *Acceptance:* every cell cites a URL plus access date.
2. **J003 (S) — ADR and glossary.** *Acceptance:* the ADR is accepted by the operator and `CONTEXT.md` terms are updated.
3. **J004 (M) — agent-definition discovery and model.** Source discovery and a manifest schema with a version bump. *Acceptance:* tests cover discovery, rejection of unrecognized formats, and reservation by an active Package.
4. **J005 (M) — agent-definition install/remove** (user-global, plus project if decided) using `path-safety`/`atomic-file`. A conflict on the same name with different content is refused. *Acceptance:* sandbox tests and an E2E journey.
5. **J006 (M) — MCP model and Claude CLI adapter.** Delegate to the CLI and read state from Host files, with `unknown` as a first-class state. Secrets are excluded and redacted. *Acceptance:* tests show no secret reaches state or logs and that a missing CLI fails with a reason.
6. **J007 (S/M) — Codex MCP adapter** (CLI, or a guarded TOML edit). *Acceptance:* a concurrent-modification refusal test.

**ADR outline.** Context (I0038 decision, compat doc) → decision (two categories, native formats with no conversion, adapter per Host, CLI preferred) → alternatives (keep them `host-only`, convert formats, treat them as Apps) → consequences (manifest version bump, Pi unsupported, shared-file risk) → security (secrets, executable effect) → evidence links.

## Product questions (recommended option first)
1. **Scope for the first release?** Recommend agent definitions first and MCP second.
2. **Project scope or user-global only?** Recommend user-global first, matching the removal scope at `CONTEXT.md:101`.
3. **Edit shared config files when a Host has no CLI?** Recommend no; mark the Host unsupported.
4. **How do MCP secrets enter?** Recommend environment-variable references only; Agent Depot never stores a value.
5. **Pi MCP through `pi-mcp-adapter`?** Recommend unsupported until Pi has native support.
6. **Convert agent definitions between Hosts?** Recommend never.

## Reading map (base `172699a`; reopen before editing)
1. `CONTEXT.md:23-52` — glossary terms to revise.
2. `src/package-model.ts:23-43` — the component and deferred-kind contract.
3. `src/package-owned-skills.ts:60-98` — ownership logic to mirror.
4. `src/project-manifest.ts:138-199` — manifest shape and strict validation.
5. `src/atomic-file.ts:59-89` and `src/path-safety.ts:40-57` — write primitives.
6. Not read; open these: `package-bundles.ts`, `package-host-state.ts`, `skill-discovery.ts`, `skill-install.ts`, `.fallowrc.json`, `tests/package-boundaries.test.ts`.

**Changed paths:** none; no files written. **Checks:** none run (none executable, and Bash was denied). **Next action:** the coordinator saves this report and dispatches J002 with web access so the Host facts can be verified.

**Resources consumed:**
- Read in full: `researcher.md`, `claude-code-child.md`, `references/research.md`, `design-principles.md`, `isswf-security/SKILL.md`, the brief, `AGENTS.md`, `CONTEXT.md`, the compat doc.
- Not consumed: `planning.md`. No checkpoint-pinned inputs were assigned, so it was not needed.
- Model: declared opus/low (actually Opus 5.5).

**Memory and index:** Engram unavailable (not exposed to this child). Codegraph unavailable (no MCP tool, and Bash denied). Nothing saved.