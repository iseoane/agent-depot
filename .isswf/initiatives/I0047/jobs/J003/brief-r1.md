# I0047 J003 brief r1 — Refresh into a light copy

Trusted factory root: /home/iseoane/Work/isSWF. Project: /home/iseoane/Work/agent-depot. Examined base: 4ddc4bd67e7dc9c25344ea1cd110fddfdabbe6cd (`initiative/I0047`, J001 and J002 integrated).

- Target codebase base (full Git SHA): 4ddc4bd67e7dc9c25344ea1cd110fddfdabbe6cd

Read `AGENTS.md` first.

- Owner: coordinador. Role: `isswf-worker` (Claude, sonnet medium), in worktree `/home/iseoane/Work/isSWF_worktrees/agent-depot-i0047-j003` on branch `feat/i0047-j003`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Operation ownership: worker writes and commits on the job branch; the coordinator reviews, integrates into `initiative/I0047` and opens the initiative PR.
- Size: M
- Budget: one worker run, up to 3 review rounds with 2 correction cycles.
- Indicative time: unknown (no timing recorded for this size in this project). A guide, not a limit.
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session; a headless child may lack them, report which you used). Codegraph indexes the primary checkout, which does not hold J001 and J002; read changed files directly.
- Parallel work: none. You are the only writer.

## Outcome and reason
Today a refresh mirrors every ref with full history (4.5 GB for the operator's Sources). Sources and Catalog need only the file listing of the selected version and the manifests discovery reads (about 3 MB for the same Sources). J002 already reads such copies and downloads Skill files on demand. This job makes the refresh produce them. The plan `.isswf/initiatives/I0047/plan.md` holds the operator's words and measurements in `## Decisions`.

## Design settled by the coordinator
Command behavior below was observed on 2026-12-23 with Git 2.56.1 against GitHub and a local `file://` server.

1. **One selection, one ref.** A selection is the effective ref of a Source: `source.ref ?? gitSourceLocation(url).ref ?? "HEAD"`. The copy stores each selection as its own ref under `refs/agent-depot/`, with a name derived from a digest of the selection, so any valid selection text is a safe ref name. `HEAD` of the copy is a symbolic ref to the default selection's ref; `git symbolic-ref HEAD refs/agent-depot/...` works.
2. **Light fetch.** `git fetch -q --depth=1 --no-tags --no-write-fetch-head --filter=blob:none origin +<selection>:<ref>` works for `HEAD`, a branch, a tag, `refs/pull/N/head` and a full commit SHA. It takes 0.5-0.9 s and 100-600 KB. The copy is a bare repository with `remote.origin.url`, `remote.origin.promisor=true` and `remote.origin.partialclonefilter=blob:none`.
3. **Fetching `HEAD` by name** follows a renamed default branch, which the current mirror does not.
4. **Failure keeps the old state.** Fetch into a temporary ref, download the manifests discovery reads for that commit (the same selection rule as `readSnapshot`), and only then move the selection's ref. A refresh that fails at any step leaves every previous read working.
5. **Old mirrors.** A cache directory made by an earlier version is replaced: build the light copy in a sibling `*.tmp` directory, complete it including manifests, then swap directories under the Source lock and delete the old one. If the swap fails, the old directory is back in place. Until a refresh succeeds, reads keep working on the old mirror with today's resolution. Use a marker that a reader can check without starting a Git process.
6. **Selection not in the copy.** A read of a selection that a light copy lacks downloads that selection once, with the same lock, silent-then-prompting attempts and named error as J002's `downloadBlobs`. This covers pinned versions after an old mirror was replaced. A copy that does not exist at all keeps today's "mirror is not available" error.
7. **Servers that cannot do this.** A server without filter support ignores the filter with a warning and the fetch succeeds with more data; accept it. An abbreviated commit SHA (4 to 39 hexadecimal digits) fails with `couldn't find remote ref`, a server may refuse a full SHA, and the dumb HTTP protocol refuses `--depth`. For these, and only these, fall back to fetching all refs without `--depth` (still with the filter) into the copy, and resolve the selection there. Run Git with `LC_ALL=C` where its message is matched. A missing branch, an authentication failure or being offline must not start the fallback.

## Scope
In:
- The refresh side of `src/git-source.ts` as designed above; share J002's blob download instead of copying it. `downloadBlobs` takes the Source lock, so a refresh that already holds it needs the part below the lock.
- Reads resolve the selection's ref first (src/git-source.ts:545).
- Freshness per selection in `src/source-refresh-session.ts`: a refresh of one ref must not make another ref of the same URL fresh, nor satisfy its call. Views still read the state by Source id, and refreshes of one Source still never overlap.
- From the J001 review: a promptless failure that `refreshConcurrently` will retry must not be shown as a final failure in the Sources row; keep it as refreshing until the retry ends.
- From the J002 review (F2): a content download may now wait or prompt. (a) Leaving the TUI while a content download runs says so, waits for it, and never opens a prompt after the TUI closed (`src/tui/render.tsx:21`). (b) CLI steps that may now download mark `mayPrompt`, so the spinner is not drawn over a credential prompt: `src/cli.ts:1269`, both `src/cli.ts:1646`, and any other step you find that reads Skill contents.
- Doctor accepts a light copy as complete (`src/doctor.ts:121`) and still names leftovers of an interrupted refresh or swap.
- README.md and README.es.md where they say that a refresh mirrors or synchronizes all refs, and where installing now needs network; CHANGELOG `[Unreleased]`.

Out: update-check batching and commit history for unversioned Packages (J004; `isAncestor` answers "unknown" on a light copy until then), deleting unused copies and Source removal (J005), `install --manifest` refreshing one Source several times (plan `## Proposals`), a new setting or flag.

## Inputs to read
- `src/git-source.ts`: whole file. `src/source-snapshot.ts`, `src/source-refresh-session.ts`, `src/skill-discovery.ts` (`SourceContentAccess` and its default).
- `src/package-content.ts` (`gitView`), `src/sources.ts:207`, `src/sources.ts:347`, `src/skill-install.ts:199`.
- `src/cli.ts:1929`, `src/tui/view-retention.ts:63`, `src/tui/updates.ts` (`refreshSources`).

## Impact map
- Impact map:
  - Consumers of the refresh: `src/sources.ts` (`refreshSource`, `refreshProjectSource`), `src/source-refresh-session.ts`, `src/agent-cli.ts`, `src/skill-install.ts`, `src/package-flow.ts`, `src/tui/updates.ts`, `src/tui/sources-view.tsx`, `src/tui/agents-view.tsx`.
  - Consumers of the copy: `GitSourceSnapshotAccess` in `src/git-source.ts`, used by `src/skill-discovery.ts` and `src/package-content.ts`; `src/doctor.ts` (`checkCache`).
  - Existing guards: the per-Source lock (`src/git-source.ts:790`), link checks of `src/path-safety.ts`, `validateGitRef` (`src/git-source.ts:985`), size limits in `src/source-snapshot.ts`.
  - Reusable helpers: `downloadBlobs`, `fetchBlobs`, `withBlobSizes`, `queuePrompting`, `isSourceSnapshotFile`, `cachePathForSource`, all in `src/git-source.ts`.
  - Tests that exercise the area: `tests/git-source.test.ts`, `tests/git-source-lock.test.ts`, `tests/source-snapshot-batch.test.ts`, `tests/source-refresh-session.test.ts`, `tests/tui-source-refresh.test.tsx`, `tests/doctor.test.ts`, `tests/package-content.test.ts`, `tests/sources.test.ts`, `tests/tui-package-journey.test.tsx`, `tests/e2e-packages.test.ts`. Several pin the argument lists of `clone --mirror` and `fetch`; replace those with behavior on real local repositories where that is simpler.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json`, `lint`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json`, `test`), job check.
  - Build: `tsc` and `pnpm typecheck` (`package.json`), job checks.
  - Dead code: fallow `dead-code` (`package.json`, `audit:dead-code`), not a job check; every new `src/` module goes in a `.fallowrc.json` zone.
  - Duplicated logic: fallow `dupes` (`package.json`, `audit:dupes`), not a job check; reuse the helpers in the impact map.

## Acceptance
- After one refresh, and with the server gone, Skill, Agent, MCP and Package discovery return the same results as on a full mirror of the same commit.
- The copy holds one commit per selection and no file contents other than those manifests (checked on a server that supports filters).
- Reading and installing a Skill works for the default branch, a branch, a tag, a full SHA, an abbreviated SHA and a pull-request ref.
- With two refs of one URL, refreshing one neither makes the other fresh nor changes what the other reads.
- An old full mirror keeps answering reads after a failed refresh, and is replaced by a light copy after a successful one, including when it held pinned versions that nothing refreshed yet.
- A refresh that fails while downloading manifests leaves the previous commit readable offline.
- A server that ignores the filter and one that refuses `--depth` or a SHA still give a usable copy; a missing branch and an offline server fail without a second full download.
- The default branch renamed on the server is followed by the next refresh.
- Leaving the TUI during a content download waits with a message and opens no prompt.

## Checks
- Checks and expected evidence: report each with the full candidate SHA, one per bullet:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test:single tests/git-source.test.ts`
  - `pnpm test:single tests/git-source-lock.test.ts`
  - `pnpm test:single tests/source-snapshot-batch.test.ts`
  - `pnpm test:single tests/source-refresh-session.test.ts`
  - `pnpm test:single tests/tui-source-refresh.test.tsx`
  - `pnpm test:single tests/doctor.test.ts`
  - `pnpm test:single tests/package-content.test.ts`
  - `node /home/iseoane/Work/isSWF/tools/isswf-verify.mjs --project /home/iseoane/Work/isSWF_worktrees/agent-depot-i0047-j003 --tier job` (foreground, 10 minute timeout, once on the final commit)
- Tests use local repositories through `file://` with `uploadpack.allowFilter` and `uploadpack.allowAnySHA1InWant` set as each case needs. No test uses the network or the real cache.

## Dependencies, risks, pending decisions
Depends on J001 and J002, both integrated. Main risk: replacing the operator's existing caches; points 4 and 5 and their tests cover it. The cache can always be downloaded again. On Windows an open file can block a directory rename: the swap must then fail cleanly with the old copy in place. No pending decision.

## Methodology
- Methodology considered:
  - isswf-writing: not selected: small corrections in both READMEs and CHANGELOG entries.
  - isswf-interview: not selected: the operator settled scope and behavior (Decisions 2026-12-23).
  - researcher: not selected: the coordinator observed the Git behavior; results are in the design section.
  - planner: not selected: the coordinator designed the job from its own code reading.
  - design principles: selected: the cache layout and the refresh contract change. Path: /home/iseoane/Work/isSWF/.agents/roles/references/design-principles.md
  - execution principles: selected: migration, retries and locks. Path: /home/iseoane/Work/isSWF/.agents/roles/references/execution-principles.md
  - verification principles: not selected: the acceptance tests on real local repositories give the evidence.
  - isswf-debug: not selected: no defect.
  - bug diagnosis: not selected: no defect.
  - isswf-tdd: selected: new behavior with cheap seams on local repositories; RED commit before GREEN. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-tdd/SKILL.md
  - isswf-e2e: not selected: no new journey; the E2E suite runs in CI on the initiative PR.
  - isswf-security: selected: selection text and server data reach Git arguments and a directory is replaced. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-security/SKILL.md
  - isswf-performance: not selected: the coordinator measures refresh, Catalog load and size on a temporary cache.
  - isswf-observability: not selected: no instrumentation.
  - isswf-handoff: selected for the coordinator's review handoff, not for the worker. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-handoff/SKILL.md

## Implementation units
1. Light refresh, selections and replacement of old mirrors, with freshness per selection, the prompting and exit behavior and the documentation, on `feat/i0047-j003`. Commit in useful steps. Closes when review passes.
