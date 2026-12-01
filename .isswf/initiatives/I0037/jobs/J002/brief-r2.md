# I0037 J002 brief r2 — safe self update

Supersedes r1 (draft). Trusted factory root: /home/iseoane/.claude-vanilla/plugins/cache/isswf/isswf/1.11.4. Role `.agents/roles/worker.md`; skill `.agents/skills/isswf-tdd/SKILL.md`.
Project /home/iseoane/0-workspace/agent-depot, branch `feat/i0037-safe-self-update` (created by the coordinator from main at the base named in the dispatch prompt). Read AGENTS.md, CONTEXT.md, docs/adr/ (0004, 0006).

## Cause (J001 A001, same initiative)
`COMMAND_TIMEOUT_MS = 30_000` (src/self-update.ts:11) is applied to `npm install --global` (:164). The install takes ~35 s on the operator's Windows machine; `runProcess` kills the npm tree mid-reify (`taskkill /T /F`), leaving the package copied, a staging dir `node_modules/@iseoane/.agent-depot-<id>` and the bin shims under npm's temporary names. The CLI only prints "npm global update timed out". No EBUSY/EPERM was observed. Read `.isswf/initiatives/I0037/jobs/J001/A001.md` for details.

## Do (acceptance: plan.md J002)
1. Keep 30 s for the quick npm queries (e.g. `npm root --global`); give the install its own much larger bound (10 minutes), as a named constant.
2. After npm reports success, verify the result: installed package version equals the requested one and the bin shims exist in the npm global bin dir (Windows: `agent-depot`, `agent-depot.cmd`, `agent-depot.ps1`; POSIX: `agent-depot`). A mismatch is a failure.
3. On npm failure, timeout or failed verification, the error says the global install may be incomplete and names the recovery command `npm install -g @iseoane/agent-depot@<version>`, plus any leftover npm staging directory `.agent-depot-*` found next to the package (list paths; do not delete them).
4. Regression tests with the injected runner/fs (seam: `createSelfUpdateOperations`, src/self-update.ts:30, :101): install timeout well above 30 s; timed-out result -> recovery message; success with missing shim or wrong version -> failure; previous success path still passes. Keep tests Windows-portable (CI runs windows-latest).
5. Update help/README.md/README.es.md only if user-visible behaviour text there describes self update failure handling.

Out of scope: doctor (J003/J004), not replacing files of the running process (no evidence it is needed).

## Rules
TDD with real RED. Commit on the branch (Conventional Commits, no Claude attribution lines); no push. Run `pnpm typecheck`, `pnpm lint`, `pnpm test`. Write `.isswf/initiatives/I0037/jobs/J002/A001.md` leaving `- Run:` for the coordinator. Report under 200 words.
