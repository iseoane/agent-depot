# Agent Depot — Product Specification

**Status:** Functional V1 specification closed; technical implementation details remain open.

Agent Depot is a cross-platform CLI for discovering, selecting, installing, updating, and removing portable directory-based skills across supported coding-agent hosts and project or user-global scopes, and for managing user-global Apps through user-declared recipes and host-native Packages through their own host CLIs.

## V1 at a glance

| Decision | V1 direction |
|---|---|
| Interface | CLI and existing TUI; Apps extend existing views. |
| Runtime | TypeScript on Node.js. Minimum supported Node.js version is open. |
| Package workflow | pnpm preferred; retain npm compatibility. |
| Invocation | Support `pnpm dlx` and `npx`, plus persistent global installation. |
| Platforms | Linux and Windows. |
| Hosts | Pi, Claude Code, Codex, and OpenCode. The user chooses compatible hosts for each operation involving skills. |
| Confirmed V1 resource scope | Portable directory-based skills, user-global Apps with user-declared recipes, and host-native Packages delegated to their own host CLIs. Agent definitions and MCP servers remain deferred as independently managed categories. |
| Package V1 hosts | Pi and Claude Code. Codex and OpenCode plugins and npm-sourced Pi packages stay recognized but deferred. |
| Selected V1 skill format | “Solo SKILL.md portable”: a managed skill is a portable directory containing `SKILL.md` with required `name` and `description` metadata. Pi-only standalone Markdown skill files are not managed in V1. |
| Canonical skill paths | New project-scoped skill installations use `.agents/skills`; new user-global installations use `~/.agents/skills`, including when Claude Code is the only selected host. For Claude Code, create a symlink entry under `.claude/skills` or `~/.claude/skills` pointing to the canonical skill directory. `install --as <name>` replaces the Source folder name with a lowercase kebab-case alias: it names the canonical folder and the Claude link, rewrites only the `name:` frontmatter value of `SKILL.md`, and records the alias with the Source and installed digests. A matching pre-existing skill is adopted in place and its actual location is tracked; later exposure at an additional host location requires explicit confirmation. If symlink creation fails, including on Windows, stop that target operation with actionable guidance; do not create a duplicate managed copy. |
| Built-in resources | The built-in first-party collection is available without external registration and is selectable as a Source. It is read-only through the app and package-owned: package releases expose newer content, while users can select/install/update its Skills and Agent Depot changes installed copies only through the normal update batch. |
| Source catalog | External Sources can be added by URL, listed, and refreshed at the same stable URL. Sources are registered globally and reusable across projects; no external Sources are preconfigured by Agent Depot. The catalog and user-global installation state live in one per-user JSON file. |
| Project selection | A versionable `agent-depot.json` at the project root records selected skills and version policies. It contains enough source and skill identity to resolve on a fresh machine. |
| Install scopes | Project and user-global installations are independent, including their installed-version state. |

## Design principle

Keep the V1 architecture as small as possible while satisfying the agreed requirements. Prefer direct, explicit handling over general-purpose extension frameworks; add abstractions only when concrete supported cases require them.

## Core concepts

- **Source:** An upstream repository or location from which skills can be discovered. This includes Agent Depot's built-in first-party collection and external Sources. Users can add external Sources by URL, list registered Sources, and refresh a Source at the same stable URL. Changing the URL/ref creates a new Source identity rather than editing in place; existing selections must be explicitly migrated before the old Source is removed. The built-in collection is selectable as a Source without external registration.
- **Built-in resource:** A first-party skill in the package-owned, read-only-through-the-app built-in catalog, available without external Source registration. Users can select, install, and update its Skills; package releases change the catalog, and Agent Depot changes installed copies only through the normal update batch. In V1, its version is the Agent Depot package version.
- **Managed resource:** A selected skill, App, or Package that Agent Depot tracks for installation and updates.
- **Resource category:** A classification selecting the resource-specific discovery and lifecycle rules. Skill, App, and Package are confirmed V1 categories; agent definitions and MCP servers remain deferred as independently managed categories.
- **Skill:** A portable directory containing `SKILL.md` with required `name` and `description` metadata, optionally accompanied by supporting files. Pi-only standalone Markdown skill files are not managed in V1.
- **Skill target mapping:** The shared canonical skill directory is used for project and user-global installations. When Claude Code is selected, a symlink entry exposes that canonical directory through Claude Code's documented skill location; this may also expose the skill to Pi, Codex, or OpenCode even when only Claude Code was selected.
- **Installation method:** The official upstream method or a user-provided method for installing or updating a skill.
- **Project manifest:** The versionable `agent-depot.json` file at a project's root, identifying selected project skills by source and skill/path, with a version policy and optional user-provided install/update commands when no upstream method is available. Command fields must not contain secrets. V1 allows one custom command per method, with no OS-specific variants; commands must work on both Linux and Windows. The manifest must be usable without first registering its sources in the current user's global catalog.
- **Global state file:** One JSON file in the standard per-user configuration location. It holds globally reusable sources, user-global managed-skill records, and any user-provided methods for user-global installations. `pnpm dlx`, `npx`, and the globally installed CLI share this state.
- **Installation scope:** Either project-scoped or user-global. The same skill installed in both scopes is tracked as two independent installations.

## Requirements

### Apps: delegated lifecycle

Apps are user-global applications managed through user-owned JSON recipe files, not resources discovered from Sources. Recipes declare install, update, uninstall, optional per-Host setup and teardown, and an installed-version command; latest-version lookup is optional. Recipes may differ by platform, with only one applicable recipe per App name in the current environment. Agent Depot ships no built-in recipes and never rewrites user recipes or clones App repositories.

Before any recipe command runs, the user approves the recipe content; a content change invalidates approval. The approval preview shows every argv. Lifecycle steps additionally require an exact-command/environment/App/step preview and explicit confirmation. Approved version and latest-version commands may run without per-run confirmation. Executable commands use validated argv without a shell or credentials and run from the user's home directory; manual steps are shown, never executed. Manual fallback applies only to spawn failure, not a non-zero exit. WSL never runs executables resolved under Windows `/mnt/<drive>/` paths.

The version command is the only installed-version signal. After install or update, record the App as installed only if that check succeeds; after uninstall, stop tracking only if it no longer succeeds or the user explicitly forgets the App. Unknown latest versions are not offered as updates. Apps join the existing update batch, and independent failures do not stop the remaining selected resources.

Agent Depot does not track, snapshot, or verify what an App writes, or edit Host configuration on its behalf. The App's own commands own those artifacts. Optional recipe-declared owned-skill names/globs exclude matching skills from unmanaged adoption/removal; this is a declarative filter, not path verification. Apps extend the existing CLI and TUI Installations/Updates flows without a new tab, top-level mode, or screen. Sources lists Skill Sources and App recipes in one windowed list with a kind column; Catalog and Installations label Source groups by repository name and start them collapsed.

Recipe-directory placement, exact CLI grammar, teardown-before-uninstall behavior, and approval mechanism details remain open in `.scratch/apps/spec.md`.

### Packages: delegated lifecycle

Packages are host-native bundles discovered inside a registered Source, managed as a bundle rather than as loose skills. Agent Depot reads the bundle's own manifest into a typed component inventory, derives the host CLI commands from the typed declaration, runs them through the injectable no-shell command runner after approval, and reads installed state back from the host's own state files. Three owners never overlap: the Source snapshot owns what a bundle is (its manifest bytes, component inventory, and declared version); the host CLI owns installed state, which Agent Depot reads and never writes; Agent Depot owns the selection record and the receipt for what it delegated.

V1 Packages are Pi packages (a `pi` manifest key, or a `pi-package` keyword or a Pi-specific `extensions/` or `prompts/` directory at a repository root, because `skills/` and `themes/` are also other Hosts' defaults) and Claude Code plugins (a `.claude-plugin/plugin.json` bound by an in-repo `.claude-plugin/marketplace.json`). The same repository can be both, as pstack-claude is. Codex and OpenCode plugins and npm-sourced Pi packages stay recognized but deferred.

Commands are derived, never pasted, so nothing user-authored reaches the runner. Approval is a content-keyed receipt plus a per-run confirmation, keyed on a digest of the derived declaration (source, ref, coordinates, manifest digest, and the exact ordered argv). Installed version comes from the host, so `unknown` is a first-class status and is never rendered as `current`. A plan declares its blast radius rather than assuming a command touches one bundle, because a host-wide verb is one line away.

A bundle that carries agent definitions or MCP servers reports them as `host-only` components and lets the host own them wholly; Agent Depot never adopts, removes, names, updates, or configures them. A bundle's own skills never become a second managed copy: the canonical `~/.agents/skills` location and the Claude symlink stay under the Skill engine, and no `package-*` module imports that engine. Ownership is active-only. A bundle reserves its declared Skills only while the user selected it or a host proves it installed, so an unselected or absent bundle leaves its Skills portable. A select or install that would duplicate a managed portable Skill fails with an actionable conflict instead of replacing it. The Package spec and design are in `.scratch/packages/spec.md` and `.scratch/packages/design.md`.

### Discover and select

1. Before discovery, users choose which registered external and/or built-in Sources to scan. Discovery scans only the chosen Sources; registering or refreshing a Source does not auto-select or install Skills. Users can discover skills within a chosen Source or add a specific skill directly. Both paths may be used together. Agent Depot discovers only recognized resource formats; for V1 skills, discovery recursively scans the source repository for valid portable skill directories, recognized only when a candidate directory contains `SKILL.md` with required `name` and `description` metadata. Automatic discovery excludes explicitly lifecycle-marked subtrees from ordinary candidate results, with examples including `in-progress`, `beta`, `deprecated`, and `retired`; it does not delete or modify source content. Pi-only standalone Markdown skill files are not managed. When a repository is unrecognized, the user can specify the skill/path explicitly; this manual fallback does not make an unsupported file format a supported skill. The exact lifecycle marker set and whether explicit path addition overrides the scan filter remain implementation details; source-scan exclusion must not silently select or install anything.
2. Users can add external Sources by URL, list registered Sources, and refresh a Source at the same stable URL. Changing a Source URL/ref creates a new Source identity rather than editing in place; existing selections must be explicitly migrated before the old Source is removed. Users can manage Skills from this project's built-in first-party collection and external Sources. The built-in collection is available without external registration and is selectable as a Source. Its catalog is read-only through the app and package-owned; users may select, install, and update its Skills, package releases change its content, and Agent Depot changes installed copies only through the normal update batch.
3. Registering or refreshing a Source alone does not select or install Skills or enroll all of its Skills in `all`; only Skills selected for management are eligible.
4. Portable directory-based skills, user-global Apps, and host-native Packages are confirmed V1 managed-resource categories. Apps use user-declared recipes, not Source discovery, and Packages are delegated to their own host CLIs. Agent definitions and MCP servers remain deferred as independently managed categories.
5. When a source does not identify a supported skill reliably, Agent Depot asks the user rather than silently guessing or treating a deferred category as a V1 skill.

### Install and track

6. Users can install selected skills for an explicitly chosen compatible host set, in either project or user-global scope. Automation requires an explicit scope; interactive operation may prompt for it. New skill installations use the canonical shared directory for the selected scope; when Claude Code is selected, Agent Depot creates the corresponding Claude Code symlink entry. If symlink creation fails, including on Windows, Agent Depot stops that target operation with actionable guidance and does not create a duplicate managed copy. This shared-path choice may expose a Claude-only selection to Pi, Codex, or OpenCode. A matching pre-existing skill is adopted in place regardless of its location, with that actual location tracked; moving it or creating an additional host-location link or copy later requires explicit confirmation.
7. `all` means all selected skills compatible with the chosen hosts and scope; it never means all content in every registered repository.
8. A skill incompatible with a selected host remains visible with the incompatibility reason and is excluded from `all`; Agent Depot must not install it for that host.
9. The project's root `agent-depot.json` stores selected skills, each skill's source and resource/path identity, version policy, and optional user-provided install/update commands. It contains enough information to resolve skills after cloning on a machine with an empty global catalog.
10. Project and user-global installations maintain independent state and installed versions. An already installed skill may be adopted into tracking without reinstalling when its content exactly matches the selected source, including when it is already installed at a noncanonical location; adoption tracks its actual location and does not replace or move it. If later host exposure requires another location, Agent Depot asks for explicit confirmation before moving the skill or creating an additional link or copy. A same-name skill with different content is a conflict: a managed installation is changed only through `update apply`; an untracked real directory may be replaced only when both `--overwrite` and `--yes` are supplied. Overwrite is refused when any other Source/Skill selection in the same scope manages an overlapping installation path. The exact original directory is retained as a persistent backup within the selected scope and its path is shown; it is not automatically deleted. A project `agent-depot.json` is repository-controlled, so a project-scope installation at a noncanonical location is updated or removed only after strict validation (real directories without symlinks, a directory named after the Skill whose `SKILL.md` declares that name, not inside `.git`, not the project root, not an ancestor of another tracked installation) and explicit confirmation of that exact path (shown in the preview as a project-relative path): `--yes` alone is not enough, and `update apply` additionally requires one `--confirm-path <relative-path>` per non-canonical path, matching the shown path exactly; a `--confirm-path` value that matches no pending non-canonical path is an error, and canonical and user-global installations need no `--confirm-path`; otherwise the operation fails closed. User-global records come from Agent Depot's own state file and are trusted. Symlinks, special files, ambiguous Claude targets, backup/install path overlap, and preview-to-mutation identity/content races fail closed. Rollback verifies backup and replacement identity/content before deleting the replacement. This is the strongest portable filesystem protection available, not an atomic cross-process compare-and-swap: an external writer may still race after the final check, so concurrent writers are not serialized or falsely claimed safe. Filesystem or selected-scope state persistence failure restores the original directory in-process; a process crash during the move window is not automatically recovered. Manual recovery uses the retained `.agent-depot-backup-*` directory: inspect the target and backup, restore the backup to the intended installation path, and rerun.
11. Agent Depot uses the skill's applicable upstream installation method when available. If a user-provided method is needed, store it alongside the skill in `agent-depot.json` for project scope or the global state file for user-global scope. V1 allows one custom command per method, with no OS-specific variants; commands must work on both Linux and Windows and must not contain secrets.
12. Before executing an external skill command supplied by a user or skill source, Agent Depot shows what will run and requires explicit confirmation.

### Check and apply updates

13. Users can select a fixed version or `latest` as the version policy for a skill installation.
14. Agent Depot checks installed skills for a newer version and presents available updates together, rather than prompting one skill at a time. If version status cannot be determined, it reports the status as unknown and does not present the skill as an available update. For built-in skills, the V1 version is the Agent Depot package version: a package release exposes newer built-in content, but the package-owned catalog is read-only through the app and Agent Depot changes installed copies only through the normal update batch.
15. From that batch, users can choose to update all available skills or a selected subset. Updates use each skill's applicable method and respect its configured version policy. If an independent skill update fails, Agent Depot continues with the remaining selected skills and summarizes successes and failures.
16. `pnpm dlx`, `npx`, and a persistent global installation use the same single per-user JSON catalog/configuration file, so changing invocation mode does not create a second inventory.
17. Updating or removing Agent Depot itself is delegated to the package manager used to install the persistent CLI; Agent Depot does not require a separate self-updater.

### Remove sources, skills, and Agent Depot

18. Removing a registered source does not uninstall its skills automatically.
19. When removing a source, Agent Depot lists dependent skills that remain installed and lets the user keep all, uninstall selected skills, or uninstall all. Installed skills kept after source removal remain tracked in the catalog; updates can resume if the source is registered again or another method is configured.
20. Skill uninstallation requires explicit confirmation.
21. When uninstalling Agent Depot, the user can independently choose whether to remove the persistent CLI, managed skills, and catalog/configuration data. The default is to preserve managed skills and catalog/configuration data.
22. An explicit `uninstall --unmanaged-skill <exact-global-path> --yes` may permanently remove selected unmanaged real Skill directories only below supported user-global roots. The preview shows exact paths and warns that recovery is not guaranteed; selection rejects transient/backup paths, symlinks or unsafe trees, invalid top-level Skill metadata, every managed record and canonical/Claude alias overlap, and content or identity drift. No Source lookup or project scope is used. Managed installation records are reread immediately before each destructive removal and any observed change fails closed; cooperating source-state operations are serialized, but non-cooperating filesystem/process races remain unavoidable and uncertain staging outcomes preserve the staged path.

## Acceptance checks

- Apps use user-declared recipes and confirmed lifecycle commands, with installed state verified by their version command and updates included in the shared batch; no App repository cloning, built-in recipes, or artifact tracking occurs.
- Packages are discovered inside a registered Source from the bundle's own manifest, with a typed component inventory per host format and a dual-format repository yielding one descriptor per host. Host CLI commands are derived from the typed declaration and run through the no-shell runner only after approval; installed state is read from the host's own state files and `unknown` is reported rather than guessed. Agent definitions and MCP servers surface as `host-only` components and stay deferred. A bundle's own skills never become a second managed copy, and they are reserved only while the bundle is selected or proven installed, so an unselected bundle's Skills stay installable on their own.
- After the user chooses one or more registered external and/or built-in Sources, discovery scans only those Sources and exposes skills in recognized formats without silently selecting all of them; portable skills are recognized only when their directory contains `SKILL.md` with required `name` and `description` metadata, and Pi-only standalone Markdown skill files are excluded. Automatic discovery excludes explicitly lifecycle-marked subtrees, such as `in-progress`, `beta`, `deprecated`, or `retired`, without deleting or modifying source content. If none are recognized, the user can specify a skill/path explicitly, without making an unsupported file format a supported skill; the exact marker set and whether explicit path addition overrides the scan filter remain open, and exclusion never silently selects or installs anything.
- External Sources can be added by URL, listed, and refreshed at the same stable URL. Changing a URL/ref creates a new Source identity rather than an in-place edit; existing selections must be explicitly migrated before the old Source is removed. Registering or refreshing a Source does not auto-select or install Skills.
- Agent Depot preconfigures no external Sources. The built-in catalog is available without external registration and is selectable as a Source; it is read-only through the app and package-owned. Users can select, install, and update its Skills, package releases change its content, and Agent Depot changes installed copies only through the normal update batch.
- A selected skill can be newly installed for a chosen compatible host and project/global scope, using `.agents/skills` or `~/.agents/skills` as the canonical path; when Claude Code is selected, its `.claude/skills` or `~/.claude/skills` entry is a symlink to that canonical directory, without implying that Claude Code natively scans `.agents/skills`. `install --as <name>` installs under a lowercase kebab-case alias instead of the Source folder name, names the Claude link after it, rewrites only the `name:` frontmatter value of `SKILL.md`, and keeps the alias with the Source and installed digests. If symlink creation fails, including on Windows, the target operation stops with actionable guidance and no duplicate managed copy is created.
- An already installed skill is adopted in place without reinstalling when its content exactly matches the selected source, including at a noncanonical location, and its actual location is tracked. Moving it or creating an additional host-location link or copy requires explicit confirmation; a managed installation is changed through `update apply`, while an untracked real-directory conflict requires both `--overwrite` and `--yes`. Overwrite is refused when another same-scope Source/Skill selection manages the installation path or an overlapping path. The exact original tree is retained at a displayed persistent backup path within the selected scope; unsafe or ambiguous targets, backup/install path overlap, and target identity/content races fail closed, and filesystem or manifest/global-state persistence failure restores the original in-process. A process crash during replacement is not claimed to have automatic recovery; manually inspect and restore the retained backup before rerunning.
- A project's root `agent-depot.json` can resolve its selected skills and optional user-provided install/update methods on another machine without pre-registering its source URLs globally; custom commands are portable across Linux and Windows, and commands are previewed and require confirmation before execution.
- `all` affects only selected skills compatible with their hosts and scope; incompatible skills remain visible with a reason and are not installed.
- An update check presents all available newer skill versions together and allows all-or-subset selection; skills whose version status is unknown are identified separately, not treated as updateable.
- A package update exposes a newer version of each applicable built-in skill without silently changing installed copies; the normal skill update batch is required to update them.
- Removing a source preserves installed dependents unless the user selects them for uninstall.
- If one selected skill fails to update, independent selected updates still proceed and the final summary identifies the failures.
- Invocations via `pnpm dlx`, `npx`, and the global CLI observe the same user catalog/configuration.
- Uninstalling Agent Depot preserves skills and user data by default and asks separately about each removal category; explicitly selected unmanaged global Skills use exact-path preview, fail-closed race checks, same-parent staging, and permanent deletion only after `--yes`.
- The CLI works on Linux and Windows for the supported V1 skill/host combinations.

## Explicitly later or out of scope for V1

- New App-specific TUI tabs, top-level modes, or screens; Apps extend the existing TUI.
- Agent definitions and MCP servers as independently managed categories. A Package may carry them as `host-only` components, but Agent Depot does not manage them.
- Built-in or Source-declared App recipes, cloning App repositories, tracking/snapshotting/verifying App-written artifacts, and editing Host configuration on an App's behalf.
- Project-scoped Apps, per-project App steps, and executing shell strings; manual App steps are displayed, never executed.
- Pi-only standalone Markdown skill files; V1 manages only portable skill directories containing `SKILL.md`.
- Silent execution of third-party commands.
- Automatically enrolling every skill from a registered source in `all`.
- Agent Depot implementing its own update mechanism instead of relying on the package manager.

## Open design decisions

These do not block the closed functional V1 direction, but must be resolved before implementation:

1. Minimum supported Node.js version and package name/registry publication details.
2. `agent-depot.json` and global state JSON schemas, including skill identity, version targets, and optional command fields.
3. The exact standard per-user configuration paths on Linux and Windows, plus data migration and purge behavior.
4. The recursive source-tree scan for portable skills and exclusion of explicitly lifecycle-marked subtrees (for example, `in-progress`, `beta`, `deprecated`, or `retired`) are established. The exact lifecycle marker set, whether explicit path addition overrides the scan filter, other scan exclusions (including ignored, generated, or vendor directories and symlinks), duplicate skill-name handling, collision behavior, and edge validation rules for required `SKILL.md` metadata/frontmatter remain open. Exclusion must not silently select or install anything.
5. On Windows the Claude Code link is a directory junction, which needs no symlink privilege; runtime validation without symlink privilege is recorded in `docs/research/host-resource-compatibility.md` (I0040 J005), and a standard non-administrator account remains unobserved. The failure policy is fixed: if symlink creation fails, including on Windows, stop that target operation with actionable guidance and do not create a duplicate managed copy. The exact content-comparison method for adoption, the user interaction used to resolve same-name content conflicts, and the user interaction used to approve later additional host locations remain open.
6. Per-host skill compatibility detection and installation/update methods.
7. Which upstream metadata or checks provide comparable version signals for skills; when no reliable signal exists, status is unknown and the skill is not treated as updateable.
8. CLI command grammar, prompts, and user-facing error/reporting format beyond the established rule to continue independent batch updates after a failure.

## Portable user-global Profiles

A Profile captures Git Sources and discovery inclusion, user-global managed Skill
selections with recorded Hosts/version policies/methods, and full App recipes.
`agent-depot export [--out <file>]` exports strict `agent-depot-profile/v1` JSON;
block exclusions and repeated Source/Skill/App filters select independently.
Local paths, credentials, unmanaged/App-owned Skills, project selections,
installation evidence, caches, approvals and installed-App state do not travel.
Core parsing reuses portable manifest and App recipe validation.

Add-only import and the fifth **5 Import/Export** TUI tab are approved follow-up
work: conflicts are skipped, existing choices never change, recipes arrive
unapproved and Apps are never installed by import. This tab is the explicit
exception to the existing no-new-tabs direction; App lifecycle stays in existing
views. See
[the Profile spec](.scratch/profile/spec.md).

CLI export always writes `included: true`; discovery choices are transient, while
the TUI may pass explicit inclusion choices to the shared export core.
