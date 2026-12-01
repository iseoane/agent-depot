# I0037 J001 brief r2 — why Windows self update broke the install

Supersedes r1 (r1 assumed a native Windows session). Operator decision 2026-12-01: run J001 from the Linux/WSL2 session through Windows interop (`cmd.exe`, Windows Node v26.12.1 and npm in `C:\Program Files\nodejs`).

Trusted factory root: /home/iseoane/.claude-vanilla/plugins/cache/isswf/isswf/1.11.4. Role `.agents/roles/diagnostician.md` (replaces the worker profile); skill `.agents/skills/isswf-debug/SKILL.md`; reference `.agents/roles/references/bug-diagnosis.md`.
Project /home/iseoane/0-workspace/agent-depot (branch main); read AGENTS.md, CONTEXT.md, docs/adr/ (0004, 0006). Base: the target base SHA named in the dispatch prompt.

## Observed (operator machine, 2026-12-01)
After `agent-depot self update --yes` on Windows: package 0.6.17 present in %APPDATA%\npm\node_modules\@iseoane\agent-depot, npm staging dir `node_modules/@iseoane/.agent-depot-fRZ7ejdW` left behind, shims agent-depot / .cmd / .ps1 missing from %APPDATA%\npm. Original error text not captured.

## Reading map
- src/self-update.ts:98-170 — `npmGlobalExecutable`, `apply` (npm install -g run from inside the running CLI, COMMAND_TIMEOUT_MS 30 s at :11, `--ignore-scripts` at :162).
- src/cli.ts — self update dispatch (search `createSelfUpdateOperations`).
- src/process-runner.ts — timeout/kill behavior.

## Do
- Run all Windows-side commands with the Windows node/npm via interop (`cmd.exe /c ...` or `powershell.exe`), from a directory on a Windows drive (e.g. `C:\Users\<user>\AppData\Local\Temp\isswf-I0037-J001\`), never from a `\\wsl$` UNC cwd.
- Reproduce against a temporary npm prefix (`npm_config_prefix` pointing into that temp directory), never the operator's real global install (%APPDATA%\npm) and never a Linux global install. Reading from the public npm registry to install published `@iseoane/agent-depot` versions into that temp prefix is allowed; no publishing, no other network writes.
- Reproduce the real flow: install an older version into the temp prefix, then run its `self update --yes` (with PATH/prefix pointing at the temp prefix) so npm replaces the files of the running CLI. Capture npm's exit code, stderr and the resulting prefix layout (shims, staging dirs).
- Discriminate EBUSY/EPERM from the running process vs 30 s timeout kill vs interrupted reify vs other. Cite src lines.
- No product code change, no commits. Remove the temp directory at the end (report its path and that it is gone) unless it holds evidence you list.
- Limitation to report: the CLI is launched from WSL through interop, not a native Windows terminal; state whether that could affect the result.

## Report
Write the diagnosis to `.isswf/initiatives/I0037/jobs/J001/A001.md` (attempt record, do not commit it): cause with evidence, exact reproduction steps and outputs, open hypotheses, recommendation for J002 (and a regression-test seam if any).
