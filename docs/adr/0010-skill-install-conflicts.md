# Skill install conflicts fail closed and overwrite with a backup

Status: Accepted (2026-12-12)

## Context

Agent Depot installs a Skill only after it inspects what already exists with the same name. Silently replacing local content would discard user work, while refusing with no recovery route would leave a same-name Skill unmanageable. The host research left the exact comparison and resolution open ([host/resource compatibility](../research/host-resource-compatibility.md)); the operator fixed both on 2026-12-12.

## Decision

### Inspected locations

Only two locations are inspected for an existing Skill with the same name:

- `<root>/.agents/skills/<name>`, the canonical location.
- `<root>/.claude/skills/<name>`, the Claude Code Host location.

User-global installs use the same relative locations under the home directory: `~/.agents/skills/<name>` and `~/.claude/skills/<name>`. No other Host Skill path is searched.

### Content comparison

Two Skill trees are identical when they have the exact same set of relative file paths and every file has the same bytes. Mode bits, including the executable bit, and empty directories are ignored: different checkouts can carry different modes, and a Git Source cannot carry an empty directory.

### Resolution

| Existing state | Resolution |
| --- | --- |
| Identical tree | Adopt it in place and record the selection; nothing is moved or copied. A missing Claude location is created as a link only with `--confirm-additional-host --yes`. |
| Missing location | Install. |
| Skill already recorded as managed | Change it with `update apply`, not a repeat install. |
| Real untracked directory with different content | Refused by default. `--overwrite --yes` replaces it and keeps the original directory as a `.agent-depot-backup-*` beside the installation. A directory that exists only at the Claude location receives no selected tree: it is replaced by the managed directory link to the canonical location and keeps its own backup beside it. |
| Real directories at both inspected locations, with any content | Refused by default. `--overwrite --yes` installs the selected tree at the canonical location, replaces the Claude directory with the managed directory link, and keeps one backup beside each replaced directory. |
| Claude directory link | Refused by default. `--overwrite --yes` keeps it when its own target names the canonical location through real directory components and replaces it with the managed directory link otherwise; a replaced link moves no data, so it retains no backup and the preview names its old target. |
| Symbolic link at the canonical location, a path that is not a directory, special file or unsafe tree | Refused (fails closed). |

The preview and the transaction use the same ordered plan. The preview lists every path it will change with its action and backup, and it states the refusal and its reason for a plan that execution refuses, so it never announces a replacement that does not happen. The plan is authoritative for collision disposition, subject to the separate ownership and managed-overlap guards: `--overwrite` accepts exactly the paths the transaction would change and refuses the rest.

### Standing limits

Detection stays limited to the two locations above. Empty directories remain uncompared. Unsafe collisions remain refused: a symbolic link at the canonical location, a path that is not a directory, a special file or an unsafe tree inside an existing Skill. Profile import keeps refusing collisions, and installing a conflicting Skill under another name is out of scope.

## Consequences

- A conflict never changes a path without `--yes`, and every overwrite retains each replaced real directory as a backup that Agent Depot does not delete automatically.
- Every overwrite is one ordered plan executed with the existing backup, race-recheck and rollback primitives: a failure after the first replacement restores every path that already changed, including a replaced Claude link with its original type and stored text.
- `install --manifest` still rejects an overwrite and the TUI still fails on a collision; that parity is scoped to I0041/J006 and I0041/J007.
- Two trees that differ only by mode bits or empty directories count as identical and are adopted, not reported as a conflict.
- A crash after the original was moved can leave the retained backup with no guaranteed replacement; the README describes the manual recovery.
