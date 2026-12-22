# Contract `hcg.store-payments/1`: HCG Store ⇄ HCG Payments

Status: **proposed by HCG Store, implemented on the Store side, reviewed and **accepted** by the HCG Payments session (13 December 2026,
its changes adopted), not yet implemented by HCG Payments.** Test mode only. HCG Payments implements it only after the
founder confirms the guest ownership path in the HCG Payments session.
Owner review: the founder, and the HCG Payments development session. Store implementation: `server/src/payments-contract.ts`,
`server/src/guest-commerce.ts`. Mission STORE-COMMERCE-002.

## Why a new contract

HCG Payments v1 (`POST /v1/checkout-sessions`) identifies the customer only by an HCG Connect `sub`, and asks HCG's
central licensing to grant ownership. Guests have no `sub`, and the founder decided that guests must never be required
to create an account (and must never have one created silently). So the Store, not central licensing, owns a guest
order and its fulfilment. HCG Payments still owns everything about money. This contract is the boundary.

| HCG Store owns | HCG Payments owns |
| --- | --- |
| Catalogue, offers, prices shown, offer windows | Stripe (the only integration), provider credentials |
| Orders, guest customers, purchase records | Payment sessions (Stripe Checkout) |
| Fulfilment: entitlements, signed licences | Provider webhooks and their signatures |
| Protected download authorization | Payment status verification and reconciliation |
| Purchase recovery, HCG Library claiming | Refunds, partial refunds, disputes |
| Customer-facing order status | The authoritative payment events sent to the Store |

The Store has no Stripe credential, no Stripe SDK and no Stripe webhook endpoint. Nothing in the Store frontend holds a
privileged credential.

## Authentication (both directions)

The HCG service signature already used between the Store and HCG Payments (`server/src/hcg-payments.ts`):

```
x-hcg-client:    <client id>
x-hcg-timestamp: <unix seconds>            accepted within ±300 s of the receiver's clock
x-hcg-nonce:     <16–64 base64url chars>   single use per client within the window (replay protection)
x-hcg-signature: hex(HMAC-SHA256(secret, ts "\n" nonce "\n" METHOD "\n" path "\n" sha256hex(body) "\n"))
x-hcg-contract:  hcg.store-payments/1      (Store → Payments)
```

Two different secrets: Store → Payments uses the existing Store client secret (`HCG_STORE_PAYMENTS_CLIENT_SECRET`);
Payments → Store uses `HCG_STORE_PAYMENTS_EVENTS_SECRET` (≥ 32 bytes, base64), with client id `hcg-payments`. Rotating
one never affects the other. Secrets live only in server environment configuration, never in `VITE_` variables.

## Store → Payments

### `POST /v1/store-orders/payment-requests`

`Idempotency-Key: store-order:<store_order_id>` (required). Repeating the same key with the same body returns the same
payment request; with a different body, `409 idempotency_conflict`. Never creates a second charge for one order.

```json
{
  "contract": "hcg.store-payments/1",
  "store_order_id": "ord_…",
  "order_reference": "HCG-ABCD-EFGH",
  "correlation_id": "cor_…",
  "product": { "store_product_id": "hcg-lifeos", "store_edition_id": null, "offer_id": "lifeos-founding-player",
               "payments_product_id": "prod_… | null", "payments_price_id": "price_… | null" },
  "customer": { "type": "guest", "ref": "gst_…", "email": "buyer@example.test" },
  "currency": "NOK",
  "amount": 69900,
  "tax": { "amount": 13980, "rate_basis_points": 2500, "inclusive": true, "jurisdiction": "NO" },
  "expires_at": "2026-12-31T23:30:00.000Z",
  "return_destinations": { "success": "store.purchase-complete", "cancel": "store.checkout-cancelled" },
  "terms": { "version": "draft-2026-12-13", "delivery_consent": true }
}
```

- Amounts are **integer minor units**. `amount` includes tax.
- `customer` is `{ "type": "guest", "ref", "email" }` or `{ "type": "connected", "sub" }`.
- **Email minimisation:** HCG Payments passes the email to Stripe as `customer_email` only (the receipt), stores only a
  salted hash for matching, never logs it, and never creates or links an HCG account from it.
- **Price authority is HCG Payments'.** It holds price versions with `valid_from`/`valid_until` (Founding Player until
  2026-12-31T23:00:00Z), chooses the version by its own clock when the payment request is created, locks it on the
  request, and refuses any other amount (`422 price_mismatch`; the Store then cancels the order, nothing is charged).
  The Store's `410 offer_ended` is a Store-side courtesy check, and the Store refuses any client-supplied price.
- **Tax:** the `tax` block is the Store's assertion. HCG Payments stores it as `store_asserted` (shown on receipts only
  if the founder approves) and keeps VAT treatment UNDETERMINED until the accountant reviews it.
- `return_destinations` are **identifiers**, never URLs. HCG Payments maps them to return URLs it has registered for the
  Store's origin: `store.purchase-complete` → `https://<store>/purchase/complete?order={store_order_id}`,
  `store.checkout-cancelled` → `https://<store>/purchase/complete?order={store_order_id}&cancelled=1`.
- `expires_at` is the order's reservation: **30 minutes** from order creation, fixed when the order is created (agreed
  with HCG Payments, docs/handoffs/LIFEOS-FOUNDING-CONTRACT-AGREEMENT.md "Final agreed rule"). HCG Payments creates the
  Stripe Checkout session at once with Stripe's minimum lifetime and actively expires it at `expires_at`. Money that
  arrives later is still confirmed; for a standard offer the Store fulfils it as a late payment (flagged).
  *(Superseded: 35 minutes with Stripe expiry `max(expires_at, now + 31 min)`.)*
- `late_payment_policy` *(PROPOSED, additive)*: `"refund"`, sent only for an offer whose licence carries entitlement keys
  (the Founding Player offer). It asks HCG Payments to refund, automatically, in full and once, a payment whose
  `succeeded_at` is after `expires_at` (founder decision B6, relayed by LifeOS on 14 Dec 2026), with an idempotency key
  of its own such as `founding-late:<payment_request_id>`. HCG Payments decides how it runs this policy (behind its own
  setting, off by default, test-only until approved). The Store never fulfils such a payment and never sends a refund
  request of its own: it holds the order and tracks the refund from `refund.succeeded` / `refund.failed`. Absent: as
  today.
- Unknown `x-hcg-contract` → `400 unsupported_contract`. Within `/1` fields are only ever added, never changed or removed.

### `GET /v1/store-orders/payment-requests/:id`

Both endpoints answer with the payment request view:

```json
{ "contract": "hcg.store-payments/1", "id": "pr_…", "store_order_id": "ord_…",
  "status": "requires_payment | processing | succeeded | failed | expired | cancelled",
  "amount": 69900, "currency": "NOK", "tax_amount": 13980,
  "checkout_url": "https://checkout.stripe.com/… | null", "expires_at": "…", "mode": "test | live",
  "refunded_amount": 0, "dispute_status": "none | open | won | lost",
  "succeeded_at": "… | null", "succeeded_at_source": "charge | async_event | null" }
```

`succeeded_at` / `succeeded_at_source` (additive, agreed B3): when the provider confirmed the money, set once —
`charge` is the succeeded Charge's `created` time, `async_event` the `checkout.session.async_payment_succeeded` event's
time. The Store uses it for the reservation decision and the licence's purchase time `pat` only if it is no more than
5 seconds before the order was created (Stripe's whole-second truncation plus clock skew) and no more than 2 minutes
after the Store received the confirmation. Otherwise, for a standard offer, it uses
its own receipt time and records why (`orders.paid_at_source`); a **founding** order is instead held for reconciliation
(`orders.payment_timing_hold = held`: no licence, no refund flag, listed for staff) until a read-back gives an in-bounds
time (any later `payment.confirmed`, or the operator's `reconcileTiming`), because the founder ruled that the Store must
not guess. HCG Payments holds such payments itself (`processing`, `payment_time_unknown` in HCG ERP), so this is the
Store's independent guard. HCG Payments' implementation (caad91c) also adds `reservation` to the view and refuses a
`late_payment_policy` that does not match its catalogue (`422 late_payment_policy_mismatch`) or an `expires_at` more
than 30 min (+60 s) after it receives the request (`422 reservation_too_long`). Refund events may carry `refund_id` (HCG Payments' refund reference, additive).

`refunds` *(PROPOSED by HCG Payments, additive)*: `[{ id, key, status: requested | succeeded | failed, amount, currency,
reason, requested_at, succeeded_at, failed_at, failure_code }]`. The Store takes a refund's state only from this signed
read-back: a `refund.failed` event marks a late-payment refund failed only if the view shows the failed refund keyed
`founding-late:<payment_request_id>` (and no succeeded one). Without `refunds`, the refund stays "requested" and listed
for staff.

The Store sends the browser only to `checkout_url` values on `https://checkout.stripe.com` (and, in test mode with the
simulated gateway, to its own `/api/v1/test-payments/…` page). In test mode only, it also accepts HCG Payments'
local simulated Stripe Checkout when that page's exact origin is listed in `HCG_STORE_TEST_CHECKOUT_ORIGINS`
(e.g. `http://127.0.0.1:8793`; no paths or wildcards, and the setting is refused outside test mode). Anything else cancels the order.

## Payments → Store

### `POST /api/s2s/v1/payments/events` (on the Store)

```json
{ "contract": "hcg.store-payments/1", "event_id": "evt_…", "type": "payment.confirmed",
  "occurred_at": "…", "mode": "test", "store_order_id": "ord_…", "payment_request_id": "pr_…",
  "correlation_id": "cor_…", "refunded_amount": 0 }
```

Events may also carry `amount`, `currency` and `payment_request_status` for audit and diagnostics; the read-back stays
the confirmation. Unknown fields are ignored; another `contract` value is refused (`400 unsupported_contract`).

Types: `payment.processing`, `payment.confirmed`, `payment.failed`, `payment_request.expired`,
`payment_request.cancelled`, `refund.succeeded` (cumulative `refunded_amount`), `refund.failed`, `dispute.opened`,
`dispute.won`, `dispute.lost`.

Store behaviour:

1. Verify the signature, the ±300 s window and the single-use nonce (`401` otherwise). A test-mode Store refuses
   `mode: "live"` (`422`).
2. `event_id` already processed → `200 {"outcome":"duplicate"}`. Deliver at least once; the Store applies at most once.
3. Unknown order, or a `payment_request_id` that is not the order's → `404`.
4. **Re-read the payment request** (`GET …/payment-requests/:id`) and check `store_order_id`, `amount`, `currency` and
   `mode`. The event only says that something changed; the authenticated read is the confirmation. Mismatch → `409`.
5. `payment.confirmed` while the read does not say `succeeded` → `409 not_confirmed` (retry later; not recorded).
6. Apply the state change (below). Fulfilment runs after the payment is recorded; a fulfilment failure never undoes the
   payment and never causes a second charge.

Any non-2xx answer except `duplicate` should be retried by HCG Payments with backoff.

## Who does what for each customer type

- **Connected customers** (`{type:"connected"}`) keep the existing v1 path: HCG Payments sends the central licensing
  grant and the Store reads ownership from central licensing. The Store's guest fulfilment is not used for them.
- **Guests** are fulfilled by the Store (entitlement and signed offline licence). When a guest claims a purchase into
  an HCG Library account, the Store sends a central grant at that moment (`CentralGrantOutbox`), so from then on
  ownership and revocation run through central licensing like any connected purchase.
- **Revoking a claimed guest purchase:** on `refund.succeeded` (full) or `dispute.lost` for a guest order that has been
  claimed, the Store revokes its entitlement and licence **and** sends the matching central revoke through
  `CentralGrantOutbox` (key `store:store-guest:<env>:<order>:<edition>`). For connected orders HCG Payments already
  revokes centrally. Agreed with the HCG Payments session on 13 December 2026.
- **Refunds** are started only in HCG Payments, as requests the owner approves in the ERP. The Store never starts a
  refund; it only receives `refund.*` events.

## Order states (Store)

`created → awaiting_payment → payment_processing → payment_confirmed → fulfillment_pending → fulfilled`, plus
`payment_failed`, `expired`, `cancelled`, `refunded`, `disputed`. Transition table: `TRANSITIONS` in
`server/src/guest-commerce.ts`. Notes:

- `expired`/`cancelled` → `payment_confirmed` is allowed: money really taken is never lost. The order is fulfilled at
  its locked price and flagged `late_payment` for review.
- Full refund → `refunded`, entitlement revoked, licence added to the signed revocation list. A partial refund keeps the
  purchase (recorded as `refund_status: partial`; policy pending review).
- `dispute.opened` → `disputed`, downloads suspended; `dispute.won` → back to `fulfilled`; `dispute.lost` → entitlement
  revoked, licence listed as revoked.
- Every transition is recorded in the append-only `order_events` table.

## Prices across an offer boundary

For an offer with `windowAuthority: "hcg-payments"` (the LifeOS Founding and standard offers), the window is HCG
Payments' (Amendment O1 below). The Store applies it with its own clock at order creation. For other offers the window
is the Store's own `availableFrom` / `availableUntil`. An order created before the boundary keeps its price for its
30-minute reservation, even if payment completes after the boundary. New orders from the boundary get `410
offer_ended`. HCG Payments locks the price version on the payment request when it is created, by its own clock, and
accepts payment for it after the boundary.

## What HCG Payments needs to implement

1. The two store-orders endpoints above, with idempotency, versioned prices locked per request, destination-ID mapping,
   Stripe expiry `max(expires_at, now + 31 min)`, and `400 unsupported_contract`.
   A LifeOS product and its prices in HCG Payments' catalogue (the founder supplies the real IDs, prices and window).
2. Guest customers: a Stripe Checkout session without an HCG `sub`, with the email as receipt address only, no central
   licensing grant for guest orders (the Store fulfils them).
3. The Payments → Store event delivery with its own signing secret, retries and at-least-once delivery.
4. Refund, partial refund and dispute events for store-orders, with cumulative refunded amounts.
5. A registered return URL for each Store origin (production, staging) mapped to the destination identifiers.

Until then the Store runs the same contract against a **simulated** HCG Payments (`SimulatedPayments`), in test mode
only, with signed events delivered through the real verification path.

## Amendment A1: delivery after the withdrawal period (STORE-LEGAL-001; founder-approved for implementation)

**Status:**
- Proposed by HCG Store on 2026-12-13.
- **Approved by the founder on 2026-12-15 for implementation and qualification**, subject to final Norwegian and EEA
  consumer-law review.
- Not yet accepted by HCG Payments, which today returns 422 `delivery_mode_not_agreed`.
- The Store sends it only to the simulated gateway. Toward HCG Payments it stays off until
  `HCG_STORE_PAYMENTS_DEFERRED_DELIVERY=agreed`, which is set in a joint test once HCG Payments accepts it.

**Extension for pre-orders (requested 2026-12-15):** `terms {delivery_consent: true, delivery_mode: "at-release"}` as
well as `false`.
- `true`: the customer asked, optionally and with both unticked boxes, for delivery at release even inside their
  14-day withdrawal period, which counts from the contract date. They acknowledged losing the right once delivery
  begins.
- `false`: the Store holds delivery until the period ends: 24:00 Oslo time on its last day, which is the contract
  date plus 14 days, moved to the next working day if it is a weekend day or Norwegian public holiday (provisional,
  for counsel). With HCG Payments it also waits for `may_deliver`; the event `fulfilment.due` says it may now deliver.
- HCG Payments echoes the value in `delivery.consent_to_immediate_delivery`. Its release and long-stop rule is
  unchanged.

Why: a consumer who does **not** expressly consent to immediate delivery keeps the 14-day right of withdrawal
(angrerettloven; `legal/research/REQUIREMENTS-REGISTER.md` §3(d)). The founder's mission asks for an alternative for
these customers. The Store's alternative is to take payment now and deliver the licence when the withdrawal period
ends. A withdrawal inside the period is refunded in full through HCG ERP / HCG Payments as usual.

The change is additive within `/1`, but it widens one value:

- `terms.delivery_consent` becomes `boolean`. Today it is always `true`; `false` only for deferred orders.
- New optional `terms.delivery_mode`: `"immediate" | "after-withdrawal-period"`. It is present only when `false` is sent.
- HCG Payments needs no new behaviour. Refunds still come from the ERP, and the Store still revokes on `refund.succeeded`.
  If a refund arrives before delivery, the Store records it and sends nothing. HCG Payments should **store** both values with the
  payment request as evidence.

If HCG Payments' validator fixes `delivery_consent` to `true`, then agreeing to A1 means accepting `false`. That is
why the Store does not send it until both sides agree. The architecture is otherwise unchanged: price authority,
events, the ownership model and revocation stay as agreed at f35cc58.

Also proposed, information only (no contract change): every order now records the exact legal document versions and
SHA-256 hashes, plus the consent statements given. `terms.version` carries the Store's document-set identifier
(`legalset-…`), not a free-text version, so HCG Payments' stored `terms.version` points at that evidence.

## Amendment P1: paid pre-orders (LIFEOS-PREORDER-001; aligned in test mode, NOT activated)

HCG Payments' final shape, as of `claude/wonderful-wright-gh10pc` @ 56fccbd (test mode, not merged). The Store follows
it on `claude/store-legal-readiness`. Full model, guards and activation: docs/PREORDERS.md.

- **Create:** `terms: { delivery_consent: false, delivery_mode: "at-release" }`. There is no `preorder` block in the
  request. Payments' own catalogue decides whether the product is a pre-order (`product.preorder { released_at,
  long_stop_at }`).
  - 422 `delivery_model_mismatch` (with `expected`): the request does not match Payments' catalogue.
  - 422 `delivery_mode_not_agreed`: `after-withdrawal-period` is used.
  - 422 `preorder_closed`: long-stop ≤ `expires_at`.
- **Read-back** adds `may_deliver` and `delivery { mode, consent_to_immediate_delivery, state: awaiting_release |
  released | cancelled | long_stop_refunded | immediate, long_stop_at, released_at }`.
- **Events:** `payment.confirmed` on a pre-order means paid, not deliverable. The new signed event `fulfilment.released`
  is what allows delivery. The Store delivers only when the read-back has `may_deliver === true`, `delivery.released_at`
  ≤ the order's long-stop (whatever the current time) and the Store holds an approved release.
- **Long-stop refund:** Payments makes it by rule (`reason: preorder_long_stop`, key `preorder-long-stop:<payment
  request id>`). The Store never initiates it.
- **Customer cancellation:** `POST /v1/store-orders/payment-requests/:id/cancellation`, with `Idempotency-Key:
  preorder-cancel:<store_order_id>`. The body is the customer's rf-s1/1 notice (D-9, `AMENDMENT-RF1-REFUND-REQUESTS.md`
  §12); it is empty only for orders cancelled before the notice was recorded. 400 `invalid_notice`, 422
  `notice_time_invalid`.
  - 202, then 200 on repeat.
  - 409 `preorder_released` | `already_refunded` | `dispute_open` | `not_paid` | `payment_being_verified` |
    `refund_in_progress`.
  - 422 `not_a_preorder`.
  - 403 `preorder_cancellation_not_enabled`. This is the default; enabling it is a founder decision.
- **Duplicates:** a reused order resends the same `store_order_id` with a byte-identical body. After `expires_at` the
  Store creates a new order and never extends the old one. The guest one-paid-order rule belongs to the Store.
- **Consistency requirement:** the long-stop date in the Store offer (`preorder.longStop`) and in Payments' catalogue
  must be the same instant.
- **Store switch:** `HCG_STORE_PAYMENTS_PREORDERS=agreed`, set only after joint qualification and founder approval.

## Amendment W1: `hcg.withdrawal-period/1` (founder direction, 16 Dec 2026; implemented in test mode)

HCG Payments is authoritative for the withdrawal period: the provider payment time, the contract version, the
statutory deadline, the operational margin, the delivery eligibility time and explicit delivery authorisation. The
Store consumes and keeps the record. Its own calculation is used only to detect discrepancies; it never authorises
delivery and is never shown to customers as a competing deadline.

**Read-back** (`GET /v1/store-orders/payment-requests/:id`), for clients with deferred delivery:

```jsonc
"delivery": {
  "withdrawal": {
    "calculation": "hcg.withdrawal-period/1",
    "delivery_held": true,                         // false for an order with consent to immediate delivery
    "contract_at_source": "provider_payment_time",
    "rule": "next-working-day",                    // or "calendar-days"
    "contract_at": "2027-10-16T22:30:00.000Z",     // null until the provider's payment time is known
    "contract_date": "2027-10-17", "last_day": "2027-11-01", "extended_from": "2027-10-31",
    "ends_at": "2027-11-01T23:00:00.000Z",         // exclusive: 00:00 Oslo after last_day
    "margin_minutes": 60,
    "deliver_after": "2027-11-02T00:00:00.000Z",   // ends_at + margin
    "passed": false
  },
  "release": { "state": "released", "released_at": "…" },
  "eligibility": { "may_deliver": false, "blocked_by": ["withdrawal_period"], "deliverable_from": "…" }
}
```

**The Store delivers a held order only when both hold:** a read-back authorises it (`may_deliver === true`), and the
Store's clock has reached the recorded `deliver_after`. If authorisation is missing, invalid, inconsistent or
unavailable, the Store holds delivery and records why (`orders.delivery_hold_reason`, plus an order event
`delivery_held` / `delivery_hold_cleared`):

| Reason | When |
|---|---|
| `withdrawal_record_missing` | A held order's read-back has no `delivery.withdrawal` |
| `withdrawal_contract_unsupported` | `calculation` is not `hcg.withdrawal-period/1` |
| `withdrawal_dates_pending` | `contract_at` / `ends_at` / `deliver_after` still null |
| `withdrawal_record_invalid` | Malformed fields, unknown rule or source, margin outside 0–10080 |
| `withdrawal_hold_mismatch` | `delivery_held` disagrees with the customer's recorded consent |
| `withdrawal_record_inconsistent` | `deliver_after ≠ ends_at + margin`; `ends_at` earlier than contract + 14 days − 1 h; for a held order, `deliver_after` earlier than contract + 14 × 24 h; `contract_at` more than 2 s from the payment's `succeeded_at`, or outside the order's lifetime |
| `withdrawal_calculation_discrepancy` | The Store's defensive calculation of the same rule from the same `contract_at` gives another date |
| `withdrawal_record_changed` | A later read-back differs from the recorded one. The Store never rewrites it (DB trigger); a person reviews |
| `payments_unavailable` | No read-back could be had |
| `payments_inconsistent` | `delivery.eligibility.may_deliver` differs from the top-level `may_deliver` |
| `payments_not_authorized` | `may_deliver` is not true (with `blocked_by`) |

**Recorded once, never recomputed** (migration 26): `orders.withdrawal_record` (the normalised wire record),
`withdrawal_ends_at`, `withdrawal_last_day`, `withdrawal_deliver_after` and `withdrawal_recorded_at`. A trigger refuses
any later change. For an order that already had a Store `deliver_after` (historical orders), the Store keeps that
value as an extra floor and never moves it earlier. Customer pages and receipts show the last day from HCG Payments'
record (`withdrawal_last_day`). Until it is known they say that the date follows from the payment confirmation.

**Withdrawal requests** are judged against HCG Payments' `ends_at`. When it is not recorded yet, the Store uses its
own estimate, which is generous to the customer (it never refuses a request inside the statutory period). The order
event records which basis was used.

The statutory calculation and the operational margin remain subject to legal review.

## Amendment O1: offer windows from HCG Payments (founder direction, 16 Dec 2026; implemented in test mode)

`GET /v1/store-orders/offers` (signed like every Store → Payments call). For each offer: `store_product_id`,
`offer_id`, `price_id`, `amount`, `currency`, `valid_from`, `valid_until`, `sellable_now`, `campaign { starts:
"commercial_opening", duration_calendar_days, opened_at, ends_at } | null`, `after_campaign` (the campaign price id it
follows) and `commercial_status`. Before the opening, the campaign price has `valid_until: null`, and the standard price
has `valid_from: null` and `sellable_now: false`.

The Store's validation and fail-closed results are in docs/LIFEOS-FOUNDING-CAMPAIGN.md. In short, an authority
offer is sold only while HCG Payments' window is open, its amount and currency equal the Store's, the campaign
is consistent, never shortened, and followed without gap or overlap. Otherwise: `503 offer_unavailable`, nothing
charged.

## Amendment VO-1: the never-paid verification offer (agreed with HCG Payments, 18 Dec 2026; NOT activated)

This mirrors HCG Payments' STORE-INTEGRATION-002 Q1 as revised in their P-11 commit. It is additive. The ownership is
unchanged:
- the Store creates the store order;
- HCG Payments creates the financial order and the only Checkout Session through the existing
  `POST /v1/store-orders/payment-requests`, and alone expires it;
- there is no new endpoint, and the Store never calls Stripe.

| Item | Value |
| --- | --- |
| Product and offer | `store_product_id` = `offer_id` = `hcg-payments-verification`. `payments_product_id`, `payments_price_id` and `store_edition_id` are null. HCG Payments holds it as `commercial_status: "verification_only"` |
| Request | Guest only. `customer.email` is HCG's support address. NOK 500 (5.00), tax 0. `expires_at` = now + 10 min. `terms: { version, delivery_consent: false, delivery_mode: "at-release" }`. No `late_payment_policy` |
| Locks (both required) | **Store:** `HCG_STORE_VERIFICATION_OFFER=authorized` with the founder's authorization reference, reached only through a one-time operator link. **HCG Payments:** `HCG_PAYMENTS_VERIFICATION=enabled` and a single-use window opened with the same authorization. Otherwise `409 verification_not_open` before anything is created |
| Answer | `201` with `status: "expired"`, `checkout_url: null` and `may_deliver: false`, with `verification_offer` among `blocked_by`. HCG Payments creates the session and expires it before answering, and never returns its URL. If the provider is unreachable, `status: "requires_payment"` with `checkout_url: null` until active expiry succeeds |
| Events | `payment_request.expired` follows. The Store applies it idempotently with the 201 (outcome `ignored` when the order is already expired) |
| Idempotency | A retry with the same `Idempotency-Key: store-order:<id>` returns the final state and never a second session |
| A payment confirmed anyway | HCG Payments refunds it in full by rule (`verification_offer_never_sold`) and escalates it as critical. The Store records `payment_refused`, never fulfils, licenses or grants, sends no confirmation, and asks for no second refund |

Store records: `verification_audit`, append-only and ids only, plus `verification.mjs reconcile` (V8). See
docs/COMMERCIAL-READINESS-003.md §St-4.
