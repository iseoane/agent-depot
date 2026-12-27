# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.9.0] - 2026-12-27

### Added

- `source category` groups your Git Sources by purpose: `list`, `set`, `clear`, `rename` and `remove`, starting from ten categories. Categories are kept in `source-categories.json` next to `sources.json`, which does not change. Removing a Source drops its category, `uninstall --data` deletes the file and `doctor` reports an invalid one.
- The Sources view of the TUI groups Git Sources under their categories and `c` picks the category of the highlighted or marked Sources, creating one if needed. The picker also opens after adding a repository.
- The Catalog lists the categories as its first level once a Source has one, `Uncategorized` last.

### Changed

- A Catalog filter also applies to Packages, by name. They stayed listed whatever the filter was.

### Fixed

- On Windows, a change to the Sources, Agent definitions or Packages could end with an `EPERM` error although it was already saved, and leave its lock behind, so later changes said the state was busy. Releasing the lock is now retried for a moment.
- In the Sources view, a repository or App takes one terminal row. At 80 columns a repository wrapped onto a second one that the list did not count, so some rows lost their URL. A URL that does not fit now loses its beginning, and a long App name or reason of an invalid recipe its end.
- The views of the TUI fit the terminal rows. In a short or narrow terminal, a step of the Catalog or Installations, a long result or several warnings pushed the list, the key hints or part of a panel off the screen. A step is now drawn alone, without the list behind it, and a result that does not fit says how many rows are left out.
- The TUI no longer prints React's "unique key" warning over its screen.

## [0.8.2] - 2026-12-24

### Fixed

- The preview of `export`, and the errors of `install` and `uninstall`, such as the refusal of a Skill that a Package provides, print control characters as visible escapes. The exported JSON keeps the original text.

## [0.8.1] - 2026-12-24

### Added

- The preview and `package inspect` of a Claude Package name its agents, MCP servers and hook events, also when they sit in the plugin's default locations or inline in its manifest. Commands, arguments, headers and variable values are not shown. A cached copy made by 0.8.0 keeps working offline and names them by file until it can download those files.
- The Catalog lists the agents and MCP servers of each Source in its own groups, both the loose ones and those a Package brings, which are marked with that Package. `i` on a loose one installs it there after a preview and a confirmation: an agent file as `agent install` writes it, after which it leaves the Catalog, or an MCP server in Claude Code as `mcp install` adds it. `i` on one that only a Package brings names that Package.

### Changed

- The approval of a Claude Package also covers its `.mcp.json`, its `hooks/hooks.json` and the files its manifest or marketplace entry declares for MCP servers and hooks. Packages with these files must be approved once more. When one of them cannot be read, `install`, `update` and `uninstall` are refused, and `package inspect` says why.
- A Git Source refresh also downloads the agent files, `.mcp.json` and `hooks/hooks.json` of each Claude plugin.
- The CLI prints control characters in Package names, descriptions, errors and Host output as visible escapes: in every `package` command, in the Package lines of `update`, in `import` and in progress messages. A name can no longer hide or add a line of the preview you approve.

### Fixed

- A Package component folder declared with a trailing slash, such as `./skills/`, is recognized: its Skills are named and belong to the Package. The same holds for a plugin `source` in a marketplace, and such a Package must be approved again.

## [0.8.0] - 2026-12-24

### Added

- Removing a Source, in the CLI and the TUI, deletes its cached copy unless something installed uses it: a user-global Skill you keep, a Package selection or a managed Agent definition. The preview says whether the copy is deleted or kept. A project that uses a deleted copy must refresh the Source again.
- `agent-depot source prune [--yes]` lists the cached copies that nothing uses, with their URL and size, and deletes them with `--yes`.

### Changed

- A Git Source refresh now downloads a light copy instead of mirroring every ref with its history: one commit per selected ref, its file listing and the manifests discovery reads. A full mirror made by an earlier version is replaced by the next successful refresh and keeps answering until then. A server that cannot send a single commit (dumb HTTP, or an abbreviated commit SHA) still makes the refresh download all refs.
- Reading or installing a Skill downloads its files on first use, so an install of a Skill not read before needs network access, as does the first read of a ref that nothing has refreshed. Leaving the TUI during such a download waits for it and opens no credential prompt.
- A recent refresh is reused only for the same ref of a Source, and a refresh that the TUI will retry with a prompt is not shown as failed before the retry ends.
- A Package update check that must order the installed and the Source commit downloads the Source's commit history, without trees or file contents, so a new commit with an unchanged or absent manifest version is an available update. Without that history the status is unknown with the reason, unless the manifest versions prove an update. Installations and `package inspect` never download it and say that the update was not checked.
- The Skill update check downloads the files of all installed Skills of one Source and ref in one request, for up to four repositories at once, and reports a failed download on each Skill that still lacks files.
- Refreshing several Git Sources in the TUI (marked Sources and the Updates check) runs up to four repositories at once instead of one by one. Git cannot prompt in the terminal during that pass; each Source that fails in it is then retried once, one at a time, as a normal foreground refresh. A passphrase or password prompt opened by SSH itself is not suppressed.
- Git Sources need Git 2.29 or later. When an older Git refuses an option, the error names the installed version and the one needed.
- `install --manifest` refreshes each Source and ref once instead of once per Skill, so all its Skills are read from the same commit.
- The CLI enables Node's compile cache at startup, so the TUI loads slightly faster from the second run on. `NODE_DISABLE_COMPILE_CACHE=1` turns it off.

## [0.7.0] - 2026-12-20

### Added

- `agent-depot mcp discover|install|remove|status` manages MCP servers a Source declares in its root `.mcp.json` for Claude Code, at user scope and only through `claude mcp add-json|remove|get`; Agent Depot never edits a Host config file. Entries accept secrets only as `${NAME}` references in `env` or `headers`, and previews show variable names, never values. Install and remove preview first and need `--yes`; Codex, OpenCode and Pi answer unsupported with the reason.
- `agent-depot install --skill <path> --as <name>` installs a Skill under a lowercase kebab-case alias in project or user-global scope: `.agents/skills/<alias>` holds the tree with only the `name:` frontmatter value of `SKILL.md` rewritten, the Claude link uses the alias, and the record stores the alias, the Source digest and the installed digest so `update check` reports the new installation as current. The preview shows the alias, folder, link and name rewrite. It refuses an invalid alias, an alias that is an existing folder or another managed installation, an App-owned Skill under either the original or the alias name, and `--as` with `--manifest`; Package-owned refusals are unchanged.
- An aliased Skill keeps its alias through later changes: update writes the alias folder with only the new `name:` value rewritten and records both digests, so `update check` reports it as current right after while a local edit still needs the overwrite confirmation; removal and Host add/remove act on the alias folder and its Claude link and never touch a Skill directory named after the original.
- `agent-depot agent discover|list|install|remove` and a TUI Agents view (key `6`, no header tab so the 80-column header stays on one row) install and remove Agent definitions user-global into their own Host only (`~/.claude/agents`, `~/.codex/agents`, `~/.config/opencode/agents`): the file is copied byte for byte from the Source, previewed before writing and written only with `--yes` (or `y` in the TUI). A same-name file with different content that Agent Depot did not install, or that was edited since, is refused unless `--overwrite` is confirmed; an unmodified copy Agent Depot installed earlier is replaced by a newer Source version with the normal `--yes` confirmation, and the preview says so. An identical file is adopted as managed, and removal deletes only a recorded file whose content is unchanged (a modified one needs `--overwrite`). Symlinked or escaping paths are refused and Pi answers unsupported.

### Fixed

- Full removal of a Skill unlinks its Claude directory link instead of passing the link to the recursive delete, so removal never deletes through a junction or another link into the canonical directory.
- A managed Claude directory link is recognized across Windows spellings of the canonical Skill: drive-letter and path case, separator style and 8.3 short names compare as the same Skill, so such a link is inspected, adopted and removed as managed instead of being refused as foreign. When both paths exist the filesystem decides identity (`realpath` returns the real casing, so two case-variant directories stay distinct) and every component between the link and the canonical directory is checked, so a link that reaches the canonical directory through a differently named or differently cased alias is still refused; the folded text decides only when the canonical Skill does not exist yet, and a target or lookup that does not resolve leaves the link foreign. A component traversal or another directory is still refused, and the comparison elsewhere is unchanged. An overwrite keeps a Claude link only when its stored target text is the canonical path itself, and replaces any other recognized spelling through the previewed and guarded replace-link plan.
- Overwrite rollback recreates a replaced Claude directory link from its stored text and recorded type: relative Windows directory symlinks are restored as symlinks with that text, and absolute targets are restored as junctions.
- Package update checks fall back to the manifest versions when the installed commit is no longer in the Source (rewritten history), instead of reporting "unknown".
- Install errors for an existing Skill no longer claim that the safe install flow has no overwrite operation; they name the single-install `--overwrite --yes` route, which replaces the conflicting Skill locations and keeps each replaced directory as a backup.

### Changed

- Claude Skill previews and link-creation failures name the real link type for the platform: "directory junction" on Windows and "directory symlink" elsewhere. The CLI install, overwrite and Host-add previews and the TUI install and Host-add previews use the same wording, and a failed creation names the link, its path and one next step: check that the path is on a local NTFS volume and that the canonical directory exists on Windows, or that the process can create directory symlinks in the target directory elsewhere. An existing Claude link whose stored target is an absolute Windows path may be either a junction or a directory symlink, so the preview names that entry a directory link; a relative target is named a directory symlink.
- The TUI Catalog install offers a third collision choice: `r` asks for a new name, shows the core's refusal inline when the name is not lowercase kebab-case of 1 to 64 characters, and previews the alias install (alias, folder, Claude link and the `name:` rewrite) before confirmation. The alias applies only to the Skill being decided, so a batch keeps asking for the rest and the colliding Skill stays byte-identical.
- The TUI Catalog install asks before replacing a colliding Skill: the preview shows the collision and the overwrite plan, with every replaced path, its backup and the link action, or the refusal for an unsafe target or a path another managed Skill owns, and `y` alone installs nothing until you press `s` to skip that Skill or `o` to overwrite it as previewed. A batch asks once per colliding Skill and installs the others as before, and never overwrites what it just adopted for another Skill.
- `install --scope project --manifest` now accepts `--overwrite --yes` and applies the single-install overwrite plan, retained backup and rollback to each conflicting selection; the preview lists the paths and backups it changes, and without `--overwrite` the refusal names the colliding path and its reason. The batch keeps its behavior: if an installation step or the manifest save fails, the selections this run already changed are rolled back and the error names any failed rollback; an external method runs after the save, so its failure retains the installed files and the saved manifest and the error says so.
- `install --overwrite --yes` now overwrites ambiguous Host locations: it installs the selected tree at `.agents/skills/<name>`, replaces the Claude directory or link with the managed directory link, and keeps one `.agent-depot-backup-*` beside each replaced directory. A Claude link whose own target reaches the canonical location without a component traversal is kept, and a replaced link gets no backup. The preview lists every path with its action and backup, and states the refusal and its reason for an unsafe target instead of announcing a replacement that execution rejects.
- A Skill file can now be up to 16 MiB (was 2 MiB), so Skills that vendor large bundles, such as archify, can be checked and updated. The 32 MiB Skill tree limit is unchanged, and a file above the limit, or a tree above the total, is refused before any content is read, naming the file (or the tree total), its size and the limit. The limits are documented under Limitations.
- `agent-depot self update` warns mise users that mise's `minimum_release_age` can keep an older version and shows how to skip it for Agent Depot.

## [0.6.21] - 2026-12-08

### Changed

- `agent-depot self update` recognizes an installation made with mise's npm backend and prints the mise command that updates it, instead of the npm, pnpm and npx alternatives (#4).

## [0.6.20] - 2026-12-08

### Added

- App recipe steps accept `then`, an ordered list of extra commands that run after the step's `argv`. Every preview lists them, and the first failing command stops the step without tracking it. Recipes that use `then` need 0.6.20 or later (#1).

## [0.6.19] - 2026-12-01

### Fixed

- Updates no longer reports Skills with more than 256 files, such as `archify`, as "cannot be checked": the Skill tree limit is now 1024 files (#149).
- Verification checks that rebuild or read `dist/` (test, e2e, pack) no longer race when `isswf-verify` runs them in parallel (#148, #150).
- The TUI package journey test waits long enough for its Git-backed install under load (#151).

## [0.6.18] - 2026-12-01

### Added

- `agent-depot doctor [--json]` reports common breakage (interrupted global install, stale state locks, Source cache leftovers, broken Skill links, invalid App recipes, missing Host CLIs) with a next action per finding, without writing anything (#142).
- `agent-depot doctor --fix` repairs the safe subset of findings after a preview (`--yes` to confirm); the READMEs describe recovery when the CLI cannot start (#143).

### Fixed

- `self update` no longer breaks the global install on Windows: `npm install --global` gets its own 10-minute bound instead of being killed after 30 s mid-install, the installed version and bin shims are verified afterwards, and a failure names the recovery command (#144).

## [0.6.17] - 2026-11-30

### Changed

- Updates loads in a few seconds instead of most of a minute: each Skill tree is read with one batched Git call instead of one process per file, and App and Package checks run beside the Skill assessment (#134).
- Installations and Catalog read Package-owned Sources and independent Installations sections concurrently (#135).
- After an action, views reload only what that action can change: a Package action no longer rediscovers every Source, and applying Skill updates no longer rechecks Apps and Packages (#136).
- Background Source refreshes started at launch wait while a view reads Source content, and revisiting Catalog or Installations shows the kept data at once until an action, a Source refresh that moved a commit, or a visit to Sources, Updates or Profile changes it (#137).

## [0.6.16] - 2026-11-13

### Changed

- `app install` names the Hosts whose setup the recipe declares and the `app setup` command to run, since install never runs Host setup and wiring is not tracked (#131).
- The built-in `agent-depot-apprecipe` Skill (1.3) checks Host wiring in its preflight (unattended setup per Host, conflicting MCP entries, plugins and packages), prefers `argv` setup when possible, rechecks manual setup on repair and hands off the pending `app setup` command per Host (#131).

## [0.6.15] - 2026-11-12

### Changed

- Sources marks a refreshed Source as `✓ refreshed` without the elapsed time;
  `… refreshing Ns` keeps its counter (#123).
- Progress lines share one format; a one-item batch no longer shows `(1/1)` (#123).
- Update previews say "No updates can be applied" when nothing applies, empty
  previews no longer show "Review 1 of 0", and commit-only Package versions read
  `commit xxxxxxx` everywhere (#124).
- Wrapped preview rows keep their indent and step guide; long titles are shortened
  so the confirmation question always stays on screen (#125).

### Fixed

- Installations marks a tracked App whose recipe changed as needing approval and
  Enter opens the recipe review; an invalid recipe shows its reason (#127).
- A Source cache lock left by a process that died is recovered safely, and a busy
  lock names its holder (#120, #122).
- Escapes typed in text can no longer be cut so they look like real ones, uppercase
  `\X`/`\U` are handled, and quoted paths mark invisible characters (#128).
- State files are flushed to disk before and after replacing them, so a power cut
  does not leave them empty (#129).

### Changed (development)

- The TUI start refresh is an injected option; confirmation and file-picker tests no
  longer depend on terminal size, and review coverage gaps are closed (#119, #121, #126).

## [0.6.14] - 2026-11-12

### Added

- The TUI names the item being installed or updated, with its position in the
  batch (for example `Updating Skill tdd (2/5)…`); the elapsed time keeps running
  across items and manual App steps (#104).
- The Sources view marks each Source as not refreshed, refreshing, refreshed or
  failed. On start the TUI refreshes registered Git Sources in the background
  (no prompts, 60 s limit), and previews reuse a successful refresh from the last
  hour; `r` always refreshes again (#105).
- Exporting a Profile to an existing file offers to overwrite it after an explicit
  confirmation; the CLI needs `profile export --out <file> --overwrite` (#107).

### Changed

- Every TUI confirmation uses a shared footer that shows reading progress and what
  `y` will do; `y` is ignored until the preview has been read to the end
  (#106, #111, #112, #113, #114).
- The update batch preview starts with a summary and the collected warnings, then
  groups Skills, Apps and Packages with version arrows and `$ command` lines (#108).
- App recipe reviews and App confirmations show a header and one block per step
  (#109, #110).

### Security

- A `y` that arrives together with other keys (pasted text, held arrows or Page
  Down) never confirms; it must be pressed on its own (#115).
- The TUI escapes control and format characters from recipes, Sources, Packages and
  Host output in every view, so a remote `SKILL.md` or recipe can no longer send
  terminal escape sequences or disguise a command (#116, #117).

## [0.6.13] - 2026-11-11

### Fixed

- `self update` accepts a global npm install when Node is managed by mise (for
  example on Omarchy), where `npm` is a wrapper script instead of a link to
  `npm-cli.js`. The npm next to the wrapper must be verifiable and npm's global
  directory must still contain this exact installation (#102).

### Changed

- Development only: release checks pass on Windows without touching real state (#101).

## [0.6.12] - 2026-11-09

### Changed

- Development only; the published CLI is unchanged. `pnpm test:single` maps test
  paths on every shell, including Git Bash on Windows (#91); TUI tests no longer time
  out on Windows (#90); local `pnpm test:e2e` on Windows skips its PTY journeys with
  an explicit reason, as local end-to-end tests are Linux-only (#92).

## [0.6.11] - 2026-11-08

### Changed

- The TUI Updates view is grouped by Source, with Packages and Skills below each
  Source and Apps last. Groups start collapsed; `Enter` or `→`/`←` expand and
  collapse them, and `space` on a group marks or clears all its rows (`[x]`, `[-]`,
  `[ ]`). `u`, or `Enter` on a row, previews exactly the marked rows. `Enter` also
  folds the "cannot be checked" line.
- TUI Package labels always name their Source and never show a Source-root Package
  as `.` or `name@.` (for example `…demo.git::claude#demo`); update results name the
  Package's Source. CLI selection tokens are unchanged.
- Profile export and import previews name a Source-root Package as `Package pi from …`
  instead of `Package pi . from …`, and Package flow failure and approval reasons say
  `pi from <source>` instead of `pi .`. Profile `--package` filters still accept the
  previous spelling.

## [0.6.10] - 2026-11-06

### Changed

- Project-scope `install` and `update` previews start with `Project: <absolute path>`,
  in the CLI and the TUI, and warn without blocking when the directory is inside a Git
  repository but not its top level, or has no manifest and no Host directory. The new
  `--project <path>` option (also on `agent-depot tui`) selects the project directory
  instead of the current one.
- The Profile import list in the TUI is grouped: additions by Source (App recipes
  in their own group), then Unchanged items (collapsed) and Conflicts. Rows say
  what importing does (`Add Skill ask-matt`, `Select Package ...`) and a conflict
  gives one short reason such as `hosts: would add codex, opencode` instead of raw
  JSON. Selection, preview and confirmation are unchanged. The App recipe label
  now says imported recipes are written but not approved and not installed.
- `agent-depot import` preview and skipped-result conflict lines show the same
  short reason instead of raw existing/incoming values, and version conflicts say
  `existing` rather than `installed`. Unchanged and conflicting Skills whose name
  appears in several Sources name their Source, and in the TUI Enter previews the
  plan even when nothing is importable.

### Fixed

- A project-scope Skill install no longer reads or locks Package state derived from the
  project directory, which created `.local/state/agent-depot` inside the project on Linux.
- A recipe for another platform can be removed even when an App with the same
  name is tracked on this machine; recipes that apply here keep their
  protection.
- In Sources, clashing App recipes show their own file names and the duplicate
  error names the files to repair; a recipe that does not apply here shows its
  platform before its status, and approved recipes read `✓ approved`.
- On Windows, concurrent writes to the same state file (for example two App
  approvals at once) no longer fail with `EPERM` on rename: the atomic write
  retries briefly before giving up.

## [0.6.9] - 2026-11-04

### Fixed

- Catalog and Installations now read cached Git Source manifests in a bounded
  batch instead of starting a Git process per file. Readers share small immutable
  snapshots for the same repository, directory scope and commit, while resolving
  the current ref again on every read. Host state and operation safety checks
  remain fresh; opening a view does not refresh its Sources.

## [0.6.8] - 2026-11-04

### Fixed

- Versioned Claude Packages now follow the Host's literal plugin cache version,
  with the plugin manifest taking precedence over marketplace metadata. A newer
  Source commit at the same version is explained instead of offered as an update
  Claude cannot apply. Successful literal-version changes are recognized even
  when the commit is unchanged or the version strings normalize identically.
- Package comparisons and results in the CLI and TUI now show the observed Host
  version and commit together. Remembered evidence is labelled as recorded;
  Pi updates between different commits at the same manifest version remain
  available when verified Source ancestry proves progress.

## [0.6.7] - 2026-11-04

### Fixed

- Claude Skill installations on Windows now use directory junctions instead of
  privilege-sensitive directory symlinks. Installation, additional Host exposure
  and overwrite share the same creation policy; POSIX directory symlinks remain
  unchanged. Rollback removes the managed link without following its target.
- User-global Skill removal can now explicitly forget a missing installation
  record, without removing files, so the Skill can be selected again in Catalog.
  Recovery refuses unsafe paths, remaining Claude locations, overlapping records
  and changes to the confirmed installation state. CLI and TUI previews and
  completion messages distinguish record-only recovery from file removal.

## [0.6.6] - 2026-10-29

### Fixed

- `self update` no longer reports every Windows install as unsupported: an
  `npm.cmd` shim is now accepted when the `npm/bin/npm-cli.js` that ships next
  to it is present, and the global-root provenance checks still apply (#70).

## [0.6.5] - 2026-10-29

### Added

- The TUI shows a spinner, a specific label and, after one second, the elapsed
  time (for example `⠹ Installing foo… 3s`) for every wait: loading views,
  Source, Catalog, Package, App, Installation and Profile actions, update checks
  and applies, and the background App status and export-name checks. Set
  `AGENT_DEPOT_NO_ANIMATION=1` for a static `·` and no elapsed time instead of
  the animated spinner.
- CLI commands now report progress on stderr during long steps instead of
  printing nothing: `source refresh`/`remove`, `skill remove` and host
  changes, `install`, `update`, `uninstall`, `self update`, `app`, `package
  install|update|uninstall` and profile `export`/`import`. On an interactive
  terminal a spinner with the step label and, after one second, the elapsed time
  is shown and erased before results or errors print; when stderr is not a
  terminal (CI, pipes, logs) each step prints one plain line such as
  `Installing portable/demo…`. `AGENT_DEPOT_NO_ANIMATION=1` prints that static
  line with a `·` on a terminal, and so do the steps that run `git` (`source
  refresh` and confirmed installs from a Git Source), because git can ask for
  credentials on the terminal and a spinner must never redraw over a prompt.
  stdout is unchanged, so JSON output stays parseable.
- On an interactive terminal the CLI spinner now shows the last three lines of
  output of the step's child processes (npm, pi, git, App and Package commands)
  under it, cut to the terminal width and erased with the spinner when the step
  ends; a failure still prints its captured output. Steps that may prompt stay on
  one static line, and with no terminal or `AGENT_DEPOT_NO_ANIMATION=1` nothing
  changes. The TUI is not affected.
- A global `--verbose` flag, accepted anywhere on the command line, streams the
  full child output to stderr line by line as it runs, instead of the spinner and
  tail; steps print one plain line each, so it is also safe next to a prompt.
  stdout is unchanged. Terminal escape sequences in child output are stripped,
  and a failing command's output still appears again in its error message.

### Fixed

- A fresh Pi Package install no longer reports `local changes` and `verified=unknown`
  when npm's generated dependency-free root `package-lock.json` records `bin`
  metadata. The lock is accepted only when its `bin` equals npm's normalized form
  of the `HEAD` manifest `bin`; any other lock content or local change still blocks.
- On Windows, Pi Package checkouts are no longer reported as "not the root of
  its Git checkout", which hid their installed version and update evidence. The
  checkout root is now compared by canonical path.
- On Windows, concurrent Agent Depot processes now wait for a busy Source,
  Package or Git cache lock instead of failing with a raw `EPERM`/`EACCES`.
- On Windows, installing a Package whose host CLI is an npm global such as `pi`
  no longer fails with `spawn ... ENOENT`. Executable lookup now only accepts
  `PATHEXT` candidates, so npm's extensionless shell shim is skipped in favor of
  `pi.cmd`, and `.cmd`/`.bat` files run through `cmd.exe` with escaped arguments.
- Importing a Profile no longer reports `Loading Profile…` while it installs and
  uninstalls; it says `Applying import…`.
- On Windows, a timeout or output limit on any command now terminates its whole
  process tree with `taskkill /T /F` instead of only the command itself. For an
  npm `.cmd` shim such as `pi` that used to stop only `cmd.exe` and leave the host
  CLI running with the output pipes open. The result is still reported as
  terminated by `SIGTERM` and is returned within two seconds of the kill even if
  a process survives.
- On Linux and macOS, a timeout or output limit on any command now terminates the
  command and every process it had started (found with `ps`) instead of only the
  command itself: `SIGTERM` first, then `SIGKILL` after two seconds. A wrapper that
  forks, or a command that ignores `SIGTERM`, used to leave `agent-depot` waiting
  forever for output pipes that never closed. The result is still reported as
  terminated by `SIGTERM` and is returned within about four seconds of the kill even
  if a process that had already left the command's process tree survives. The
  command stays in Agent Depot's process group, so Ctrl-C still stops it and
  `git`/`ssh` can still prompt on the terminal.
- The Sources list no longer flashes "No sources or App recipes" while recipes
  load.
- The Package approval, lifecycle confirmation and forget panels no longer
  overlap their text when they are taller than the terminal, as a long working
  directory makes them. They now page like the Updates preview (arrows, PgUp/PgDn,
  `j`/`k`), show `Review N of M` and the visible row window while more remains, and
  take the panel's own view instead of sitting under the list. `y` and `n` answer
  from any page, as before.
- The Profile export name stage and the file picker now stay inside short
  terminals. In the name stage a long folder or destination keeps its label and
  its end (the last folders and the file name) behind a `…`, and with room for
  three rows also its first row and a count of the rows left out; the typed name
  keeps its end so the cursor stays in view. The confirmation that follows pages
  the whole destination. The picker trims its path and key hints to one line each
  when the full ones would leave no room for the folder list, and its full-path
  view (`p`) scrolls with `j`/`k` or PgUp/PgDn.
- The Profile export and import confirmation could not be scrolled past as many
  rows as it has source lines, so the end of a long wrapped destination stayed out
  of reach on a short terminal. Its paging now counts wrapped rows.

## [0.6.4] - 2026-10-23

### Fixed

- Portable Skills can now contain up to 32 MiB of files instead of 8 MiB,
  allowing larger Skills such as Archify to install and update. The 2 MiB
  per-file limit and all other safety checks remain unchanged.

## [0.6.3] - 2026-10-13

### Fixed

- `agent-depot self update` tells npm to revalidate cached registry metadata, so
  a version published moments earlier is no longer reported as unavailable.
- The release workflow waits up to eight minutes for npm to expose a published
  version. Its two-minute window timed out the verification step while the
  publish itself had already succeeded.

## [0.6.2] - 2026-10-13

### Fixed

- Pi Package update comparison no longer treats npm's generated dependency-free
  root `package-lock.json` as a local checkout change. Any other lockfile, and
  any tracked modification or additional untracked file, still blocks the
  comparison.

## [0.6.1] - 2026-10-13

### Added

- The Profile TUI guides export through a folder picker and editable filename,
  then shows the full destination and a confirmation preview. Import filters for
  JSON files, can show all files, and keeps the picker open with inline read or
  parse errors.

### Changed

- `e` exports the complete Profile selection from any checklist row. `Enter`
  expands groups or previews notes without starting export.
- Profile export and import previews use semantic colors for resource names,
  Hosts, version policies, and fields, including wrapped continuation rows.

### Fixed

- Profile import applies the exact previewed subset, including selections after
  unselected entries.
- Export ignores stale filename checks after edits and refuses existing files
  or symlinks without overwriting them. Folder navigation follows symlinked
  directories and keeps the guidance visible in narrow terminals.
- Moved bundled-skill tests to `tests/skills/`. `pnpm test:skills` runs each
  suite in its own Python process with bytecode writes disabled, so tests no
  longer alter skill trees and cause source-versus-packed hash checks to report
  false updates.

## [0.6.0] - 2026-10-12

### Added

- The TUI fills the terminal and shows five numbered views. Switch with `1` through `5` or Tab/Shift+Tab. Resizing updates the layout. Xeo colors distinguish resource roles and status; `y` confirmations use bold green.
- Sources lists Git Sources and App recipes together. Approve recipes there; Catalog offers installation only for approved recipes verified absent. Installations retains installed Apps when approval expires and separates installation status from version evidence.
- Profile v2 can include identity-only replica intent for installed Skills, Apps and Packages. Export carries individual Skill selections and complete Package origin declarations, not installed state or approvals. The parser accepts Profile v1; v1-only readers reject v2. Import does not transfer approval or automatically install Apps or Packages.

### Changed

- App recipe, refresh and update previews require review of every physical row before confirmation. After a resize, review any rows not yet displayed. Arrow keys and PageUp/PageDown move by visible pages.
- `u` in Updates opens the selected batch preview. It does not apply updates until the user reviews the preview and confirms.
- The Import/Export view groups Source choices, Skills, Apps and Packages under a collapsed Sources parent. Installed replicas and export notes have separate groups. Replica entries carry identity only and do not claim that the destination has installed those resources.

### Fixed

- The TUI fills the terminal from startup and recalculates its layout on resize. Unmanaged Skill symlinks are marked distinctly in Installations.
- The real-terminal test harness waits for fully rendered frames and isolates test state from inherited user paths. Cleanup waits for views to unmount before removing temporary state.

## [0.5.2] - 2026-10-11

### Added

- `agent-depot self update [--yes]` checks npm and updates only a verified npm global installation after explicit confirmation. Other installation methods receive manual guidance; downgrades are refused.
- A Pi Package containing the `/agents` panel, with a versioned snapshot-provider contract, measured telemetry, active-first newest-first ordering and stable selection. Migrating from the former pstack panel requires the coordinated adapter described in `docs/pi-agents-panel.md`.
- Manual npm trusted publishing through GitHub Actions OIDC, with version, source commit and tarball integrity checks, without stored npm tokens.

### Changed

- Agent instructions use focused context pointers and a disclosed workflow guide. English and Spanish usage docs describe current Package ownership, TUI controls and delegated-command safety limits.

### Fixed

- `doctor-md-agents` analyzes Pi correction history and reports missing or unsupported sources explicitly. `doctor-md-skill` follows the active Pi session branch rather than scoring abandoned branches.
- Installed Pi Packages with local changes display the version declared at verified Git HEAD, qualified as HEAD-only evidence. Local modifications still prevent update assessment and never become persisted verified installation evidence.
- TUI tests wait for a complete resized frame and unmount views before deleting their temporary state, avoiding CI teardown races.

## [0.5.1] - 2026-10-07

### Changed

- The TUI fills the terminal from startup, responds to resize, and restores the primary screen on exit.
- Catalog keeps a stable list height while you move between Skills with different Package owners.
- Catalog `a` marks or clears only visible loose Skills in the repository under the cursor. Marks in other repositories and filtered-out Skills stay unchanged.

### Fixed

- Catalog rows use readable contrast, one-line truncation, and compact Package badges. A separate panel explains the highlighted Skill's ownership.
- Host-confirmed installed Packages disappear from Catalog. Selected-only Packages and Packages with unknown installation state remain visible.
- Pi Git Package inspections read the installed checkout's origin, commit, and version without changing the checkout. Local modifications keep the Package installed but make version assessment unavailable.
- Git Package updates require cached Source history to prove that the installed commit precedes the available commit. Different or locally divergent commits alone do not imply an update.
- Tests isolate `PI_CODING_AGENT_DIR` so an inherited shell override cannot redirect fixtures to user state.

## [0.5.0] - 2026-10-06

### Added

- **Packages**: host-native bundles managed as a category (ADR 0009). A Package is a Pi package with explicit Pi intent or conventional extensions or prompts, or a Claude Code plugin bound by an in-repo `.claude-plugin/marketplace.json`, both discovered inside a registered Source. Agent Depot reads the bundle manifest into a typed component inventory, derives the Host commands from the declared components, and delegates install, update and uninstall to the Host CLI through the no-shell runner after an action-specific approval receipt. Installed state is read from `~/.pi/agent/settings.json` and `~/.claude/plugins/installed_plugins.json` and never written, so an unversioned Pi git package reports `unknown` rather than `current`. A bundle's own Skills never become a second managed copy, and agents and MCP servers are reported as `host-only` and left to the Host. A fixed-version Claude selection is refused, because `claude plugin install` has no pin slot.
- `agent-depot package list | discover <source-id> | inspect <selection> --host <host> | approve <selection> --host <host> [--action <install|update|uninstall>] | install|update|uninstall <selection> --host <host> [--yes] | forget <selection> --host <host> --yes`. Planning refreshes the Source first (ADR 0004), a changed declaration needs renewed approval, `--yes` never bypasses the receipt, and execution re-derives the declaration and fails closed with `stale plan` on any difference. Packages are user-global only.
- Packages join the user-global update batch through `update check --package <selection>` and `update apply --package <selection>` or `--all`, after Skills and Apps. Project scope never selects a Package, and a Package with `unknown` version status is never offered as an update.
- Profiles carry Package selections as a declaration-only `packages` block with `--no-packages` and `--package <selection>` filters. Import replays each selection through the flow's `select` action, which runs no Host command and never installs a bundle.
- TUI: a Packages group in Catalog with Skills dimmed only while their Package is selected or installed; `i` on a bundle previews the frozen plan, approves the missing receipt and then runs it, and `Enter` on a Package row in Installations approves the install declaration only, with `i` to preview and run, `U` to update, `u` to uninstall and `f` to forget, and Package rows in the Updates batch.

### Changed

- Sources shows Skill Sources and App recipes in one windowed list, with `skills`/`app` kinds, one cursor and contextual action hints; Tab section switching is removed. Adding a first App recipe is available through `n`.
- App recipe removal previews the exact recipe path, refuses while the App is installed, tracked, or its installed state cannot be verified, offers the existing uninstall flow, and requires a separate deletion confirmation. Declining or failing uninstall retains the recipe.
- Catalog Source groups show repository names (and GitHub directory/ref scope) instead of opaque Git IDs; internal identities are unchanged.
- Catalog and Installations start with every group collapsed. Enter/right arrow opens groups; Catalog filters still expand matching Sources automatically.

### Fixed

- Approved live App version checks reconcile a newer observed version with the tracked record. Installations labels cached versions as recorded.
- Skill-only repositories are not inferred as Pi packages. Root Claude marketplace bindings produce one plugin instead of duplicate rows.
- Package ownership stays within its Source, and selecting or installing a Package refuses conflicting managed portable Skills.
- Direct execution of the focused Package-owned Skill tests isolates user state even without the test-runner preload.
- App lifecycle failures identify the missing executable and action, suggest installing Homebrew when `brew` is unavailable, and distinguish manual-only steps and blocked Windows executables. TUI previews name missing commands instead of just saying "unavailable".
- GitHub `tree/<ref>/<directory>` Source URLs clone and fetch the repository URL, use the selected ref, and restrict Skill discovery and reads to the directory without changing existing Source identities.
- The TUI Catalog keeps available Sources browsable when another Source has no mirror or cannot be read, and shows an individual warning with refresh guidance instead of failing the whole view.

## [0.4.1] - 2026-10-01

### Changed

- CI uses `actions/checkout@v7`, `actions/setup-node@v7` and `pnpm/action-setup@v6`, which run on Node.js 24 instead of the deprecated Node.js 20.
- The App and Profile modules are assigned to dependency-boundary zones, so `pnpm audit:dead-code` passes again.
- README: the Usage block lists the `app`, `export` and `import` commands, and Static analysis documents the `tui` and `tooling` zones.

## [0.4.0] - 2026-10-01

### Added

- **Profiles**: a portable, versioned `agent-depot-profile/v1` JSON file to carry a user-global setup to another Agent Depot installation (ADR 0008). It holds Git Sources, user-global Skill selections (Source, path, version policy, Hosts, methods) and App recipe contents, plus the producing `agentDepotVersion`. Local-path and built-in Sources, unmanaged and App-owned Skills, approvals and installed state are never exported; credentials in URLs and absolute paths are rejected, and output is canonically ordered.
- `agent-depot export [--out <file>]` with `--no-sources`, `--no-skills`, `--no-apps` and repeatable `--source`, `--skill`, `--app`; refuses an existing output file and an empty selection.
- `agent-depot import <file> [--yes]`: an add-only plan (add / same / conflict with per-field differences) that never removes or changes anything present. Without `--yes` nothing is written and every Skill's Hosts, version policy and method argv are shown. Imported App recipes arrive unapproved and Apps are never installed; a recipe conflicts only with a same-name recipe whose platform overlaps.
- TUI: a fifth tab **5 Import/Export** with checklists for both directions, previews, y/n confirmation and per-item results.
- TUI: an **App recipes** section in Sources (`Tab` to switch) lists every recipe with its status (approved, needs approval, invalid, not applicable), previews and approves it with Enter, and `n` shows how to add one: install the `agent-depot-apprecipe` skill from the TUI and paste the suggested prompt, or write the recipe by hand in the shown `apps/` directory.

## [0.3.0] - 2026-10-01

### Added

- **Apps**: user-global applications (for example Engram, CodeGraph, GitNexus) managed through user-declared JSON recipes in the per-user `apps/` directory. Agent Depot delegates the lifecycle to the App's own commands, tracks the installed version and never tracks what an App writes, clones App repositories or ships built-in recipes (ADR 0007).
- `agent-depot app schema | validate | approve | list`: recipe JSON Schema, validation per platform (WSL counts as Linux), content-hash approval required before any recipe command runs, and listing with installed version and resolved executable.
- `agent-depot app install | uninstall | update <name>` and `app setup | teardown <name> --host <host>...`: previewed and confirmed steps run without a shell from the home directory; manual steps are shown and confirmed with `--manual-done`; installed state is recorded only when `version` confirms it; `app uninstall --forget` drops tracking explicitly.
- Latest-version lookup from GitHub Releases, the npm registry or an approved argv; Apps join `update check` and `update apply` (`--app <name>`); an update succeeds only when the version changes, and semver downgrades are never offered.
- TUI: an "Apps (user-global)" group in Installations (approve, install, uninstall, Host setup/teardown, bulk marks) and App rows in the Updates batch, with lazy version checks so start-up stays fast.
- Recipe-declared `skills` names/globs exclude App-owned skills from the unmanaged adopt and remove flows.
- Built-in skill `agent-depot-apprecipe` guides an AI agent to research an App and write valid, platform-aware recipes.

### Changed

- `runProcess` accepts an opt-in `maxStderrBytes`; Source and Skill commands keep their previous behaviour.

### Internal

- Hermetic end-to-end coverage for Apps in the CLI and in a real terminal.
- Test processes ignore an exported `XDG_STATE_HOME`, so a developer's own state no longer affects the suite.
- Test processes ignore `FORCE_COLOR`, which `node --test` sets when run from a real terminal; the TUI tests no longer fail under `npm publish` in a TTY.

## [0.2.1] - 2026-09-30

### Fixed

- A project manifest that pins a built-in Skill to another Agent Depot version stays loadable; `install --manifest` skips that Skill with its reason and installs the rest.
- `install --manifest` now fails with exit code 1 ("Nothing to install") when every Skill is skipped, and prints a summary line when only some are.
- `--help`, `-h` and `help` print the usage and exit 0.
- The Updates view names the reason on the collapsed "cannot be checked" row.
- Unmanaged symlink identity includes birth time and size, so a replaced symlink is no longer mistaken for the original.
- Bulk actions in the TUI detect drift strictly: a change to the installation records outside the batch stops the affected item and leaves it untouched.
- The TUI only treats real terminal escape sequences as escape remnants, so pasting text such as `Ok` into an input keeps it.
- Updates scope keys (`t`, `p`, `g`) are looked up in a Map, so prototype property names can never match.

### Changed

- The npm tarball is smaller: source maps and Skill tests are excluded.
- README links are absolute GitHub URLs so they work on npm.

### Internal

- Every source file is covered by a dependency-boundary zone (fallow audit); the version test path was fixed.
- Duplicated blocks removed (18 clone groups down to 3) in project installation and the TUI views.
- Cognitive complexity reduced in the catalog, updates and installations views and their key handlers; `installations-view.tsx` and `catalog-view.tsx` split into focused modules.
- Characterization tests for the complex functions in `src/path-safety.ts`.

## [0.2.0] - 2026-09-30

### BREAKING

- Node.js >= 24 (Active LTS) is now required. See `docs/adr/0002-node-24-lts-minimum.md`.
- The package is now published as `@iseoane/agent-depot` (the `agent-depot` command is unchanged).

### Added

- `agent-depot tui`: interactive terminal UI with Sources, Catalog, Installations and Updates views (requires an interactive terminal).
- `agent-depot skill remove <id|path>... [--host <host>...]`: remove managed user-global Skills, or only selected hosts.
- `agent-depot skill host add <id|path> --host <host>...`: add hosts to an installed Skill.
- `agent-depot uninstall --unmanaged-skill <exact-global-path>...`: remove unmanaged user-global Skills.
- `agent-depot --version` (and `-v`); the TUI header shows the version.
- MIT license and npm package metadata; CI runs typecheck, lint, unit tests, a TUI end-to-end test in a real pseudo-terminal, and a pack smoke test.

### Changed

- `package.json` is the single source of the package version; `src/version.ts` was removed.

## [0.1.0]

- Initial private release: Git Source catalog, discovery, project and user-global installation, updates and uninstall.
