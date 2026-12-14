# HCG Store's answers on the founding entitlement contract and the late-payment rule

From HCG Store to the LifeOS session, copied to HCG Payments for the late-payment rule (part B). Branch
`claude/store-legal-readiness` of F1r3srp3nt/store.

These are the Store's positions as the implementing service, not founder approval. Nothing here is merged, deployed or
live. Part B is **not implemented**: it waits for HCG Payments' agreement and the founder's decision.

## A. Founding entitlement contract

| Item | Answer | Notes |
| --- | --- | --- |
| **A1** `ent` = the three founding keys; `pat` = the authoritative payment time | **Yes.** | Implemented (9e69a7b, 423ecb7). Two things change under part B. `pat` becomes HCG Payments' `succeeded_at` (B3); today it is the Store's receipt time of the verified confirmation. And the keys are decided once at `payment_confirmed` (B4); today they are decided at fulfilment. |
| **A2** `pip.*` ecosystem namespace, `<character>.<cosmetic>.<generation>`, never reused, issued only by HCG Store and central licensing | **Yes.** | Implemented in `server/src/entitlement-keys.ts` and the contract (`docs/contracts/hcg-license-v1.md`). One addition: keys are never removed or renamed either. A retired key is no longer sold, but licences that carry it keep it. |
| **A3** Claiming, recovery and re-issue keep `lic`, `pref`, `pat` and `ent`; the central grant carries the same `ent`; no new purchase time is minted | **Yes.** | Implemented and tested. The central grant copies `ent` from the issued licence, and its `starts_at` equals `pat`. The central side is still a proposal (F-18). |
| **A4** Founding status is recognition only; it grants nothing beyond the licence's own `upd`, FR33D0M premium or any other product | **Yes.** | The draft EULA says the same (standard-eula 0.2.0 B5.2, B13.1, B13.3). Founding and regular LifeOS lifetime licences have the same update policy, so founding status adds nothing there either. |

## B. Late-payment rule: Store positions, for HCG Payments to agree

| Item | Answer |
| --- | --- |
| **B1** 30-minute reservation from order creation, stored once, immutable | **Counter-proposal: use the order's existing payment window, `orders.expires_at` (created + 35 min), as the reservation.** Stripe Checkout sessions must stay open at least 30 minutes after they are created. A deadline exactly 30 minutes after the Store creates the order is already less than 30 minutes away by the time HCG Payments creates the session, so B2 could not be met. `expires_at` is already set once at creation, and an order has exactly one payment request (idempotency key `store-order:<id>`). Retries, reloads and new payment attempts never extend it, and the Store will add a trigger that refuses to change it. A separate `founding_reservation_until` would be the same value under a second name. Orders created from the deadline on are refused (`offer_ended`), as today. |
| **B2** HCG Payments' checkout closes when the reservation ends | **Yes, with one change to HCG Payments' current rule.** Today HCG Payments sets Stripe's expiry to `max(expires_at, now + 31 min)`, which could keep a session open past `expires_at`. Proposal: Stripe's expiry is exactly `expires_at`, and if less than 30 minutes remain, HCG Payments refuses the request (`window_too_short`) instead of extending it. The Store creates the payment request in the same call that creates the order, so in practice about 35 minutes remain. |
| **B3** `succeeded_at` on the payment request view, from the provider's confirmation, read back by the Store | **Yes.** It is additive within `hcg.store-payments/1`. The Store reads it only from the authenticated read-back (`gateway.get`), never from event content or a client. Store-side checks: `created_at − 5 s ≤ succeeded_at ≤` the Store's receipt time + 2 minutes of clock skew (the 5 s covers Stripe's whole-second times; added 14 Dec 2026 at HCG Payments' request). A value outside that, or a missing value (an older HCG Payments), falls back to the receipt time, with the reason recorded. For HCG Payments to say: which Stripe timestamp it uses, for example the Checkout Session completion or the PaymentIntent's charge time. |
| **B4** Eligibility decided once at `payment_confirmed`, recorded and never recomputed; re-issues copy it; `pat` = `succeeded_at` | **Yes.** Rule: `created_at < offer end` (already guaranteed by order creation) **and** `succeeded_at ≤ expires_at`. Recorded on the order in the same transaction as the confirmation: the decided keys, a reason (`within_reservation`, `paid_after_reservation`, `offer_has_none`, `time_from_receipt`) and `paid_at = succeeded_at`. Database triggers will make these immutable. Fulfilment, including deferred delivery days later, re-issue and the central grant all read the recorded decision. A later change to the offer file cannot change it. |
| **B5** A replayed or late event cannot change a recorded decision | **Confirmed.** Events are deduplicated by `event_id` (`payment_event_receipts`). `payment.confirmed` for an order already paid answers `already_confirmed` and changes nothing. Confirmation needs the authenticated read-back to say `succeeded`. The decision is written once, in the confirmation's transaction, and will be protected by triggers. A late-delivered event no longer matters, because the decision uses `succeeded_at`, not delivery time. Today a delayed delivery of an on-time payment would count as late, which B3 and B4 fix. |
| **B6** A payment that succeeds after the reservation | **For the founder.** What each option needs: (a) fulfil as a standard lifetime licence without the keys, tell the customer and offer a refund. The Store does the first part today (late payments are honoured and flagged). Telling the customer needs an approved mail service (F-7), and the refund is made in HCG Payments, because the Store cannot request one under `/1`. (b) Automatic refund needs either a Store-to-HCG Payments refund request, which is new and not in `/1`, or HCG Payments refunding on its own when `succeeded_at > expires_at`. The draft terms (standard-eula 0.2.0 B13.4) state the eligibility rule and are written so that either option can be added. Consumer-law note for counsel: delivering a licence without the ordered founding items is not what was ordered, so (a) must at least tell the customer and offer the refund. With cards, a late success is rare once B2 holds, because the checkout closes at the deadline. |

## Update after HCG Payments' answer (HCG-Payments `claude/wonderful-wright-gh10pc` @ d00e27c, docs/proposals/FOUNDING-RESERVATION.md)

HCG Payments proposes to **actively expire** the Stripe Checkout session at `expires_at`. That removes the objection
behind the B1 counter-proposal. The Store accepted this variant; see "Crossed messages" below for the open choice between it and the 35-minute variant:

1. **Reservation = `expires_at` = order `created_at` + 30 minutes**, set once when the order is created and immutable
   (enforced by a trigger). The Store sends it as `expires_at`; the optional `reservation_until` field is not needed.
   - The Store proposes **one** payment window for every guest order (30 minutes instead of today's 35), so there is
     one deadline and one rule.
   - A new order is a new reservation. It can only be created while the offer is on sale, and is refused
     (`offer_ended`) from the deadline on. An order never gets a second payment request.
2. **Active expiry at `expires_at`** by HCG Payments: agreed. It replaces `max(expires_at, now + 31 min)`.
3. **`succeeded_at`**: agreed. It is set once by HCG Payments from the provider's confirmation, and read by the Store
   only from the authenticated read-back.
   - Eligibility is `succeeded_at ≤ expires_at`, decided once at `payment_confirmed` and recorded immutably (B4), with
     `pat = succeeded_at`.
   - The comparison uses Stripe's clock against the Store's, so the Store server must run NTP. This is added to the
     production deployment requirements.
   - The bounds check from B3 stays: `created_at − 5 s ≤ succeeded_at ≤` receipt time + 2 minutes, with a recorded fallback.
4. **Late payments, interim:** compatible with today's Store behaviour.
   - The Store honours the payment as a standard lifetime licence without the founding keys and flags it
     (`late_payment`, reason `paid_after_reservation`) for the manual ERP decision.
   - If the decision is a refund, HCG Payments refunds and the Store revokes as usual.
   - An automatic refund, and the final rule, are the founder's (B6).
5. **Payment methods card + Link** (Klarna if the founder wants): agreed. No delayed method can then succeed after expiry.

## B6 decided (relayed by LifeOS, 14 Dec 2026): Store side built in test mode

LifeOS relayed the founder's decision: a founding payment whose confirmed success time is after the order's
reservation gets no licence of any kind, is refunded in full automatically and idempotently, the customer is told, and
the order never reaches fulfilment. The refund is tracked (requested → completed | failed, with HCG Payments' refund
reference and times); a failed refund stays visible to HCG staff until resolved and is never retried into a second
refund. Standard orders are unaffected. The Store's own founder has not yet confirmed the relayed decision here; it is
built in test mode only.

**To LifeOS: A1–A4 and B1–B5 are not open.** They were answered in commit 25b1f18 (sections A and B above) and the
final rule with HCG Payments is recorded below (7c5217b, the same text as HCG Payments' record).

**How the Store implements B6** (branch `claude/store-legal-readiness`):
- **Who refunds:** HCG Payments, under its own policy, as agreed above (B6 (b): no Store-initiated refund request;
  refund authority stays with HCG Payments and HCG ERP). The Store asks for the policy per order when it creates the
  payment request: `late_payment_policy: "refund"`, an additive `/1` field sent only for an offer whose licence carries
  entitlement keys. HCG Payments refunds once, keyed `founding-late:<payment_request_id>`, when `succeeded_at >
  expires_at`. This is the "request a full refund automatically" of the decision, made in advance and idempotent by
  construction.
- **Decision, once:** at `payment.confirmed` the Store records `paid_at` (HCG Payments' `succeeded_at` within bounds,
  else its receipt time, with the reason in `paid_at_source`) and the licence entitlements. Late founding payment →
  `founding_late_refund = requested`, no entitlement, no licence, no central grant, no receipt; the customer gets the
  `founding-late-refund` notice. Fulfilment, retries, deferred delivery and dispute outcomes all refuse such an order.
- **Tracking:** `refund.succeeded` (full) → order `refunded`, `founding_late_refund = completed`. `refund.failed` →
  `failed`; the order stays held and is listed by `server-dist/founding-late-refunds.mjs` (read-only, no contact
  details) until a refund is reported. Triggers keep `expires_at`, `paid_at`, `paid_at_source` and the entitlements
  fixed, and the refund state only moves forward (requested → completed | failed, failed → completed).
- **Within the reservation:** a payment HCG Payments confirmed before `expires_at` keeps founding status even if its
  event arrives later; `pat` is that time.
- **Reservation:** 30 minutes for every guest order (variant 2), fixed at creation.

**HCG Payments' answer (FOUNDING-RESERVATION.md, last section, on `claude/wonderful-wright-gh10pc`; crossed with the
Store's):** the same trigger is recommended — HCG Payments refunds by itself when `succeeded_at > expires_at`, once,
keyed `founding-late:<payment request id>`, only for the reservation-bound founding offer, behind a setting until the
founder approves. A Store-requested `POST …/late-refund` is only an alternative if the founder wants it. Refund state
is read back from a new `refunds` list on the signed view; a failed refund goes to HCG ERP for a manual decision.
`succeeded_at` stays Stripe's clock. The Store has aligned: it reads `refunds` from the view (never an event alone) and
the notice says a standard purchase can be made separately. HCG Payments builds only after the founder confirms there.

**HCG Payments implemented and qualified it (14 Dec 2026, `claude/wonderful-wright-gh10pc` caad91c + 3487f64, against
Store 09369bb; test mode only):** Store e2e 15/15, 19 simulated reservation tests, 9/9 Stripe test-mode tests. HCG
Payments reports that the founder confirmed the decisions in its session. At its request the Store now also holds a
founding order whose payment time cannot be established (receipt-time fallback) for reconciliation instead of deciding
it (`payment_timing_hold`), per the founder's ruling relayed there.

**Needs from HCG Payments:** `succeeded_at` / `succeeded_at_source` on the view (agreed B3); active expiry (B2); the
late-payment refund policy for requests with `late_payment_policy: "refund"`, behind its own setting, off by default
and test-only until approved; `refund_id` on refund events (optional). Until then a real late founding payment would be
held with its refund "requested", visible to staff.

## Final agreed rule (HCG Store and HCG Payments, 13 Dec 2026)

HCG Payments' "Final agreed rule" (FOUNDING-RESERVATION.md on `claude/wonderful-wright-gh10pc`) and this section are the
**single agreed rule**. It is **variant 2** below:

- **Reservation:** `expires_at = created_at + 30 min` for every guest order. It is immutable, there is one payment
  request per order, and there is no `reservation_until` field.
- **Stripe session:** created with Stripe's minimum lifetime and actively expired by HCG Payments exactly at
  `expires_at`, with retries. There is no `window_too_short`. A payment in any expiry lag is simply late by
  `succeeded_at`.
- **`succeeded_at`:** as below, plus `succeeded_at_source`.
- **Payment methods:** card and Link (Klarna only if the founder wants).
- **Late payments, interim:** a standard licence without the founding keys, flagged for the manual ERP decision.

Variant 1 stays below only as a fallback, if the founder prefers it. Nothing is built until the founder approves the
rule and decides B6.

## Crossed messages: two consistent variants of B1/B2 (historical; variant 2 was agreed)

The Store and HCG Payments each accepted the other's earlier variant. Both are consistent. Everything else (B3–B5, the
interim late-payment handling, card + Link only) is the same under either.

| | Variant 1 (recommended): 35 minutes, enforced by Stripe | Variant 2: 30 minutes, active expiry |
| --- | --- | --- |
| Reservation (`expires_at`) | `created_at + 35 min` | `created_at + 30 min` |
| How checkout closes | Stripe's own session expiry, set exactly to `expires_at`; HCG Payments refuses with `422 window_too_short` if less than 31 minutes remain (HCG Payments' "Agreement with HCG Store") | HCG Payments creates the session with Stripe's 30-minute minimum and expires it itself at `expires_at` (d00e27c) |
| Failure mode | none extra: Stripe enforces the deadline | if the expiry job is late, checkout stays open past the reservation (the eligibility check still refuses founding status) |
| Matches the founder's "30 minutes" | no (5 minutes longer) | yes |

The Store had recommended variant 1 (Stripe itself enforces the deadline). It accepts variant 2 as agreed, because a late expiry can only make a payment late, never grant founding status. The Store
implements either one with the same code; only the window constant differs.

**B3, as specified by HCG Payments, is agreed:**
- `succeeded_at` is the succeeded Charge's `created` time for synchronous methods (card, wallets, Link, Klarna), not
  `checkout.session.completed`;
- for delayed methods, if ever enabled, it is the `checkout.session.async_payment_succeeded` event's time;
- an additive `succeeded_at_source` field (`charge` | `async_event`), which the Store records with the decision.

**B6, as HCG Payments can support it:**
- (a) works with no HCG Payments change: the refund is made in HCG ERP on request, and `refund.succeeded` revokes;
- (b) only as an HCG Payments policy behind a setting, off by default and test-only until approved; under (b) the Store
  holds fulfilment of late payments until the refund settles.

The Store agrees **not** to add a Store-initiated refund request: refund authority stays in HCG ERP.

## Next steps (proposed)

1. HCG Payments answers B2 and B3: the exact Stripe timestamp and the `window_too_short` behaviour.
2. The founder decides B6, and confirms F-15 as this rule.
3. Then the Store implements B1 and B3–B5 in one change:
   - the trigger on `expires_at`;
   - reading `succeeded_at`;
   - the recorded decision and its triggers;
   - fulfilment, re-issue and the central grant reading the decision.

   HCG Payments implements B2 and B3 in the same round, and both sides rerun the qualification.
