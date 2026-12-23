# I0047 J005 brief r1 — Delete cached copies that nothing uses

Trusted factory root: /home/iseoane/Work/isSWF. Project: /home/iseoane/Work/agent-depot. Examined base: a4140ab6c6d9df74090104d73004aee5d4b942d8 (`initiative/I0047`, J001, J002, J003 and J006 integrated).

- Target codebase base (full Git SHA): a4140ab6c6d9df74090104d73004aee5d4b942d8

Read `AGENTS.md` first.

- Owner: coordinador. Role: `isswf-worker` (Claude, sonnet medium), in worktree `/home/iseoane/Work/isSWF_worktrees/agent-depot-i0047-j005` on branch `feat/i0047-j005`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Operation ownership: worker writes and commits on the job branch; the coordinator reviews, integrates into `initiative/I0047` and opens the initiative PR.
- Size: M
- Budget: one worker run, up to 3 review rounds with 2 correction cycles.
- Indicative time: unknown (no timing recorded for this size in this project). A guide, not a limit.
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session; a headless child may lack them, report which you used). Codegraph indexes the primary checkout, which does not hold this initiative's code; read changed files directly.
- Parallel work: J004 runs at the same time in its own worktree. Both touch `src/git-source.ts`, the READMEs and the CHANGELOG: keep your edits there small and local. The coordinator merges the job integrated first into the other before its last review.

## Outcome and reason
Removing a Source leaves its cached copy on disk forever; the operator has two such copies and asked that uninstalling also cleans the cache. After this job, removing a Source deletes its copy unless something installed uses it, and `agent-depot source prune` deletes the copies that nothing uses.

## Design settled by the coordinator
1. **Who uses a copy.** A copy is a directory named by the 24 hexadecimal digits of its Source id. It is used by: a registered Source, a user-global Skill record, a recorded Package selection, a managed Agent definition (`src/agent-state.ts:10`). Match by Source id, deriving it from the URL where a record holds a URL; never compare URL strings. MCP servers keep no record of their Source, and App recipes use none. Project manifests cannot be found, so every preview says that a project which uses the copy must refresh the Source again.
2. **One core module.** Usage, plan and result live in a new module of the application or core zone, registered in `.fallowrc.json`; the CLI and the TUI only render and confirm. The deletion primitive lives in `src/git-source.ts`, which owns the lock and may not import state modules: it receives the last usage check as a callback.
3. **Deletion.** Take the Source lock (`src/git-source.ts:1033`), check usage again, check that the path is still a real directory directly inside the cache, rename it to a sibling that ends in `.tmp`, then delete it. An interruption then leaves only what doctor already reports and repairs. A copy that is being refreshed is kept and reported as busy.
4. **Paths travel together.** The cache path and the three state locations come from the same configuration as the running operations. When an embedder or a test injects its own Source state without the others, nothing outside its sandbox may be read as "unused" or deleted.
5. **Unreadable state.** `source prune` refuses, naming the file, and deletes nothing. `source remove` still removes the Source as today, keeps the copy and says why.
6. **Source removal.** The CLI preview (`src/cli.ts:420`) and the TUI preview (`src/tui/sources-view.tsx:125`) say whether the copy will be deleted, with its size, or kept, with what uses it. The decision takes into account the Skills selected for removal in the same command. The deletion comes last, after the records are saved; if it fails, the Source is still removed, the message says that the copy remains and names `source prune`.
7. **`agent-depot source prune [--yes]`.** The preview lists each unused copy with its URL and size, and the total. The URL is read from the copy's own Git configuration without network, and is shown as unknown when it is missing or its Source id does not match the directory name; it is untrusted text for the terminal. Without `--yes` nothing is deleted. Entries that are not real directories with a valid name (files, links, `.lock`, `.tmp`, other names) are never deleted; `.lock` and `.tmp` stay with doctor. One failure does not stop the others, and the exit code then follows the CLI's existing convention for partial failures. An empty or missing cache is a success with a message.

## Scope
In: the design above, the CLI usage lines, README.md and README.es.md ("never deletes Source caches", a short `source prune` section, a pointer from the uninstall section), CHANGELOG `[Unreleased]`.
Out: a prune action in the TUI, deleting copies in `skill remove`, `package uninstall`, `agent remove` or `uninstall --data` (they keep today's behavior, and `source prune` covers what they leave), pruning refs inside a copy, automatic pruning.

## Inputs to read
- `src/sources.ts:224`, `src/sources.ts:125`, `src/source-state.ts`, `src/package-state.ts` (`readPackageStateFile`), `src/agent-state.ts` (whether `list()` writes; a preview must not leave anything behind).
- `src/doctor.ts:126` and `src/doctor-fix.ts:40` (containment and recheck), `src/path-safety.ts`.
- `src/git-source.ts:936`, `sourceIdForUrl` and `defaultGitSourceCachePath` in `src/git-source.ts`.
- `src/cli.ts:221`, `src/cli.ts:204`, `src/tui/sources-view.tsx:271`.

## Impact map
- Impact map:
  - Consumers of `removeGitSource`: `src/cli.ts:482`, `src/tui/sources-view.tsx:339`; test fakes in `tests/tui-sources-actions.test.tsx` and `tests/tui-sources-multiselect.test.tsx`.
  - Consumers of the cache directory: `src/git-source.ts`, `src/doctor.ts`.
  - Existing guards: `assertContainedBelow` and link checks in `src/path-safety.ts`, the per-Source lock, `tests/source-state-isolation.test.ts`.
  - Reusable helpers: lock-free readers `readSourceStateFile`, `readPackageStateFile`; `requireConfirmation` in `src/cli.ts`; the terminal text sanitizing the CLI already uses for untrusted names.
  - Tests that exercise the area: `tests/sources.test.ts`, `tests/cli.test.ts`, `tests/tui-sources-removal.test.tsx`, `tests/tui-sources-actions.test.tsx`, `tests/git-source-lock.test.ts`, `tests/doctor.test.ts`.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json`, `lint`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json`, `test`), job check.
  - Build: `tsc` and `pnpm typecheck` (`package.json`), job checks.
  - Dead code: fallow `dead-code` (`package.json`, `audit:dead-code`), not a job check; every new `src/` module goes in a `.fallowrc.json` zone.
  - Duplicated logic: fallow `dupes` (`package.json`, `audit:dupes`), not a job check; reuse the helpers in the impact map.

## Acceptance
- Without `--yes`, `source prune` changes nothing and lists copy, URL, size and the warning about projects; with `--yes` it deletes exactly those copies.
- A copy used by any one of the four kinds of user is kept, by `source prune` and by `source remove`, also when the record's URL is written differently from the registered one but has the same Source id.
- A Source or installation recorded between the preview and the deletion saves its copy.
- With each state file unreadable in turn, `source prune` deletes nothing and `source remove` removes the Source and keeps the copy.
- A link, a file, an invalid name, a `.lock` and a `.tmp` in the cache are never deleted; a link with a valid name does not touch its target.
- `source remove` in the CLI and the TUI deletes an unused copy, says so in the preview and in the result, and a failed deletion does not undo the removal.
- A copy whose lock is held is kept and reported.

## Checks
- Checks and expected evidence: report each with the full candidate SHA, one per bullet:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test:single tests/sources.test.ts`
  - `pnpm test:single tests/cli.test.ts`
  - `pnpm test:single tests/cli-options.test.ts`
  - `pnpm test:single tests/tui-sources-removal.test.tsx`
  - `pnpm test:single tests/tui-sources-actions.test.tsx`
  - `pnpm test:single tests/tui-sources-multiselect.test.tsx`
  - `pnpm test:single tests/git-source-lock.test.ts`
  - `pnpm test:single tests/doctor.test.ts`
  - `pnpm test:single tests/source-state-isolation.test.ts`
  - `node /home/iseoane/Work/isSWF/tools/isswf-verify.mjs --project /home/iseoane/Work/isSWF_worktrees/agent-depot-i0047-j005 --tier job` (foreground, 10 minute timeout, once on the final commit)
- Tests use temporary directories and local repositories through `file://`. No test uses the network, the real cache or the real state.
- Also a new test file for the core module, reported the same way.

## Dependencies, risks, pending decisions
Depends on J003, integrated. Main risk: deleting a copy in use or something outside the cache; points 1 to 5 and their tests cover it. A deleted copy can always be downloaded again. No pending decision.

## Methodology
- Methodology considered:
  - isswf-writing: not selected: small corrections in both READMEs and CHANGELOG entries.
  - isswf-interview: not selected: the operator settled scope and behavior (Decisions 2026-12-23).
  - researcher: not selected: the coordinator observed the Git behavior; results are in the design section.
  - planner: not selected: the coordinator designed the job from its own code reading.
  - design principles: selected: a contract between modules changes. Path: /home/iseoane/Work/isSWF/.agents/roles/references/design-principles.md
  - execution principles: selected: deletion, locks and partial failure. Path: /home/iseoane/Work/isSWF/.agents/roles/references/execution-principles.md
  - verification principles: not selected: the acceptance tests on real local repositories give the evidence.
  - isswf-debug: not selected: no defect.
  - bug diagnosis: not selected: no defect.
  - isswf-tdd: selected: new behavior with cheap seams on temporary directories; RED commit before GREEN. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-tdd/SKILL.md
  - isswf-e2e: not selected: no new journey; the E2E suite runs in CI on the initiative PR.
  - isswf-security: selected: the job deletes directories and shows text from a copy. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-security/SKILL.md
  - isswf-performance: not selected: the coordinator measures the result on a temporary cache.
  - isswf-observability: not selected: no instrumentation.
  - isswf-handoff: selected for the coordinator's review handoff, not for the worker. Path: /home/iseoane/Work/isSWF/.agents/skills/isswf-handoff/SKILL.md

## Implementation units
1. Usage, plan and deletion in the core, with `source prune`. Closes when its tests pass.
2. Source removal in CLI and TUI, and documentation. Closes when review passes.
