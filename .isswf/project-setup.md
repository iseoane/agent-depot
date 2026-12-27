# isSWF project setup

Host: Claude Code (Linux), host-native delegation; plugin isswf 1.12.1, user scope (observed 2026-12-08 with `claude plugin list` and `isswf-projects versions`; Pi package also 1.12.1 at f8f1be1; previously 1.12.0, and 1.11.2 on Windows 11). No legacy runtime, pin or factory store. 1.12.1 adds no required project change: the Pi-launch `routes` entry and `isswf.memoryUseMode enforce` stay unset unless the operator chooses them.

## Tracking

GitHub Issues in `iseoane/agent-depot`, with the triage labels the isSWF issue and triage skills use (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`).

## Claude Code model selection

Applied per delegation through `isswf dispatch --agent claude` from
`.isswf/dispatch-selection.json` (no `routes`).

| Role | Model | Effort |
| --- | --- | --- |
| isswf-worker | sonnet | medium |
| isswf-reviewer | opus | medium |
| isswf-researcher | opus | low |
| isswf-planner | opus | low |

Operator 2026-12-18: everything runs on Claude ("todo con claude"); the Pi-launch
routes are removed and the researcher moves to opus low. The `pi` entries stay
in the selection file only for an explicit `--agent pi` dispatch.

## Delivery

- Default: feature branch → PR against `main` on `origin`; no direct push to `main` except records-only commits.
- Records-only direct push: granted
- Records-only direct push granted on: 2026-11-30
- Integration: low- and medium-risk PRs are merged into `main` by the coordinator without asking once independent review passes and CI is green on the exact head; high risk waits for the operator (operator 2026-12-12; before that, only low risk). Use a merge commit (`gh pr merge --merge`), never squash or rebase. No auto-merge.
- Cleanup after merge: delete the merged branch on `origin` and locally, and remove its worktree if any. Before deleting, confirm the PR is MERGED and the branch content is in `main` (`git cherry`/`--merged`).
- Review budget: up to 3 review rounds per functional unit with up to 2 correction cycles (ceiling, not mandatory rounds); beyond that, stop for an explicit extension.
- Checks: `pnpm typecheck`, `pnpm lint`, `pnpm test`; CI `.github/workflows/ci.yml` on the PR head.
- Windows before integration (operator 2026-12-24, retrospective I0047 S4): when a job changes how paths or files are built, named, moved or deleted, in the product or in its tests, run `gh workflow run ci.yml --ref <job branch>` and require its `windows` job green before integrating the job. Local checks run on Linux only.

## Worktrees

Only for parallel writers or on explicit request. Root configured locally in
`git config --local isswf.worktreeRoot` (sibling of the project, one directory per feature).
Do not use Claude Code's automatic `.claude/worktrees/` isolation for isSWF assignments.

Dependencies in a worktree (operator 2026-12-23): copy `node_modules` from the primary checkout
(`cp -a`), never symlink it. Create worktrees outside `/tmp`, where pnpm uses another store. Do not
run pnpm inside a worktree; call the tools with `node node_modules/...`. With a symlink, pnpm has
rebuilt the primary `node_modules` ("Unexpected store location", seen 2026-12-13).

Model selection follows the isSWF portable preset (approved 2026-11-05 with 1.7.0; unchanged in 1.8.0, 1.8.2 and 1.11.2); the dispatch guard reads it from `.isswf/dispatch-selection.json` (claude host only; one dispatch may override with an `Override: model=<m> effort=<e>` line);
the coordinator runs on the session model (`opus`).

## Parallel writers

Unverified: the Agent tool cannot bind a child to a specific prepared external
checkout. Sequential work in the assigned checkout is ready; assignments that
explicitly require parallel writers are blocked until binding is verified.

## Native usage capture

Disabled (no `.isswf/claude-native-usage.json`). Use
`tools/token-native-claude-transcript.mjs` for on-demand usage from local transcripts.

## Job sizing

Decided by the operator on 2026-11-11 after I0031 and I0032 J001 grew too large to review in one pass.

Before dispatching a writer, the planner (or the coordinator when there is no planner) classifies each job by its verification cost, never by a line count:

1. How many distinct user-visible flows or screens must the reviewer check?
2. Does it carry a concurrency, timing or security risk?
3. Can an independent reviewer read the whole change in one pass?
4. Would the worker have to improvise design decisions?

| Size | When |
| --- | --- |
| S | One flow, no special risk, fits in one review pass |
| M | Two or three related flows, or one well-bounded special risk |
| L | Anything else |

- S and M are dispatched as they are. An L job is split into functional parts that are each useful on their own (never into technical layers), or the brief records why it cannot be split.
- Record the size and its one-line reason in the brief. When in doubt between two sizes, choose the smaller and proceed; there is no numeric threshold.
- If a job needs more than one correction round, or the reviewer leaves parts uninspected, record it as a sizing miss in the plan's evidence.

## Parallel worker limit

`git config --local isswf.maxParallelWorkers 2` (2026-11-30); guard mode left at default `observe`.

## Project memory and code index (2026-11-30)

- Engram: wired and used; project identity `agent-depot`.
- Codegraph: wired and used; `.codegraph/` present at the primary checkout (existing index preserved).

## Verification

- `.isswf/verification.json` approved 2026-11-30; `derivedFrom` hashes of `package.json` and `.github/workflows/ci.yml` refreshed by I0042 J002 and (package.json, version bump) by I0039 J003 and the 0.6.21 release; SHA-256 `3227344e87ed6b9dee78d60d243fed0d4fb8ac5a15ff34f9ccfd9c6d76490c8e`.
- Initiative-tier runs that include `e2e`/`pack` should use `--jobs 1` (they reuse the `dist/` built by `test`).
- Initiative close suite: manual `workflow_dispatch` CI run, recorded by the coordinator with `source: "ci"` (E2E is Linux-only).

## Start recipe

The TUI, on Linux with `tmux`. Not available on Windows. macOS not tested. Run from the root of the checkout
under test, with `node_modules` present. It uses an empty temporary home and project, so it never reads or writes
the operator's Sources, Skills or Apps.

Start:

```sh
AD_RUN="$(mktemp -d /tmp/agent-depot-run-XXXXXX)" && mkdir "$AD_RUN/home" "$AD_RUN/project" && echo "$AD_RUN"
AD_NODE="$(node -p process.execPath)"
node node_modules/typescript/bin/tsc
tmux -L agent-depot-run new-session -d -x 110 -y 40 -c "$AD_RUN/project" "env -i HOME=$AD_RUN/home PATH=$(dirname "$AD_NODE"):/usr/bin:/bin TERM=xterm-256color LANG=C.UTF-8 GIT_CONFIG_NOSYSTEM=1 AGENT_DEPOT_NO_ANIMATION=1 AGENT_DEPOT_NO_BACKGROUND_REFRESH=1 $AD_NODE $PWD/dist/src/cli.js tui"
```

- Ready sign, within 15 seconds: `tmux -L agent-depot-run capture-pane -p` shows `AGENT DEPOT` and `[1] Sources`.
- Basic check: `tmux -L agent-depot-run send-keys 2`, then the capture shows `▶ [2] Catalog` and `builtin:agent-depot`.
- Stop: `tmux -L agent-depot-run send-keys q`; `tmux -L agent-depot-run ls` then reports no server. If it is still
  there, `tmux -L agent-depot-run kill-server`. Remove the temporary directory by the literal path printed at start.
- Services and test data: none. When the check needs a Source, run the block below in the same shell after Start.
- Effects outside the machine: none as written. Adding or refreshing a remote Source, or installing an App or a
  Package, uses the network and needs separate permission.

Local Source, optional. The address is an example that Git redirects to a local repository, so nothing uses the
network. Then, waiting for each sign in the capture: `send-keys 1 r` shows `Refresh these Sources? y/n`,
`send-keys y` shows `✓ refreshed`, and `send-keys 2` shows `example.test/fixture/skills (1)`:

```sh
mkdir -p "$AD_RUN/fixture/skills/demo"
printf -- '---\nname: demo\ndescription: Demo skill\n---\nDemo.\n' > "$AD_RUN/fixture/skills/demo/SKILL.md"
printf '[url "file://%s/fixture"]\n\tinsteadOf = https://example.test/fixture/skills.git\n[protocol "file"]\n\tallow = always\n[user]\n\tname = fixture\n\temail = fixture@example.test\n' "$AD_RUN" > "$AD_RUN/home/.gitconfig"
ad_env() { env -i HOME="$AD_RUN/home" PATH="$(dirname "$AD_NODE"):/usr/bin:/bin" LANG=C.UTF-8 GIT_CONFIG_NOSYSTEM=1 "$@"; }
ad_env git -C "$AD_RUN/fixture" init -q -b main
ad_env git -C "$AD_RUN/fixture" add .
ad_env git -C "$AD_RUN/fixture" commit -qm fixture
ad_env "$AD_NODE" dist/src/cli.js source add https://example.test/fixture/skills.git
```

Both blocks were run in bash and zsh, in a separate worktree, on 2026-12-27.

Approved: operator 2026-12-27

## Pending

- AGENTS.md check rule from `isswf-verify --table`: to be compared with the existing Commands section after the manifest is committed.
- Manual `workflow_dispatch` close-suite workflow: not yet written.
- `audit:all` is not in the manifest (uses `npx`, refused by the runner); still covered by CI.

## Pi researcher and worker (2026-12-07, isswf 1.12.0)

The operator authorized the researcher and the worker to run on Pi (1.8.0, Linux)
through `tools/isswf-pi-launch.mjs` (the operator-authorized Pi launch route of the
Claude Code host guide), selection in `.isswf/dispatch-selection.json` under `pi`:

| Role | Model | Effort |
| --- | --- | --- |
| isswf-worker | nan/deepseek-v4-flash | high |
| isswf-researcher | nan/deepseek-v4-flash | high |
| isswf-reviewer | openai-codex/gpt-6.2-sol | medium |
| isswf-planner | nan/glm5.3-flash | medium |

From Claude, the planner stays native Claude; the reviewer runs through `isswf-pi-launch --agent isswf-reviewer` (operator 2026-12-13). The Pi worker is outside Claude's permission
system (unattended `bash`, `edit`, `write`; only the isSWF record/command guards apply).
