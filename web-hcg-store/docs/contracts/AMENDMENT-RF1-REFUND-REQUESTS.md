# Proposed amendment RF-1 to `hcg.store-payments/1`: refund requests with the customer's notice time

Status: **proposal for HCG Payments and HCG Legal Centre. Not agreed, not built.** Date: 20 Dec 2026.
- Directive basis: founder directive "Commercial release authority" §5 (RF-S1).
- Earlier references: LC-F29, and `docs/handoffs/LEGAL-CENTRE-COMMERCIAL-SAFEGUARDS.md` §4.

## 0. Founder decision on the entry point (relayed, 20 Dec 2026)

The HCG LifeOS session relayed this decision verbatim on 20 Dec 2026. The Store records it as relayed and has not yet
had it confirmed by the founder in a Store session:

> "I approve HCG Store as the customer-facing entry point for termination, defect and other applicable refund requests
> under RF-S1. Payments remains responsible for financial execution, ERP for governance and escalation, and Legal
> Centre for contractual and statutory requirements. Preserve the original customer notice timestamp and applicable
> legal deadlines. Do not make Store the exclusive means of exercising statutory consumer rights."

Roles under the decision:

| Party | Responsible for |
| --- | --- |
| HCG Store | Customer-facing entry point: receives the notice, records its original time, category and channel, relays it unchanged, and shows status |
| HCG Payments | Financial execution: deadlines, eligibility and the refund itself |
| HCG ERP | Governance and escalation; receives notices that reach HCG by other channels |
| HCG Legal Centre | Contractual and statutory requirements, rule ids, and all customer-facing wording |

The decision changed this proposal in these places:
- §1 principle 1 now covers every channel, not only the Store;
- the Store's `support-relay` channel is removed; non-Store notices go through ERP (§2a);
- (after `96e54ad`) unknown categories are preserved and escalated, not refused (§2b);
- escalation is ERP's (§4, §5);
- question 2 in §6 is answered.

Nothing is built or activated by this decision.

This proposal does not change the contract until HCG Payments and HCG Legal Centre agree it and the founder approves
it. It changes no Store behaviour today. The existing pre-order cancellation (`/cancellation`, empty body, Amendment P1)
stays as it is until then.

## 1. Principles

1. **The notice time is the original receipt time at HCG, whichever channel received it.**
   - For a notice given in the Store, it is the time the Store server received it. It is never a client-supplied time.
   - For a notice that reached HCG another way (email, letter, support), it is the time HCG first received it there,
     recorded by HCG ERP (§2a). The Store never re-stamps a notice it did not receive.
   - It is never the time at which another system later received the relay.
2. **It is recorded once, before anything else happens, and never changes.** Every retry, every system and every
   later message carries the same value.
3. **No delay prejudices the customer.**
   - Deadlines count from the notice time, whenever the relay arrives.
   - The Store accepts and records a notice even while HCG Payments is unreachable, confirms receipt to the customer
     and retries.
   - A relay failure never asks the customer to send the notice again.
4. **HCG Payments computes deadlines, eligibility and outcomes.** The Store shows only what HCG Payments returned. It
   never computes a due date of its own for customers.
5. **One record per notice.** It is idempotent across retries. It never duplicates the financial order or the refund,
   which HCG Payments owns.
6. **The Store is not the exclusive channel** (founder decision). A notice given any other way is equally valid. It
   keeps its own original time. The Store's pages say so, in Legal Centre's wording. Using the Store never needs an
   account; a guest reaches it through the order link or email recovery.

## 2. What the customer gives and what the Store records

| Field | Source | Notes |
| --- | --- | --- |
| `notice_id` | Store | `rfn_` followed by random characters; the idempotency key |
| `notice_received_at` | Store server clock at receipt | RFC 3339 with milliseconds. Immutable (trigger) |
| `category` | Customer-selected | `cancel` (pre-order cancellation), `withdraw` (right of withdrawal), `terminate`, `defect`, and any further category Legal Centre defines. The founder approved the Store as entry point for termination, defect and other applicable requests (§0). Each category is offered only with Legal Centre's en/nb text and rule id. A notice that fits none of them is preserved, never refused, dropped or mapped to another category (§2b) |
| `channel` | Store | `store-order-page` or `recovery-page` |
| `terms_version` | The order | The terms the order was placed under |
| `details` | Customer, `defect` and `unclassified` only | Optional, at most 2,000 characters; subject to the privacy declaration. Not sent for other categories |
| `stated_category` | Customer, `unclassified` only | The customer's own words for "something else", or an unrecognised category value, verbatim (§2b) |

**Store storage (proposed migration).** `refund_notices`:
- no update, no delete;
- `notice_received_at` and `category` are fixed at insert.

Relay attempts and HCG Payments' answers go to the append-only `order_events`:
- `refund_notice_relayed`;
- `refund_notice_acknowledged`;
- `refund_request_updated`.

Existing records:
- `withdrawal_requests.at` is already the Store's receipt time, so it becomes `notice_received_at` for withdrawal
  notices recorded before RF-1;
- pre-order cancellations recorded before RF-1 use the `cancellation_requested` order event time.

## 2a. Notices received outside the Store (non-exclusive channels)

- HCG ERP records a notice that reached HCG by email, letter or support: its original receipt time, the category as
  the customer stated it, and the channel. ERP submits it to HCG Payments under its own id (`source: "erp"`), with the
  same request shape as §3.
- The Store is not in that path. It never receives, re-times or resubmits such a notice.
- The Store's order page shows every refund request of the order, whatever its source, from HCG Payments' read-back
  (§4).
- **The same issue raised twice** (for example by email and in the Store): both notices are kept. The earliest original
  notice time governs the deadlines. HCG Payments links them to one refund; it never refunds twice. The Store does not
  discard or merge the later notice.

## 2b. Unknown or unclassifiable categories: preserved and escalated to ERP

This replaces the rule at `96e54ad` that refused an unknown category. Refusing a notice that fits no listed category
could prejudice the customer's rights.

- **In the Store form.** The defined categories are offered, plus "Something else" (wording by Legal Centre). The
  customer's own description is kept as given (at most 2,000 characters, subject to the privacy declaration).
- **On the wire.** Such a notice, or one whose category the receiving system does not recognise (for example from a
  newer client), is sent and stored as `category: "unclassified"`. It also carries `stated_category`, the customer's
  own words or the unrecognised value, verbatim.
- **What is kept.** `notice_received_at`, the channel and the stated category are preserved exactly as received. The
  notice is never refused, dropped or mapped by the Store or by HCG Payments.
- **Escalation.** An unclassified notice goes to HCG ERP for classification, with escalation status `pending_review`.
  ERP's classification is added as a new record and never overwrites what the customer stated.
- **Deadlines.** The deadline still runs from the original `notice_received_at`. Until the notice is classified,
  HCG Payments applies the rule Legal Centre names for unclassified notices (§6, question 6).

## 3. Store → Payments

`POST /v1/store-orders/payment-requests/:id/refund-requests`, signed like every Store request. Header
`Idempotency-Key: refund-notice:<notice_id>`.

```json
{
  "notice_id": "rfn_…",
  "source": "store",
  "notice_received_at": "2027-01-10T09:15:02.123Z",
  "category": "withdraw",
  "stated_category": null,
  "channel": "store-order-page",
  "store_order_id": "ord_…",
  "terms_version": "…",
  "details": null
}
```

- A retry sends a byte-identical body. HCG Payments answers a retry with the current state and never creates a second
  request.
- A different body under the same key is refused with 409 `idempotency_conflict`. The Store treats that as an
  incident, never as a new notice.
- `cancel` replaces today's empty-body `/cancellation` once RF-1 is agreed. Until then both exist and the Store uses
  `/cancellation`.

## 4. Payments → Store

The response (201 first, 200 on repeat), the read-back `GET /v1/store-orders/refund-requests/:notice_id` and the
signed event `refund_request.updated` carry the same object:

```json
{
  "notice_id": "rfn_…",
  "notice_received_at": "2027-01-10T09:15:02.123Z",
  "category": "withdraw",
  "deadlines": [
    { "kind": "statutory", "name": "refund_due", "due_at": "…", "basis": "<rule id agreed with Legal Centre>" },
    { "kind": "contractual", "name": "refund_due", "due_at": "…", "basis": "<terms version and clause id>" }
  ],
  "eligibility": { "state": "eligible" | "not_eligible" | "under_review", "basis": "<rule id>", "reasons": ["…"] },
  "escalation": { "status": "none" | "pending_review" | "escalated" | "resolved", "since": "…" | null, "owner": "hcg-erp" },
  "linked_notices": ["<ids of other notices for the same issue, any source>"],
  "outcome": {
    "status": "pending" | "refunded" | "partially_refunded" | "refused",
    "amount": 69900 | null,
    "currency": "NOK" | null,
    "confirmed_at": "…" | null
  }
}
```

**Store checks.** The Store rejects the answer, keeps its own record unchanged and escalates when:
- the echoed `notice_received_at` or `category` differs from what the Store sent (`refund_notice_mismatch`);
- `outcome.status` is `refunded` or `partially_refunded` without `confirmed_at` and `amount`;
- a deadline is earlier than `notice_received_at`.

**What the customer sees.**
- The Store shows a confirmed refund only for `outcome.status` `refunded` or `partially_refunded` with `confirmed_at`.
  This ties to F-1: "we email you when the refund has been made" stays unfinalised until then.
- Deadlines are shown only as HCG Payments computed them.
- Customer wording is subject to Legal Centre approval.

## 5. When HCG Payments is unreachable or slow

1. The Store records the notice and confirms receipt to the customer at once, with `notice_received_at`. This wording
   needs Legal Centre's text.
2. The Store relays with backoff (1 min, 5 min, 15 min, then hourly). The body and key stay the same.
3. If there is no acknowledgement after 1 hour, the Store raises an escalation to HCG ERP, which governs escalation
   (founder decision). The thresholds are proposed; ERP sets its own escalation path beyond that.
4. Deadlines are unaffected: HCG Payments computes them from `notice_received_at`, not from its own receipt time.

## 6. Questions for HCG Payments and Legal Centre

1. Which statutory and contractual rules apply per category? Legal Centre names them and gives each a rule id;
   HCG Payments implements them.
2. ~~Do `terminate` and `defect` go through the Store?~~ Answered by the founder (§0): yes, non-exclusively. Legal
   Centre now owes the en/nb texts for both, the wording that other channels remain available, and the receipt
   confirmation.
3. Is the `cancel` category on the new endpoint acceptable as the successor of `/cancellation`, with the same
   409 / 422 / 403 answers?
4. Do partial refunds need the customer's acceptance? This links to the open partial-refund policy decision.
5. **HCG ERP:** how ERP submits non-Store notices to HCG Payments (§2a), and how escalation status reaches the Store
   (proposed: HCG Payments carries ERP's status in `escalation`, so the Store has one counterpart).
6. **Legal Centre:** which deadline rule applies to an `unclassified` notice until ERP has classified it? The Store
   proposes the customer-favourable reading: the earliest deadline among the categories it could belong to.

## 7. Store tests when it is built

- the notice time is fixed at insert and identical in every retry;
- a client-supplied time is ignored;
- receipt is confirmed while HCG Payments is down;
- the deadline is unaffected by a delayed relay;
- an echo mismatch is rejected;
- an idempotency conflict is escalated;
- an unknown or "something else" category is preserved verbatim as `unclassified` and escalated to ERP, never refused
  or mapped;
- a notice from another source shows on the order page with its own original time, and the Store never re-times it;
- two notices for the same issue: both kept, the earliest time shown as governing;
- no duplicate financial records;
- a refund is shown as confirmed only with `confirmed_at`.
