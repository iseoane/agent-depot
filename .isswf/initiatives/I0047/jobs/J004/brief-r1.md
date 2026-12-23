# I0047 J004 brief r1 — Update checks on light copies

Trusted factory root: /home/iseoane/Work/isSWF. Project: /home/iseoane/Work/agent-depot. Examined base: a4140ab6c6d9df74090104d73004aee5d4b942d8 (`initiative/I0047`, J001, J002, J003 and J006 integrated).

- Target codebase base (full Git SHA): a4140ab6c6d9df74090104d73004aee5d4b942d8

Read `AGENTS.md` first.

- Owner: coordinador. Role: `isswf-worker` (Claude, sonnet medium), in worktree `/home/iseoane/Work/isSWF_worktrees/agent-depot-i0047-j004` on branch `feat/i0047-j004`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Operation ownership: worker writes and commits on the job branch; the coordinator reviews, integrates into `initiative/I0047` and opens the initiative PR.
- Size: M
- Budget: one worker run, up to 3 review rounds with 2 correction cycles.
- Indicative time: unknown (no timing recorded for this size in this project). A guide, not a limit.
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session; a headless child may lack them, report which you used). Codegraph indexes the primary checkout, which does not hold this initiative's code; read changed files directly.
- Parallel work: J005 runs at the same time in its own worktree. Both touch `src/git-source.ts`, the READMEs and the CHANGELOG: keep your edits there small and local. The coordinator merges the job integrated first into the other before its last review.

## Outcome and reason
Since J003 a cached copy holds no history and no Skill files. Two update checks suffer: the Skill check downloads each installed Skill's files in its own request, and a Pi Package whose new commit keeps its version is reported as current, because nothing proves that the installed commit is older. This job makes both as good as they were on a full mirror.

## Design settled by the coordinator
Git behavior below was observed on 2026-12-23 with Git 2.56.1 against GitHub.

Skills:
1. `assessUpdateBatch` (`src/update-batch.ts:78`) reads every Skill in parallel. Group the selections by resolved Source id and selected ref, and before reading ensure the contents of all their trees with one download per group, through an optional method of the access seam (`src/update-batch.ts:23`); an access without it keeps today's behavior. Handle at most 4 groups at a time.
2. If that download fails, the group's Skills whose contents are missing get that error as their reason and are not read again, so an offline check fails once per Source and not once per Skill, and never prompts twice. Skills whose contents are already local are still assessed.
3. A missing or invalid Skill path affects only its own item.

Packages:
4. History matters only when the installed commit is known, differs from the Source commit, the case is not Claude with a manifest version, and the versions do not already prove an update (`src/package-host-plans.ts:230`). In every other case nothing is downloaded.
5. Commit history must not go into the light copy: `fetch --unshallow --filter=tree:0` there breaks later fetches of other refs (`could not fetch ... from promisor remote`). Keep it in a separate bare repository inside the copy, for example `<copy>/agent-depot-history`, with `remote.origin.partialclonefilter=tree:0`, so it disappears together with the copy. `git fetch -q --no-tags --no-write-fetch-head --recurse-submodules=no --filter=tree:0 origin +<selection>:<ref>` works and later fetches are incremental: 0.9 s and 490 KB for 622 commits, 2.3 s and 15 MB for 15,701 commits.
6. Read before downloading. In the copy itself only exit code 0 of `merge-base --is-ancestor` counts while the copy is shallow, because two light refreshes leave both commits there as unrelated roots. When the copy is not shallow (an old full mirror, or the fallback to all refs) its answer is final, and nothing is downloaded; this also keeps dumb HTTP servers away from the history download. In the history repository, once it holds the newer commit its answer is final, so a rewritten history does not download on every check. An unknown commit gives exit code 128 and means "not in the history".
7. The download uses the same Source lock, silent-then-prompting attempts, `copyOptions` and exit tracking as J003's downloads (`src/git-source.ts:548`), and looks again after taking the lock. An interrupted creation must not leave a repository that later checks trust.
8. Three answers instead of two: the installed commit precedes the Source's, it is not in its history, or the history could not be obtained. Today `isAncestor` (`src/git-source.ts:746`) and the `.catch` at `src/package-flow.ts:318` merge the last two. With the third answer the status is `unknown` with the real reason, unless the versions prove an update; never `current` with "installed commit not found in Source history".
9. Only `checkUpdates` (`src/package-flow.ts:592`) may download history. The other callers of `inspect` (Installations view, `package inspect`, `profile export`, the TUI package actions) use history that is already local, so opening a view stays offline. Where such a view cannot tell, it must say that the update was not checked and not claim `current`.

## Scope
In: the design above; the notes "until copies keep history" and "holds no history" in README.md, README.es.md and CHANGELOG `[Unreleased]`, replaced by the final behavior.
Out: history for Skills, a new setting or flag, deleting copies (J005), history of the installed Pi checkout.

## Inputs to read
- `src/update-batch.ts`, `src/update-flow.ts:73`, `src/tui/updates.ts:260`.
- `src/git-source.ts`: `GitSourceSnapshotAccess`, `createLightCopy`, `silentThenPrompting`, `copyOptions`.
- `src/package-flow.ts:289`, `src/package-flow.ts:332`, `src/package-host-plans.ts:256`, `src/package-model.ts:93`, `src/tui/package-rows.ts:88`, `src/skill-discovery.ts` (`SourceContentAccess` and its default).

## Impact map
- Impact map:
  - Consumers of `assessUpdateBatch`: `src/update-flow.ts:81`, used by the CLI and the Updates view.
  - Consumers of `assessUpdate` and `installedCommitIsAncestor`: `src/package-flow.ts`, `src/tui/package-rows.ts`, `src/package-host-plans.ts:230`.
  - Consumers of `inspect`: `src/package-cli.ts:63`, `src/profile-export.ts:196`, `src/tui/installations.ts:197`, `src/tui/package-actions.tsx:76`.
  - Existing guards: size limits of `src/source-snapshot.ts`, the per-Source lock, `validateGitRef`.
  - Reusable helpers: `withBlobSizes`, `ensureBlobs`, `downloadLocked`, `parseSkillTreeRecord`, all in `src/git-source.ts`.
  - Tests that exercise the area: `tests/update-batch.test.ts`, `tests/package-flow.test.ts`, `tests/package-evidence.test.ts`, `tests/package-updates.test.ts`, `tests/light-copy.test.ts`, `tests/source-snapshot-batch.test.ts`, `tests/tui-updates-view.test.tsx`.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json`, `lint`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json`, `test`), job check.
  - Build: `tsc` and `pnpm typecheck` (`package.json`), job checks.
  - Dead code: fallow `dead-code` (`package.json`, `audit:dead-code`), not a job check; every new `src/` module goes in a `.fallowrc.json` zone.
  - Duplicated logic: fallow `dupes` (`package.json`, `audit:dupes`), not a job check; reuse the helpers in the impact map.

## Acceptance
- Several installed Skills of one Source and ref are assessed with one content download, with the same statuses as on a full mirror; two refs of one URL are separate groups.
- With the server gone, the check makes one failed download attempt per group, not one per Skill, and still assesses the Skills whose contents are local.
- A Pi Package with a new commit is reported as `update available` when the installed commit precedes it, both when the version is unchanged and when the manifest has no version, on a copy refreshed twice.
- A rewritten history compares the manifest versions with today's reason, and a second check downloads nothing.
- Without history and without network the status is `unknown` with the download's reason, unless the versions prove an update.
- No history is downloaded for equal commits, for Claude Packages with a manifest version, when versions prove the update, on an old full mirror, on a copy made by the fallback to all refs, or by any caller other than `checkUpdates`.
- After a history download, refreshing the same and another ref and reading Skills still work, and the history holds no trees or file contents (on a server that supports filters).

## Checks
- Checks and expected evidence: report each with the full candidate SHA, one per bullet:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test:single tests/update-batch.test.ts`
  - `pnpm test:single tests/package-flow.test.ts`
  - `pnpm test:single tests/package-evidence.test.ts`
  - `pnpm test:single tests/package-updates.test.ts`
  - `pnpm test:single tests/light-copy.test.ts`
  - `pnpm test:single tests/source-snapshot-batch.test.ts`
  - `pnpm test:single tests/tui-updates-view.test.tsx`
  - `node /home/iseoane/Work/isSWF/tools/isswf-verify.mjs --project /home/iseoane/Work/isSWF_worktrees/agent-depot-i0047-j004 --tier job` (foreground, 10 minute timeout, once on the final commit)
- Tests use temporary directories and local repositories through `file://`. No test uses the network, the real cache or the real state.

## Dependencies, risks, pending decisions
Depends on J003, integrated. Risks: a false `current`, covered by point 8; a server without filters sends the history with file contents, accepted because it happens once and only where it is needed. No pending decision.

## Methodology
- Methodology considered:
  - isswf-writing: not selected: small corrections in both READMEs and CHANGELOG entries.
  - isswf-interview: not selected: the operator settled scope and behavior (Decisions 2026-12-23).
  - researcher: not selected: the coordinator observed the Git behavior; results are in the design section.
  - planner: not selected: the coordinator designed the job from its own code reading.
  - design principles: selected: a contract between modules changes. Path: /home/iseoane/Work/isSWF/.agents/roles/references/design-principles.md
  - execution principles: selected: bounded retries, locks and concurrency. Path: /home/iseoane/Work/isSWF/.agents/roles/references/execution-principles.md
  - verification principles: not selected: the acceptance tests on real local repositories give the evidence.
  - isswf-debug: not selected: no defect.
  - bug diagnosis: not selected: no defect.
  - isswf-tdd: selected: new behavior with cheap seams on local repositories; RED commit before GREEN. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-tdd/SKILL.md
  - isswf-e2e: not selected: no new journey; the E2E suite runs in CI on the initiative PR.
  - isswf-security: selected: server data and refs reach Git arguments. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-security/SKILL.md
  - isswf-performance: not selected: the coordinator measures the result on a temporary cache.
  - isswf-observability: not selected: no instrumentation.
  - isswf-handoff: selected for the coordinator's review handoff, not for the worker. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-handoff/SKILL.md

## Implementation units
1. One download per Source in the Skill check. Closes when its tests pass.
2. History on demand for Packages, with its statuses, views and documentation. Closes when review passes.
