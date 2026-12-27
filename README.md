# Agent Depot

[**English**](README.md) · [Español](README.es.md)

Agent Depot is a cross-platform CLI and interactive TUI that installs and tracks the
reusable resources coding agents use. It finds Skills in Git repositories (Sources),
installs them for one or more Hosts (Pi, Claude Code, Codex and OpenCode) and updates
them safely. It also manages user-global Apps through recipes you write, and
host-native Packages through each Host's own CLI, Agent definitions (subagents) and
MCP servers. [Concepts](#concepts) defines these terms.

What it does:

- **Sources and Catalog**: register Git repositories (plus the built-in
  `builtin:agent-depot` Source) and discover the Skills they contain.
- **Install Skills** user-global or per project, for several Hosts at once, pinned
  to a version or following the latest. A project manifest lets a fresh checkout
  reinstall the same Skills.
- **Updates**: check for updates and apply them in a batch. Every change is previewed
  first and needs explicit confirmation.
- **Existing installations**: report unmanaged Skills already on disk, adopt the
  ones that exactly match a Source, or remove them by explicit path.
- **Apps**: manage user-global applications through user-written App recipes.
  Approving a recipe authorizes its commands but does not install the App;
  installation has its own preview and confirmation.
- **Packages**: install, update and uninstall host-native bundles (Pi packages and
  Claude Code plugins). Agent Depot delegates the lifecycle to each Host's own CLI
  and reads the Host's installation and version evidence. A bundle reserves its
  Skills only while you have selected it or a Host proves it installed, so the
  Skills of an unselected bundle stay installable on their own.
- **Agent definitions**: copy a Source's subagent files into the user-global agents
  directory of their own Host (Claude Code, Codex or OpenCode), and remove them again
  only while they are unchanged.
- **MCP servers**: add the servers a Source declares in its root `.mcp.json` to Claude
  Code at user scope through `claude mcp`, with secrets only as `${NAME}` references.
- **Profiles**: export your user-global Sources, Skill selections, App recipes and
  Package selections to a portable file, and import them on another machine. Import
  only adds; it never replaces.

Requires Node.js >= 24 (Active LTS), and Git 2.29 or later for Git Sources. The
[interactive TUI](#interactive-tui) needs an interactive terminal.

## Safety guarantee

Agent Depot previews every filesystem change it manages and asks for explicit
confirmation (`--yes` on the command line). It rejects unsafe paths and links in its
managed filesystem operations.

The guarantee has one limit: delegated commands. User-provided Skill methods,
approved App recipes, approved Package Host commands and the `claude mcp` commands
for MCP servers run as child processes.
Agent Depot cannot fully preview or roll back what they change outside its managed
changes.

## Install and update Agent Depot

Agent Depot is published as the scoped package `@iseoane/agent-depot` and provides the
`agent-depot` command.

```sh
# Run without installing
npx @iseoane/agent-depot --version
npx @iseoane/agent-depot tui
pnpm dlx @iseoane/agent-depot tui

# Or install globally
npm install --global @iseoane/agent-depot
pnpm add --global @iseoane/agent-depot
agent-depot --version
```

The examples in this document use the `agent-depot` command. Without a global install,
`npx @iseoane/agent-depot <args>` works the same way.

### Update with npx or pnpm dlx

`npx` may reuse a cached copy of an older version. Add `@latest` to force the newest
release:

```sh
npx @iseoane/agent-depot@latest tui
pnpm dlx @iseoane/agent-depot@latest tui
```

### Update an npm global installation

```sh
agent-depot self update
agent-depot self update --yes
```

1. The first command checks the public npm registry and previews a newer version. It
   does not update.
2. The second command repeats the check, previews its exact target and applies the
   update.

Agent Depot supports this flow only when its loaded package directory matches the
global directory that npm reports. For any other installation (pnpm, npx,
project-local, linked or unknown) it prints manual guidance instead. When mise
installed it (`mise use --global npm:@iseoane/agent-depot`), it says so and prints the
mise command that updates it. mise skips releases published more recently than
its `minimum_release_age` setting, so that command can keep an older version; to always
take the newest release, set `minimum_release_age = "0s"` on the tool's entry, for
example `"npm:@iseoane/agent-depot" = { version = "latest", minimum_release_age = "0s" }`
under `[tools]` in mise's global config. The update uses
npm without a shell, disables package lifecycle scripts, and never requests elevated
privileges or changes npm configuration. If npm fails during installation, the global
package may be left partially updated; Agent Depot cannot roll back npm's changes.

A running Agent Depot never downgrades built-in Skills. When a newer Agent Depot
installed a built-in Skill, the older one reports it as not updatable; update Agent
Depot first.

## Quick start

This walk-through installs one built-in Skill for Pi, then opens the TUI. It uses the
built-in Source.

1. List the registered Sources. The built-in Source is `builtin:agent-depot`:

   ```sh
   agent-depot source list
   ```

2. Discover its Skills. Discovery only lists candidates; it installs nothing:

   ```sh
   agent-depot discover builtin:agent-depot
   ```

3. Preview the installation. Without `--yes` the command prints the preview and
   changes nothing:

   ```sh
   agent-depot install --scope user-global --source builtin:agent-depot \
     --skill agent-depot-apprecipe --host pi --version latest --portable-v1
   ```

4. Repeat the command with `--yes` to confirm and install.
5. Open the TUI to browse, install, update and remove with the same previews:

   ```sh
   agent-depot tui
   ```

To use your own Skills, register a Git Source first: see [Sources](#sources).

### Command-line basics

`agent-depot --help` (also `-h` or `help`) prints the usage and exits 0. Running
`agent-depot` without arguments, or with an unknown command, is a usage error and
exits 1.

While a command runs a long step, progress goes to stderr and stdout never changes:

- On a terminal, a spinner shows the step and, under it, the last three lines that the
  step's child processes (npm, pi, git, App commands) print. Both are erased when the
  step ends, and a failure still prints its captured output.
- Steps that may prompt (for example `git` asking for credentials) stay on one static
  line.
- Add `--verbose` anywhere on the command line to stream the full child output to
  stderr line by line, with plain step lines and no spinner.
- Without a terminal, or with `AGENT_DEPOT_NO_ANIMATION=1`, only the plain step line is
  printed.

### Command summary

Each command is explained in the section named in its comment.

```sh
# Skills: Sources
agent-depot source list
agent-depot source add https://github.com/example/skills.git
agent-depot source refresh git:<source-id>
agent-depot source refresh git:<source-id> --yes
agent-depot source remove git:<source-id> --yes
agent-depot source remove git:<source-id> --skill <id|path> --yes
agent-depot source prune --yes
agent-depot source migrate git:<old-source-id> git:<new-source-id> --skill <path> --yes
agent-depot source category list
agent-depot source category set <category> <source-id>...
agent-depot source category clear <source-id>...
agent-depot source category rename <category> <new-name>
agent-depot source category remove <category> --yes
agent-depot discover builtin:agent-depot git:<source-id>

# Skills: install
agent-depot install --scope project --source builtin:agent-depot --skill agent-depot-apprecipe --host pi --version latest --portable-v1 --yes
agent-depot install --scope user-global --source builtin:agent-depot --skill agent-depot-apprecipe --host pi --version latest --portable-v1 --yes
# Only for an explicitly reviewed, untracked real-directory conflict:
agent-depot install --scope project --source builtin:agent-depot --skill agent-depot-apprecipe --host pi --version latest --portable-v1 --overwrite --yes
agent-depot install --scope project --manifest --portable-v1 --yes
# Under another name, when it collides with an existing Skill:
agent-depot install --scope user-global --source git:<source-id> --skill <path> --as <new-name> --host claude --version latest --portable-v1 --yes
# A manifest selection whose destination already holds different content:
agent-depot install --scope project --manifest --portable-v1 --overwrite --yes

# Skills: manage and remove
agent-depot skill remove <id|path>... --yes
agent-depot skill remove <id|path> --host <host>... --yes
agent-depot skill host add <id|path> --host <host>... --yes --confirm-additional-host
agent-depot uninstall --cli
agent-depot uninstall --skills --yes
agent-depot uninstall --unmanaged-skill <exact-global-path> --yes
agent-depot uninstall --data --yes

# Updates
agent-depot update check --scope project
agent-depot update apply --scope project --all --yes
agent-depot update apply --scope user-global --skill 0 --yes
agent-depot update check --scope user-global --package <selection>

# Apps
agent-depot app list
agent-depot app approve <name> --yes
agent-depot app install <name> --yes

# Packages
agent-depot package list
agent-depot package discover <source-id>
agent-depot package inspect <source-id>::<bundle-path> --host <host>
agent-depot package approve <source-id>::<bundle-path> --host <host> --action install
agent-depot package install <source-id>::<bundle-path> --host <host> --yes
agent-depot package forget <source-id>::<bundle-path> --host <host> --yes

# Agent definitions
agent-depot agent discover <source-id>
agent-depot agent install <source-id> .claude/agents/reviewer.md --yes
agent-depot agent list
agent-depot agent remove claude reviewer --yes

# MCP servers
agent-depot mcp discover <source-id>
agent-depot mcp install <source-id> <name> --host claude --yes
agent-depot mcp status <name> --host claude
agent-depot mcp remove <name> --host claude --yes

# Profiles, TUI, version
agent-depot export --out profile.json
agent-depot import profile.json --yes
agent-depot tui
agent-depot --version
```

## Concepts

Agent Depot uses these terms throughout.

| Term | Meaning |
| --- | --- |
| Source | An origin of Skills (and Packages): a registered Git repository, or the built-in `builtin:agent-depot` Source that ships with Agent Depot. |
| Category | A name you give to Git Sources to group them by purpose. A Source has at most one; the built-in Source, Apps and Packages have none. |
| Catalog | Your collection of available Sources and selected or installed managed resources. |
| Host | A coding-agent environment that uses the resources: Pi, Claude Code, Codex or OpenCode. |
| Skill | A reusable, mostly instruction-based capability, distributed as a directory with a `SKILL.md` file (required `name` and `description` metadata) and optional references, scripts and assets. |
| App | A user-global application. Its install, update, uninstall and optional per-Host setup and teardown are commands declared in an App recipe. Agent Depot tracks the App's installed version, not the files it creates. |
| App recipe | A JSON file you write that declares an App's lifecycle commands and version check. It is never supplied by a Source. |
| Package | A host-native bundle found in a registered Source: a Pi package or a Claude Code plugin. The Host's own CLI installs it, and the Host's own state files say whether it is installed. |
| Agent definition | A Host's own subagent file (Claude Code, Codex or OpenCode) found in a registered Source. Agent Depot copies it byte for byte into that Host's user-global agents directory. |
| MCP server | An entry of a Source's root `.mcp.json`. Agent Depot adds it to Claude Code at user scope through the `claude mcp` CLI and never edits a Host config file. |
| Profile | A portable file of your user-global choices (Sources, Skill selections, App recipes, Package selections). It carries choices, never installed state or approvals. |
| Managed resource | A Skill, App, Package, Agent definition or MCP server that Agent Depot tracks. |
| Unmanaged Skill | A Skill directory in a user-global Skill location that Agent Depot has no installation record for. Agent Depot reports it and never updates it. You can adopt it or remove it by path. |
| Adoption | Bringing an existing Skill installation under tracking in place, when its content exactly matches the selected Source. |

### Installation scopes

Every Skill installation has a scope. The two scopes are independent: the same Skill
can be installed in both with different versions.

| Scope | Where Skills go | Where it is recorded | Removal |
| --- | --- | --- | --- |
| `user-global` | `~/.agents/skills/<skill>` (the canonical location, shared by Pi, Codex and OpenCode). Claude Code gets a managed directory link at `~/.claude/skills/<skill>`. | The per-user `sources.json` state file. | Supported. |
| `project` | The project directory, under `.agents/skills/<skill>` (and a Claude link). | `agent-depot.json` in the project root. | Not supported: project installations can be listed and updated only. |

Apps and Packages are user-global only. A version policy is `latest` or
`fixed:<value>`; see [Install Skills in a project](#install-skills-in-a-project).

## Skills

### Sources

A Source is a Git repository that holds Skills (or Packages). Register one, refresh its
local copy, then discover what it contains:

```sh
agent-depot source list
agent-depot source add https://github.com/example/skills.git
agent-depot source refresh git:<source-id>
agent-depot source refresh git:<source-id> --yes
```

`source list` prints the registered Source IDs.

**Accepted URLs.** Agent Depot accepts only Git repository URLs that use `git:`,
`http:`, `https:` or `ssh:`. GitHub directory URLs such as
`https://github.com/cursor/plugins/tree/main/pstack` also work:

- Agent Depot fetches the repository, reads the URL's ref, and discovers Skills only
  inside that directory. Skill paths stay repository-relative.
- The full URL is the Source identity, so you can refresh an already registered
  directory URL.
- The ref occupies one URL segment. Encode any `/` in a branch name as `%2F`, for
  example `tree/release%2Fstable/pstack`.
- An explicit fixed-version ref overrides the URL ref and keeps the directory scope.

**Refresh.** A refresh needs network access. It first prints the registered URL as a
preview. Without `--yes` it exits with an error before any network access and
asks you to rerun with `--yes`. With `--yes`, Agent
Depot runs Git with argument arrays and no shell. It keeps a light copy of the
Source: the selected ref's latest commit, its file listing and the manifests discovery
reads, without history or other file contents. Each other ref you use gets its own
commit in the same copy. Reading or installing a Skill downloads that Skill's files the
first time, which needs network access, and so does the first use of a ref that nothing
has refreshed. Some servers cannot send a single commit (dumb HTTP, or an abbreviated
commit SHA); for those the refresh downloads all refs with their history. A cache that an
earlier version filled with a full mirror keeps working and is replaced by the next
successful refresh. A refresh does not check out files, install
Skills or choose Sources for you. The package-owned `builtin:agent-depot` Source is
read-only and cannot be refreshed.

**Discover.** `discover` needs one or more Source IDs on every invocation; use
`source list` to find them. It reads the cached copy without
refreshing it, so run `source refresh <id> --yes` first when a copy is missing or
stale. It prints one tab-separated line per recognized Skill:

```text
Candidate: <source-id>\t<skill-path>\t<name>\t<description>
```

Discovery only lists candidates. It does not save a Source selection, select a
candidate or install anything.

#### Source categories

Group your Git Sources by purpose. You choose the category; nothing guesses it.

```sh
agent-depot source category list
agent-depot source category set research git:<source-id> git:<other-source-id>
agent-depot source category clear git:<source-id>
agent-depot source category rename research "Deep research"
agent-depot source category remove "Deep research" --yes
```

- You start with ten categories, each with a description in `list`: Development, Testing
  and quality, DevOps and infrastructure, Data and analytics, Research, Writing and
  content, UI/UX design, Productivity and automation, Business and marketing, and
  Security and compliance. A renamed category, or one of your own, has no description.
- `set` creates the category when no name matches, ignoring case. A name has 1 to 40
  characters, without control or invisible format characters; `Uncategorized` is reserved.
  It changes nothing when an id is not a registered Git Source, and so does `clear`.
- `remove` lists the Sources that lose their category and needs `--yes`. The other
  commands apply at once; they touch no managed file.
- Removing a Source drops its category. `source list`, Profiles and `source migrate` do
  not carry categories.
- They are kept in `source-categories.json`, next to `sources.json`. When that file is
  invalid, the category commands refuse it and leave it as it is; repair or delete it.
  [`doctor`](#recovery-and-doctor) reports it.

#### Remove a Source

Source removal is user-global only and never reads project manifests. It also deletes
the Source's cached copy, unless something installed uses it: another user-global Skill
you keep, a recorded Package selection or a managed Agent definition. The preview says
whether the copy is deleted, with its size, or kept, and what uses it. Project
manifests cannot be found, so a project that uses a deleted copy must refresh the
Source again. If the copy cannot be deleted, the Source is still removed and the
message says that the copy remains.

1. The preview lists every user-global Skill that depends on the Source. By default
   every one of them stays tracked.
2. To delete Skills as well, pass `--skill <id|path>` (repeatable) for a subset or
   `--all` for every dependent Skill. You can also select by the numeric index in the
   dependent list; a digit-only Skill path that exists literally takes precedence over
   the index.
3. Deleting a Skill always needs `--yes`. Adopted content, and content that is locally
   modified or has no trusted baseline, gets a warning.

Before it changes the Source state or deletes any Skill, a preflight rejects unsafe
paths, unexpected links, missing installations, overlapping targets and other
inspection failures. A second preflight compares each target's content digest,
adoption flag and modified status before the first deletion.

#### Delete unused cached copies

```sh
agent-depot source prune
agent-depot source prune --yes
```

`source prune` lists the cached copies that no registered Source, user-global Skill,
Package selection or managed Agent definition uses, with their URL (or `unknown`) and
size. It deletes them only with `--yes`, and checks again just before each deletion.
It deletes nothing when one of the state files cannot be read, and keeps a copy that a
refresh or download holds. Leftover `.lock` and `.tmp` entries belong to
[`doctor`](#recovery-and-doctor). A project that uses a deleted copy must refresh the
Source again.

#### Replace a Source URL

Register the new Git Source first, then migrate the user-global identities explicitly:

```sh
agent-depot source migrate <old-id> <new-id> --skill <path> --yes
agent-depot source migrate <old-id> <new-id> --all --yes
```

- Migration rewrites only the selected user-global records. It never moves physical
  installations and never rewrites project manifests.
- It rejects identity collisions.
- A fixed version policy is kept only when the replacement Source provides matching
  commit evidence. Otherwise the old resolved Source evidence is removed.
- Content baselines stay tied to the unchanged installation.
- User-provided methods are kept for your review, not rewritten.

### Install Skills user-global

User-global installations use the canonical Host locations under your home directory:
`.agents/skills/<skill>` and, when you request Claude, a directory link at
`.claude/skills/<skill>` (a relative symlink on POSIX, an absolute-target junction on
Windows). Every install preview and every link-creation failure names the type it
creates for your platform. They are independent of project manifests. Agent Depot records them in the
shared per-user Source state, so separate CLI invocations reuse the same records.

Before you confirm with `--yes`, the preview shows the Source, the Skill, the Hosts and
the actual adopted or installed location.

```sh
agent-depot install --scope user-global --source builtin:agent-depot \
  --skill agent-depot-apprecipe --host pi --version latest --portable-v1 --yes
```

The same options, conflict rules and overwrite behavior as for a project installation
apply; see [Install Skills in a project](#install-skills-in-a-project).

### Install Skills in a project

Project scope acts on one project directory: the current directory, or the one you
pass with `--project <path>` (accepted by `install`, `update` and `tui`). The path must
be an existing directory without symbolic links in it. A relative path is resolved
against the current directory.

```sh
agent-depot install --scope project --project ../other-repo --source builtin:agent-depot --skill agent-depot-apprecipe --host pi --version latest --portable-v1
agent-depot tui --project ../other-repo
```

**Check the target first.** Every project-scope preview, in the CLI and the TUI, starts
with `Project: <absolute path>`, so you see where Skills will be written before you
confirm. A TUI batch install shows that line and the warnings once for the whole batch.
Two non-blocking warnings can follow it when the directory looks unintended:

- It is inside a Git repository but is not its top level (the warning names the top
  level).
- It has no `agent-depot.json` and none of `.agents`, `.claude`, `.codex`, `.opencode`
  or `.pi`.

A brand-new project still installs after the warning. Project removal does not exist,
so this applies to install and update only.

#### Required options

A project installation needs all of these:

| Option | Value |
| --- | --- |
| `--scope project` | Explicit; Agent Depot never assumes a scope in automation. |
| `--source` | The Source ID. |
| `--skill` | The Skill path in the Source. |
| `--host` | One or more of `pi`, `claude`, `codex`, `opencode`. |
| `--version` | `latest` or `fixed:<value>` (the version policy). |
| `--portable-v1` | Requires the validated portable format. Compatibility comes from the source bytes and exclusions, not from your assertion. |

Rules for the version policy:

- External Sources need a fixed 40- or 64-character Git commit.
- For the built-in Source, `latest` tracks the installed Agent Depot package. A fixed
  policy is accepted only when its value equals that package's current version; other
  values fail closed because that package version cannot be reproduced.
- The built-in Source does not support `--ref`, and the CLI rejects it explicitly.
- For an external Source, `latest` may track an explicit mutable safe ref. A ref that
  is an immutable commit must use a fixed policy matching that commit.
- A manifest written by another Agent Depot stays loadable. A built-in Skill pinned to
  a different version shows as unknown in `update check` ("pinned to Agent Depot X;
  running Y") and `install --manifest` skips it. The other Skills keep working.

**Portable format.** A skill-relative `agents/` directory is supported. Its files stay
inside the selected Skill tree and are installed at `.agents/skills/<skill>/agents/`;
Agent Depot does not treat it as a Host-level `agents/` directory. Other Host-specific
top-level directories (`.claude`, `.codex`, `.opencode`, `.pi`, `extensions`,
`plugins` and `mcp`) remain outside the portable V1 format.

#### Preview, confirmation and conflicts

The CLI reads the selected immutable Skill tree before it asks for `--yes`.

- It rejects portable incompatibilities before confirmation or any write, and the
  error shows the rejected source path and the reason.
- A successful preview lists the exact selected files, including supported
  skill-relative `agents/` files. Only a confirmed `--yes` installs.
- The inspected destination identity and content are checked again immediately before
  replacement. If they drifted, the install aborts without moving the target.
- External Git Sources are refreshed only after confirmation.

Agent Depot copies the complete Skill tree byte for byte and preserves executable
modes. Before confirmation it inspects the existing Host locations and shows conflicts.
Only `.agents/skills/<name>` and `.claude/skills/<name>` are inspected for an existing
Skill; no other Host path is searched.

| Existing path | What happens |
| --- | --- |
| Identical content | Agent Depot adopts it in place. |
| Skill already recorded as managed | Change it with `update apply`, not a repeat install. |
| Path recorded as another Skill's managed installation | Refused even with `--overwrite --yes`; no path is changed. |
| Untracked real directory with different content | Refused by default. Replacement needs both `--overwrite` and `--yes`. |
| Real directories at both inspected locations | Refused by default. With `--overwrite --yes`, the selected tree is installed at the canonical location (or kept when it already matches), the Claude directory becomes the managed directory link, and each replaced directory keeps its own backup. |
| Claude directory link | Refused by default. With `--overwrite --yes`, a link whose own target reaches the canonical location without a component traversal is kept; any other link, including one that traverses a directory, is replaced without a backup, and the preview names its old target. An absolute Windows target cannot establish whether the entry is a junction or a directory symlink, so the preview names it a directory link; a relative target is named a directory symlink. |
| Symbolic link at the canonical location, a path that is not a directory, special file or unsafe tree | Refused (fails closed). The preview states the refusal and its reason, so it never announces a replacement that does not happen. |

A race between preview and mutation also fails closed.

#### Overwrite with a backup

```sh
agent-depot install --scope project --source builtin:agent-depot \
  --skill agent-depot-apprecipe --host pi --version latest --portable-v1 --overwrite --yes
```

Without `--yes`, no file or installation state changes. With both flags, the preview
lists every path it will change with its action and the `.agent-depot-backup-<generated-suffix>`
backup beside each replaced directory; an unsafe target instead states the refusal and
its reason. The same contract applies to `--scope user-global`.

1. Agent Depot moves each exact original directory to a persistent backup beside it.
2. It installs the immutable preview tree at the canonical location and replaces a
   Claude location with the managed directory link.
3. The CLI prints every retained backup path. Agent Depot never deletes a successful
   backup automatically.

If replacement or the manifest/global-state write fails, Agent Depot restores the
original in the same process before it returns the error. Rollback verifies the
retained backup and the replacement content before it deletes the replacement, and
fails closed when either changed.

These are the strongest portable filesystem checks available, not an atomic
cross-process compare-and-swap. An external writer can still race after the final
check, so Agent Depot does not claim to serialize concurrent writers. This is not crash
recovery: a process crash after the original was moved can leave the retained
`.agent-depot-backup-*` directory with no guaranteed replacement state. To recover:

1. Stop the CLI.
2. Inspect the backup and the target.
3. Rename the retained backup back to the intended installation path.
4. Rerun the install.

External installation methods run only after the filesystem and selected-scope state
transaction succeeds.

#### Install under another name

When a Skill collides with one you already have, install it under an alias instead of
replacing it:

```sh
agent-depot install --scope user-global --source git:<source-id> --skill skills/review \
  --as review-strict --host claude --version latest --portable-v1 --yes
```

The alias is a lowercase kebab-case name of 1 to 64 characters. The Skill is installed
at `.agents/skills/<alias>` with only the `name:` value of its `SKILL.md` rewritten to
the alias, and the Claude link uses the alias too. The preview shows the alias, the
folder, the link and the name rewrite. Agent Depot refuses an invalid alias, an alias
that is an existing folder or another managed installation, an App-owned Skill under
either name, and `--as` together with `--manifest`.

The alias stays with the installation. An update writes the alias folder with only the
new `name:` rewritten, and `update check` reports it as current right after; a local
edit still needs the overwrite confirmation. Removal and Host add or remove act on the
alias folder and its link, never on a Skill directory named after the original. The
project manifest and Profiles keep the alias.

#### The project manifest

A confirmed project installation writes `agent-depot.json` in the project root. It
stores the built-in identity or the external canonical URL, the Skill path, the version
policy and the Hosts. `install --scope project --manifest` can therefore reinstall from
it without the global Source catalog, for example in a fresh checkout. Portable
manifests reject local path Sources, because their identity cannot be resolved on
another machine. Manifest entries that name an external local path are refused with an
unsupported-source error. URL Sources stay self-contained.

Every manifest selection is inspected before the preview. A selection whose destination
already holds different content is refused unless you pass `--overwrite --yes`, and the
error names the colliding path and its reason. With both flags each selection uses the
same overwrite plan, retained backup and rollback as a single install, and the preview
lists every path and backup. Without `--overwrite` a collision is refused as before.
If an installation step or the manifest write fails, Agent Depot rolls back the
selections this run already changed and reports the original error; when a rollback also
fails, the error names each rollback failure. An external installation method runs only
after the manifest is saved, so if the method fails the installed files and the saved
manifest stay in place, and the error states that they were retained because method side
effects cannot be rolled back.

Claude is exposed through a managed directory link to the canonical
`.agents/skills/<skill>` installation (a relative symlink on POSIX, an absolute-target
junction on Windows). The preview names that link type for your platform, and a failed
creation names the link, its path and one next step: check that the path is on a local
NTFS volume and the canonical directory exists on Windows, or that the process can
create directory symlinks in the target directory elsewhere.

### User-provided installation methods

A Skill can be installed by running a command you or its Source provide, instead of
only copying files. A method is a command, never a shell string.

#### Configure a method for one install

A direct project or user-global install can set its install method before the first
installation with `--method <json>`. The value must be one strict JSON method object:

```sh
agent-depot install --scope user-global --source builtin:agent-depot \
  --skill agent-depot-apprecipe --host pi --version latest \
  --method '{"kind":"command","argv":["node","scripts/install.mjs"],"cwd":"tools"}' \
  --portable-v1 --yes
```

Agent Depot stores the method as `methods.install`. It takes precedence over Source
metadata and runs from an argument vector without a shell. The preview shows the
command and the intended changes before you confirm. This option configures only the
install method; update execution is not part of this lifecycle.

#### Persisted methods

A project selection may keep portable install and future-update methods in its
`methods` field:

```json
{
  "source": { "kind": "external", "url": "https://example.com/skills.git", "ref": "main" },
  "path": "portable/example",
  "version": { "policy": "latest" },
  "hosts": ["pi"],
  "methods": {
    "install": { "kind": "command", "argv": ["node", "scripts/install.mjs"], "cwd": "tools" },
    "update": { "kind": "command", "argv": ["node", "scripts/update.mjs"] }
  }
}
```

The same selection shape is stored under `userGlobalInstallations` in the shared
user-global `sources.json` state.

- `methods.install` takes precedence over a method that the selected Source declares.
  The Source method is used only when no install method is configured.
- The configured `update` method is only persisted for now. Update execution belongs to
  the update workflow.

#### Source-declared methods

A Source may declare an install method only through an explicit JSON metadata file
inside the selected Skill: `.agent-depot.json`, `agent-depot-method.json` or
`installation-method.json`. It never reads a method from `SKILL.md` prose. The file
holds either the method object or `{ "method": { ... } }`:

```json
{ "method": { "kind": "command", "argv": ["executable", "arg"], "cwd": "optional/project-relative-directory" } }
```

The executable must be a bare safe command name, and `cwd` must stay below the project
root after realpath resolution. Agent Depot reads the metadata from the same immutable
tree snapshot that the preview shows, not from a mutable latest re-read. A confirmed
method still goes through compatibility validation, canonical installation and the
Claude symlink path.

#### Rules and risks

- Before any configured or Source method runs, the CLI previews the exact argv, the
  resolved project or user-global working directory, the selected files and the intended
  installation locations. It requires an explicit `--yes`. If you refuse the preview,
  nothing is installed and no method runs.
- A method is one portable command with no OS-specific variants. Shell interpreters and
  shell syntax are rejected.
- Configuration must not contain credential literals. Validation rejects obvious
  credential patterns on a best-effort basis and cannot detect every secret, so you
  remain responsible for keeping secrets out of arguments and repository files.
- A confirmed method runs as arbitrary child-process code with no sandbox. It may change
  any filesystem location or external system that process can reach. Agent Depot cannot
  preview or roll back those side effects.
- Agent Depot persists the managed Skill installation and the manifest or state before
  it runs the method. If the method fails, those records stay.
- Batch installs that contain a method are refused, because arbitrary child-process side
  effects cannot be rolled back.

### Manage installed Skills

These commands act on user-global managed Skills. Each `<id|path>` is the exact Skill
path, or its final path segment when that is unique. Unknown or ambiguous selections
fail before anything changes.

#### Remove a Skill

```sh
agent-depot skill remove <id|path>... --yes
```

This removes the selected Skills without touching their Source. It is user-global only:
Agent Depot never reads or changes project installations and manifests, and it keeps
the Git cache.

1. The command previews every deletion, with adopted and modified warnings.
2. It requires `--yes` and rechecks the targets.
3. It deletes the files and their installation records.

If the Skill's recorded installation is verified absent, the preview offers an explicit
`forget missing installation record` action instead. Confirming removes only that stale
record and never removes files. Existing files (including any Claude location), unsafe
ancestors, ambiguous overlapping records and filesystem errors all fail closed. After
the record is forgotten, you can select and install the Skill again through the normal
flow.

#### Add Hosts to an installed Skill

```sh
agent-depot skill host add <id|path> --host <host>... --yes --confirm-additional-host
```

This exposes an already installed user-global Skill to more Hosts without changing its
content or version, and records the new Hosts.

- Non-Claude Hosts share the canonical `~/.agents/skills/<skill>` location. Claude uses
  a managed directory link to it (a relative symlink on POSIX, an absolute-target
  junction on Windows), so the only thing the command ever creates is a missing Claude
  link. The preview names that link type for your platform.
- The preview lists the new locations. Because it exposes the Skill to more Hosts, it
  needs both `--yes` and `--confirm-additional-host`.
- It refuses a Claude location that already holds anything other than the managed
  link, and a Skill that is not installed at the canonical location (exposing it would
  require copying it).

#### Remove Hosts from an installed Skill

```sh
agent-depot skill remove <id|path> --host <host>... --yes
```

This removes only those Hosts. Only the managed Claude directory link can be deleted
this way. The canonical directory backs every remaining Host (including the Claude
link), so it stays until the last Host is removed. Removing every recorded Host is a
full removal, with the usual adopted and modified warnings. Agent Depot rechecks the
targets before deleting and updates the record afterwards. Project installations are
not affected.

### Existing (unmanaged) installations

An unmanaged Skill is a real Skill directory in a user-global Skill location
(`~/.agents/skills` or `~/.claude/skills`) that Agent Depot has no record for.

- **Report.** `agent-depot update check --scope user-global` lists them as `Unmanaged`;
  see [Updates](#updates).
- **Adopt.** Installing a Skill whose Source content exactly matches the directory on
  disk adopts it in place (see [Preview, confirmation and conflicts](#preview-confirmation-and-conflicts)).
  The TUI adopts an unmanaged Skill with `A` or `Enter` in Installations.
- **Remove.** `agent-depot uninstall --unmanaged-skill <exact-global-path> --yes`; see
  [Uninstall](#uninstall).

### Uninstall

Uninstall is user-global only and never reads or changes project manifests. Every
filesystem deletion needs `--yes` after the complete preview. The choices are
independent:

| Option | What it does |
| --- | --- |
| `--skills` | Removes all managed user-global Skills and reconciles their installation records. |
| `--unmanaged-skill <exact-global-path>` | Removes only the unmanaged real directories you list, below `~/.agents/skills` or `~/.claude/skills`. |
| `--data` | Removes the catalog and configuration state file and the Source categories file. If you keep the Skills, they become untracked. |
| `--cli` | Prints a package-manager handoff for removing the persistent CLI. |

When you omit a flag, Agent Depot keeps what it covers: Skills and catalog data are
preserved. `uninstall` always retains Git Source caches; delete the unused ones with
[`source prune`](#delete-unused-cached-copies). Agent Depot never runs or guesses a
package manager: `uninstall --cli` prints the exact commands
(`npm uninstall --global @iseoane/agent-depot`,
`pnpm remove --global @iseoane/agent-depot`). Runs through `npx` or `pnpm dlx` need no
uninstall, only a cache entry.

**Unmanaged removal.** It never searches for or infers a Source. It refuses symlinks,
transient and backup paths, invalid trees, managed paths and overlaps. The preview
warns that Agent Depot cannot guarantee recovery without a resolvable Source. After the
preview, Agent Depot moves the unchanged tree to a staging path in the same parent, and
only then deletes it permanently.

**Checks before deleting.** Immediately before each destructive removal, Agent Depot
rereads the managed installation records and fails closed if they changed or now claim
the selected path. The source-state store serializes cooperating updates, but a
process that does not cooperate can still race between the final check and the
filesystem rename or delete. If staging fails, Agent Depot restores the original path
when it knows the result. Otherwise it keeps the staged path and reports an
uncertain-status error.

## Updates

Check an installation scope before you apply updates. The two scopes are independent:

```sh
agent-depot update check --scope project
agent-depot update check --scope user-global
```

### What the check reports

The check reports managed Skills in three groups:

| Group | Meaning |
| --- | --- |
| `Updateable` | A newer version is available. |
| `Current` | Already at the available version. |
| `Unknown` | Agent Depot could not assess the recorded selection safely, for example because its Source or version evidence is unavailable. It stays managed but cannot be updated. |

For `--scope user-global` only, the check also reports:

- **`Unmanaged`** real Skill directories found at exact absolute locations below the
  supported user-global roots. They are not update candidates, are not counted in the
  managed status counts, and are never looked up through a Source. Project checks do not
  inventory unmanaged directories.
- **Skipped or unsafe entries**, shown separately with guidance. They are neither
  `Unmanaged` entries nor removal candidates. They may be symlinks, unsafe roots or
  Skill files, or transient Agent Depot paths. Inspect them manually. Removing an
  unmanaged Skill needs its own exact-path preview and explicit confirmation; see
  [Uninstall](#uninstall).
- **Packages.** The check assesses every recorded Package. A Package whose version
  status is `unknown` is never offered as an update. Project scope never reads or
  selects a Package.

### Apply updates

Apply all updateable Skills, or select some by their printed update ID, numeric index
or an unambiguous Skill path:

```sh
agent-depot update apply --scope project --all --yes
agent-depot update apply --scope user-global --skill 0 --yes
agent-depot update apply --scope user-global --package git:<source-id>::pi:. --yes
```

- Applying always previews each selected candidate first. `--yes` is required and
  confirms each candidate independently. Without it, no file or state changes.
- Agent Depot calls out modified installations and never overwrites them without that
  explicit confirmation.
- Unknown-version Skills are reported but cannot be selected.
- Independent failures are summarized after the remaining candidates finish.
- External update commands show their exact argument vector, working directory, target
  and declared changes, with a warning that Agent Depot cannot verify or roll back
  their side effects.

For `--scope user-global`, `update apply` also accepts a repeatable
`--package <selection>`, and `--all` includes updateable Packages. Packages run after
Skills and Apps. Each selected Package previews its frozen plan. When a Package's update
receipt is missing, run `package approve --action update` separately before the Host
CLI runs.

**Repository-controlled paths.** A Skill tracked at a non-canonical project path
(outside `.agents/skills/<name>` and `.claude/skills/<name>`) is controlled by the
repository, so `--yes` alone does not update it. The preview prints the relative path.
Repeat it with `--confirm-path`, once per such path:

```sh
agent-depot update apply --scope project --all --yes --confirm-path vendor/alpha
```

App updates are described in [Apps](#apps).

## Apps

An App is a user-global application that you manage through an App recipe, a JSON file
you write. Recipes are never supplied by Sources and Agent Depot never rewrites them.

### Recipes: location, validation and approval

Place recipes in the `apps/` directory next to the per-user `sources.json`:

- Linux and WSL: `${XDG_STATE_HOME:-~/.local/state}/agent-depot/apps`
- Windows: `%APPDATA%\Agent Depot\apps`

```sh
agent-depot app schema
agent-depot app validate /path/to/example.json
agent-depot app list
agent-depot app approve example --yes
```

1. `app validate` previews every declared argv and its resolved executable. It never
   approves a recipe (`validate --yes` is rejected) and exits non-zero for invalid
   recipes. The schema describes the structure; `validate` also enforces argv safety and
   regex semantics.
2. Review that preview, then run `app approve <name> --yes`. Approval authorizes the
   recipe's version commands, not only read-only behavior.
3. `app list` never approves recipes. It shows invalid recipes with their reasons.

Approval receipts are private, atomically written files in the sibling
`app-approvals/` directory. They are keyed to the canonical file path and the exact
content hash. Changed bytes need approval again; restoring the approved bytes restores
the approval.

Recipes for another platform are reported as not applicable and are never executed. WSL
counts as Linux. It never runs executables whose realpath is under `/mnt/<drive>/`, and
it skips those PATH candidates while looking for Linux executables. Commands spawn the
PATH candidate, not the realpath, so shims and multicall binaries keep their identity.

### Recipe fields

Required fields are `name`, `install`, `update`, `uninstall` and `version`.

- A lifecycle step contains `argv`, `manual`, or both. Agent Depot never executes
  `manual` text.
- `version` contains a safe no-shell `argv` and a JavaScript regex `pattern` with one
  capture group. An unsuccessful or unresolvable version check means the App is not
  installed.
- Commands run from the user's home directory.

#### Several commands in one step

A lifecycle step that needs several commands lists the extra ones in `then`, after its
own `argv`:

```json
"install": {
  "argv": ["npm", "install", "-g", "example-tool"],
  "then": [{ "argv": ["example-tool", "completion", "install", "--yes"] }]
}
```

- `then` works in `install`, `update`, `uninstall` and each `setup`/`teardown` Host
  step. It needs the step's `argv`. Each entry holds only an `argv`, which follows the
  same safety rules.
- Previews show each command as `<step>.then[n]`, for example `install.then[1]` or
  `setup.pi.then[1]`.
- The commands run in order after `argv` succeeds. The step is one unit.
- The first command that fails, or cannot start, stops the step. The version check does
  not run and tracking does not change.
- A `then` failure can leave the step's effect partly applied. Tracking stays as it was:
  an update keeps the previous version tracked, an uninstall stays tracked, and an
  install, `setup` or `teardown` records nothing. Run the step again once you have fixed
  the cause.
- `--manual-done` attests the step's `manual` text and never runs `then` commands. When
  a step has `argv`, `manual` and `then`, write the `manual` text so that it also covers
  the `then` commands.
- A recipe that uses `then` needs Agent Depot 0.6.20 or later. Older versions reject it
  as an unsupported field.

### Install, update and uninstall

```sh
agent-depot app install example          # preview only; exits non-zero until confirmed
agent-depot app install example --yes
agent-depot app update example --yes
agent-depot app uninstall example --yes
agent-depot app setup example --host pi --host codex --yes
agent-depot app teardown example --host pi --yes
```

Each step previews its argv or manual text, the resolved executable, the home working
directory and the environment.

**Manual fallback.** If a step's own `argv` cannot launch, Agent Depot falls back to the
step's `manual` text. A non-zero exit never triggers the fallback; Agent Depot reports
it with stdout and stderr. A `then` command that cannot launch fails the step and does
not fall back to `manual`. When a step falls back, run the shown manual instructions
yourself, then attest completion without rerunning `argv`:

```sh
agent-depot app install example --manual-done --yes
agent-depot app uninstall example --manual-done --yes
```

`--yes` alone does not attest manual completion. Remember that `--manual-done` does not
run `then` commands.

**Tracking.**

- Install records a version only when the version check succeeds.
- Uninstall keeps tracking while the version check still succeeds.
- `agent-depot app uninstall example --forget --yes` removes tracking without running any
  recipe command, even if the recipe is gone.
- Agent Depot stores one atomic record per App in the sibling `app-installations/`
  directory.
- Uninstall does not run Host teardown implicitly.

**Non-interactive commands.** App lifecycle commands ignore stdin (EOF), as the Skill
command runner does, and have no execution timeout. Recipes must use non-interactive
flags; put installers that need a terminal in `manual` steps. EOF makes prompts that
read stdin fail instead of waiting, but a process that ignores EOF can still hang, and
you must cancel it yourself. Agent Depot caps captured App stdout and stderr at 1 MiB
each, and failures show only the last 4 KiB.

### Setup and teardown for Hosts

`app setup` and `app teardown` accept only the Hosts the recipe declares for that
action.

- Agent Depot previews all selected steps before it runs any.
- Each Host gets its own outcome, and a failure does not stop the remaining Hosts.
- For manual completion, rerun the selected Host with `--manual-done --yes`. This checks
  the App's version, not the Host wiring.
- Host actions never change installed-App tracking.

### Update Apps

`app list` and `update check --scope user-global` resolve the latest versions from
GitHub Releases, npm, or the approved `latest.argv`. A missing or failed lookup is
`unknown` and is never offered as an update. Public HTTP requests send no credentials,
reject redirects, cap responses at 1 MiB and time out after five seconds. Lookup
failures show their reason (redirect, rate limit, HTTP status, timeout, oversized or
invalid response). `app list` checks Apps concurrently and keeps the listing order, and
one App's failure does not hide other Apps or Skill updates.

```sh
agent-depot update apply --scope user-global --all --yes
agent-depot update apply --scope user-global --skill 0 --app example --yes
agent-depot app update example --manual-done --yes
```

- `--all` includes Apps and Skills. Repeat `--app <name>` to select Apps next to Skills.
- App updates run **after Skills** in the same batch.
- Apps are user-global only; `--all --scope project` skips Apps.
- Agent Depot previews every selected step before the batch confirmation. Independent
  failures do not stop the remaining updates.
- Complete manual outcomes of a batch separately with `app update --manual-done`.

**What an update records.** The version that the recipe's version command confirms, not
the registry response. An update needs a changed version; an unchanged version fails
without rewriting the installed tracking. A leading `v`, or a change in SemVer build
metadata only, counts as unchanged, as in availability checks. A successful result shows
`installed <old> -> <new> (latest <latest>)`, even when `<new>` differs from `<latest>`.

**Manual updates.** A confirmed manual update preview or fallback saves private version
evidence in the sibling `app-pending-updates/` directory, so a later `--manual-done`
call can compare against the pre-update version. An attested manual completion consumes
that evidence even when it fails; get a fresh confirmed preview before you retry.

**Version comparison.** Strict SemVer comparison ignores a leading `v`, orders
prereleases and does not offer a downgrade when the installed version is at or ahead of
the latest. Non-SemVer versions use opaque inequality and **may offer a downgrade**.
GitHub `/releases/latest` excludes drafts and prereleases; npm uses the package
metadata's `dist-tags.latest`.

### Remove an App recipe

In the TUI, removing an App recipe first checks its approved version command and its
tracked state.

1. If the App is installed or tracked, the TUI offers the existing uninstall flow. `n`
   cancels the removal, and a failed uninstall keeps the recipe.
2. After a verified uninstall (or when the App is not installed), a separate preview
   confirms deleting only the recipe file or symlink.

App data and Host configuration are never deleted implicitly. Repair an invalid recipe
before you check its App state. A recipe for another platform stays removable even when
an App with the same name is tracked here. Tracked state protects only a recipe that
applies here, or the exact recipe file the App was installed from.

## Packages

A Package is a host-native bundle that Agent Depot finds inside a registered Source. Two
kinds exist:

- **A Pi package**: a `package.json` with a `pi` key or a `pi-package` keyword, or a
  repository with a Pi-specific `extensions/` or `prompts/` directory.
- **A Claude Code plugin**: a `.claude-plugin/plugin.json` bound by an in-repo
  `.claude-plugin/marketplace.json`.

Because `skills/` and `themes/` are also Claude Code default locations, a conventional
Pi package needs a Pi-specific directory. An ordinary repository of shared Skills is
therefore not read as a Pi package. One repository can be both kinds, as `pstack-claude`
is.

V1 supports the Pi and Claude Code Hosts only. Codex and OpenCode packaging, npm-sourced
Pi packages and project-scoped Packages are deferred (see [Limitations](#limitations)).

### How Agent Depot manages a Package

Agent Depot does not copy a bundle's contents. Instead it:

1. Reads the bundle manifest into a typed component inventory.
2. Derives the Host's own commands from that declaration.
3. Runs them through the no-shell command runner after you approve them.
4. Reads the installed state from Host-owned files. It never writes those files.

The Host owns what is installed. Agent Depot owns the selection record and the receipt
for what it delegated. While a Package is selected or confirmed installed, its declared
Skills cannot be adopted or installed separately. A discovered descriptor alone does not
reserve its Skills.

**Where the installed state comes from.**

- **Pi.** The `packages` setting in `~/.pi/agent/settings.json` identifies a configured
  package. Agent Depot then verifies the checkout under `$PI_CODING_AGENT_DIR/git` (or
  `~/.pi/agent/git` when unset): the checkout root, `origin`, the `HEAD` commit and the
  `package.json` at that commit.
- **Claude Code.** Agent Depot reads the plugin and marketplace state files.

**When the Pi checkout cannot be fully verified.**

- If the root, origin or `HEAD` cannot be verified, the Package remains installed but
  its version is unavailable.
- If local changes make the checkout dirty, Agent Depot still displays the version from
  `HEAD` but withholds the commit, so Updates reports `cannot assess`. Installations and
  `package inspect` mark that label as `(HEAD; local changes)`, and the Installations
  row says `update not checked · local changes`. Updates does not offer the Package for
  update. Tracked and untracked changes both count; Agent Depot does not ignore
  lockfiles or other local files.
- A manifest version is display evidence, not proof that the checkout matches the
  selected Source. Update assessment compares a clean checkout's commit with the
  available Source commit. When the two differ and the manifest versions do not already
  prove an update, the update check needs the Source's commit history to order them. It
  downloads that history, without trees or file contents (a server without filters sends
  them too), into the cached copy, which needs network access. Without the history the
  status is `cannot assess` with the reason. Installations and `package inspect` never
  download it: they say that the update was not checked. A Claude Package with a
  manifest version follows that version alone.

### Add a Source and discover its bundles

Discovery reads the cached Git copy and never refreshes it. The first discovery
of a Source whose copy is missing fails until you refresh that Source:

```sh
agent-depot source add https://github.com/michael-denyer/pstack-claude.git
agent-depot source list
agent-depot source refresh git:<source-id> --yes
agent-depot package discover git:<source-id>
```

`package discover` prints one line per bundle in the Source plus its component
inventory. `pstack-claude` yields a Pi bundle at the repository root and a Claude
bundle from its in-repo marketplace:

```text
Package git:<source-id>::pi:.: pstack
Package git:<source-id>::claude:.#pstack: pstack
```

Each component line names a kind, an ownership (`skill-category` or `host-only`),
an effect and the paths. Agents, MCP servers and hooks appear as `host-only`: Agent
Depot reports them and leaves them to the Host.

For a Claude plugin, the same lines, in the CLI and the TUI, name what the plugin brings:

- **Agents** (`agents=`): the `.md` files of the plugin's `agents/` folder and its
  subfolders, or only what the manifest's `agents` key declares. An agent is named by its
  frontmatter `name`, or else by its file name.
- **MCP servers** (`servers=`): the names in the plugin's `.mcp.json` and in the
  manifest's `mcpServers`. Commands, arguments, headers and variable values are not shown.
- **Hooks** (`events=`): the event names of `hooks/hooks.json` and of the manifest's
  `hooks`. Their commands are not shown.

A declared file that lies elsewhere is shown by its path. A cached copy made by an
earlier version lacks these files until it can download them again: meanwhile agents
are named by their files, and MCP servers and hooks by their file paths.

### Select, approve and run a lifecycle action

A selection is `<source-id>::<bundle-path>` plus `--host`, or a host-qualified
`<source-id>::<host>:<bundle-path>`. A Claude bundle path ends in `#<plugin-name>`
when the Source offers more than one plugin.

`approve` is per action. It writes the receipt for the exact declaration of that
one action, so approving `install` does not authorize `update`. `--yes` confirms
execution and never substitutes for approval. Planning a lifecycle action
refreshes the selection's Git Source first, so the previewed manifest is the one
the commands derive from.

For a Claude Package the approval covers the manifests and also the files that hold
its MCP servers and hooks: the plugin's `.mcp.json` and `hooks/hooks.json`, and every
file its manifest or marketplace entry declares under `mcpServers` or `hooks`.
Changing, adding or removing one of them asks for approval again, and the preview
lists them. Scripts that a hook calls and other files are not covered. Neither is a
file that only the `plugin.json` of a plugin below a `beta`, `deprecated`,
`in-progress` or `retired` directory declares; that `plugin.json` itself is. If one of
these files cannot be read (its contents cannot be downloaded, it is over the size
limit, its path has a backslash, or it is not a regular file, such as a symbolic
link), `install`, `update` and `uninstall` are refused with the file and the reason,
and `package inspect` shows the same reason. `select` and `forget` still work.

```sh
# Pi package at the repository root
agent-depot package inspect git:<source-id>::pi:. --host pi
agent-depot package install git:<source-id>::pi:. --host pi
agent-depot package approve git:<source-id>::pi:. --host pi --action install
agent-depot package install git:<source-id>::pi:. --host pi --yes

# Claude Code plugin from the in-repo marketplace
agent-depot package inspect git:<source-id>::claude:.#pstack --host claude
agent-depot package approve git:<source-id>::claude:.#pstack --host claude --action install
agent-depot package install git:<source-id>::claude:.#pstack --host claude --yes
```

The `install`, `update` and `uninstall` commands print the full preview, then exit
non-zero until both the action's receipt exists and `--yes` is given. The preview
shows the resolved origin and commit, the descriptor, the component inventory with
ownership and effect, every Host command with its executable name, the
recorded coordinates the action can change (`affects`), the working directory, the
environment, and any warning. Immediately before execution, Agent Depot re-derives
the declaration and stops with `stale plan` if the manifest, another file the
approval covers, commit, install identity or ordered commands changed since the preview. When the Host already
reports the bundle installed, the plan runs no command and only records the
selection.

The Host commands for the two V1 Hosts:

| Host | Install | Update | Uninstall |
| --- | --- | --- | --- |
| Pi | `pi install <source>` | `pi update <source>` | `pi remove <source>` |
| Claude Code | `claude plugin marketplace add <source>`, then `claude plugin install <plugin>@<marketplace>` | `claude plugin marketplace update <marketplace>`, then `claude plugin update <plugin>@<marketplace>` | `claude plugin uninstall <plugin>@<marketplace>` |

Agent Depot omits the `marketplace add` step when the Host already knows the
marketplace, and always names the marketplace on the scoped update verb. Every V1
action affects only its own selection.

### Installed state, versions and removal

`package list` shows every recorded selection with its install id and the version
evidence Agent Depot recorded. Live evidence comes from
`~/.pi/agent/settings.json` and `~/.claude/plugins/installed_plugins.json`, which
Agent Depot reads and never writes. A missing Host file is an empty view. A
drifted or undecodable file leaves the affected lookup `unknown` and never throws.
A Pi git package with no version in its manifest can still have verified commit
evidence. If Agent Depot verifies the checkout identity but finds local changes, it
can display the manifest version from `HEAD` but cannot use that checkout for update
comparison. If it cannot verify the checkout root, origin, or `HEAD`, the installed
version is unavailable. In either case, the update status is `cannot assess`, not
`current`. When the installed commit is no longer in the Source, for example after its
history was rewritten, the update check compares the manifest versions instead.

An update records a new version only when the Host state changed in a way Agent
Depot can verify, meaning the two observations agree on a version or a
hexadecimal commit and differ, or the Host went from nothing installed to
installed. An unverifiable update fails and leaves the record untouched. Uninstall
delegates the Host command and then drops the selection record:

```sh
agent-depot package approve git:<source-id>::pi:. --host pi --action uninstall
agent-depot package uninstall git:<source-id>::pi:. --host pi --yes
agent-depot package forget git:<source-id>::pi:. --host pi --yes
```

`forget` removes only the Agent Depot selection record. It runs no Host command
and leaves the Host install as it is.

### Package limits

- A fixed-version Claude selection cannot be delegated. `claude plugin install`
  takes `<plugin>@<marketplace>` and has no pin slot, so planning a Claude
  `install` or `update` with a `fixed` version policy fails closed instead of
  claiming a pin the Host would ignore. Use `latest` for a Claude selection, or a
  fixed pin for a Pi selection, until a supported Claude pin form is verified.
- A Claude plugin with no in-repo marketplace binding is reported but not
  installable.
- Agent Depot does not use Host CLI prose output, including `pi list`, as evidence that
  a Package is installed. For Pi, it combines the read-only settings entry with
  verified checkout evidence. For Claude, it reads the Host's state files. Agent Depot
  never writes those Host files.

## Agent definitions

An Agent definition is a Host's own subagent file. Agent Depot discovers it in a
registered Source and installs it user-global, for its own Host only. It never converts
a definition from one Host's format to another.

| Host | Found in the Source at | Installed to | Required fields |
| --- | --- | --- | --- |
| Claude Code | `.claude/agents/**/*.md` | `~/.claude/agents/` | YAML frontmatter `name` (without `:`) and `description` |
| Codex | `.codex/agents/*.toml` (no subfolders) | `~/.codex/agents/` | `name`, `description` and `developer_instructions` |
| OpenCode | `.opencode/agents/**/*.md` | `~/.config/opencode/agents/` | `description`; the name defaults to the path without `.md` |

Pi documents no native agent definition file, so it is unsupported. In a Source scoped
to a subdirectory, these folders are matched below that subdirectory. A Package's own
plugin `agents/` folder is not offered here; it stays with its Package.

```sh
agent-depot agent discover <source-id>
agent-depot agent install <source-id> <path-in-source>          # preview only
agent-depot agent install <source-id> <path-in-source> --yes
agent-depot agent list
agent-depot agent remove <host> <name-or-destination> --yes
```

`agent discover` lists every definition with its Host, Source, path and description,
followed by each rejected file and its reason. `agent install` without `--yes` only
previews: the destination, any folder it creates and what happens to an existing file.
With `--yes` it refreshes a Git Source first, plans again on the fresh content and copies
the file byte for byte.

- **New file**: written and recorded.
- **Identical file already there**: adopted as managed without writing.
- **Unmodified copy Agent Depot installed earlier from the same Source**: replaced by the
  newer Source version with the normal `--yes`; the preview says so.
- **Different file Agent Depot did not install, one edited since, or a copy installed from
  another Source**: refused unless you add `--overwrite` together with `--yes`.

`agent list` shows each managed file with its Host, name, destination, status (`ok`,
`modified` or `missing`) and Source. `agent remove` takes the Host and the name, the
destination or the path below the Host's agents directory. It deletes only a file whose
content still matches what was installed; a modified file needs `--overwrite` with
`--yes`, and a missing one only has its record forgotten. Symlinked or escaping paths are
refused on install and removal. Records live in `agents.json` next to `sources.json`.

## MCP servers

Agent Depot reads the MCP servers a Source declares in its root `.mcp.json` (the
`mcpServers` object) and adds them to Claude Code at user scope. It never edits a Host
configuration file: install, removal and status run `claude mcp add-json --scope user`,
`claude mcp remove --scope user` and `claude mcp get`. Codex, OpenCode and Pi are
unsupported and the command says why.

```sh
agent-depot mcp discover <source-id>
agent-depot mcp install <source-id> <name> --host claude --yes
agent-depot mcp status <name> --host claude
agent-depot mcp remove <name> --host claude --yes
```

Each `.mcp.json` entry is untrusted input and is checked before anything runs:

- The name starts with a letter or digit and uses letters, digits, `_`, `.` or `-`, at
  most 64 characters.
- A `stdio` entry (the default `type`) accepts only `command`, `args` and `env`. The
  command is the executable alone, with its arguments in `args`; shell strings are
  refused.
- An `http` or `sse` entry accepts only `url` and `headers`. The URL uses `http` or
  `https` and carries no credentials or query string.
- Every `env` and `headers` value must be exactly a `${NAME}` environment-variable
  reference. Literal secrets are refused, and previews show variable names, never values.

`mcp discover` lists each accepted server with its transport, command or URL and the
variables it references, and each rejected entry with its reason. `mcp install` and
`mcp remove` always print the preview; without `--yes` they stop with an error and run
nothing. The preview flags the risk: Claude Code starts the server and sends it what the
agent passes. `mcp status` reports `installed` only when `claude mcp get` shows the
server at user scope, and `unknown` with the reason otherwise. Agent Depot keeps no MCP
record of its own.

## Profiles

A Profile carries your portable user-global choices to another machine: Source
discovery choices, Skill selections, App recipes and Package selections. It never
carries installed state or approvals. Export and import are available on the command
line and in the TUI Profile view (see [Profile workflow](#profile-workflow)).

### Export a Profile

Export portable choices to another machine, or keep them in git:

```sh
agent-depot export > profile.json
agent-depot export --out profile.json
agent-depot export --no-apps --source <source-id> --skill doctor-md-agents
agent-depot export --no-sources --no-skills --app my-tool --app another-tool
agent-depot export --package git:<source-id>::pi:.
```

**Choose what to export.** Everything portable is selected by default.

- `--no-sources`, `--no-skills`, `--no-apps` and `--no-packages` exclude a block.
- Repeatable `--source <id|url>`, `--skill <path|name>`, `--app <name>` and
  `--package <selection>` restrict each block independently.
- Unknown selections are errors, and so is combining a block's inclusion filter with
  its `--no-*` flag.

**Output.** Stdout contains JSON only; stderr shows the preview and the exclusion
reasons. `--out` requires a new file unless you pass `--overwrite`, which atomically
replaces an existing regular file. Directories and symlinks are never replaced, and
overwriting creates a new file, so it does not keep the original's permissions, owner
or hard links. An export that selects nothing writes nothing (the CLI reports an error).

**What a Profile contains.**

- Canonical Git URLs with their discovery inclusion.
- Individual Skill selections with their recorded version policies, Hosts and user
  methods.
- Complete App recipes, including recipes for other platforms.
- Package selections as declarations only, with their full Source origin, Host
  coordinates and version policy.
- In a v2 Profile, optionally identity-only replica intent for Skills, Apps and Packages
  confirmed installed on the exporting machine. These entries carry no installed state,
  receipts, approvals or local paths.

The current parser reads legacy v1 files, and older v1-only readers reject v2 files. CLI
export always writes `included: true`. Discovery choices are transient, while the TUI
may pass explicit inclusion choices to the shared export core.

Export neither refreshes Sources nor runs lifecycle commands. To determine the current
replica intent, it may run the existing approved App version probe and read-only Package
inspection. Unknown state is not treated as installed, and inspection does not reconcile
records. Package receipts never travel in a Profile.

**What export excludes.** Local paths and obvious credentials are not portable. Agent
Depot excludes non-portable and invalid items with reasons, as well as unmanaged and
App-owned Skills, project Skills, installation locations and evidence, approval
receipts, installed-App state, pending updates, and Package receipts and installed
state. The recipe portability checks on free text are conservative. Review a Profile
before you share it: Agent Depot cannot detect arbitrary secrets automatically.

### Import a Profile

Preview first, then confirm the same selection:

```sh
agent-depot import profile.json
agent-depot import profile.json --yes
agent-depot import profile.json --no-apps --skill doctor-md-agents --yes
```

Import uses the same independent block and name filters as export, including
`--no-packages` and `--package <selection>`. It reports each entry as **add**,
**same** (skipped) or **conflict** (difference shown, skipped). Without `--yes`, it
writes nothing. It never replaces existing choices or conflicting files. A Profile
produced by a newer Agent Depot version gives a warning, not an error.

**Order of confirmed additions.**

1. Source registration.
2. User-global Skills, through the normal refreshed install previews and safety checks.
3. App recipes.
4. Package selections.

Recorded Hosts, version policies and user methods are kept. Even without `--yes`, each
add-Skill preview shows its Source, Hosts, version policy and the full argv of every
user-provided method, marked as running only after confirmation. The normal install
preview still appears before execution. Each failure is reported independently and the
remaining items continue; any failed item makes the command exit non-zero.

**Packages.** A Package selection is a selection only. Import replays it through the
flow's `select` action, which writes a receipt for that action alone, and its
declaration carries no argv. No install or update is authorized and no Host command
runs, so import never installs a Package.

**Apps.** Recipes, including those for other platforms, arrive **unapproved** in
`apps/`. Import never installs Apps and never runs recipe commands. Review and approve
the applicable recipes with `agent-depot app approve <name> --yes` before you use their
lifecycle commands.

- A same-name destination recipe blocks the import only when its platform overlaps the
  incoming recipe's platform. Equal platforms overlap, and a missing platform overlaps
  every platform. Recipes with disjoint platforms can both be added.
- A Profile cannot contain same-name recipes whose platform applicability overlaps.
- An invalid recipe JSON uses its raw name and platform for the same check. Files of
  unknown name are reported with read and parse details without blocking unrelated Apps.

**Sources.** Source discovery inclusion stays a transient frontend choice, not a
persisted change to an existing Source. Skills carry their own Source identity, so
leaving out their Source block does not force a registration. The preview names the
unregistered Sources that will be fetched without being registered. Existing Source rows
explain when discovery inclusion differs but is not imported.

## Interactive TUI

```sh
agent-depot tui
agent-depot tui --project <path>
```

The TUI is an [Ink](https://github.com/vadimdemedes/ink) (React for terminals) front
end over the same operations as the CLI. `--project <path>` opens it on that project
directory.

**Requirements and screen.**

- It needs Node.js >= 24 and an interactive terminal; otherwise `tui` fails with an
  error.
- It uses the terminal's alternate screen and returns to the previous screen when you
  quit. It adjusts to terminal resizing.
- The bordered header shows the running package version and all five numbered views.

**Navigation.**

- Switch views with `1`-`5` or Tab/Shift+Tab. Quit with `q` (not while a prompt is
  open).
- Lists scroll when they are taller than the terminal. In Sources, Catalog,
  Installations and Updates, `j`/`k` or the arrows move one row, and `PageUp` and
  `PageDown` move by one visible page.
- In Catalog and Installations, the steps of an action are drawn without the list, which
  returns when you finish or press `Esc`. A result that does not fit says how many rows
  are left out.
- The Xeo palette distinguishes resource roles and status; `y` confirmations are bold
  green.
- Use a terminal at least 40 columns wide to review Profile export notes. At 24 columns,
  the app header tab and note title clip.

**Catalog behavior.**

- Once a Git Source has a [category](#source-categories), the Catalog of all Sources
  starts with the categories, `Uncategorized` last, each with its number of Sources;
  open one to see its repositories. The built-in Source is under `Uncategorized` and Apps
  stay at the end. A Catalog of one Source shows no categories until `s` widens it. On a
  category row, `space`, `a` and `i` (with nothing marked) say where to press them. The
  category is chosen in Sources or with `source category`, not here. When the category
  file cannot be read, the Catalog warns and lists the Sources without categories.
- Under each repository the Catalog groups its Packages, Skills, agents and MCP
  servers. Agents and MCP servers are those the `agent discover` and `mcp discover`
  commands offer, plus those an installable Package brings; files in other folders
  and rejected files are not listed. A badge and a line below the list name the
  Package that brings a row, and such a member is installed only with it. A name
  offered both loose and by a Package is one row. A Codex or OpenCode agent never
  merges with a Package's agent. Commands, URLs, arguments and variable values are
  not shown, and opening the Catalog runs no Host command.
- `i` installs a loose agent, or adds a loose MCP server to Claude Code. An installed
  agent leaves the Catalog and the Agents view (`6`) manages it; one whose file is
  missing stays listed. An MCP server stays listed, because knowing its state takes a
  Host command.
- Catalog groups show repository names instead of opaque Git IDs. Catalog and
  Installations start with all groups collapsed. Use Enter or the right arrow to open a
  group. A Catalog filter automatically expands matching Sources and
  lists only the Packages whose name matches.
- The Catalog reports unavailable Sources individually and keeps the other Sources
  browsable. To create a missing copy, go to Sources (`1`) and refresh with `r`.
  Opening the Catalog never refreshes a Source. It uses the network only when a copy
  exists but lacks the ref or a manifest it has to read.

### Views

| View | Purpose |
| --- | --- |
| 1 Sources | Git Sources (their skills and Packages) and user-owned App recipes in one list, with `skills`/`app` kinds and contextual actions. |
| 2 Catalog | Available Skills and Packages, the MCP servers and the not yet installed agents of each Source, plus applicable approved App recipes verified as not installed. App installation has a separate preview and confirmation. Invalid or unapproved recipes remain in Sources; unknown App state is never treated as absence. Host-confirmed installed Packages are hidden; selected-only or unknown-state Packages remain visible. Package-owned Skills keep their existing behavior. |
| 3 Installations | Confirmed installed Apps, managed Skill installations (user-global and project), Package selections with Host membership and version evidence shown separately, and unmanaged user-global Skills. App installation records remain visible if recipe approval later expires, but recipe actions still require current approval. |
| 4 Updates | Managed Skills in project and user-global scope, plus user-global installed Apps and Packages with a newer version available. Unknown or unverified Apps are not treated as installed. |
| 5 Profile | Export or import portable user-global choices. See [Profile workflow](#profile-workflow) for the complete checklist and file-picker steps. |
| 6 Agents | Agent definitions offered by every registered Source and the managed ones. It has no header tab, so the 80-column header stays on one row; press `6` to open it. |

Keys per view (prompts also accept `Esc` to cancel and `y`/`n` to confirm):

| View | Keys |
| --- | --- |
| Sources | `j`/`k` move through Git Sources and App recipes. `Enter` opens the Catalog for a Git Source or previews/approves an App recipe. Approval does not install the App. `n` adds a Git Source or guides recipe authoring; `r` refreshes Sources or reloads recipe status; `d` removes. `space`/`a` mark Git Sources only. Once a listed Source has a [category](#source-categories), Git Sources appear under category headers, `Uncategorized` last. `c` opens a picker for the marked Git Sources, or the highlighted one: it shows the repository and its Skill names (or their names, for several), then the categories, `New category…` and `No category`; `j`/`k`, arrows and PageUp/PageDown move, `Enter` applies at once and `Esc` leaves without a change. The picker also opens after `n` adds a new Git Source; `Esc` skips it. Renaming and removing categories stay in the CLI. Refresh previews show every selected Source; review every physical row before `y`. `n` cancels. |
| Catalog | `Enter`/arrows expand and collapse, `space` marks the highlighted loose Skill, `a` marks or clears the visible loose Skills in its Source, and `i` starts installation for marked Skills or the highlighted Skill, Package, or verified-absent approved App. A Package opens the same paged panel as in Installations; confirm an App install separately with `y`. A colliding install asks for `s` skip, `o` overwrite or `r` install under a new name before writing anything; `r` checks the name and previews the alias install, and applies only to that Skill. On a loose agent or MCP server row, `i` installs only that row, never the marked Skills: it refreshes the Source, shows the preview that `agent install` or `mcp install` shows, and writes the agent file or runs the `claude mcp` command only on `y`; `n` or `Esc` cancels. A different agent file already there is replaced only through the overwrite question. On a row that only Packages bring, `i` names the Package to install it with; `space` and `a` mark Skills only. `/` filters by name (and by description for Skills and loose agents) and `s` widens a Source view to all Sources. Marks in other Sources remain unchanged; Skills hidden by the filter are not installed. |
| Installations | `Enter`/arrows expand and collapse. On user-global rows, `u` starts an App or managed Skill uninstall, or removes an unmanaged Skill; project Skills cannot be removed. `h` or `i` adds Hosts to a user-global Skill installation, and `A` or `Enter` adopts an unmanaged Skill. `space` marks a leaf and `a` marks all visible leaves; bulk actions skip project installations with a reason. On an App row, `u` previews uninstall and `h` selects setup/teardown; changed recipes must be approved again before commands run. On a Package row, `i` previews the frozen install plan and runs it, approving the receipt first when it is missing; `Enter` approves the install declaration only, `U` updates, `u` uninstalls, and `f` forgets the selection record. Each of these opens its own panel, which pages when it is taller than the terminal: arrows or PageUp/PageDown move by a visible page, `j`/`k` by one row, and `Review N of M` with the row window shows where you are. `y` and `n` answer from any page. Package rows are not markable for bulk actions. |
| Updates | Updates are grouped by Source, with Packages and Skills below each Source and Apps last; every group starts collapsed. `→`/`←` and `Enter` expand and collapse a group, and `←` on a row selects its group. `space` marks an update, or every available update in the highlighted group, even when it is collapsed. `a` marks all available updates, and `t`/`p`/`g` selects all, project, or user-global scope. `u` previews the marked rows from anywhere, and `Enter` on an update row does too; neither applies updates. `r` checks again, and `Enter` or `→`/`←` on the "cannot be checked" line fold or unfold it. In a preview, arrows or PageUp/PageDown move by a visible page and `j`/`k` move one row. Review every row before `y`; `n` cancels. Unknown rows are informational. Packages and Apps are user-global only; Packages need action approval before update execution. |
| Profile | Press `e` to export or `i` to import. See [Profile workflow](#profile-workflow) for navigation, selection, previews, and cancellation. |
| Agents | `j`/`k` move. `i` or `Enter` on an offered definition refreshes its Source and previews the install; `u` on an installed one previews its removal. `y` confirms what the preview shows, including an overwrite or the removal of a modified file it names; `n` cancels. `r` reloads. |

### Profile workflow

The Profile view transfers portable user-global choices. It does not transfer
installed state or approvals. Export and import begin in the project root, unless
the application supplies another start directory.

#### Export

1. Press `e` in the Profile view to build and open the export checklist. Its
   collapsed **Sources** group contains nested Source, Skill, App, and Package
   choices; resource rows show their Source identities. **Installed replicas** and
   **Export notes** are separate groups.
   Expand or collapse a group with `Enter` or the arrow keys. `Enter` on an
   export note opens its details; it never starts an export.
2. Use `j`/`k` or the arrows to navigate, `space` to toggle a selectable row,
   and `a` to select all or clear all. Excluded items and informational rows
   cannot be selected. Press `e` on any row to export the whole marked selection. If no portable
   resource is selected, nothing is written. Press `Esc` to leave the checklist.
3. Choose a destination folder. Move with `j`/`k` or the arrows, press `Enter`
   to open a folder, or select **Use this folder** to choose the current one.
   Use Left or Backspace to go to the parent. Press `p` to show the full
   directory path, which scrolls with `j`/`k` or `PageUp`/`PageDown` when it is
   taller than the terminal; press `p` again to return to the listing. On a
   short terminal the picker shortens the path and the key hints to one line
   each so the folder list stays visible. `Esc` returns to the checklist.
4. Edit the file name. The default is `agent-depot-profile.json`. `Ctrl+U`
   clears the name, and a name without an extension gets `.json`. The editor
   shows the folder, the name and the destination; on a short terminal a long
   folder or destination keeps its end behind a `…` (the confirmation in the next
   step shows the whole destination). Press `Enter` to review it. If the path
   already exists, including a symlink, the view reports an inline error and
   lets you choose another name; export never overwrites. `Esc` returns to the
   folder picker.
5. Review the export preview, including exclusions and warnings. Use `j`/`k`
   to move one row and the arrows or `PageUp`/`PageDown` to move by a visible
   page. Press `y` to write the new file, `n` or `Esc` to cancel and return to
   the name editor. Results show the final path.

#### Import

1. Press `i` in the Profile view to open the file picker. It initially lists
   `.json` files and folders. Press `f` to show every file, `f` again to filter
   back to `.json`. Navigate with `j`/`k` or the arrows, use `Enter` to open a
   folder or select a file, and Left or Backspace to go to the parent. Press
   `p` to show the full directory path (it scrolls with `j`/`k` or
   `PageUp`/`PageDown` when it is long) and `p` again to return. `Esc` returns
   to the Profile view.
2. The selected file is parsed and previewed. If it is invalid or cannot be
   read, an inline error appears and the picker stays open so you can choose
   another file. The import list is grouped: additions by Source (App recipes in
   their own group), then **Unchanged** entries (collapsed, skipped) and
   **Conflicts** (skipped, each with a one-line reason). Each row says what
   importing does, and only additions can be selected. Use
   `space` to toggle a row, `a` to select all additions or clear them, and
   `Enter` to preview the selected additions. Press `Esc` to return to the
   Profile view.
3. Review the exact import preview. Use `j`/`k` for one row and the arrows or
   `PageUp`/`PageDown` for a visible page. Press `y` to apply the selected
   additions, or `n`/`Esc` to cancel and return to the import list. Each result
   is reported; an item failure does not stop the remaining additions.

Imported recipes remain unapproved. Import does not install Apps or Packages or
run Host commands. Replica entries describe identity on the exporting machine
only. They do not confer approval or installed state.

### Previews

Scrollable previews elsewhere in the TUI show every declaration and execution term. Use `j`/`k` to move one row, or the arrows and `PageUp`/`PageDown` to move by a visible page. App, recipe, Sources refresh and Updates previews accept `y` only after every physical row has been displayed, and resizing one requires reviewing any rows not yet displayed. Package panels and Profile confirmations show the same row window and accept `y`/`n` from any page.

### Safety model in the TUI


- Nothing is written before a preview and an explicit `y`. Exposing a skill to an
  additional Host needs a second, separate confirmation, like `--confirm-additional-host`.
- A Skill that collides with different existing content is not written by `y`: the
  preview shows the collision and the overwrite plan, with every replaced path, its
  `.agent-depot-backup-*` backup and the link action, or the stated refusal for an
  unsafe target or for a path another managed Skill owns. You then press `s` to skip
  that Skill without changing anything or `o` to overwrite it as previewed. A batch
  asks once per colliding Skill and installs the others as usual; a refused collision
  offers only `s`, and an overwrite never replaces what the same batch just adopted
  for another Skill.
- An install refreshes its Git Source before the preview, so the content you
  confirm is the content that is applied. The Updates view refreshes
  the Git Sources in use when you enter it and on `r`.
- A Package action previews the frozen declaration and the exact Host commands.
  When the action's receipt is missing, the first `y` approves it and a second `y`
  runs the Host command; an already approved action runs on the first `y`. `n` or
  `Esc` at either gate cancels without approving or running anything. Listing and
  reloading Packages never run a Host command.
- The built-in Source is fixed: it is shown as an unselectable row and cannot be
  refreshed or removed.
- Removal is user-global only. Project installations are listed, but project
  uninstall is not supported (`u` on a project row shows a message).
- Unmanaged skills are removed only from the paths listed in the preview. A symlink
  is removed as a link; its target is never touched.
- Batch installs and removals apply item by item; one failure does not stop the
  others and each item reports its own result.

## Pi agents panel

Agent Depot also contains a Pi extension with an `/agents` panel. It displays agent status, activity and measured usage from a connected provider, placing running agents first and newer agents before older ones. This is a Package, not a Skill or App. Installing it alongside pstack requires the coordinated snapshot adapter to avoid duplicate `/agents` commands; without a provider, it reports unavailable data. See [installation and provider details](docs/pi-agents-panel.md).

## Configuration and cache

Agent Depot stores the Source catalog and the user-global installation records together
in one state file:

| Platform | `sources.json` |
| --- | --- |
| Linux and other Unix | `$XDG_STATE_HOME/agent-depot/sources.json`, or `~/.local/state/agent-depot/sources.json` when `XDG_STATE_HOME` is unset. |
| Windows | `%APPDATA%/Agent Depot/sources.json` (falling back to the user `AppData/Roaming` directory). |

Git copies are cached separately from the catalog:

| Platform | Git cache |
| --- | --- |
| Linux and other Unix | `$XDG_CACHE_HOME/agent-depot/git-sources`, or `~/.cache/agent-depot/git-sources`. |
| Windows | `%LOCALAPPDATA%/Agent Depot/git-sources`. |

App recipes live in an `apps/` directory next to `sources.json`, with their approvals and
records in sibling directories; see [Apps](#apps). Package selections (`packages.json`)
and managed Agent definitions (`agents.json`) are recorded in the same directory.
Source categories are kept in `source-categories.json`, also next to it.

## Recovery and doctor

`agent-depot doctor` diagnoses common breakage. It is read-only unless you ask it to
repair:

```sh
agent-depot doctor
agent-depot doctor --json
agent-depot doctor --fix
```

**What it checks.**

- The npm global installation: a missing `agent-depot` shim, staging directories left
  by an interrupted install, and several copies on PATH.
- Source and Package state files, the Source category file, and Source caches.
- Dangling Skill links in `~/.agents/skills` and `~/.claude/skills`.
- Invalid App recipes.
- Missing Pi or Claude CLIs.

Doctor reads local files only. It uses no network, does not refresh Sources and runs no
Host CLI.

**What it reports.** Each finding is an `error` or a `warning` with a next action,
grouped by area. `--json` prints
`{ "ok", "findings": [{ "area", "id", "severity", "message", "action" }] }`. The exit
code is 1 when any finding is an error and 0 otherwise.

### Repair with `doctor --fix`

`agent-depot doctor --fix` previews the repairs it can make and changes nothing until
you rerun it with `--yes`.

Each repair removes one path:

- a stale Source, Source category or Package state lock;
- an interrupted clone left in the Source cache;
- a corrupt Source copy (the next `source refresh` downloads it again);
- a dangling Skill link in `~/.agents/skills` or `~/.claude/skills`;
- an npm staging directory.

Doctor re-checks each removal just before it runs. The path must still be inside the
directory where the finding was made, must be reached through no link, and must have the
same type as in the preview. Otherwise the removal is refused. Links are unlinked, never
followed. These checks happen within one run, and `doctor` does not detect a concurrent
`agent-depot` process, so stop other `agent-depot` processes before you confirm.

Doctor does not repair these findings, and each keeps its manual next step: invalid
state files, invalid App recipes, a missing shim, several copies on PATH and missing
Host CLIs. After repairing, it diagnoses again and lists what remains.

### When the `agent-depot` command is missing

If the global `agent-depot` command is missing, you cannot run it, so repair from
outside:

```sh
npx @iseoane/agent-depot@latest doctor --fix
npm install --global @iseoane/agent-depot@latest
```

For an interrupted Skill replacement, see the recovery steps in
[Overwrite with a backup](#overwrite-with-a-backup).

## Limitations

- Packages support only the Pi and Claude Code Hosts in V1. Codex and OpenCode plugins,
  npm-sourced Pi packages, project-scoped Packages and external Claude marketplace
  sources are deferred. Agent Depot refuses a fixed-version Claude selection. See
  [Packages](#packages).
- Agent definitions and MCP servers are user-global only. MCP servers support only Claude
  Code, and Agent definitions are not supported for Pi. Profiles do not carry either.
  See [Agent definitions](#agent-definitions) and [MCP servers](#mcp-servers).
- Skill removal and uninstall support user-global installations only. Agent Depot can
  list and update project installations but not remove them.
- Sources must be Git repository URLs that use `git:`, `http:`, `https:` or `ssh:`, and
  a confirmed refresh needs network access, as does the first download of a Skill's
  files. See [Sources](#sources).
- A Skill file can be at most 16 MiB and a Skill tree at most 32 MiB. Agent Depot refuses
  a Skill with a larger file and names the file, its size and the limit, and refuses a
  larger tree and states its total size and the limit. Agent Depot reads the sizes from
  the Git listing before it reads any content, so this holds for any file size. A Skill
  that cannot be read shows under "cannot be checked".
- Agent Depot cannot preview or roll back the side effects of delegated commands (Skill
  methods, App recipes and Package Host commands).

## Development

From a source checkout, build and run the CLI directly:

```sh
pnpm install
pnpm build
node dist/src/cli.js --version
pnpm test:skills
```

`pnpm test:skills` runs the Python standard-library tests from `tests/skills/`. It
starts a separate Python process for each bundled Skill and sets
`PYTHONDONTWRITEBYTECODE=1`, so the tests do not create bytecode files in the Skill
directories.

### Static analysis

[Fallow](https://docs.fallow.tools) 3.30.0 runs through `npx --yes fallow@3.30.0`
(pinned, no dependency installed) and reads `.fallowrc.json`, which defines the
entry points and the module-layer boundaries (`cli` -> `tui` -> `application`
-> `core` -> `infrastructure`; imports may only point downward, and `cli` may
also use the lower layers directly). `scripts/**` forms an isolated `tooling`
zone. Every source file must belong to a zone; App and Profile modules sit in
`application`, except `atomic-file.ts` in `infrastructure`.

- `pnpm audit:dead-code`: unused files, exports and dependencies, plus
  boundary violations. Must be clean.
- `pnpm audit:dupes`: code duplication (threshold 6%).
- `pnpm audit:health`: complexity and CRAP scores using real coverage; fails
  when the health score drops below 85.
- `pnpm audit:all`: runs the three checks in order.
- `pnpm test:coverage`: runs the tests with built-in V8 coverage
  (`NODE_V8_COVERAGE`, source maps) into `coverage/v8`, which Fallow reads.
  It rebuilds `dist/` with source maps; no extra dependencies are needed.
