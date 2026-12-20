# Retrospective

Stored as `<selected-state>/retrospectives/<name>.md`.

## Review identity

- Trigger: initiative whose proposed retrospective the operator accepted, explicit work-session close, or operator request
- Initiative or session label:
- Analyst: `isswf-researcher` with the dispatch id, record path and checkpoint, or `coordinator` with the reason (a session close only):
- Reviewed interval, from the previous retrospective when applicable:
- Grant and authorized project:
- Retrospective status: complete or pending
- If pending, reason:

## Evidence reviewed

List only authorized, project-owned sources. Include paths or record identifiers and revisions when available. Do not include broad session logs or other clients' material.

| Source | Revision or time | What it supports |
| --- | --- | --- |
| | | |

## Work and outcomes

For each completed job, summarize the intended result, observed outcome, checks, and unresolved risks. For a session close, include active or pending jobs with last known evidence. Mark liveness and completion unknown unless directly checked through an authorized live source.

## Findings

Record failures, decisions, friction, and outcomes. Separate observed facts from inference and unknowns. An empty list is valid. When a job needed more than one correction round or its reviewer left parts uninspected, record a sizing miss comparing the recorded XS/S/M/L size and reason with what happened.

| Finding | Evidence | Impact | Fact, inference, or unknown |
| --- | --- | --- | --- |
| | | |

## Misses

One block per miss: a defect that passed review and local checks and was found later. Copy the blocks the coordinator recorded when it observed each miss; an empty list is valid. Never edit a reviewer's verdict.

- Kind: revert, ci-only, later-contradicted, uncovered-commit, later-fix, operator-correction, bug-issue, or false-pass
- Observer and evidence:
- Candidate SHA that passed and passing review (verdict quoted):
- Local checks on that candidate:
- Missed defect (path:line, class, origin):
- Why not caught:
- Attribution: review-round, check <argv>, rule <id>, or none
- Fix and regression, with status:

## Open effect checks

One block per accepted proposal from an earlier retrospective while its effect check is open. The next retrospective reruns each check and records the result here. `Status` is `open`, `helped` or `reopened`; `reopened` applies when the same miss kind or friction recurs after the change.

- Proposal and source retrospective:
- Effect check:
- Result now (with evidence):
- Status: open, helped, or reopened

## Methodology usage

- `isswf-misses methodology` output for the reviewed initiatives, or the reason it was not run (the researcher of an initiative retrospective receives it):

## Improvement proposals

For each proposal, inspect the actual source it targets and check authorized local records for duplicates. Do not query a tracker unless the grant authorizes it. Keep factory issue proposals local and mark them `DRAFT`. `Effect check` names the exact command, record query or observation that shows whether the change helped, and the result that would count as helped. `Coordinator decision` records `adopt: <reason>` or `reject: <reason>` for each proposal a researcher returned. `Operator decision` records `accepted <date>`, `declined <date>` or `pending`.

| Proposal and destination | Evidence and impact, including the `isswf-misses ledger` count that justifies it | Existing source or duplicate check | Structural fix considered first | Effect check | Coordinator decision | Operator decision | Scope: current grant or new grant required |
| --- | --- | --- | --- | --- | --- | --- | --- |
| | | | | | | | |

- Actual tracker issue created or updated: no, unless explicitly authorized. If yes, record the exact authorization and observed result:
- Policy, `AGENTS.md`, or skill edited: no. Any separately authorized change and risk review reference:

## Session-close safety

- Active work left untouched:
- Pinned briefs and inputs left unchanged:
- Last known states and evidence; unknown states remain unknown:

## Limits and next action

- Missing or inaccessible evidence:
- Analysis failure, if any:
- Delivery impact: retrospective pending does not block an otherwise verified delivery.
- Proposed next action and whether it needs a new grant:
