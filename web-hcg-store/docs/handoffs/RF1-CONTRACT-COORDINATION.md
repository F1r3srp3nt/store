# RF-1 contract coordination: requests to HCG Payments, HCG ERP and HCG Legal Centre

Date: 21 Dec 2026. From: HCG Store. Basis: FD-RF-S1, the RF-S1 policy approved directly by the founder on
21 Dec 2026 (`docs/FOUNDER-DECISION-REGISTER.md`). Proposal: `docs/contracts/AMENDMENT-RF1-REFUND-REQUESTS.md`.

Coordination only. The founder approved the policy. This document asks each party for the contract details the policy
needs. Implementation and production activation remain subject to separate approval. Nothing here changes the existing
pre-order `/cancellation` or any live system.

## The approved policy (for every party)

1. HCG Store is a customer-facing entry point, not the exclusive channel.
2. HCG ERP handles alternative-channel intake, classification and escalation.
3. HCG Payments handles financial execution and reconciliation.
4. Original notices, receipt timestamps and relevant dispatch timestamps are preserved.
5. Duplicates neither reset deadlines nor cause duplicate refunds.
6. Unknown categories are preserved as unclassified and escalated to ERP.
7. Legal Centre determines rules, deadlines and customer-facing wording.

## HCG Payments

| Id | Request | Accepted when |
| --- | --- | --- |
| P-RF-1 | Agree the endpoint `POST /v1/store-orders/payment-requests/:id/refund-notices`, the read-back `GET /v1/store-orders/refund-notices/:notice_id` and the signed event `refund_notice.updated` (RF-1 §3, §4, §11; Payments' `rf-s1/1`). Or propose an equivalent | Shape and error codes agreed in writing |
| P-RF-2 | Store `notice_received_at`, `notice_dispatched_at`, `dispatch_basis`, `category` and `stated_category` exactly as received, never rewritten, and echo them unchanged | Confirmed. An echo mismatch is treated as an incident on both sides |
| P-RF-3 | Accept `category: "unclassified"` with `stated_category`. Never refuse or remap it. Hold its financial handling until ERP classifies it, applying Legal Centre's interim deadline rule meanwhile | Confirmed |
| P-RF-4 | Link duplicate notices (`linked_notices`). Deadlines come from the earliest linked notice. One refund per obligation | Confirmed, with a test that a later duplicate does not move a deadline |
| P-RF-5 | Idempotency `refund-notice:<notice_id>`. Byte-identical retries return the current state. A different body under the same key gives 409 `idempotency_conflict` | Confirmed |
| P-RF-6 | Reconciliation (RF-1 §4a): cadence, checks, and the discrepancy report to ERP | Cadence and report format agreed |
| P-RF-7 | Carry ERP's escalation status in `escalation` (`owner: "hcg-erp"`), so the Store has one counterpart | Confirmed, or an alternative agreed with ERP |
| P-RF-8 | Answer RF-1 §6 question 3: `cancel` on the new endpoint as successor of `/cancellation`, with the same answers. Until agreed, `/cancellation` stays as it is | Answered |

## HCG ERP

| Id | Request | Accepted when |
| --- | --- | --- |
| E-RF-1 | Alternative-channel intake: record notices received by email, letter or support with `notice_received_at`, `notice_dispatched_at` and `dispatch_basis`, plus the category as stated and the channel. Submit them to HCG Payments (`source: "erp"`) with the same shape as the Store | ERP ⇄ Payments path agreed; the Store is not in it |
| E-RF-2 | Classification of `unclassified` notices, recorded as a new record that never overwrites the customer's statement | Process and target time agreed |
| E-RF-3 | Escalation: a relay HCG Payments has not acknowledged after 1 hour (proposed); echo mismatches; idempotency conflicts; reconciliation discrepancies. ERP owns the path beyond the first alert | Escalation channel and owners named |
| E-RF-4 | Deciding whether notices concern the same issue (for HCG Payments' linking) | Rule agreed with Legal Centre |
| E-RF-5 | Retention of notice records, in line with Legal Centre and the privacy declarations | Retention period stated |

## HCG Legal Centre

| Id | Request | Accepted when |
| --- | --- | --- |
| L-RF-1 | For each category (`cancel`, `withdraw`, `terminate`, `defect`): the statutory and contractual rules, each with a rule id that HCG Payments implements | Rule ids published |
| L-RF-2 | For each rule: does it count from dispatch or from receipt? What dispatch evidence is acceptable for each channel (RF-1 §2c)? | Answered |
| L-RF-3 | The interim rule for `unclassified` notices until ERP classifies them. The Store proposes the earliest deadline among the possible categories | Rule stated |
| L-RF-4 | en/nb texts for: the terminate, defect and "something else" forms; "other channels remain available" (with the channels named); the receipt confirmation; the refund-made confirmation (F-1) | Final texts provided; the Store wires them as new versioned texts |
| L-RF-5 | Confirmation that the same-issue rule (earliest notice governs, no reset) matches the applicable law | Confirmed or corrected |

## HCG Store (own items, after agreement and separate approval)

- Build RF-1:
  - the migration (`refund_notices`, immutable timestamps);
  - the form with the defined categories plus "Something else";
  - the relay with retries;
  - the order-page view of notices from every source;
  - the reconciliation export;
  - the tests in RF-1 §7.
- Keep `/cancellation` unchanged until P-RF-8 is agreed.
- Show no deadline, eligibility or outcome that HCG Payments did not return.

## Founding late payments (FD-FLP, direct founder decision 21 Dec 2026)

The proposed contract is in `docs/handoffs/HCG-PAYMENTS-CR004-REPLY.md` §6.2.

| Id | To | Request | Accepted when |
| --- | --- | --- | --- |
| P-FLP-1 | HCG Payments | `due_at` = detection + 14 days at most, earlier where Legal Centre names an earlier obligation | Rule agreed |
| P-FLP-2 | HCG Payments | `detected_at` and `paid_at` in the refund view, fixed once set; `due_date_oslo` for `founding_late_payment` | Fields agreed |
| P-FLP-3 | HCG Payments | Keep `founding_late_payment` out of interest until L-FLP-2 is answered; then compute only, never pay, never show to customers | Confirmed |
| L-FLP-1 | Legal Centre | Is there an earlier legal obligation than 14 days after detection for refunding a payment made after the reservation, and what is its legal basis? | Answered |
| L-FLP-2 | Legal Centre | Overdue refund interest for this category: calculation, eligibility and payment requirements | Answered |
| L-FLP-3 | Legal Centre | en/nb wording for showing the refund due date. No interest wording until the policy and execution mechanism are qualified | Final texts provided |
