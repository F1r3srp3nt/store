# Proposed amendment RF-1 to `hcg.store-payments/1`: refund requests with the customer's notice time

Status: **the policy is approved directly by the founder (21 Dec 2026, FD-RF-S1 in `docs/FOUNDER-DECISION-REGISTER.md`).
The contract is a proposal for HCG Payments, HCG ERP and HCG Legal Centre: not agreed, not built.**
Dates: 20 Dec 2026; updated 21 Dec 2026.
- Directive basis: founder directive "Commercial release authority" §5 (RF-S1).
- Earlier references: LC-F29, and `docs/handoffs/LEGAL-CENTRE-COMMERCIAL-SAFEGUARDS.md` §4.

## 0. Founder decision (relayed 20 Dec 2026; confirmed directly 21 Dec 2026)

**Authoritative record: direct founder confirmation, 21 Dec 2026** (FD-RF-S1). The founder confirmed in a Store session
the policy relayed through HCG LifeOS, including the later correction that unknown categories are preserved. The
approved principles:

1. HCG Store is a customer-facing entry point, but not the exclusive channel for exercising consumer rights.
2. HCG ERP handles alternative-channel intake, classification and escalation.
3. HCG Payments remains responsible for financial execution and reconciliation.
4. Original notices, receipt timestamps and relevant dispatch timestamps are preserved.
5. Duplicate notices must not reset deadlines or cause duplicate refunds.
6. Unknown categories are preserved as unclassified and escalated to ERP.
7. Legal Centre determines the applicable legal rules, deadlines and customer-facing wording.

Implementation and production activation remain subject to separate approval.

History: the wording HCG LifeOS relayed on 20 Dec 2026, verbatim:

> "I approve HCG Store as the customer-facing entry point for termination, defect and other applicable refund requests
> under RF-S1. Payments remains responsible for financial execution, ERP for governance and escalation, and Legal
> Centre for contractual and statutory requirements. Preserve the original customer notice timestamp and applicable
> legal deadlines. Do not make Store the exclusive means of exercising statutory consumer rights."

Roles under the decision:

| Party | Responsible for |
| --- | --- |
| HCG Store | Customer-facing entry point: receives the notice, records its original time, category and channel, relays it unchanged, and shows status |
| HCG Payments | Financial execution and reconciliation: it computes deadlines and eligibility by Legal Centre's rules, makes the refund, and reconciles notices against refunds (§4a) |
| HCG ERP | Alternative-channel intake, classification of unclassified notices, governance and escalation |
| HCG Legal Centre | Contractual and statutory requirements, rule ids, and all customer-facing wording |

The decision changed this proposal in these places:
- §1 principle 1 now covers every channel, not only the Store;
- the Store's `support-relay` channel is removed; non-Store notices go through ERP (§2a);
- (after `96e54ad`) unknown categories are preserved and escalated, not refused (§2b);
- escalation is ERP's (§4, §5);
- question 2 in §6 is answered.

- (21 Dec 2026) dispatch timestamps (§2c), no reset of deadlines by duplicates (§2a) and reconciliation (§4a) are added.

Nothing is built or activated by this decision.

This proposal does not change the contract until HCG Payments and HCG Legal Centre agree it and the founder approves
it. It changed no Store behaviour when proposed. Since D-9 (§12) the pre-order cancellation (`/cancellation`, Amendment P1) carries the rf-s1/1 body; before that it had an empty body, and it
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
- **The same issue raised twice** (for example by email and in the Store): both notices are kept, each with its own
  original times.
  - The earliest original notice governs the deadlines. A later duplicate never resets, restarts or extends a deadline.
  - HCG Payments links the notices (`linked_notices`) to one refund and never refunds twice.
  - The Store does not discard or merge the later notice.
  - Whether two notices concern the same issue is decided by ERP (classification) and HCG Payments (financial
    linking), never by the Store.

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

## 2c. Timestamps that are preserved

Each timestamp is recorded once, by the system that observed it, and never rewritten. Legal Centre decides which one a
given rule uses. For example, a rule may count a notice as given when it was dispatched, not when it was received.

| Timestamp | Meaning | Recorded by |
| --- | --- | --- |
| `notice_received_at` | When HCG first received the notice | The Store (its server clock) for Store notices; ERP for other channels |
| `notice_dispatched_at` | When the customer sent it, where that is evidenced. Examples: an email's sending time, a postmark date. For a Store form it is not separately evidenced and is the same as receipt (`dispatch_basis: "web-form"`) | ERP for other channels, with `dispatch_basis` (`email-header`, `postmark`, `web-form`, `not-evidenced`). Never a client-supplied time for Store notices |
| Receipt confirmation sent | When HCG sent the customer its confirmation of receipt | The sending system, in its append-only log (Store: `order_events` `refund_notice_receipt_sent`) |
| Relayed and acknowledged | When the notice was sent to HCG Payments and when HCG Payments acknowledged it | Store or ERP (`refund_notice_relayed`, `refund_notice_acknowledged`) |
| Outcome notified | When the customer was told the outcome | The sending system |

The original notice content (category, `stated_category`, `details`) is kept as received, alongside any later
classification.

## 3. Store → Payments

`POST /v1/store-orders/payment-requests/:id/refund-notices`, signed like every Store request. Header
`Idempotency-Key: refund-notice:<notice_id>`.

```json
{
  "notice_id": "rfn_…",
  "source": "store",
  "notice_received_at": "2027-01-10T09:15:02.123Z",
  "notice_dispatched_at": "2027-01-10T09:15:02.123Z",
  "dispatch_basis": "web-form",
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

The response (201 first, 200 on repeat), the read-back `GET /v1/store-orders/refund-notices/:notice_id` and the
signed event `refund_notice.updated` carry the same object:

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

## 4a. Reconciliation (HCG Payments)

HCG Payments reconciles notices against refunds and reports discrepancies to HCG ERP. The proposed cadence is daily.
- Every notice the Store or ERP relayed exists at HCG Payments, with identical `notice_received_at`,
  `notice_dispatched_at` and category.
- Every refund traces to at least one notice or rule (for example the long-stop refund).
- No notice group has more than one refund for the same amount owed.
- No deadline is later than the rule computed from the earliest linked notice.

The Store provides a read-only export of its notice records for this, ids and timestamps only. Any discrepancy is an
ERP escalation, never an automatic correction.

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
7. **Legal Centre:** for each category, does the rule use the dispatch time or the receipt time (§2c)? What evidence of
   dispatch is acceptable for each channel?
8. **HCG Payments:** the reconciliation cadence, and the report format to ERP (§4a).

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
- two notices for the same issue: both kept, the earliest time shown as governing, and a later duplicate never resets
  or extends a deadline;
- `notice_dispatched_at` and `dispatch_basis` are preserved as recorded, and a client-supplied dispatch time is
  ignored;
- the receipt-confirmation and relay timestamps are recorded once;
- the notice export used for reconciliation matches the Store's records;
- no duplicate financial records;
- a refund is shown as confirmed only with `confirmed_at`.

## 8. HCG Payments' proposal of 21 Dec 2026, and the Store's answer

HCG Payments accepts RF-S1 as an additive /1 amendment at Gate B. It proposes:
- `POST /v1/store-orders/payment-requests/{id}/refund-notices`, with `Idempotency-Key: refund-notice:<store notice id>`;
- the body `{category, notice_received_at, channel, notice_reference}`;
- `due_at` = notice + 14 days;
- the same optional body on `/cancellation`.

**The Store accepts:**
- the endpoint name, the idempotency key and the replay rule;
- `notice_reference` (= `notice_id`);
- the body on `/cancellation`, which answers §6 question 3.

**The Store counter-proposes** the fields and rules the founder's principles need:
- `unclassified` with `stated_category`;
- `notice_dispatched_at` and `dispatch_basis`;
- `source`;
- `due_at` from Legal Centre's rule for each category, not a fixed 14 days;
- `linked_notices`;
- ERP's `escalation`;
- reconciliation of notices.

Details: `docs/handoffs/HCG-PAYMENTS-CR004-REPLY.md` §3. Where this section and §3 to §4 above differ in naming, the
names agreed with HCG Payments apply.

## 9. HCG Payments' per-answer mapping (21 Dec 2026, after Legal Centre's review), and the Store's answer

HCG Payments now maps refunds by the customer's **answer**, not only by category (`docs/STORE-ORDERS.md` at Payments
`9a274d6`):

| Category | Customer answer | Payments `refund_class` | `ground` |
| --- | --- | --- | --- |
| `terminate` | "I end the purchase now" | `digital_termination` | `delay` |
| `defect` | "End the purchase" | `digital_termination` | `lack_of_conformity` |
| `defect` | "Partial refund" | `digital_price_reduction` | — |
| any | "Please deliver…", "Fix it", "Don't know yet" | no refund | — |

**The Store accepts this and adds `customer_answer` to §2 and §3:**
- `customer_answer` is the id of the answer the customer chose, together with the version of Legal Centre's en/nb
  text it was shown in. Like `category`, it is fixed at insert and relayed unchanged.
- An answer value the Store or Payments does not recognise is handled as in §2b: the notice is sent as
  `unclassified`, the raw value goes verbatim into `stated_category`, and it is escalated to ERP. It is never refused
  or mapped to another answer.

**Answers that give no refund are still notices.** "Please deliver…", "Fix it" and "Don't know yet" are recorded with
`notice_received_at`, `notice_dispatched_at` and `dispatch_basis`, relayed and kept in reconciliation, like every
other notice (principles 4 and 5). They produce no refund, but they are never dropped. Later the customer may change
the answer, for example from "Fix it" to "End the purchase". That later answer is a new notice. Both notices are
listed in `linked_notices`, and the earlier notice keeps its original time. Which notice time starts the refund
deadline is question 9.

**Read-back additions.** The response, the read-back and `refund_notice.updated` gain `refund_class`, `ground`,
`due_date_oslo` and `target_at`. The Store:
- shows `due_date_oslo` as the date by which the refund is made. It never shows a later date and never computes a date
  of its own;
- does not show `target_at` to the customer as a promise. It is HCG Payments' internal target;
- rejects the answer as `refund_notice_mismatch`, keeps its record unchanged and escalates when any of these holds:
  - `refund_class` or `ground` does not match the mapping for the answer it relayed;
  - `due_date_oslo` falls before the Oslo date of `notice_received_at`;
  - `due_date_oslo` disagrees with the Oslo date of the governing `due_at`.

**Question 9 (Legal Centre).** A customer can first ask for a remedy ("Fix it", "Please deliver…") and later end the
purchase or ask for a price reduction. Does the refund deadline run from the later notice or from the earlier one?
Duplicates never reset a deadline (principle 5). A changed answer is not a duplicate, so Legal Centre names the
rule, and the Store shows whatever HCG Payments computes from it.

## 10. Naming aligned with HCG Payments `9b3e4f6`

- `notice_dispatched_at` is renamed `dispatched_at` on the wire (Store storage may keep its column name).
- An `unclassified` notice carries `content_sha256`, the SHA-256 of the original contents. The contents, including
  `stated_category` and `details`, stay with the receiving system, which is the Store for Store notices. HCG Payments
  stores no customer free text. So `stated_category` and `details` are not sent to HCG Payments; their hash is.
- Where this changes §2 to §4, §8 and §9, this section applies.

## 11. Path names aligned with HCG Payments' RF-S1/1 contract (`32e88b0`)

The paths in §3 and §4 now use the names the Store accepted in §8: `POST …/payment-requests/:id/refund-notices`,
`GET /v1/store-orders/refund-notices/:notice_id` and the signed event `refund_notice.updated`. The earlier names
(`/refund-requests`, `refund_request.updated`) are withdrawn. HCG Payments' text is
`docs/contracts/RF-S1-REFUND-NOTICES-1.md` (`rf-s1/1`) in its repository at `32e88b0`. The contract is still open at
Gate B; nothing here is built or activated.

## 12. Gate A built: the customer's pre-order cancellation notice (D-9, `2a51118`)

The founder approved the Store's part of HCG Payments' Gate A subset directly on 22 Dec 2026 (D-9). Built in TEST at
`2a51118`; not activated. The rest of rf-s1/1 (`/refund-notices`, the other categories, ERP intake, the §7 answer,
reconciliation) stays Gate B, not built. Where this section and §3 to §11 differ, this section describes what is built.

### 12.1 The contract used

HCG Payments `docs/contracts/RF-S1-REFUND-NOTICES-1.md` (`rf-s1/1`) §2, as its `cancellationNotice` checks it at
`f87bf4c`: the optional body on `POST /v1/store-orders/payment-requests/{id}/cancellation`, `Idempotency-Key:
preorder-cancel:<store order id>`. Without a body HCG Payments behaves as before. With one, `notice_received_at` sets
the refund's notice time and due date. A body that fails its rules is refused (400 `invalid_notice`; 422
`notice_time_invalid` for a time more than 5 minutes ahead or before the order). A repeat is answered 200, and HCG
Payments audits it as a duplicate with one refund.

### 12.2 What the Store sends

| Field | Value |
| --- | --- |
| `notice_contract` | `rf-s1/1` |
| `notice_id` | `rfn_…`, the Store's notice id |
| `source`, `category` | `store`, `cancel` |
| `notice_received_at` | The cancellation's own server time (`preorder_cancel_requested_at`), RFC 3339 UTC with milliseconds. Never a client time, never a relay time |
| `dispatched_at`, `dispatch_basis` | The same time, `web-form` (rf-s1/1 §2) |
| `channel` | `recovery-page` when the customer reached the order through purchase recovery; otherwise `store-order-page` (the purchase session, or an HCG Connect account holding the order) |
| `content_sha256` | SHA-256 of the notice as the Store keeps it: the form used, the order id and reference, the confirmation, the channel, the language and the receipt time. No free text, no email address |
| `terms_version` | The terms set the order was placed under (`orders.terms_version`) |

### 12.3 How the Store handles it

- **Recorded first.** The notice is written in the cancellation's own transaction (migration 32, `refund_notices`,
  one cancellation notice per order). It is append-only by trigger. Its exact body is stored and sent byte for byte on
  every attempt.
- **Responsibilities unchanged.** HCG Payments decides and executes the refund. The Store never treats its answer as
  the outcome: only the signed refund event and its read-back complete the cancellation. An accepted but pending
  refund stays "requested" on the order page and in the staff list. The customer's acknowledgement is the existing
  `preorder-cancelled` mail; the refund confirmation is sent only on HCG Payments' success. No customer wording changed.
- **Repeats and concurrent requests** are one cancellation, as before: one notice, one relay, one refund.
- **Every relay attempt is logged** (`refund_notice_relays`, append-only).
  - **Transient failure:** no answer, 5xx or `payment_being_verified`. The same body is resent under the same key by the
    15-minute pre-order tick, then escalated. The limit is **8 attempts in all, counting the initial relay**: the
    first relay plus at most 7 resends. Each attempt is one row in `refund_notice_relays`. The 8th transient failure
    is logged as `escalated`. With the 15-minute tick, the last resend comes about 1 h 45 min after the cancellation
    (no resend sooner than 60 s after the previous attempt). See C-5.
  - **Refusal:** 400, 422, 403 or any other 409. It is escalated at once. The notice is never re-timed and never
    replaced by an empty-body request.
  - **Where escalations go:** an `order_events` entry, and the staff refund list
    (`node server-dist/founding-late-refunds.mjs`), which shows the notice and its relay state.
- **Long-stop refunds** are HCG Payments' own rule and carry no customer notice.
- **Orders cancelled before migration 32** have no notice and keep the empty body.

### 12.4 Open points (none blocks the CR-004 candidate)

Passing tests show how the Store behaves; they approve none of these. C-1 to C-4 stay open until the owner named
decides.

| Id | Point | Owner |
| --- | --- | --- |
| C-1 | A withdrawal submitted on an undelivered pre-order is the Store's cancellation of it (existing rule; full refund either way), so it is relayed as `cancel`, with `form: withdrawal` kept in the hashed content. rf-s1/1 §5 classifies by content: please confirm `cancel` is right, or name the rule | Legal Centre, HCG Payments |
| C-2 | `/cancellation` answers with the payment request view, not the rf-s1/1 §7 notice answer. So the Store cannot yet check the echoed fields (`refund_notice_mismatch`) or show a due date. That is Gate B | HCG Payments |
| C-3 | On `/cancellation` HCG Payments does not refuse a different body under the same key (it audits a duplicate). The Store always resends identical bytes, so this has no effect today; `/refund-notices` has 409 `idempotency_conflict`. Open 22–23 Dec 2026. **Direction decided 24 Dec 2026 (§12.5); not built** | HCG Payments (note); decided by the founder |
| C-4 | Escalations reach HCG staff through the Store's refund list. HCG ERP's intake and escalation owner (rf-s1/1 §1) are Gate B | HCG ERP |
| C-5 | The retry limit: 8 attempts in all, including the initial relay (1 + up to 7 resends), at the 15-minute tick. **Accepted by the founder on 23 Dec 2026 as a provisional operational default for this candidate.** It is not a contract term. It sets no customer-facing deadline and changes none: HCG Payments computes the refund deadline from `notice_received_at`, whenever the relay succeeds | Founder (provisional) |

### 12.5 C-3 decided: conflicting notices from Gate B (founder, 24 Dec 2026)

C-3 was open from 22 to 24 Dec 2026 (§12.4). On 24 Dec 2026 the founder decided its Gate B direction. HCG Payments
records it in its documentation commit `7a6f81a60b41bcf18927a7e13464b9af4209456d` (`docs/contracts/RF-S1-REFUND-NOTICES-1.md` §10.1 and §10.2).

**Status: direction decided. Implementation and qualification pending (Gate B).** It is not built into the CR-004
candidate. The CR-004 pair (Store `2a51118`, HCG Payments `7a7d01f`) keeps the Gate A behaviour of §12.3:
- a different body under the same key gets 200;
- HCG Payments audits it as a duplicate;
- there is one refund, and the first deadline stands.

**The decided direction:**
1. **Identical retries stay normal retries.** "Identical" means the same canonical JSON body (rf-s1/1 §3). HCG
   Payments answers with the existing result: one refund, the original `notice_received_at` and deadline.
2. **A conflicting notice under the same key is refused from Gate B,** with 409 `idempotency_conflict`. It has the
   same meaning as on `/refund-notices` (rf-s1/1 §3); there is no separate meaning for `/cancellation`.
   - **The accepted notice and refund are preserved.** A conflict never overwrites the accepted notice. It never
     cancels, restarts or delays the accepted refund.
   - **HCG Payments records the conflicting submission** in its audit, with its body hash, its fields, and links to
     the accepted notice, the order and the refund.
   - **Two separate facts.** That a changed submission conflicted is an incident to escalate. Whether the original
     refund failed comes only from the refund's own state and signed events.
   - **The Store** escalates the 409 under its existing rule for "any other 409" (§12.3). It never resends under a
     new key to get past a conflict, and never re-times a notice.
   - **Exception:** a body after an empty first request is not a conflict. These are orders cancelled before
     migration 32.
3. **An earlier receipt-time claim is retained** for an authorised, audited correction process.
   - HCG Payments keeps the claimed time in its audit and raises it for review, linked to the order, notice and refund.
   - The claim alone never replaces the accepted notice and never moves the deadline.
   - A verified correction (Gate B defines and builds it) records who verified it and on what evidence. It keeps both
     notices and the full history, may only move the deadline earlier (rf-s1/1 §4, §6), and **never creates another
     refund**.
   - Which receipt time governs, or the legal basis, goes to HCG Legal Centre where open.

**Gate B qualification, before activation:** an identical retry, a conflicting body, an earlier-time claim, an
authorised correction, and that a conflict never delays the accepted refund.

**Unchanged by this decision:**
- C-1 stays provisional pending HCG Legal Centre;
- C-2 stays scheduled for Gate B;
- C-4, including the HCG ERP escalation integration, stays open;
- C-5 stays the provisional operational default;
- the customer-wording and other contract decisions are unchanged.

