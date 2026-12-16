# Pre-orders (LIFEOS-PREORDER-001)

Status: **built and qualified in test mode only.** Paid pre-orders are closed in every shipped configuration: both
LifeOS offers in `server/data/offers.json` are `announced`, with `preorder.approved: false` and no delivery dates.
Nothing here is live. A founder decision is needed to open them, and the activation procedure is at the end.

**Founder decisions of 15 December 2026** (implemented here in test mode):
- **D-1/D-2, proposed:** expected delivery 1 March 2027 and long-stop 31 March 2027. Not confirmed, so not published:
  the shipped offers carry no dates. The TEST fixtures use them, with the long-stop at the end of 31 March, Oslo
  time (`2027-04-01T00:00:00+02:00`). LifeOS is asked to confirm that they are realistic
  (docs/handoffs/LIFEOS-PREORDER-PAGE-REQUEST.md §5).
- **Customer self-service cancellation: approved.** It covers guests and HCG Connect account holders, needs proof of
  ownership, and never needs an account. It is enabled at HCG Payments in test only.
- **A1: approved for implementation and qualification**, subject to Norwegian/EEA consumer-law review (below).

## Model

A paid pre-order is **payment now, licence at release**:
- It uses the existing guest checkout and HCG Payments. There is no separate payment system.
- The order is made with `delivery_mode: "at-release"`. The 14-day right of withdrawal runs from the **contract
  date**, when HCG Payments has confirmed the payment and the Store confirms the order (digital-purchase-terms 7.1). It
  never runs from a release timestamp.
- **The withdrawal period** (`server/src/withdrawal-period.ts`) is counted on the Europe/Oslo calendar. The contract
  day is not counted, and the last day is the contract date plus 14 days. A last day that falls on a Saturday, a Sunday
  or a Norwegian public holiday moves to the next working day. The period ends at 24:00 Oslo time on the last day,
  across DST changes. HCG Payments applies the same rule. Both treat it as provisional until counsel confirms it.
- **A1 for pre-orders.** Delivery inside the withdrawal period happens only on the customer's optional request.
  - **The request:** two unticked boxes, given both or neither: consent `preorder-early-delivery` plus
    `withdrawal-acknowledgement`. Paying for a pre-order is never that request.
  - **Recorded:** as versioned consents with text hashes, and in the receipt (`terms.delivery_consent: true`).
  - **Without it:** `deliver_after` is set to the end of the withdrawal period (24:00 Oslo on its last day). A release
    that comes earlier is held until then (`terms.delivery_consent: false`). With HCG Payments the Store also waits
    for the read-back's `may_deliver`, so the later of the two dates applies.
  - **The right of withdrawal** lapses only when a customer who made the request has had the licence delivered.
- The licence key (including the Founding Player recognition keys) is signed and delivered only when the product has an
  approved current release **and** HCG Payments says the order may be delivered.
- Founding Player status is decided at payment time. Payment must be confirmed within the 30-minute reservation, and
  before 2027-01-01 00:00 Europe/Oslo. Those rules are unchanged (docs/LIFEOS-COMMERCE.md).
- **Cancellation before delivery** always gives a full refund.
  - **Who can cancel:** only the owner. That means the purchase browser, an emailed one-time recovery code (no account
    needed) or the linked HCG Connect account in a fresh session. An order ID alone gets 404, whoever sends it.
  - **What happens:** the Store records the request and emails a confirmation. It then calls HCG Payments' cancellation
    once (`preorder-cancel:<store order id>`), shows the refund status on the order page, and emails again when the
    refund succeeds. A repeat is a no-op.
  - **A withdrawal notice** on an undelivered pre-order is handled as this cancellation.
  - **If HCG Payments refuses** (for example 403 while cancellation is disabled), the request stays "requested" and
    support completes it. The licence is never delivered meanwhile.
- **Long-stop:** if HCG Payments has not released the order by the offer's `longStop`, it refunds the order in full by
  rule. The Store records the refund and never delivers after that.
  - If HCG Payments released the order on or before the long-stop, the Store delivers it, even if its own delivery
    runs later (poll lag or an outage). The test is read-back `delivery.released_at` ≤ the order's long-stop, whatever
    the current time; HCG Payments never refunds such an order.
  - Before recording a long-stop, the Store reads the order back from HCG Payments, so a released order is never left
    neither delivered nor refunded.
  - The release time is stored once on the order (`preorder_released_at`). It comes from HCG Payments, or from the
    Store's own observation on the simulated gateway. A delivery held for the withdrawal period may therefore end
    after the long-stop: the release was in time, so it is delivered, not refunded (early-access terms 7.1).
- An approved policy (`preorder.approved: true`, `expectedDelivery`, `longStop`, `platforms`, `includedAtDelivery`)
  is required before an offer can be approved for sale ahead of a release (`server/src/registry.ts`). Every field is
  shown to the buyer before payment. `includedAtDelivery` is filled in from LifeOS's qualified feature list, never
  inferred.
- The expected delivery date and long-stop are copied onto each order and cannot change afterwards. A database trigger
  enforces this (`orders_preorder_commitment_fixed`).

## Product page states (decided by the server)

`GET /api/store/offers?product=hcg-lifeos` returns `commerce.state`:

| State | When | Main button |
| --- | --- | --- |
| `coming-soon` | No offer on sale, or the static host (no server) | Disabled "Pre-order LifeOS — 699 NOK · coming soon", plus the reason |
| `preorder-open` | Pre-order offer on sale, policy approved, checkout ready, Payments accepts pre-orders and is healthy | "Pre-order LifeOS — 699 NOK", with delivery, long-stop, cancellation and platforms shown beside it |
| `preorder-unavailable` | On sale but Payments is unreachable or degraded, checkout is not ready, or Payments has not agreed pre-orders | Disabled "Pre-orders temporarily unavailable"; free interest registration if enabled |
| `founding-expired` | The Founding offer has ended | "Founding Player offer expired", and the next offer if one is on sale |
| `available` | A released product with an offer on sale | "Buy LifeOS — price" |

- The price on the button comes from the server offer, never from the catalogue.
- The catalogue test forbids prices in showcase JSON.
- The client never decides availability: the button links to `/buy/…`, and the server re-checks everything there.
- **Interest registration** is free and double opt-in: a confirmation email, a confirm link and a remove link. It is
  never a purchase or a reservation, and it never promises a price or the Founding offer.

## Checkout journey

1. **Select the offer.** Use the product page button or `/buy/hcg-lifeos?offer=…`.
2. **Review.** The pre-order summary shows: not available yet, expected delivery, long-stop, platforms, what is
   included at delivery, cancellation, price and "no MVA".
3. **Accept.**
   - Accept the purchase terms, EULA and privacy notice, and tick the pre-order acknowledgement (consent
     `preorder-acknowledgement`).
   - Optionally, ask for delivery at release inside the withdrawal period: both boxes, which are unticked.
   - The summary states the right of withdrawal: 14 days from the order, not from the release.
4. **Pay as a guest.** No HCG Connect account is required. Claiming the purchase to HCG Connect afterwards is optional.
5. **HCG Payments takes the payment.** The Store records the payment only after a verified signed event **and**
   reading the order back from Payments.
6. **Confirmation page and receipt.** The page says "Pre-order confirmed". It gives the order reference, the
   reservation result, the expected delivery and the cancellation option.
7. **Founding recognition.** The Founding keys (`lifeos.founding-player`, `lifeos.founding-generation.2026`,
   `pip.founding-player.2026`) are reserved on the order. They are issued in the licence at delivery.
8. **Software availability.** The order page states plainly that the software is not available yet, and when it is
   expected.
9. **Delivery.** At release the licence is delivered and a "licence delivered" email is sent. If the customer kept
   their withdrawal period and the release came inside it, delivery happens when the period ends (from 00:00 Oslo on
   the day after its last day), and the order page says so.
10. **Optional HCG Connect claim.** The buyer can claim the purchase to their HCG Connect account at any time.

## Guards (all server-side; qualified by unit tests and e2e)

- **Payments unavailable.** If HCG Payments is unavailable when the order is created, the Store answers 503 and nothing
  is charged. The page switches to `preorder-unavailable`. No order is ever shown as successful without a verified
  confirmation.
- **Declined or cancelled payment.** The order stays unpaid and the page shows the failure. Retrying reuses the same
  order and the same `store_order_id`, with a byte-identical body. After `expires_at` the Store creates a new order and
  never extends the old one.
- **Duplicates.**
  - An unpaid checkout is reused only for the same delivery choice. A changed consent gives 409
    `open_checkout_other_choice`: an earlier choice is never carried over, and a second payment is never started.
  - A second order while a payment is being processed is refused with 409 `payment_in_progress` ("you will not
    be charged twice").
  - If this browser already bought with the same email, the buyer gets 409 `already_purchased` and must explicitly
    confirm to buy another licence.
  - Payments deduplicates by `store_order_id`.
- **Delayed confirmation.** The completion page polls. Founding status depends on when the payment was confirmed. A
  confirmation after the reservation means no licence, and a full automatic refund (the existing F-15 rule).
- **Refunds and disputes.** These revoke the licence and the recognition keys, using the existing refund and
  revocation architecture.

## HCG Payments contract (aligned with Payments @ 56fccbd, test mode, not merged)

| Concern | HCG Payments | Store |
| --- | --- | --- |
| Pre-order flag | `terms {delivery_consent: false, delivery_mode: "at-release"}`. With A1, also `delivery_consent: true` (customer asked for delivery at release inside the withdrawal period): **requested from HCG Payments, not yet accepted**, so the Store offers it only when `HCG_STORE_PAYMENTS_DEFERRED_DELIVERY=agreed`. No extra block. Payments' own catalogue holds `product.preorder {released_at, long_stop_at}` | Sends only the terms. A mismatch gives 422 `delivery_model_mismatch`. Once long-stop ≤ `expires_at`, 422 `preorder_closed` |
| Read-back | `may_deliver`, `delivery {mode, consent_to_immediate_delivery, state, long_stop_at, released_at}` | Parsed (`PaymentRequestViewSchema`) |
| Paid ≠ deliverable | `payment.confirmed` on a pre-order means paid only | Records the payment; does not deliver |
| Release | Signed event `fulfilment.released` | Records the event and Payments' `released_at` (also while `may_deliver` is false, so a release held for the withdrawal period is never refunded at the long-stop). Delivers after commit only if the read-back has `may_deliver === true`, `released_at` ≤ the long-stop and the Store has an approved release. The 15-minute `preorderRelease()` poll covers a missed event |
| Held delivery due | Signed event `fulfilment.due` (A1) | For a deferred order: delivers when the read-back has `may_deliver === true` and the Store's `deliver_after` has passed. For a pre-order: handled like `fulfilment.released`. The poll covers a missed event. With HCG Payments the Store never delivers a held order on its own date alone |
| Long-stop | Payments refunds by rule (`reason: preorder_long_stop`, key `preorder-long-stop:<pr>`) | Never initiates it. Records it from `refund.succeeded` |
| Customer cancellation | `POST /v1/store-orders/payment-requests/:id/cancellation`, `Idempotency-Key: preorder-cancel:<store_order_id>`, empty body. 202 then 200. 409 `preorder_released` / `already_refunded` / `dispute_open` / `not_paid` / `payment_being_verified` / `refund_in_progress`. 422 `not_a_preorder`. 403 `preorder_cancellation_not_enabled` (default) | `gateway.cancelPreorder`. On refusal the request stays "requested" and goes to support (`node server-dist/founding-late-refunds.mjs` lists it) |

The simulated gateway implements the same rules (`SimulatedPayments.cancelPreorder` / `longStopRefund`).

**Joint qualification:**
- **Done:** HCG Payments ran its pre-order fixture against this branch at 66fc376. The suites passed 5/5 for
  pre-orders and 21/21 with the guest-purchase suites. Both defects it found (an HTTP 500 on `fulfilment.released`, and
  the release-versus-long-stop edge case) are fixed.
- **Findings S-1 to S-7 on 93082b3 (HCG Payments), fixed in the following commit:**
  - S-1: the withdrawal deadline is now the end (24:00 Oslo) of the last day, as the receipt says.
  - S-2: the hold uses the calendar rule above. The former 15 × 24 h could end up to an hour before the statutory end
    across the October DST change, and ignored weekends and holidays.
  - S-3: with HCG Payments, deferred orders wait for `may_deliver` (poll or `fulfilment.due`).
  - S-4: the release time is recorded from `delivery.released_at` even while `may_deliver` is false.
  - S-5: `fulfilment.due` is accepted.
  - S-6/S-7: the Store keeps its own confirmation instant as the contract time (digital-purchase-terms 7.1). It is the
    same as Stripe's or a few seconds later, so its date is never earlier than HCG Payments'. Which instant is
    legally relevant is for counsel. What is enforced is the later of the two holds.
- **Not qualified yet:**
  - Stripe-signed webhooks and a completed hosted Stripe Checkout payment. These need the founder's computer, or a
    public test endpoint.
  - A1 (`after-withdrawal-period`, and `at-release` with `delivery_consent: true`) at HCG Payments.
  - Cancellation enabled at HCG Payments.

## Qualification evidence (test mode, simulated payments)

- `server/test/preorders.test.ts`: 27 tests.
  - The model, guards, commerce states and the HCG Payments client shape.
  - Cancellation ownership: a stranger, another account, an email recovery code, and a claimed account in a fresh
    session. Exactly one refund; both emails sent.
  - A1: both-or-neither consent, the withdrawal hold from the contract date, a held delivery after the long-stop, and
    no consent carried over on reuse.
  - Release through a stubbed HCG Payments store-orders API.
- `src/app.test.tsx`: the LifeOS page and its 5 button states.
- `e2e/lifeos-preorder.spec.ts`: 7 tests on desktop at 1440 px and on a phone. They run against
  `server/test/lifeos-e2e-server.ts`, which has TEST offers, a controllable clock and a switch to take Payments down.
  - Static coming-soon state.
  - Pre-order open, with accessibility basics.
  - Guest journey on a phone, including a blocked duplicate and a cancel-and-refund.
  - Declined, cancelled and abandoned-then-resumed payments.
  - Payments down, interest double opt-in, then recovery.
  - Founding expiry at 2027-01-01 00:00 Oslo, with the price moving to 999.
  - Release: licence delivered, the delivery email, email recovery of an expired session, the licence showing the
    Founding PIP, and the page switching to "Buy".
- Screenshots: `docs/qualification/lifeos-preorder/`. To regenerate them, run
  `HCG_CAPTURE_SCREENSHOTS=1 npx playwright test e2e/lifeos-preorder.spec.ts`.

## Open decisions (founder)

1. **D-1/D-2: confirm the delivery commitment.** Proposed: expected delivery 1 March 2027, long-stop 31 March 2027.
   Waiting on LifeOS's feasibility answer, then your confirmation.
   - Set the dates for `lifeos-founding-player` and `lifeos-standalone`.
   - Set the platforms.
   - Set the features included at delivery, from LifeOS's qualified inventory.
   - The long-stop must be **identical** in the Store offer and in HCG Payments' catalogue. Otherwise every order is
     refused with `delivery_model_mismatch`.
2. ~~Self-service cancellation~~: approved on 15 December 2026. Production enablement at HCG Payments is part of
   activation.
3. **Interest registration.** Whether to open it now, while paid pre-orders stay closed.
4. **The Founding window.** It ends 2027-01-01 00:00 Oslo. It must not be extended quietly.
5. The open legal items in legal/READINESS.md: drafts, counsel review, the support contact, VAT/OSS and F-20 (the
   catalogue-wide PIP entitlement, now drafted as EULA B13.5).

## Production activation procedure (proposed; each step needs founder approval)

1. Merge the commerce branches (Store and HCG Payments) after review. Deploy the Store server per
   docs/PRODUCTION-DEPLOY.md, with payments still in test mode.
2. HCG Payments in test mode against the deployed Store:
   - Stripe-signed webhooks.
   - A completed hosted Checkout payment.
   - Both e2e suites, including `fulfilment.released`, cancellation and long-stop.
3. Founder confirms the D-1/D-2 values:
   - Update `server/data/offers.json`: `preorder.approved: true`, the dates, platforms and `includedAtDelivery`.
   - Make the same release and long-stop dates in Payments' catalogue.
   - Check that `npm run check` passes (it validates the offers).
4. Legal documents are approved and published (status `approved`), and the support contact is set. Live checkout
   refuses to open without them.
5. Founder approves live payments:
   - HCG Payments switches to live Stripe.
   - HCG Payments enables customer cancellation for the Store client.
   - The Store sets the guest gateway to `hcg-payments`, `HCG_STORE_PAYMENTS_PREORDERS=agreed` and, once A1 is
     qualified and legally reviewed, `HCG_STORE_PAYMENTS_DEFERRED_DELIVERY=agreed`.
6. Smoke test on production:
   - One real pre-order by the founder, then a cancellation and refund.
   - Check the order in HCG ERP and in Payments' records.
7. Only then approve the offers for sale (status `on-sale`). The product page switches to `preorder-open` by itself.
8. At release:
   - Approve the release in Ship to Store.
   - HCG Payments emits `fulfilment.released`, and the Store delivers the licences.
   - Monitor `node server-dist/founding-late-refunds.mjs` for refunds still open.

Rollback at any point: set the offers back to `announced`, or unset `HCG_STORE_PAYMENTS_PREORDERS`. The page then
shows `coming-soon` or `preorder-unavailable`. Paid orders are kept and remain cancellable.
