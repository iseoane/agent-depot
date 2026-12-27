# CI misses of I0050

- Kind: ci-only
- Observer and evidence: coordinator, manual CI run https://github.com/iseoane/agent-depot/actions/runs/52016189681 on `initiative/I0050`, job `check`: 3 of 17 E2E journeys failed; every other job passed
- Candidate SHA that passed and passing review (verdict quoted): 671c1d7d8c9cfdd588ca2238347d9773899b1dc2, the merge of J002 (V003, verdict: pass) and J003 (V003, verdict: pass)
- Local checks on that candidate: job tier passed on Linux; it does not include E2E
- Missed defect (path:line, class, origin): tests/e2e/tui.e2e.test.ts:349, :710 and :1027 expected the earlier screens, introduced by J002 A002 and J003 A002
- Why not caught: the J002 worker ran E2E before those corrections, and the briefs left E2E to CI
- Attribution: none
- Fix and regression, with status: f041806ee35643ce42e0213ce1a279ee2c9544be in J004, whose attempts ran E2E locally at each candidate; fixed

- Kind: ci-only
- Observer and evidence: coordinator, CI run https://github.com/iseoane/agent-depot/actions/runs/52027663673 of the pull request, job `windows`: 2025 tests passed and 1 failed; `check` with E2E and `identities` passed
- Candidate SHA that passed and passing review (verdict quoted): 0f3adc87292198f6bc4b5f33ac02c1cd3ee30f20, which holds J003 (V003, verdict: pass) and J004 (V003, verdict: pass)
- Local checks on that candidate: every check of the initiative tier that runs locally passed on Linux
- Missed defect (path:line, class, origin): tests/tui-catalog-categories.test.tsx:290 joins the rows of a wrapped warning without a space, so it depends on the length of the temporary path; introduced by J003, and exposed when J004 wrapped the warning as one line
- Why not caught: the temporary path is short on Linux, and the Windows job ran on the initiative branch only before J004
- Attribution: none
- Fix and regression, with status: fixed in J005, with the test run under 26 lengths of the temporary path
