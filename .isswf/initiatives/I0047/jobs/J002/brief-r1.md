# I0047 J002 brief r1 — Read a cached Source whose file contents are not all present

Trusted factory root: /home/iseoane/Work/isSWF. Project: /home/iseoane/Work/agent-depot. Examined base: d9fb14d37012a1e058722c983e240196a42d01b1 (`main`).

- Target codebase base (full Git SHA): d9fb14d37012a1e058722c983e240196a42d01b1

Read `AGENTS.md` first.

- Owner: coordinador. Role: `isswf-worker` (Claude, sonnet medium), in worktree `/home/iseoane/Work/isSWF_worktrees/agent-depot-i0047-j002` on branch `feat/i0047-j002`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Operation ownership: worker writes and commits on the job branch; the coordinator reviews, integrates into `initiative/I0047` and opens the initiative PR.
- Size: M
- Budget: one worker run, up to 3 review rounds with 2 correction cycles.
- Indicative time: unknown (no timing recorded for this size in this project). A guide, not a limit.
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session; a headless child may lack them, report which you used). Codegraph indexes the primary checkout; read changed files directly.
- Parallel work: J001 runs at the same time and changes the refresh side of `src/git-source.ts` (class `GitSourceAccessAdapter`, `GitSourceRefreshOptions`). Here touch only the read side and shared constants, with small edits.

## Outcome and reason
J003 will make a refresh store only the file listing and the manifests. Before that, every read must cope with a missing file content by downloading it on purpose, once, in one batch. On today's full mirrors nothing changes.
See the plan `.isswf/initiatives/I0047/plan.md`; its `## Decisions` holds the operator's words and the measurements.

## Scope
In, in `GitSourceSnapshotAccess` (`src/git-source.ts:326`) and `src/skill-discovery.ts`:
- `readSkillTreeSnapshot`, `readSnapshot` and `readFile` list entries without sizes, find which blobs are missing, download the missing ones in one batch, then read sizes and contents locally. `ls-tree -l` asks for sizes and would make Git download each missing blob, so it cannot run before the batch.
- Every read command runs with `GIT_NO_LAZY_FETCH=1`, so a read never downloads by accident.
- The batch download that works against GitHub, verified by the coordinator with Git 2.56.1: `git -C <mirror> -c fetch.negotiationAlgorithm=noop fetch -q --no-tags --no-write-fetch-head --recurse-submodules=no --filter=blob:none --stdin origin`, object ids on stdin, one per line. Without the `noop` setting it failed with "did not send all necessary objects". It needs `remote.origin.url`, `remote.origin.promisor=true` and `remote.origin.partialclonefilter=blob:none` in the mirror, which J003 will write; test fixtures set them (or use `git clone --bare --depth 1 --filter=blob:none` from a `file://` URL whose repository has `uploadpack.allowFilter` and `uploadpack.allowAnySHA1InWant` enabled).
- The download holds the Source lock (`acquireSourceLock`, `src/git-source.ts:689`) and checks again what is missing once it holds it, so two readers do not download twice.
- Prompts: try first with `GIT_TERMINAL_PROMPT=0`; if that fails, retry once allowing prompts, through one process-wide queue so that two repositories never prompt at once.
- If contents are still missing, fail with an error that names the Source and says that the files could not be downloaded, with Git's reason.
- `collapseIdenticalSkills` (`src/skill-discovery.ts:270`) compares repeated Skills by their whole content. For Git Sources use the Git object ids of the directory's files (path, mode, object id) from the listing instead, so discovery downloads nothing. Add the access method this needs; built-in and injected accesses keep the current digest.

Out: what a refresh stores (J003), update checks and commit ancestry (J004), any CLI or TUI text beyond the error above.

## Inputs to read
- `src/git-source.ts:27-45`, `:119-182`, `:293-572`, `:689-880` (lock); `src/source-snapshot.ts` (whole file).
- `src/skill-discovery.ts:85-200`, `:255-325`; `src/process-runner.ts` (`ProcessRunOptions`: `env`, `stdin`, `timeoutMs`).
- `tests/source-snapshot-batch.test.ts`, `tests/git-source.test.ts`, `tests/skill-discovery.test.ts`, `tests/package-content.test.ts`.

## Impact map
- Impact map:
  - Consumers: `src/skill-discovery.ts` `NodeSourceContentAccess` (all Skill, agent, MCP and Package discovery, installs and update checks), `src/package-content.ts:99` (`readResolvedCommit`, `listFiles`, `readFile`).
  - Existing guards: `SKILL_TREE_LIMITS`, `SOURCE_SNAPSHOT_LIMITS`, `assertListedBlobSizes`, path and object-id validation, `reuseSourceSnapshot` keyed by commit.
  - Reusable helpers: `decodeBatchBlobs`, `decodeSnapshotBatch`, `acquireSourceLock`, `runProcess` with `stdin`. `git cat-file --batch-check` gives presence and size in one process.
  - Tests that exercise the area: the four files above, plus `tests/agent-discovery.test.ts`, `tests/mcp-source.test.ts`, `tests/package-owned-skills.test.ts`.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json`, `lint`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json`, `test`), job check.
  - Build: `tsc` and `pnpm typecheck` (`package.json`), job checks.
  - Dead code: fallow `dead-code` (`package.json`, `audit:dead-code`), not a job check; every new `src/` module goes in a `.fallowrc.json` zone.
  - Duplicated logic: fallow `dupes` (`package.json`, `audit:dupes`), not a job check; reuse the helpers in the impact map.

## Acceptance
- With a mirror that has the listing but no contents, `readSkillTreeSnapshot`, `readFile` and `readSnapshot` return the same bytes as with a full mirror, with at most one successful download each; a second read downloads nothing.
- With a full mirror no read runs `fetch`.
- A missing content with no network gives the named error, not a Git internal message alone, and leaves no lock behind.
- Two simultaneous reads of the same missing Skill make one download.
- Oversized files are still refused by path, size and limit, and existing batch-count tests stay green (adjust a count only for the added presence check, and say so).
- Discovery of a Source with identical repeated Skills runs no download on a mirror that has only the manifests, and collapses the same Skills as before.

## Checks
- Checks and expected evidence: report each with the full candidate SHA, one per bullet:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test:single tests/source-snapshot-batch.test.ts`
  - `pnpm test:single tests/git-source.test.ts`
  - `pnpm test:single tests/skill-discovery.test.ts`
  - `pnpm test:single tests/package-content.test.ts`
  - `pnpm test:single tests/git-source-lock.test.ts`
  - `pnpm test:single tests/agent-discovery.test.ts`
  - `pnpm test:single tests/mcp-source.test.ts`
  - `node /home/iseoane/Work/isSWF/tools/isswf-verify.mjs --project /home/iseoane/Work/isSWF_worktrees/agent-depot-i0047-j002 --tier job` (foreground, 10 minute timeout, once on the final commit)

## Dependencies, risks, pending decisions
Independent of J001. Risks: a file size is only known after its download, so the limit protects memory and installs, not the network (as today, where a refresh downloads everything). Git versions without `GIT_NO_LAZY_FETCH` ignore it; the explicit batch runs first, so the result is the same. Tests use local repositories only, never the network or the user's cache. No pending decision.

## Methodology
- Methodology considered:
  - isswf-writing: not selected: no documentation; J003 documents the new cache.
  - isswf-interview: not selected: the operator settled scope and behavior (Decisions 2026-12-23).
  - researcher: not selected: the coordinator read the code and measured Git behavior; results are in the plan.
  - planner: not selected: the coordinator planned the initiative from its own code reading.
  - design principles: selected: the content access contract gains a method. Path: /home/iseoane/Work/isSWF/.agents/roles/references/design-principles.md
  - execution principles: selected: concurrency, retries and repeated operations. Path: /home/iseoane/Work/isSWF/.agents/roles/references/execution-principles.md
  - verification principles: not selected: the focused tests and the job tier give the evidence.
  - isswf-debug: not selected: no defect.
  - bug diagnosis: not selected: no defect.
  - isswf-tdd: selected: new behavior with cheap test seams; RED commit before GREEN. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-tdd/SKILL.md
  - isswf-e2e: not selected: no new journey; the E2E suite runs in CI on the initiative PR.
  - isswf-security: selected: untrusted repository listings now drive a download request. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-security/SKILL.md
  - isswf-performance: not selected: acceptance is the number of downloads, not a time budget; J003 measures times.
  - isswf-observability: not selected: no instrumentation.
  - isswf-handoff: selected for the coordinator's review handoff, not for the worker. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-handoff/SKILL.md

## Implementation units
1. Explicit content downloads in every read path on `feat/i0047-j002`. Closes when review passes.
