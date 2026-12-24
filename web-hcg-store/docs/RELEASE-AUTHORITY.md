# Commercial release authority and the release-verification window (Option A)

Date: 20 Dec 2026. Branch `claude/store-release-authority`. It is built on:
- `16c7297` (RA-S3 download records);
- `b184a1d` (verification licence);
- `a5fdb4e` (CR-003 joint-qualification evidence).

Founder directive "Commercial release authority", 20 Dec 2026: Option A is approved.

This document authorises nothing:
- no deployment, key ceremony, commercial release or paid pre-order activation;
- no change to any commercial switch.

Every commercial switch stays as it was (guest commerce, live payments, protected downloads, account linking, campaign).
The CR-003 implementation checkpoint `df6a43c` stays pinned and unchanged. This branch is the proposed successor
checkpoint (§7), for coordination with HCG Payments before the joint Mac qualification.

**Update, 24 Dec 2026:** CR-004 is locked with Store `2a51118` (from this branch) and HCG Payments `7a7d01f`. HCG
Payments' lock commit is `f64167b` (`docs/handoffs/CR-004-STORE-CANDIDATE.md` §3.7). CR-003 (`df6a43c`) stays unchanged
and valid for its own pair.

## 1. Six stages, kept apart

| # | Stage | Who decides | Where the Store reads or records it | What it never does |
| --- | --- | --- | --- | --- |
| 1 | Product listing publication | Catalogue (HCG ERP is the source of truth) | `catalogue/products.json`, offer `status` | It never sells anything by itself |
| 2 | Artefact publication | Ship to Store approval and publication | `pub_releases` (`published`, `public`, `available`); catalogue `currentReleaseId` | It never turns a pre-order into an ordinary sale (§2.1). It never authorises delivery (stage 6) |
| 3 | Internal verification availability | Ship to Store internal-testing approval, plus a central entitlement (RA-S1) | `pub_releases` (`approved`, `internal-testing`); `authorizeDownload` | It never reaches customers without a central LifeOS entitlement and `HCG_STORE_PROTECTED_DOWNLOADS=enabled` |
| 4 | Pre-order availability | Offer `preorder.approved`; HCG Payments' offer window; the guest-commerce switches | `isPreorder`, `offerSellable`, `commerceState` | It is never open during a release-verification window |
| 5 | Commercial release authorisation | **HCG Payments** (subject to the protected release-authorisation contract with Legal Centre and ERP) | `OfferWindows.releaseOf` reads the proposed `release` field of `GET /v1/store-orders/offers` | The Store never sets it, never infers it and never caches it beyond 5 minutes |
| 6 | Individual order delivery eligibility | **HCG Payments**, per order | `may_deliver` read-back before fulfilment (CR-003, unchanged) | It is never decided by the Store's release state |

`release-window status --product hcg-lifeos` prints all six for a product (§4.3). It contains no customer data.

### 2.1 What changed in the release-to-sale rule

Before this branch:
- `isPreorder(offer)` was `preorder.approved && !productReleased(...)`;
- `productReleased` is true as soon as the Store publishes a public release or the catalogue names a current release.

Publishing an artefact therefore turned the LifeOS pre-order offers into ordinary purchases (gap reported in
`docs/handoffs/LEGAL-CENTRE-COMMERCIAL-SAFEGUARDS.md` §2.3).

Now (`server/src/guest-commerce.ts` `isPreorder`): an offer with an approved pre-order policy stays a pre-order until
**HCG Payments** reports the product's commercial release. The Store's own publication does not change it.

Delivery candidacy is unchanged, to keep the CR-003 change small:
- `preorderReleasable` and `releaseDue` are as pinned;
- with HCG Payments, delivery still needs `may_deliver` for each order;
- with the test-only simulated gateway, a Store release still makes pre-orders deliverable (§6).

## 2. Option A: how LifeOS purchases close

### 2.2 What closes a product

`salesPauseOf(db, registry, productId, now)` (`server/src/release-authority.ts`) is evaluated on every purchase
request. Nothing is cached in the server process: the window is read from SQLite each time. A window opened by the
operator command therefore takes effect immediately in the running server.

| Reason | When |
| --- | --- |
| `release_verification` | A release-verification window is open for the product (the operator opened it, §4) |
| `release_not_confirmed` | Automatic, needs no operator. All three hold: the product has an offer with an approved pre-order policy; the Store has a release candidate (stage 2: catalogue current release, or a published, public, available Ship to Store release, read from the database whatever the delivery switches); HCG Payments does not report the product as released |
| `release_state_unavailable` | Reading any of this failed. The product is paused (fail closed) |

The automatic rule is the backstop. If an artefact were published or catalogued without a window, LifeOS still could
not be sold until HCG Payments confirms the release.

### 2.3 Every purchase path checks it

`registry.salesPause` is installed at start-up, before the server handles any request. `offerSellable(reg, offer, now)` is
`offerOnSale && !salesPause`, and every path that can sell uses it.

| Path | Check | Answer while paused |
| --- | --- | --- |
| Guest checkout `POST /api/v1/orders` | Before the order is created (after a fresh read of the offer windows) | 409 `release_verification`, no order |
| | Again inside the order-insert transaction | 409, no order |
| | Again after HCG Payments created the payment request | 409, the order is cancelled with cause `release_verification`, no checkout link is handed out |
| Reuse of this browser's unpaid checkout | The first check above runs before reuse | 409, the old checkout link is not handed out again |
| HCG Connect checkout `POST /api/v1/checkout` | Before any other offer check | 409 `release_verification` |
| Package-manager checkout (`paymentsCheckout`) | Same | 409 `release_verification` |
| `GET /api/v1/offers` (access offers) | `offerSellable` | The product's offers are left out |
| `GET /api/public/v1/offers/:product` | `purchasable` uses `offerSellable` | `purchasable: false`, `salesPaused: <reason>`, `commerce.state: "paused"` |
| `GET /api/v1/guest-checkout/offers` | Same | `purchasable: false`, `salesPaused: <reason>` |

A client flag, query parameter, header or forged field opens nothing. The test "client flags are refused" sends them
and each one is ignored.

**Gap closed on the way.** The HCG Connect and package-manager checkouts ignored the pre-order policy. They would have
sold a current pre-order as an ordinary purchase, without the pre-order disclosure or long-stop. They now refuse it
with 409 `preorder_guest_checkout_only` (`currentPreorder`). Pre-orders are placed only through the guest checkout,
with their terms. This path was never active in production: LifeOS has no connected offer there.

### 2.4 Publication needs the window

Ship to Store `POST …/publish` calls `publicationGuard` for a product with any offer that carries a `preorder` block,
approved or not. The guard refuses (409; audit `release.publication-refused`, nothing changed) when:
- `release_verification_window_required`: no window is open for the product;
- `payments_in_flight`: an order of the product is still `created`, `awaiting_payment` or `payment_processing`.

A payment page handed out before the window opened stays payable until the Store actively expires it, 30 minutes
after it was created, or until it resolves. If it is paid, the order completes on the pre-order terms the customer
accepted before the window. Publication waits until no such payment is left. So no payment can complete after the
artefact is public.

Products without a pre-order offer (HCG Mail) publish as before.

### 2.5 Closing the window needs HCG Payments

`release-window close` reads HCG Payments' offers afresh and closes only on `released`. It never uses a cached answer.
That answer is stored with the window: `release_evidence` = `{source: "hcg-payments", state, releasedAt, observedAt}`.

Anything else leaves the window open and exits 1:
- `not_released`;
- release not reported (today's Payments);
- offers that disagree;
- a release time in the future;
- a stale or unreachable feed.

**Payments events.** A signed HCG Payments event cannot close a window. An unsigned or forged event is refused (401).

**After closing.** The automatic rule (§2.2) still applies. If HCG Payments later contradicts the release, the product
pauses again.

**Window records** (migration 30, `release_verification_windows`):
- one open window per product;
- no delete;
- closed once;
- opening fields immutable;
- the three closing fields are set together.

### 2.6 What stays unchanged during the window

Each item is covered by a test in `server/test/release-authority.test.ts`:
- **Existing orders.** Status, amount, terms version, expected delivery and long-stop are unchanged. The pause only
  stops new orders.
- **Cancellation and refunds.** Self-service cancellation of a pre-order works (202) and HCG Payments refunds it.
  Withdrawal recording is untouched.
- **The long-stop refund.** It still runs at its original deadline.
- **No premature delivery.** No licence and no download grant is issued. With HCG Payments, delivery still needs
  `may_deliver` for each order.
- **The Founding campaign.** It is HCG Payments' window (`windowOf`). The Store never restarts or extends it. A window
  that closes after the Founding end leaves Founding ended (`offer_ended`) and sells Standard at its own price.
- **The listing.** The product page, editions and the announced prices stay visible. Only `purchasable` and the
  commerce state change.

### 2.7 What the public sees (accurate availability metadata)

`GET /api/public/v1/offers/hcg-lifeos` while paused:
- `commerce.state` = `"paused"`;
- `commerce.reason` = `"release_verification"`, for every pause reason, so that customers see one text;
- every offer has `purchasable: false` and `salesPaused` set to the precise reason (`release_verification`,
  `release_not_confirmed` or `release_state_unavailable`);
- `commerce.preorder` keeps the pre-order disclosure (expected delivery, long-stop) of the current pre-order offer.

The product page shows a disabled button "Purchases temporarily paused" and a status message:

> New purchases are paused while the release is verified. Existing orders, cancellations and refunds are not affected.
> Nothing can be bought or charged now.

This wording is a draft and **subject to Legal Centre approval** (`src/pages/ProductShowcase.tsx`, `REASON_TEXT`).

### 2.8 HCG Payments' release hold: the independent second layer (P-CR4-1)

Option A has two layers that do not depend on each other:

| Layer | Owner | Refuses | Opened | Ends |
| --- | --- | --- | --- | --- |
| Release-verification window | HCG Store | Every Store purchase path, before HCG Payments is asked | `release-window open`, before publication | `release-window close`, only on HCG Payments' fresh `released` |
| Release hold | HCG Payments | Every new payment request (409 `purchases_closed_for_release`), whatever the Store shows | Payments' `release hold`, on the founder's reference | By itself at the confirmed release, or by a referenced cancellation |

**What the Store does with a hold refusal** (changed at `5f8202d`, §2.9):
- the order is cancelled (`payment_request_failed`, with Payments' code kept in the event) and no checkout link is
  handed out;
- the customer gets the same answer as for the Store's own pause (409 `release_verification`, "Nothing was charged");
- the Store records the refusal in its database and pauses the product on every path
  (`salesPaused: "payments_release_hold"`). It never retries the request, never falls back, and nothing a client sends
  can set or clear this;
- the pause ends only on HCG Payments' affirmative, current answer (§2.9). Time alone never ends it. Until `22e8cc9` it
  lapsed after 5 minutes and was kept in memory; that is withdrawn.

**Reopening latency.** When the product is paused only because the release is unconfirmed or because of the hold, a
checkout re-reads HCG Payments' offers first. It does this at most once a second, so refused checkouts cannot flood
HCG Payments. A release that HCG Payments confirmed moments ago is therefore sold at once. A refusal within the first
second is fail-closed, and a retry is sold. Pages follow within their own 60-second refresh.

**Joint qualification.** The joint test `test/release-hold-e2e.test.ts` is proposed to HCG Payments and passes 7/7
against the successor (`docs/handoffs/CR-004-STORE-CANDIDATE.md` §3). It needs PR-1.

### 2.9 A withdrawn or moved release, and when the Store reopens (founder, 21 Dec 2026)

**Decision (direct, 21 Dec 2026).** The Store pauses on HCG Payments' 409 `release_withdrawn` as on its hold, subject to
coordination with Payments. A five-minute re-evaluation interval is acceptable. The product must not reopen because five
minutes have passed: reopening needs HCG Payments' affirmative, current authorisation. The temporary hold, a withdrawn
release authorisation and a changed release time are kept apart, internally and in what customers see. Existing
orders, refund rights and the Founding campaign's terms are preserved.

**Three states, kept apart** (`payments_release_refusals.kind`, migration 31):

| Kind | Seen from | Pause reason (internal, `salesPaused`) | Customer reason (`commerce.reason`) |
| --- | --- | --- | --- |
| `release_hold` | 409 `purchases_closed_for_release`, or the feed's `release_hold.open: true` | `payments_release_hold` | `release_hold` |
| `release_withdrawn` | 409 `release_withdrawn` with no current release in the feed, or the feed back to `not_released` after a release | `release_authorization_withdrawn` | `release_withdrawn` |
| `release_timestamp_changed` | 409 `release_withdrawn` while the feed still reports a release, or the feed's `released_at` differing from the first release reported to this Store | `release_timestamp_changed` | `release_date_changed` |

A refusal is classified by one read of HCG Payments' offers right after it. That read is never a new payment request.
An open record keeps one row per product: a withdrawn or moved release outranks a hold, and between those two the
latest answer wins. The Store also records, once, the first release HCG Payments reported to it
(`payments_release_first_reports`), like Payments' own PR-5 record.

**What ends a pause (all of these):**
1. an HCG Payments answer read **after** the latest refusal or observation (an earlier response is stale, whatever it
   says);
2. no older than 30 seconds;
3. the hold reported, and closed, for every offer of the product (not reported is not closed);
4. for a withdrawn or moved release, or for a refusal that came back within five minutes of the previous one being
   cleared (`repeated`): at least five minutes after the latest refusal or observation;
5. for a withdrawn or moved release: released, at exactly the first release reported to this Store, and not at the
   time HCG Payments refused.

The answer that ended it is kept with the record (`clearing_evidence`). Records are never deleted, a closed one is never
changed, and the first release is written once. A restart keeps everything, so a restarted Store with no current answer
stays paused.

**What is not touched.** Existing orders and their terms, deadlines, cancellation and refunds; delivery, which never
reads this; the Founding campaign's end, which stays HCG Payments' own.

**Customer wording** (`src/pages/ProductShowcase.tsx`, drafts subject to Legal Centre; HCG Payments' Legal Centre
drafts T8 and T9 are to be aligned with them). None gives a date:
- `release_hold`: "New purchases are temporarily closed while the release is confirmed by the payment service. …"
- `release_withdrawn`: "New purchases are paused while the release is reviewed. …"
- `release_date_changed`: "New purchases are paused while the release date is confirmed. …"
Each ends: "Existing orders, cancellations and refunds are not affected. Nothing can be bought or charged now."

**What HCG Payments' build can produce.** At Payments `32e88b0`, once a release authorisation is recorded, the gate
never reports another time: a different catalogue time is an `authorization_mismatch`, read as `not_released`. So in
recorded mode a moved time reaches the Store as **withdrawn**. A moved time appears only in Payments' TEST record mode,
or where this Store first saw a different release from the one Payments first reported. The Store handles all of these.

**With HCG Payments' `release_incident` (Payments `f87bf4c`, its `docs/contracts/RELEASE-AUTHORITY-1.md`; Store
`a038ebd`).** HCG Payments now states its incident in the feed: `release_incident` is null, or `{state: "open" |
"withdrawn", reason, since}` until the founder's settlement (`release settle … --outcome accept_current|withdrawn`).
While an incident is open, `release` reads `not_released`, so a moved time no longer reads `released`. When every offer of
a product carries the field, the Store follows it and infers nothing:
- an open incident pauses whatever `release` says (disagreement pauses). `time_changed` becomes
  `release_timestamp_changed`. `withdrawn`, `authorization_changed`, `evidence_invalid`, a settled withdrawal and any
  unknown reason become `release_authorization_withdrawn`;
- a 409 `release_withdrawn` is classified by the incident shown in the read that follows it;
- the pause ends only on HCG Payments' own `release_incident: null` in a fresh answer read after the refusal, with the
  hold closed. For a withdrawn or moved release, that answer must also show the confirmed release, at whatever time
  the settlement accepted. A gate that agrees again does not end it, and neither does time. No interval is added on top
  of the founder's settlement: it is HCG Payments' own affirmative statement;
- the interval still applies to a **repeated** refusal: a checkout HCG Payments refuses within five minutes of the
  Store clearing an earlier record. A pause seen in the feed is never marked repeated.

Without the field (Payments `32e88b0` and earlier), the inference above applies unchanged. Unknown incident states or
reasons are still incidents and never make HCG Payments' answer unreadable.

## 3. Fail-closed behaviour

| Condition | Result |
| --- | --- |
| HCG Payments unreachable | New orders: 503 `offer_unavailable`, nothing charged. `releaseOf` = `unknown`, so the automatic pause holds once a Store release exists. The window cannot close |
| Offers feed older than 5 minutes | `unknown (offers_stale)`. Same as above |
| `release` absent (today's HCG Payments) | `unknown (release_not_reported)`. Pre-orders stay pre-orders; no release |
| Offers of one product disagree | `unknown (release_inconsistent)`. Paused after a Store release; the window cannot close |
| `released` with a missing or future time, or `not_released` with a time | `unknown (release_inconsistent)` |
| Error reading windows or releases | `release_state_unavailable`: paused |
| A Payments event claims a release | Ignored for release purposes; the window cannot close from an event |
| Client flag, header or query | Ignored |
| HCG Payments refused (hold, withdrawn or moved release) and is now unreachable or stale | Paused: no current answer, so nothing authorises reopening (§2.9) |
| Feed without `release_hold` (before Payments `32e88b0`) | A hold is never treated as ended |

## 4. Operator procedure (proposed for founder review)

Run the commands on the server. Text arguments are base64-encoded, so no shell quoting can alter them. Use a role
label for `--by`, not a personal name.

1. **Before.** HCG Payments reports `not_released` (or does not report a release) for `hcg-lifeos`.
2. **Open the window** before the artefact is published:

   ```bash
   node server-dist/release-window.mjs open --product hcg-lifeos --by-b64 <b64 role> --reason-b64 <b64 reason>
   ```

3. **Check** (read-only, §4.3). Expect:
   - `salesPause.reason = release_verification`;
   - every LifeOS offer `purchasable: false`;
   - `commerce.state = paused`.
4. **Wait** until `stages.paymentsInFlight` is 0. That is at most 30 minutes for unpaid checkouts. A
   `payment_processing` order holds publication until it resolves.
5. **Publish** the release artefact with Ship to Store. The guard refuses publication if step 2 or step 4 is missing.
6. **Verify** the release:
   - the LifeOS V-steps;
   - RA-S1 verification identity;
   - RA-S3 evidence stages (`docs/handoffs/LEGAL-CENTRE-COMMERCIAL-SAFEGUARDS.md`).
7. **HCG Payments authorises the commercial release.** This is HCG Payments' own process, under the founder's approval.
   The Store takes no part in it.
8. **Close the window:**

   ```bash
   node server-dist/release-window.mjs close --product hcg-lifeos --by-b64 <b64 role>
   ```

   It is refused unless HCG Payments' fresh answer is `released`.
9. **Check the reopening.**
   - `commerce.state` is `available`. LifeOS sells as an ordinary immediate purchase under the offers' own windows.
   - Founding stays ended if its end has passed.
   - Existing pre-orders are delivered only as HCG Payments answers `may_deliver` for each.

**Abandoned verification (open item, not built).** If verification fails and the release is withdrawn, the window
cannot be closed without HCG Payments' release. New pre-orders then stay closed. Existing pre-orders keep their terms,
cancellation and long-stop refund.

Reopening paid pre-orders after an abandoned verification is a new commercial decision. It needs a founder-approved
procedure. The Store proposes `close --abandon`, refused unless:
- the Store release is withdrawn;
- HCG Payments reports `not_released`;
- a founder approval is recorded.

### 4.3 Checks

| Check | Command (read-only) | Expected during the window |
| --- | --- | --- |
| Stages and window | `node server-dist/release-window.mjs status --product hcg-lifeos` | `window` open; `salesPause.reason = release_verification`; `commercialRelease.state` not `released`; `paymentsInFlight: 0` before publishing |
| Public availability | `GET /api/public/v1/offers/hcg-lifeos` | `commerce.state = "paused"`; every offer `purchasable: false` with `salesPaused` set |
| Guest checkout offers | `GET /api/v1/guest-checkout/offers?product=hcg-lifeos` | `purchasable: false` |
| A purchase attempt (test environment only) | `POST /api/v1/orders` | 409 `release_verification`, no order row |

## 5. Integration requirements

### HCG Payments (contract amendment, proposed)

- **PR-1.** `GET /v1/store-orders/offers`: each offer carries `release: { state: "not_released" | "released", released_at: <RFC 3339> | null }`
  for its product.
  - `released_at` is null exactly when the state is `not_released`.
  - It is no later than the time of the answer.
  - Every offer of a product carries the same value.
  - The field is additive. Until it is present, the Store treats the release as unknown (not released).
- **PR-2.** `released` is set only by the protected release-authorisation process agreed with Legal Centre and ERP. It
  is never set by artefact publication, a Store request or a webhook from the Store.
- **PR-3.** Confirm in writing: `may_deliver` stays false for every pre-order while `released_at` is unset. This
  request is unchanged from earlier.
- **PR-4 (defence in depth; built by HCG Payments as LC-F30, `1d22f43`).** HCG Payments refuses new payment requests
  for a product while its release hold is open: 409 `purchases_closed_for_release`. The Store's pause does not depend
  on it, and the hold does not depend on the Store. See §2.8.
- **PR-5.** A release, once reported, is not withdrawn silently. A later `not_released` or a disagreement pauses the
  product again, and the Store treats it as an incident.

### HCG Legal Centre
- Approve or replace the paused-state wording (§2.7).
- Record RA-S4 (Option B, offers open during a later release) as a separate decision. Under RA-S4 the automatic pause
  rule would be relaxed for pre-orders, and pre-order sales would continue as pre-orders during verification. Not built
  and not enabled.

### HCG ERP
- RA-S1: the verification identity's central LifeOS grant (`docs/handoffs/LEGAL-CENTRE-COMMERCIAL-SAFEGUARDS.md` §1).

### HCG LifeOS
- V5 (publish with all LifeOS offers closed) maps to §4 steps 2–5.
- §4.3 is the founder's pre-publication check.

## 6. Simulated mode (test only)

With the simulated gateway (test mode only):
- the simulated offers file (`HCG_STORE_SIMULATED_PAYMENTS_OFFERS_FILE`) carries an optional `release` per offer, read on
  every refresh;
- delivery of pre-orders still follows the Store's own release (`releaseDue`), as pinned in CR-003;
- sales follow §2: after a Store release they stay paused until the simulated HCG Payments reports `released`.

The LifeOS end-to-end test (`e2e/lifeos-preorder.spec.ts`, "at release") shows exactly this sequence. Production uses HCG
Payments, where delivery needs `may_deliver` for each order.

## 7. Successor checkpoint and differences from `df6a43c`

The pinned checkpoint `df6a43c` is unchanged. The successor candidate is this branch. Compared with `df6a43c` plus the
already-reported branches it merges, it changes:

| Area | Change |
| --- | --- |
| Database | Migration 30 `release_verification_windows` (additive; old images ignore the table) |
| `isPreorder` | HCG Payments' release replaces the Store's own release |
| Every purchase path | `offerSellable` (pause) |
| HCG Connect and package-manager checkouts | Refuse current pre-orders |
| Ship to Store `/publish` | `publicationGuard` |
| Public offers | `commerce.state` `paused`; `salesPaused` field (additive) |
| Order view | `preorder.released` is also true once HCG Payments reports the release |
| New command | `release-window` (`server-dist/release-window.mjs`) |
| Unchanged | Delivery, `may_deliver`, refunds, cancellation, long-stop, withdrawal, Founding window, licence format, all switches |

Later Store additions (successor CR-004 candidate, 21 Dec 2026):
- HCG Payments' hold refusal pauses the product (§2.8);
- a checkout that is paused only for an unconfirmed release re-reads HCG Payments once.

Then at `5f8202d` (founder, 21 Dec 2026; the next successor over the accepted baseline `22e8cc9`):
- migration 31 (`payments_release_refusals`, `payments_release_first_reports`; additive, old images ignore them);
- 409 `release_withdrawn` pauses the product, and the hold, a withdrawn and a moved release are kept apart (§2.9);
- the feed's `release_hold` is read, and each read of the feed is observed;
- pauses end only on HCG Payments' affirmative, current answer; never by time, and they survive a restart;
- `commerce.reason` for a paused product names which pause it is.

Then at `3736337` and `a038ebd` (HCG Payments `f87bf4c`, RELEASE-AUTHORITY-1 §5):
- the feed's `release_incident` is followed when reported (§2.9);
- only a refused checkout marks a pause as repeated (found by HCG Payments' P-CR4-1 step 6).

The founder decided on 21 Dec 2026 that the final CR-004 candidate must include release authority. `d7112041` alone is
not locked (`docs/handoffs/CR-004-STORE-CANDIDATE.md`).

## 8. Tests

| File | What |
| --- | --- |
| `server/test/release-authority.test.ts` | `releaseOf` cases. Store release pauses, listing unchanged; client flags refused; publication guard. Window closes all paths. Checkout opened before the window: completes on its terms and blocks publication until paid or expired. Window opened during payment-request creation; concurrent requests. Existing orders, deadlines, cancellation, long-stop. Close refused: not reported, not released, future, contradictory, stale, unreachable, forged event. Re-pause on contradiction; evidence and triggers; reopening as an ordinary purchase; Founding stays ended; fail closed |
| `server/test/preorders.test.ts` | A Store release no longer makes LifeOS available: paused, with the long-stop disclosure |
| `server/test/admin-lifecycle.test.ts` | Ship to Store refuses publication of a pre-order product without a window (audit), publishes inside it, and does not gate other products |
| `server/test/release-authority.test.ts` (P-CR4-1, Store side) | HCG Payments' hold refuses a checkout the Store would allow: no link, order cancelled, product paused on every path, never retried; not reopened by time, only when Payments' feed reports the hold closed; Payments' release ends the pause at once; other refusals do not pause; client claims refused. The Founding campaign is not shortened by a window inside it |
| `server/test/release-authority.test.ts` (withdrawn or moved release, `5f8202d`) | Withdrawn: own reason on every path, survives a restart, existing paid pre-order unchanged and refundable, campaign end unchanged, not reopened two intervals later, nor while HCG Payments is unreachable, nor inside the interval after it reports the release again; reopened after it, with the evidence kept. Moved: paused from the feed before any customer reaches Payments, then withdrawn, then reopened at the first release. A refused time is never authorisation. Repeated refusals wait the interval. Concurrent refused checkouts: no link, one record. The feed's open hold pauses with no checkout. `paymentsRefusalEvidence`: stale, old, unreported, open, contradicting and in-interval answers refused; triggers |
| `server/test/release-authority.test.ts` (HCG Payments' `release_incident`, `a038ebd`) | Incident kinds; `released` with an incident pauses; a gate that agrees again and two intervals reopen nothing; settled withdrawal stays closed; the settlement at another time reopens on the next fresh answer. A refusal classified by its read-back; stale and unreachable answers never authorise. An incident seen in the feed soon after a cleared hold is not "repeated". Unpublished pre-order: a hold ends on incident null and hold closed |
| `src/pages/ProductShowcase.test.tsx` | Paused state: disabled button, status text, no checkout link |
| `e2e/lifeos-preorder.spec.ts` | After the Store release the page is paused; after HCG Payments' release it sells |

Mutation checks were run by hand, one change at a time. Each was caught by at least one failing test:
- `isPreorder` back to the Store release;
- `offerSellable` ignoring the pause;
- the early order check removed;
- the post-create check removed;
- the automatic rule removed;
- close without release;
- the publication gate removed;
- the connected-checkout pause removed.

The in-transaction re-check is defence in depth and cannot be reached separately by a test.
