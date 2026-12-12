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
| Identical tree | Adopt it in place; nothing is moved, copied or written. |
| Missing location | Install. |
| Skill already recorded as managed | Change it with `update apply`, not a repeat install. |
| Real untracked directory with different content | Refused by default. `--overwrite --yes` replaces it and keeps the original directory as a `.agent-depot-backup-*` beside the installation. |
| Symbolic link, special file, unsafe tree or ambiguous Host locations | Refused (fails closed). |

An overwrite previews every path it will replace, and the preview never promises a replacement that execution rejects.

### Scope decided for the following jobs

Today `--overwrite --yes` replaces a conflict only when one direct directory is the unambiguous target. The operator decided on 2026-12-12 that the same overwrite model extends to:

- Ambiguous Host locations: every conflicting path is replaced, and the preview shows each path with its backup (J005).
- `install --manifest`: it accepts `--overwrite` with the same preview and backups (J006).
- The TUI: it warns before confirmation and lets the user skip the Skill or overwrite it (J007).

Detection stays limited to the two locations above. Empty directories remain uncompared, unsafe collisions remain refused, profile import keeps refusing collisions, and installing a conflicting Skill under another name is out of scope.

## Consequences

- A conflict never changes a path without `--yes`, and a successful overwrite retains the original as a backup that Agent Depot does not delete automatically.
- Until J005-J007 land, ambiguous Host locations and `install --manifest` still reject `--overwrite`; their preview text must not advertise a replacement they refuse.
- Two trees that differ only by mode bits or empty directories count as identical and are adopted, not reported as a conflict.
- A crash after the original was moved can leave the retained backup with no guaranteed replacement; the README describes the manual recovery.
