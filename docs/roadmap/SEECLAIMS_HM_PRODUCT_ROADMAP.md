# SeeClaims H&M product roadmap

16 December 2026 · Product priorities and validation plan

**First customer:** the machinery claims team at an international hull and machinery insurer.
Help a handler turn a casualty file into a source-linked Initial Assessment
that a manager can review alongside the insurer's existing claims system.

The [scope decisions](R0_SCOPE_DECISIONS.md) and [execution status and release gates](SEECLAIMS_V1_EXECUTION_STATUS.md)
remain authoritative. This plan sets priorities. It does not record delivery or authorize release.
Real-claim pilot status remains **NO-GO**. Use invented synthetic material only.
Pilot v1 keeps authenticated manual uploads and local inference within the controlled
environment. Email, Drive, SFTP and external inference stay off.

## Next milestone

Run one fictional MT ORION machinery claim from upload to exported assessment.
Record the build, environment, case version, elapsed handler time, reviewer corrections
and blockers. Reuse the current evidence, financial review and assessment services.
Resolve failures in this journey before broadening the product.

## Delivery sequence

The last column describes the evidence needed to mark each item complete.
Start the independent reference work alongside the first rehearsal. A demo and
customer interviews can proceed with synthetic material while validation continues.

| ID | Priority | Work | Evidence of completion |
| --- | --- | --- | --- |
| 01 | Immediate | Finish outstanding Windows and Linux release candidate checks. | Separate records for each tested revision and host show results, unresolved blockers and recovery evidence. Track operator acceptance separately under [#653](https://github.com/eh3aneba/maritime-claims-platform/issues/653). |
| 02 | Immediate | Rehearse manual intake, evidence review, technical and financial review, then Initial Assessment and export. | A second reviewer can reopen the export, trace findings to source versions and identify unresolved issues. Preserve approved versions. |
| 03 | High | Simplify the handler dashboard. | A handler can locate the incident summary, available and missing evidence, conflicts, financial exposure and next action without coaching. |
| 04 | High | Improve Ask the Claim. | Test a supported question, contradictory dates and an unanswerable question. Open the cited passage, show both conflicting sources and flag insufficient evidence. No answer changes approved facts. |
| 05 | High | Compare revisions and show downstream impact. | A revised survey highlights changes to amount, duration, scope and opinion. Identify affected findings, reserve review and assessment sections. Preserve prior approvals and request human review. |
| 06 | High | Trace casualty damage to individual repair costs. | Demonstrate the line-level review below, including a missing link, an ordinary maintenance item and a possible duplicate. |
| 07 | High | Benchmark the workflow against an independent H&M reference. | Publish an internal scorecard with denominators, reviewer disagreements, failure examples and unresolved source holds. |
| 08 | High | Prepare a public product page and synthetic demo. | Explain the workflow in the buyer's language. Show a source, a conflict, a cost exception and the exported assessment. Clearly label simulated examples and separate planned features from demonstrated ones. |
| 09 | High | Build a specialist content library. | Prepare a machinery evidence guide, a printable H&M checklist and an illustrated repair invoice review. Include a clear demo request path. |
| 10 | High | Recruit three design partners. | Record three explicit commitments, each with a workflow problem, proposed reviewer, evaluation criteria and next meeting. Track interest, commitments and data permissions separately. |
| 11 | After validation | Evaluate similar claims and counterparty patterns. | Demonstrate permission-filtered retrieval within one organization, explain the match, cite prior records and show differences in policy and circumstances. Suppress unsupported patterns. |
| 12 | Conditional | Evaluate email intake for a later rollout if a partner needs it. | Require separate approval, a limited mailbox scope, tested attachment quarantine, human claim linking, retention, access revocation and rollback. Keep Pilot v1 unchanged. |

## Differentiator to test: repair costs backed by evidence

For each invoice line, show the surveyed damage, repair specification, accepted quotation,
approved changes, workshop completion record and final charge. Link each step to a
document version and page or passage. Mark gaps instead of inferring a match.

| Fictional example | Expected handler experience |
| --- | --- |
| Rotor replacement matches the survey and workshop record | Inspect the chain and record the review decision. |
| A revised quote adds an overhaul | See the change, find the authorization or request it, and flag the affected assessment section. |
| A shared crane charge supports casualty and owner work | Show both uses and request the basis for allocation. Leave the split open. |
| The same invoice appears in two submissions | Compare the sources and ask the reviewer to confirm whether the charge is duplicated. |

Existing financial flags are review prompts. A text difference alone does not establish
a material change. AI and OCR cannot decide causation, coverage, liability, reserves,
settlement or payment. Only an authorized reviewer can make those decisions.

## Measurement and next decision

Freeze a multi-document synthetic set and have an independent H&M reviewer label
facts, conflicts, missing evidence and cost exceptions before scoring. Include both
clean and revised files. Keep the demo case separate from the evaluation set.
Compare manual and assisted reviews on equivalent cases, recording case complexity
and review order. Agree acceptance thresholds before the run.

- Measure median active minutes to a reviewable assessment, including correction time.
- Report detected reference issues over all reference issues, and false alerts over all alerts, by category.
- Count correctly traceable findings over all sampled findings and record missing or incorrect citations.
- Record material edits, unresolved conflicts and source fidelity failures separately.
  Keep Persian negation and source holds visible under #810 and #850.
- Capture willingness to run a trial and willingness to pay separately from workflow performance.

If findings cannot be traced or critical source errors remain, fix those defects and repeat
the evaluation. If reviewers can verify the assessment but lose time navigating, prioritize
the dashboard and source views. Expand to historical retrieval or connectors only when
partner evidence supports that investment. Product results never substitute for host
acceptance, independent quality review or customer authorization.

## Market reference

[Dossima's public product overview](https://www.dossima.com/) informed the focus on
revision comparison, cited answers and organizational knowledge. Its
[early-access disclosure](https://www.dossima.com/imprint) identifies the example as
fictional. Treat public descriptions as hypotheses for buyer interviews. Verify any
comparative performance claim through a common test before publishing it.
