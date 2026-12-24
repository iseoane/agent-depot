# I0048 J004 brief r1 — Approval also covers the MCP and hook files of a Claude Package

Trusted factory root: ~/.claude/plugins/cache/isswf/isswf/1.14.0. Project: ~/Work/agent-depot. Examined base: 5985946ffd55aa93b4121da98fff2a9103067348 (`initiative/I0048`).

- Target codebase base (full Git SHA): 5985946ffd55aa93b4121da98fff2a9103067348

Read `AGENTS.md` first.

- Owner: coordinador. Role: `isswf-worker` (Claude, sonnet medium), in worktree `~/Work/isSWF_worktrees/agent-depot-i0048-j004` on branch `feat/i0048-j004`. Reviewer: `isswf-reviewer` (Claude, opus medium).
- Operation ownership: worker writes and commits on the job branch; the coordinator reviews and integrates into `initiative/I0048`.
- Size: M (one approval check, with one well-bounded security risk)
- Budget: one worker run, up to 3 review rounds with 2 correction cycles.
- Indicative time: about 15 minutes for the worker (the J001 worker run, 2026-12-24). A guide, not a limit.
- Memory and index: Engram project key `agent-depot`; Engram available: yes; Codegraph available: yes (coordinator session; a headless child may lack them, report which you used). Codegraph indexes the primary checkout, which lacks J001: read changed files in the worktree.

## Outcome and reason
Approving a Package approves what its Host commands install, and that includes MCP servers and hooks, which run processes. Today the approval covers only the manifests (`src/package-bundles.ts`, `manifestDigest`). A plugin that keeps them in `.mcp.json` or `hooks/hooks.json` can change the command it runs and stay approved. After this job such a change asks for approval again.

## Accepted decisions (plan, Decisions 2026-12-24)
- The operator approved this change. Accepted consequence: some Packages must be approved once more.

## Design settled by the coordinator
1. **Which files.** For an installable Claude Package: `<plugin root>/.mcp.json`, `<plugin root>/hooks/hooks.json` and every file path that the plugin manifest or its marketplace entry declares under `mcpServers` or `hooks`, relative to the plugin root. This includes a plugin without `plugin.json`, whose marketplace entry alone describes it. The bundle descriptor carries these candidate paths, filled where the plugin root is known (`src/package-bundles.ts`, `buildMarketplaceDescriptor`). Inline values are already in the manifest digest. A declared value that is not a path inside the Source (a URL, `..`) adds no file. Scripts that a hook calls and every other file stay out. Pi Packages do not change.
2. **Reading them.** The snapshot already holds the default files of plugins with a manifest, unless they are marked `unavailable` (their `content` is then empty and must never be hashed as contents). The Package flow reads the others through a new optional method of `SourceContentAccess`, backed by `GitSourceSnapshotAccess.readFile` (`src/git-source.ts:1099`) and, for the built-in Source, by its directory, with the existing path containment and size limits.
3. **Three outcomes.** A file is read, does not exist at that commit, or cannot be read. A missing file adds nothing. Cannot be read means: its contents could not be downloaded, it is over the size limit, or it is not a regular file, such as a symbolic link.
4. **Digest.** `PackageDeclaration` (`src/package-model.ts`) gains one optional field: a SHA-256 over the sorted paths and exact bytes of the files that exist, built like `manifestDigest`. It is absent when no file exists, so a Package without these files keeps its approval. `manifestDigest` itself does not change.
5. **Cannot be read.** For an action that runs Host commands, `planLifecycle`, `approvalStatus`, `approve` and `executeLifecycle` refuse with a message that names the file and the reason; nothing is approved or run. `forget` and `select` keep working. `inspect` does not fail: it reports `needs approval` with that reason, and the CLI and the TUI show it.
6. **Network.** Planning, approving and executing may download a missing file as they do for other files. `inspect` and lists try only what the brief download of optional files allows (`optionalBlobSizes`): no prompt and a short wait.
7. **Between preview and execution.** `planDifference` also compares the new digest and says that the MCP or hook files changed.
8. **What the operator sees.** The CLI preview and the TUI preview list the paths that the approval covers besides the manifests, escaped like the other text from a Source. No contents, commands or variable values are shown.

## Scope
In: the design above, README.md and README.es.md (approval of a Package), CHANGELOG `[Unreleased]`, which says that Packages with these files must be approved once more.
Out: approvals of App recipes, `agent-depot mcp install`, hook scripts, the Catalog (J002, J003), naming the members of declared files that the snapshot does not carry.

## Inputs to read
- `src/package-bundles.ts`: `parseClaudePluginManifest`, `buildMarketplaceDescriptor`, `marketplaceOnlyDescriptor`, `manifestDigest`, `stringPaths`.
- `src/package-flow.ts:187` (`deriveBundle`), `planFromBundle`, `inspect`, `src/package-flow.ts:504` (`approvalStatus`, `approve`, `executeLifecycle`), `declarationFor`, `planDifference`.
- `src/package-host-plans.ts:207` (`packageApprovalDigest`), `src/package-state.ts:400`.
- `src/git-source.ts:1099` (`readFile`) and `optionalBlobSizes` in the same file; `src/skill-discovery.ts:97`.
- `src/package-plugin-members.ts` for the default locations.

## Impact map
- Impact map:
  - Consumers of the declaration and its digest: `src/package-flow.ts`, `src/package-host-plans.ts`, `src/package-state.ts`.
  - Consumers of approval and inspection: `src/package-cli.ts:75`, `src/cli.ts:1273`, `src/tui/package-actions.tsx:69`, `src/tui/package-rows.ts:143`, `src/tui/updates.ts:418`, `src/tui/installations.ts`.
  - Implementers of `SourceContentAccess`: the default in `src/skill-discovery.ts` and the fakes in `tests/`; the new method is optional. Without it, a file the snapshot lacks cannot be read.
  - Existing guards: `src/path-safety.ts`, the limits in `src/git-source.ts`, `tests/package-boundaries.test.ts`, zones in `.fallowrc.json`.
  - Tests that exercise the area: `tests/package-flow.test.ts`, `tests/package-bundles.test.ts`, `tests/package-host-plans.test.ts`, `tests/package-state.test.ts`, `tests/package-cli.test.ts`, `tests/light-copy.test.ts`, `tests/tui-packages.test.tsx`, `tests/package-labels.test.ts`.

## Quality inventory
- Quality inventory:
  - Lint: ESLint over `src`, `resources/pi`, `tests` (`package.json`, `lint`), job check.
  - Tests: `node --test` from `dist/` with `tests/isolated-env.ts` preloaded (`package.json`, `test`), job check.
  - Build: `tsc` and `pnpm typecheck` (`package.json`), job checks.
  - Dead code: fallow `dead-code` (`package.json`, `audit:dead-code`), not a job check; runs in CI.
  - Duplicated logic: fallow `dupes` (`package.json`, `audit:dupes`), not a job check; reuse the helpers in the impact map.

## Acceptance
- With an approved Package, changing, adding or removing its `.mcp.json`, its `hooks/hooks.json` or a file its manifest or marketplace entry declares for them asks for approval again, for `install`, `update` and `uninstall`. Changing any other file does not.
- The same holds for a plugin without `plugin.json`.
- A Claude Package without those files, and every Pi Package, keeps the approval digest it has at the base; a test fixes the literal digest value.
- When one of those files cannot be read, no Host command runs, nothing is approved, and the message names the file and the reason; an earlier approval does not count. `package inspect` still answers, with the reason.
- An unavailable file gives neither the digest of an empty file nor that of a missing one.
- `inspect` never prompts for credentials.
- The previews list the covered paths, with control characters escaped.

Coverage: the new tests cover every criterion with local repositories; no E2E journey does, because none changes a plugin between approvals. Review is semantic with a security focus, combined with the job checks: the risk is a change that stays approved. It stops at a pass with no open finding.

## Checks
- Checks and expected evidence: report each with the full candidate SHA, one per bullet:
  - `pnpm typecheck`
  - `pnpm lint`
  - `pnpm test:single tests/package-flow.test.ts`
  - `pnpm test:single tests/package-bundles.test.ts`
  - `pnpm test:single tests/package-host-plans.test.ts`
  - `pnpm test:single tests/package-state.test.ts`
  - `pnpm test:single tests/package-cli.test.ts`
  - `pnpm test:single tests/light-copy.test.ts`
  - `pnpm test:single tests/tui-packages.test.tsx`
  - `pnpm test:single tests/package-labels.test.ts`
  - `node ~/.claude/plugins/cache/isswf/isswf/1.14.0/tools/isswf-verify.mjs --project ~/Work/isSWF_worktrees/agent-depot-i0048-j004 --tier job` (foreground, 10 minute timeout, once on the final commit)
- In the worktree do not run pnpm: call the same tools with `node node_modules/...` (for one test: `node node_modules/typescript/bin/tsc`, then `node scripts/test-single.mjs <file>`), as `.isswf/project-setup.md` explains.
- Tests use temporary directories and local repositories through `file://`. No test uses the network, the real cache, the real state or a real Host command.
- The coordinator runs the Windows CI job on the branch before integration, because the job reads files by path.

## Dependencies, risks, pending decisions
Depends on J001, integrated. Main risk: a change that keeps its approval, or a Package that can never be approved; points 1 to 3 cover both. No pending decision.

## Methodology
- Methodology considered:
  - isswf-writing: not selected: small corrections in both READMEs and CHANGELOG entries.
  - isswf-interview: not selected: the operator settled scope and consequence (Decisions 2026-12-24).
  - researcher: not selected: the coordinator read the code; results are in the design section.
  - planner: not selected: the coordinator designed the job from its own code reading.
  - design principles: selected: the approval declaration and the content access contract change. Path: ~/.claude/plugins/cache/isswf/isswf/1.14.0/.agents/roles/references/design-principles.md
  - execution principles: not selected: no parallel ownership, retry or migration.
  - verification principles: not selected: tests on real local repositories give the evidence.
  - isswf-debug: not selected: no defect with an unknown cause.
  - bug diagnosis: not selected: no defect with an unknown cause.
  - isswf-tdd: selected: new behavior with cheap seams; RED commit before GREEN. Path: ~/.claude/plugins/cache/isswf/isswf/1.14.0/.agents/skills/isswf-tdd/SKILL.md
  - isswf-e2e: not selected: no new journey; the E2E suite runs in CI on the initiative PR.
  - isswf-security: selected: the approval is the control before repository content runs processes. Path: ~/.claude/plugins/cache/isswf/isswf/1.14.0/.agents/skills/isswf-security/SKILL.md
  - isswf-performance: not selected: at most a few extra Git reads for Packages that declare other paths.
  - isswf-observability: not selected: no instrumentation.
  - isswf-handoff: selected for the coordinator's review handoff, not for the worker. Path: ~/.claude/plugins/cache/isswf/isswf/1.14.0/.agents/skills/isswf-handoff/SKILL.md

## Implementation units
1. The descriptor names the files and the flow reads them with their three outcomes. Closes when its tests pass.
2. The approval covers them, refuses what cannot be read, and the CLI and TUI show it, with the documentation. Closes when review passes.
