# CI misses of I0050

- Kind: ci-only
- Observer and evidence: coordinator, manual CI run https://github.com/iseoane/agent-depot/actions/runs/52016189681 on `initiative/I0050`, job `check`: 3 of 17 E2E journeys failed; every other job passed
- Candidate SHA that passed and passing review (verdict quoted): 671c1d7d8c9cfdd588ca2238347d9773899b1dc2, the merge of J002 (V003, verdict: pass) and J003 (V003, verdict: pass)
- Local checks on that candidate: job tier passed on Linux; it does not include E2E
- Missed defect (path:line, class, origin): tests/e2e/tui.e2e.test.ts:349, :710 and :1027 expected the earlier screens, introduced by J002 A002 and J003 A002
- Why not caught: the J002 worker ran E2E before those corrections, and the briefs left E2E to CI
- Attribution: none
- Fix and regression, with status: f041806ee35643ce42e0213ce1a279ee2c9544be in J004, whose attempts ran E2E locally at each candidate; fixed
