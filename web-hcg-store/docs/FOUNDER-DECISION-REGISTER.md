# Founder decision register (HCG Store)

This register lists the founder decisions that govern the Store's commercial safeguards, with each decision's source and
what it does not authorise.

| Source | Meaning |
| --- | --- |
| **Direct** | Given by the founder in a Store session. Authoritative for the Store |
| **Relayed** | Relayed verbatim by another HCG session. Recorded, but not authoritative for the Store until confirmed directly |

A decision approves a policy or a design direction. Implementation, merge, deployment and production activation each
still need their own approval, unless the entry says otherwise.

## Decisions

| Id | Date | Decision | Source | Status | Recorded in |
| --- | --- | --- | --- | --- | --- |
| FD-RA-A | 20 Dec 2026 | **Option A.** All LifeOS purchase offers close during the production release-verification window, from before artefact publication until HCG Payments confirms authorised commercial release. A fail-closed safeguard is implemented and qualified, not only a checklist | Direct (directive "Commercial release authority" §1) | Approved. Implemented and qualified in the Store suite at `d243bb5`. Not activated | `docs/RELEASE-AUTHORITY.md` |
| FD-RA-2 | 20 Dec 2026 | **Commercial release authority.** HCG Payments is the authoritative source of commercial release status, subject to the protected release-authorisation contract with Legal Centre and ERP. Publishing an artefact never independently turns pre-orders into ordinary sales | Direct (§2) | Approved. Store side implemented at `d243bb5`. The contract (PR-1 to PR-5) is proposed | `docs/RELEASE-AUTHORITY.md` §5 |
| FD-RA-S1 | 20 Dec 2026 | **Verification identity.** Access comes through the existing central entitlement via HCG ERP. There is no Store-issued entitlement authority. Protected downloads are not enabled while unintended access remains possible | Direct (§3) | Approved. Verification licence implemented at `b184a1d`. The ERP grant and the access check are open | Handover Part 1 §3 |
| FD-RA-S3 | 20 Dec 2026 | **Download evidence.** Records are preserved. The six evidence stages are kept distinct. Integrity is described as it actually is | Direct (§4) | Approved. Stages 1 and 2 implemented at `16c7297` | Handover Part 1 §6 |
| FD-REV | 20 Dec 2026 | **Revocation infrastructure.** The production upgrade and the key ceremony are both prerequisites for the public key and revocation endpoints | Direct (§6) | Recorded. Both are unresolved and neither is authorised | `docs/REVOCATION-ENDPOINTS.md` |
| **FD-RF-S1** | Relayed 20 Dec 2026; **confirmed directly 21 Dec 2026** | **Refund notices** (see below) | **Direct** (founder confirmation, 21 Dec 2026), superseding the relayed record | **Approved policy.** Gate A subset (the customer's pre-order cancellation notice) built in TEST under D-9 (`2a51118`). The rest (Gate B) not built. Nothing activated | `docs/contracts/AMENDMENT-RF1-REFUND-REQUESTS.md` |
| **FD-CR004** | 21 Dec 2026 | **CR-004 Store candidate.** First (21 Dec): `d7112041` selected as the intended candidate after verification. Then (21 Dec, "CR-004 final candidate consolidation"): the missing release authority (`d243bb5`) must be resolved before the final candidate is locked; a successor that integrates it is to be qualified (including P-CR4-1) and coordinated with HCG Payments before the authoritative pin is requested. Then (21 Dec, with FD-RW): `22e8cc9805a3ee09bee2afb7a25724224b36dced` **accepted as the current integration baseline**; the successor checkpoint for FD-RW is to be coordinated with HCG Payments before the final authoritative pin. `d7112041`, `d243bb5`, `6b34067` and every earlier qualified checkpoint are preserved | Direct | Baseline `22e8cc9` accepted (not the final pin). Successor `2a51118` proposed (FD-RW aligned with HCG Payments `f87bf4c`, plus D-9). Nothing locked; the physical session is not authorised (status as of 23 Dec, kept). **24 Dec 2026: pair `2a51118` + `7a7d01f` confirmed as qualified; records-only lock approved and executed (FD-CR004-LOCK)** | `docs/handoffs/CR-004-STORE-CANDIDATE.md` |
| **FD-RW** | 21 Dec 2026 | **Pause on HCG Payments' `release_withdrawn`**, subject to coordination with Payments. A five-minute re-evaluation interval is acceptable, but the product never reopens because five minutes have elapsed: reopening needs HCG Payments' affirmative, current authorisation. The temporary hold, a withdrawn release authorisation and a changed release time are kept apart, internally and in customer-facing availability. Existing orders, refund rights and the Founding campaign's terms are preserved. Stale responses, concurrent checkout, Payments unavailability, repeated refusals and the later authorised reopening are to be qualified | Direct | Implemented on the Store side at `5f8202d`. Aligned at `a038ebd` with HCG Payments' contract RELEASE-AUTHORITY-1 (`f87bf4c`, `release_incident`). Qualified: the Store suite, and joint P-CR4-1 against Payments `a69dfc7` (candidate record §3.5). Needs HCG Payments to accept the new pause reason name in its P-CR4-1 step 6. Customer wording subject to Legal Centre. Not deployed, not activated | `docs/RELEASE-AUTHORITY.md` §2.9 |
| **FD-D9** | 22 Dec 2026 | **Implement D-9**: the Store's part of rf-s1/1 for pre-order cancellations (the notice body on `/cancellation`), in a separate commit on the CR-004 candidate branch, with the existing cancellation, refund and notification paths and responsibilities kept, approved wording only, and verification in TEST | Direct | Implemented and qualified in TEST at `2a51118`. **Accepted as implemented in the development candidate (23 Dec 2026)**: code `2a51118`, docs `63247b7`. Joint qualification pending HCG Payments' committed alignment. Retry limit (8 attempts including the initial relay) accepted as a provisional operational default, not a contract term (`docs/handoffs/CR-004-STORE-CANDIDATE.md` §3.6, D-9). Does not lock the candidate or authorise merge, deployment, pre-orders, live refunds or customer messaging | `docs/contracts/AMENDMENT-RF1-REFUND-REQUESTS.md` §12 |
| **FD-CR004-LOCK** | 24 Dec 2026 | **CR-004 qualified pair and technical lock.** The source pair HCG Store `2a51118332211885fb95b285e830489b454f6659` + HCG Payments `7a7d01fc027739cf29ee145419a4bb8116fa81fd` is confirmed as qualified. HCG Payments is approved to apply, commit and push its records-only lock and the records-only follow-up naming it. The Store records it, docs only | Direct | **Executed:** HCG Payments lock `f64167b442ec4b8fe7d73f2ae4e11bee910e7e71`, follow-up `b2428efa79f5e9c5c16ccacc74a9b0889f64b5da` (both pushed 24 Dec 2026, verified by the Store); Store record in its candidate record §3.7. Authorises no physical Mac session, real Stripe Sandbox run, merge, deployment or commercial activation. CR-003 preserved | `docs/handoffs/CR-004-STORE-CANDIDATE.md` §3.7 |
| **FD-C3** | 24 Dec 2026 | **Conflicting refund notices (C-3), Gate B direction.** Identical retries stay normal retries. A conflicting notice under the same key is refused from Gate B (409 `idempotency_conflict`, rf-s1/1 §3 semantics). The accepted notice and refund are preserved. An earlier receipt-time claim is retained for an authorised, audited correction that never creates another refund | Direct (recorded by HCG Payments in `7a6f81a`, RF-S1-REFUND-NOTICES-1 §10.1–§10.2) | **Direction decided. Implementation and qualification pending (Gate B).** Not built into CR-004 | `docs/contracts/AMENDMENT-RF1-REFUND-REQUESTS.md` §12.5 |
| **FD-FLP** | 21 Dec 2026 | **Founding late payments** (commercial policy direction, see below) | Direct | Approved direction. The Store's existing behaviour matches points 1, 3 (partly) and 5. Points 2, 4 and 6 need the contract with Payments and Legal Centre. No customer-facing interest promise | `docs/handoffs/HCG-PAYMENTS-CR004-REPLY.md` §6 |
| **FD-CAMP-30** | Relayed 17 Dec 2026; **confirmed directly 21 Dec 2026** | **Rolling 30-day Founding campaign** (see below) | **Direct** (founder confirmation, 21 Dec 2026), superseding the relayed record | Approved policy. Implemented: HCG Payments owns the window, the Store follows it and refuses a shortened end. **Not activated**: the campaign opens only on a separate founder authorisation | `docs/LIFEOS-FOUNDING-CAMPAIGN.md`, `docs/FOUNDER-APPROVAL-CHECKLIST.md` |

### FD-RF-S1: refund notices (direct founder confirmation, 21 Dec 2026)

The founder confirmed in a Store session, on 21 Dec 2026, the RF-S1 policy that HCG LifeOS had relayed on 20 Dec 2026.
The confirmation includes the later correction that unknown categories are preserved. This confirmation is the
authoritative record. Approved principles:

1. HCG Store is a customer-facing entry point, but not the exclusive channel for exercising consumer rights.
2. HCG ERP handles alternative-channel intake, classification and escalation.
3. HCG Payments remains responsible for financial execution and reconciliation.
4. Original notices, receipt timestamps and relevant dispatch timestamps are preserved.
5. Duplicate notices must not reset deadlines or cause duplicate refunds.
6. Unknown categories are preserved as unclassified and escalated to ERP.
7. Legal Centre determines the applicable legal rules, deadlines and customer-facing wording.

The relayed wording of 20 Dec 2026 is kept in `docs/contracts/AMENDMENT-RF1-REFUND-REQUESTS.md` §0 as history.

**What this decision does not authorise:**
- implementation of RF-1 in the Store;
- any change to the existing pre-order `/cancellation`;
- merge, deployment or production activation;
- customer-facing text.

Each needs separate approval. Customer-facing text needs Legal Centre's wording.

### FD-CAMP-30: rolling 30-day Founding campaign (direct founder confirmation, 21 Dec 2026)

The founder confirmed directly in a Store session the previously agreed policy that HCG Payments relayed on 17 Dec 2026.
The campaign:

1. starts only after a separate founder authorisation to open commercial pre-orders;
2. runs for the approved 30-day period;
3. may be extended only through an explicit authorised action;
4. must not restart automatically;
5. must not be silently shortened;
6. must preserve the contractual terms of existing purchases.

A temporary offer closure during final release verification must not automatically reset or extend the campaign.

**Where the Store stands:**
- HCG Payments owns the opening, the window and any extension. The Store never computes its own end.
- The Store refuses a campaign end earlier than one it has already seen (`offer-windows.ts`, `endsSeen`). Those offers
  then fail closed.
- A release-verification window neither moves nor resets the end:
  - a window that lasts past the end leaves Founding ended, with no restart and no extension;
  - a window opened and closed inside the campaign shortens nothing, and Founding is sold until HCG Payments' end.

  Both are covered in `server/test/release-authority.test.ts`.
- Existing orders keep their terms through a window: `server/test/release-authority.test.ts`, "existing orders".

**Not authorised by this confirmation:** opening the campaign, paid pre-orders, live payments.

### FD-FLP: founding late payments (direct founder decision, 21 Dec 2026)

Approved commercial policy direction for a payment that arrives after the Founding reservation:

1. A full automatic refund is initiated immediately upon detection.
2. 14 days after detection is the maximum proposed refund period, subject to any earlier applicable legal obligation.
3. The original payment timestamp and the detection timestamp are preserved.
4. The Store displays the authoritative refund due date supplied by HCG Payments.
5. No action is required from the customer.
6. Overdue refund interest is included in principle, subject to Legal Centre confirming the applicable calculation,
   eligibility and payment requirements.

**Where the Store stands at the candidate (`d7112041`):**
- Point 1: HCG Payments requests the full refund itself when it decides the payment was late. The Store marks the
  refund `requested` at that moment and asks for no second refund.
- Point 3: the Store keeps `paid_at` and `paid_at_source` (the payment time) and `founding_late_refund_requested_at`
  (the Store's detection time). HCG Payments keeps its own decision time. The contract names which one is the
  authoritative detection time (Payments, `HCG-PAYMENTS-CR004-REPLY.md` §6).
- Point 4: not shown yet. The Store will show `due_date_oslo` once the refund view carries it.
- Point 5: the customer notice already says "You do not need to do anything".
- Point 6: no interest is promised or shown to customers.

**Not authorised by this decision:**
- publishing a customer-facing interest promise, before the policy and the financial execution mechanism are
  qualified;
- paying interest;
- the physical joint Mac session, before the outstanding commercial and legal dependencies that affect it are
  reconciled (`docs/handoffs/CR-004-STORE-CANDIDATE.md` §5);
- the Founding campaign.

## Not authorised by any entry above

- production deployment or upgrade;
- the key ceremony;
- commercial release;
- paid pre-order activation;
- the Founding campaign;
- live payments;
- enabling protected downloads;
- merging any Store branch.
