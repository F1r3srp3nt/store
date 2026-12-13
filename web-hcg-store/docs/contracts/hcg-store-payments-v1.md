# Contract `hcg.store-payments/1`: HCG Store ⇄ HCG Payments

Status: **proposed by HCG Store, implemented on the Store side, not yet implemented by HCG Payments.** Test mode only.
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
- `customer` is `{ "type": "guest", "ref", "email" }` or `{ "type": "connected", "sub" }`. The email is for the
  provider receipt only; HCG Payments must not create or link an HCG account from it.
- **HCG Payments must re-check `amount` and `currency` against its own catalogue price** for the product/price and
  refuse a mismatch (`422 price_mismatch`). The Store already refuses any client-supplied price.
- `return_destinations` are **identifiers**, never URLs. HCG Payments maps them to return URLs it has registered for the
  Store's origin: `store.purchase-complete` → `https://<store>/purchase/complete?order={store_order_id}`,
  `store.checkout-cancelled` → `https://<store>/purchase/complete?order={store_order_id}&cancelled=1`.
- `expires_at` is the Store's payment window (30 min). The Stripe Checkout session must not outlive it.

### `GET /v1/store-orders/payment-requests/:id`

Both endpoints answer with the payment request view:

```json
{ "contract": "hcg.store-payments/1", "id": "pr_…", "store_order_id": "ord_…",
  "status": "requires_payment | processing | succeeded | failed | expired | cancelled",
  "amount": 69900, "currency": "NOK", "tax_amount": 13980,
  "checkout_url": "https://checkout.stripe.com/… | null", "expires_at": "…", "mode": "test | live",
  "refunded_amount": 0, "dispute_status": "none | open | won | lost" }
```

The Store sends the browser only to `checkout_url` values on `https://checkout.stripe.com` (and, in test mode with the
simulated gateway, to its own `/api/v1/test-payments/…` page). Anything else cancels the order.

## Payments → Store

### `POST /api/s2s/v1/payments/events` (on the Store)

```json
{ "contract": "hcg.store-payments/1", "event_id": "evt_…", "type": "payment.confirmed",
  "occurred_at": "…", "mode": "test", "store_order_id": "ord_…", "payment_request_id": "pr_…",
  "correlation_id": "cor_…", "refunded_amount": 0 }
```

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

The Store decides the offer window with its own clock at order creation (e.g. the Founding Player offer ends at
1 January 2027 00:00 Europe/Oslo = 2026-12-31T23:00:00Z). An order created before the boundary keeps its price for its
30-minute payment window, even if payment completes after the boundary. New orders from the boundary get `410
offer_ended`. HCG Payments must accept a payment request created before the boundary at the price it was created with.

## What HCG Payments needs to implement

1. The two store-orders endpoints above, with idempotency, its own price re-check, and destination-ID mapping.
2. Guest customers: a Stripe Checkout session without an HCG `sub`, with the email as receipt address only, no central
   licensing grant for guest orders (the Store fulfils them).
3. The Payments → Store event delivery with its own signing secret, retries and at-least-once delivery.
4. Refund, partial refund and dispute events for store-orders, with cumulative refunded amounts.
5. A registered return URL for each Store origin (production, staging) mapped to the destination identifiers.

Until then the Store runs the same contract against a **simulated** HCG Payments (`SimulatedPayments`), in test mode
only, with signed events delivered through the real verification path.
