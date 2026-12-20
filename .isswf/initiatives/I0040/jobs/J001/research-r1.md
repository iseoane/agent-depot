# I0040 J001 — Research report: Claude Skill links on Windows without privileges

**Memory and index:** Engram not used (no host exposure in this session; nothing saved). Codegraph not used (no index tool exposed to this role; structural answers taken from direct source reads). Git evidence tools returned `Identity evidence unavailable: trusted Pi launch binding is missing`, so no commit-bound content/diff was available.

**Inputs:** brief `.isswf/initiatives/I0040/jobs/J001/brief-r1.md` (+ `plan.md`), checkpoint = base = `0c5351ac2c1323309d5a5a1aa1e5d0572cbcd7f9`. Authorization: coordinator handoff in this assignment. Target: `iseoane/agent-depot`, checkout `/home/iseoane/Work/agent-depot`. **Caveat:** without the Git evidence tools I read the *working tree*, so every line number below is a working-tree observation, not a proof that it equals the base commit; a writer for I0041 J005 may be active in `src/project-installation.ts`. Return route: findings-only (no artifact path assigned) → **no file written**. Outcome: `complete` for Q1/Q2/Q4/Q5, `partial` for Q3 (no network). Declared model: DeepSeek V4 Flash (`deepseek-v4-flash`, provider `nan`); effort unknown.

## Q1 — Current link behavior (Windows vs POSIX)

**Observed facts**
- One creation seam: `src/project-installation.ts:1445-1456` `createClaudeDirectoryLink` — `win32` → **absolute resolved target + `"junction"`**, otherwise **relative target + `"dir"`**. Filesystem port type allows both: `:26`.
- Three call sites, all going through that seam: fresh install `:1012`, overwrite replacement `:1353`, additional host exposure `:1470`.
- Failure guidance: fresh install `:1016-1019` → code `claude-symlink-failed`, message names the path, adds on win32 *"Windows junctions do not require symlink privileges; check the target path and filesystem instead."* and ends *"No duplicate managed copy was created; the canonical installation was rolled back."* Additional exposure `:1473-1474` uses a **different** message with no Windows hint.
- Recognition/recheck (read-only, never follows): inspection `:750`, `:775-781` (`isClaudeExposureOfCanonical`: `readlink` then `path.resolve(dirname, target) === canonicalPath`); removal inspection `:250-267`; host-addition inspection `:415-428`; adoption of an existing link `:1569-1583`.
- Removal: full removal loops the inspected paths and calls `fileSystem.rm` (recursive, `:337`, `:656-658`) — i.e. the alias is deleted with recursive `rm`, not unlink; partial host removal uses `unlinkManagedSymlink` `:368-376` (lstat → require link → `unlink`).
- Rollback: `rollbackCreatedPaths` `:1874-1897`; kind `symlink` → `unlinkManagedSymlink` `:1893-1894`; wrapper `rollbackAndRethrow` `:1859-1872`.
- User-global and project scope share this exact module and seam (`skill-install.ts:371-399`, `:522`, `:532`; `skill-update.ts:269`; `skill-removal.ts:61`), with the home directory passed as `projectRoot`.
- Preview wording: CLI prints *"… exposes the canonical location by symlink with --yes"* on **every** platform (`skill-install.ts:296-298`); host add prints *"create <path> as a symlink to …"* (`skill-hosts.ts:83`). **The TUI prints no link-type wording at all** (no match for `by symlink|as a symlink|directory link` under `src/tui`).
- `doctor` detects dangling links via `lstat`+`stat` (`src/doctor.ts:186-201`), which is junction-compatible (a junction is reported by `lstat` as a link).

## Q2 — Tests and Windows CI

**Observed facts**
- Test helper `tests/link-helpers.ts:9-16` `directoryLink`: junction on `win32` with target resolved against the link's directory, relative `dir` symlink elsewhere; `:18-38` `fileSymlinksSupported` / `skipWithoutFileSymlinks` (probe `symlink(file)`, skip only on `EPERM` with reason *"file symlinks need Windows Developer Mode or elevation (EPERM)"*).
- Native Windows-only (skipped elsewhere): `tests/project-installation.test.ts:305` (junction ancestor refused, no writes through it) and `:543` (overwrite creates junction + rollback restores original).
- Cross-platform tests that *exercise the junction path* on Windows through `directoryLink`: `tests/project-installation.test.ts:96-98`, `:104-131` (recognition, repeat adoption, alias-only removal preserving canonical sentinel), `:1141`, `:1172`; `tests/cli.test.ts:2212-2223`, `:1348-1352`; `tests/cli-skill-hosts.test.ts:34`, `:79` (asserts the target is absolute exactly on win32); `tests/skill-hosts.test.ts:22-24`.
- Skips and reasons found: EPERM-probe skips (`user-global-skill-inventory.test.ts:206`, `project-manifest.test.ts:387`, `app-recipe-removal.test.ts:98`, `profile.test.ts:464`, `tui-profile.test.tsx:641`); POSIX-only semantics (`atomic-file.test.ts:87,113`; `package-state.test.ts:417`; `process-runner.test.ts:186`; `tui-file-picker.test.tsx:187`); all PTY e2e skip on Windows (`tests/e2e/tui.e2e.test.ts:28,319,…`; `AGENTS.md:13`).
- CI: `.github/workflows/ci.yml:59-78` windows job = `git config core.autocrlf false`, install, `typecheck`, `lint`, `test`, `scripts/test-single` — **no e2e, no privilege/Developer-Mode setup, no Claude Code invocation**.
- Stored evidence from an earlier Windows run: `.isswf/initiatives/I0016/ci-windows-41775075923.log:831,838,845` show the three native junction tests **passing** on `windows-latest`; `:1454` `skipped 14`; `:1461` a single failure that was an absolute-vs-relative target assertion (now covered by `cli-skill-hosts.test.ts:79`).
- **Unknown:** the privilege level / Developer Mode state of the `windows-latest` runner account. Nothing in the repo establishes it, so "CI is unprivileged" is unproven.

## Q3 — Primary-source facts (no web access)

**Established by the repository (recorded citations, not re-fetched):** `docs/research/host-resource-compatibility.md:34` states that Claude Code documents *symlinked skill folders*; Node `fs.symlink` supports `dir`/`file`/`junction` on Windows; a junction is directory-only and needs an absolute target; libuv passes `SYMBOLIC_LINK_FLAG_ALLOW_UNPRIVILEGED_CREATE` and only retries without it on `ERROR_INVALID_PARAMETER`, with no copy fallback; Microsoft documents the ordinary symlink right as Administrators-only by default, with the API flag intended for non-elevated creation. URLs cited there: https://code.claude.com/docs/en/skills, https://nodejs.org/api/fs.html#fspromisessymlinktarget-path-type, https://github.com/nodejs/node/blob/main/deps/uv/src/win/fs.c, https://learn.microsoft.com/en-us/previous-versions/windows/it-pro/windows-10/security/threat-protection/security-policy-settings/create-symbolic-links, https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-createsymboliclinka, https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/mklink. Code corroborates the *design*: `CONTEXT.md:77`, `docs/adr/0005-removal-keeps-shared-locations-and-unlinks-symlinks.md:7,15`.

**Needs external confirmation (marked Unknown):**
1. Whether **Claude Code discovers a Skill through a directory junction** — the cited Claude doc describes symlinks; none of the repository's sources states junction behaviour. No test or manual record exists (`docs/research/host-resource-compatibility.md:34` says "not yet proven").
2. The **exact failure** of a plain directory symlink on a standard non-admin account **without Developer Mode** — recorded as EPERM-class in the doc; the concrete error text/behaviour was not re-verified here. (Historical operator evidence: `EPERM` at symlink creation, `.isswf/initiatives/I0016/jobs/J003/brief-r1.md:7`.)
3. **Known Claude Code issues with junctions/symlinks on Windows** — no tracker reference exists in the repository; unverified.
4. Whether `fs.rm(path, {recursive:true})` on a **junction** only removes the link (relevant to full removal, see G5) — Node semantics assumed, not confirmed from source here.

## Q4 — Gaps and risks

- **G1 Wording vs behaviour (observed):** previews say "symlink" on Windows (`skill-install.ts:298`, `skill-hosts.ts:83`); TUI says nothing. The operator cannot see that a junction is created.
- **G2 Uneven failure guidance (observed):** only the fresh-install path carries the Windows sentence (`:1018`); additional exposure does not (`:1474`). Neither gives a *next action* (no NTFS/permission/Developer-Mode alternative named), and the Windows sentence is only correct because junctions need no privilege — it does not help when the cause is a non-NTFS or network path.
- **G3 No platform seam (observed):** `process.platform` is read directly at `:1450` and `:1018`, while `fileSystem` is injectable. The win32 branch and its message are therefore *untestable on Linux*, contra the repo's stated preference for injected platform (`src/self-update.ts:116-119`, `src/doctor.ts:52`).
- **G4 Exact-string link identity (inference, medium confidence):** `:261`, `:423`, `:780`, `:1578` compare `path.resolve(...)` strings with `===` and no Windows normalization (contrast `src/path-safety.ts:44` realpath and `self-update.ts:119` case-folding). A project-root/HOME spelling difference (8.3 short name, drive-letter case) would make a managed junction look "foreign" → safe but blocking refusal. Same defect class as I0043 F1.
- **G5 Full removal over a link (unknown):** full removal deletes the alias with recursive `rm` (`:337`, `:656-658`); the tests I found cover alias-only removal (`tests/project-installation.test.ts:123-127`) and host-change unlink, not recursive `rm` over a junction.
- **G6 Hard stop on a linked ancestor (observed):** `assertNoSymlinkAncestors` `:1837-1857` refuses when e.g. `~/.claude` is itself a link (message at `:1848`), with no remediation text.
- **G7 CI blind spots:** no e2e/TUI on Windows, no Claude Code installed, runner privilege unknown → CI cannot prove the unprivileged or discovery case.

## Q5 — Recommended verification plan

**Provable in CI (windows job):**
1. Junction lifecycle test (install → repeat/adopt → host add → alias-only remove → full remove) asserting a canonical sentinel survives and no copy appears; must run, not skip, on `windows-latest`.
2. Injected-EPERM test: assert `claude-symlink-failed`, canonical rolled back, no `.claude/skills/<name>` entry, message content per platform (extends `tests/project-installation.test.ts:868`).
3. Wording/type tests made platform-injected (with G3 fixed) so the win32 message and "directory junction" wording are asserted on Linux; failure text asserted for both creation sites.
4. Loud capability probe: if creating a directory junction throws EPERM/EACCES on win32, fail with a named reason (indicates non-NTFS/exotic filesystem).

**Manual on a real standard Windows account (no admin, Developer Mode off):** create a fresh local non-admin account → `node -e "require('fs').promises.symlink(...)"` to capture the symlink `EPERM` (evidence for the doc) → `agent-depot install --scope user-global --host claude … --yes` → verify `dir /AL` shows `<JUNCTION>` and that removal keeps `~/.agents/skills/<name>` → start Claude Code and confirm the Skill is listed and invocable → repeat project scope → record transcript/screenshots in `docs/research/host-resource-compatibility.md:34`.

> **Correction (2026-12-20):** the removal step above is unsound as written. With a Skill installed for Claude only, removing that Host through Agent Depot removes the last Host and uninstalls the Skill by design, so a missing canonical copy says nothing about the junction. To verify single-Host removal: install a throwaway user-global Skill for **Pi and Claude**, confirm with `dir /AL` that the Claude entry is a `<JUNCTION>`, remove only Claude, then check that the link is gone and the canonical copy Pi uses remains. Treat last-Host removal as a separate case where full uninstall is expected, and do not extrapolate Host removal to project scope. When rechecking Claude Code discovery, use a Skill in an ordinary folder as a control and tell "listed" apart from "invocable". The validated procedure and results are in [#14](https://github.com/iseoane/agent-depot/pull/14) (`docs/research/host-resource-compatibility.md`); J005 stays closed.

**Follow-up jobs (each S):**
- **J002 — Windows wording + platform seam.** Add an injectable platform for link type/messages (`:1450`, `:1018`, `:1474`); CLI, TUI and both failure messages say "directory junction" on Windows with one actionable next step. Acceptance: Linux tests assert the win32 wording; no behaviour change on POSIX.
- **J003 — Windows junction lifecycle coverage.** Full-removal-over-link, host-add, adoption, sentinel assertions; must execute (not skip) in the windows CI job. Acceptance: green windows job with the new tests listed as run.
- **J004 — Link identity normalization.** Windows-aware comparison key (realpath/case fold per `self-update.ts:119`, `path-safety.ts:44`) at `:261/:423/:780/:1578`; tests for differing case/short name. Acceptance: new fixtures pass; foreign-link refusal unchanged.
- **J005 — Real-account verification record.** Operator runs the checklist above; results (symlink EPERM, junction discovery yes/no, removal safety) written into the research doc/SPEC open item (`SPEC.md:139`). Acceptance: recorded evidence, open item closed or re-scoped.
- **J006 — Conditional:** only if J005 shows Claude does not discover a junction, evaluate the documented alternative; this is a product decision, not an implementation task.

**Product questions (separately, for the operator):**
- **P1** If Claude Code does not follow a junction, which policy applies: prompt Developer Mode/elevation for a symlink, keep junction and document unsupported, or refuse Claude on Windows with guidance? (Only "stop, never duplicate" is decided today: `SPEC.md:77,108,139`.)
- **P2** Should user-facing previews name the link type at all, and with which vocabulary ("directory link" vs "junction")?
- **P3** macOS: the code takes the POSIX branch on `darwin` but `SPEC.md:15` claims Linux+Windows only — support it or make the branch explicit?

## Reading map (worker should reopen in this order)

1. `src/project-installation.ts` — `createClaudeDirectoryLink` 1445-1456; `createClaudeSkillSymlink` 1004-1022; `createAdditionalClaudeExposure` 1458-1477; `isClaudeExposureOfCanonical` 775-781; `inspectProjectSkillRemoval` 250-267; `unlinkManagedSymlink` 368-376; `rollbackCreatedPaths` 1874-1897. Primary behaviour; reopen and re-locate symbols on your base before editing.
2. `src/project-installation.ts` 21-36 (`ProjectInstallationFileSystem`) and 1440-1470 — the seam to extend for J002/J004 (contract to reuse).
3. `src/skill-install.ts` 249-305, 371-399 — preview text + how project/user-global reach the core (consumer/contract).
4. `src/skill-hosts.ts` 23-29, 80-90, 140-153 — host add/remove previews and alias-only deletion (consumer).
5. `tests/link-helpers.ts` 9-38 and `tests/project-installation.test.ts` 55-131, 305, 543, 868 — test contract to extend (test).
6. `.github/workflows/ci.yml` 59-78 — what CI actually runs (configuration).
7. `docs/research/host-resource-compatibility.md:34` and `docs/adr/0005-…:7,15` — the open item and removal invariant (tracked documentation).

**Checks run:** none executed (read-only role, no command tool); all results above are from stored logs or source. **Risks:** line numbers come from the working tree, not the bound base; I0041 J005 may be modifying the same file. **Next action:** coordinator consumes this report, resolves P1/P3, and dispatches J002-J005.