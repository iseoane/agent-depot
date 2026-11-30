# I0036 J004 review brief r1

Coordinator focus notes for the independent review of perf/i0036-reload (base 865d0f3a8af2b88a0ffd0015d6469ea3c584a45e). Job brief: brief-r1.md; attempt: A001.md.

1. Correctness of src/tui/reload-scope.ts action -> data-kind table and its safe default (empty/unknown/mixed reload all). Is any action able to change a kind it does not reload (e.g. Package action changing App state, Skill host/adoption changing Package-owned state, Updates mixed applies)? Stale display after an action is the main risk.
2. Catalog: `reloadOwnership` recomputes activeBundles without rediscovery — verify it reflects new Package selections/host-installed state and cannot show a Package as installed/not installed wrongly. App action deviation (also reloads installed Skills) acceptable?
3. `invalidateRetention(retention, kinds)` partial invalidation and the Installations generation guard: races between overlapping reloads, retained data for unchanged kinds never masking a real change.
4. Previews and confirmations still read fresh state (ADR 0006 / preview-then-confirm); no cached Host/approval/deletion decision used as truth.
5. Three existing tests rewritten (two tui-retention, one tui-catalog-packages elapsed clock): the rewrite reflects intended behavior and does not drop coverage. One Catalog test had no RED.
6. Full suite: 3 failures in tui-package-journey (two known load-sensitive journeys plus an ENOTEMPTY teardown), all pass on rerun. Judge relation to the change.

Report Standards/Spec verdicts, blocking findings with file:line, suggestions, risk low/medium/high.
