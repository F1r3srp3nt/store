# Guest commerce, secure fulfilment and HCG Payments integration

Mission STORE-COMMERCE-002 · status on 13 December 2026 · branch `claude/store-guest-commerce` (on top of PR #47,
`claude/stoic-meitner-gqcok1` @ 27f00f0).

**Nothing here is live.** Guest commerce is off by default (`HCG_STORE_GUEST_COMMERCE=disabled`) and the configuration
refuses to turn it on outside test mode. No live Stripe processing, no live licence key, no mail delivery, no deploy.
The shipped LifeOS offers stay `announced` (not purchasable), with tax and licence terms undecided (`null`), so they
could not be approved for guest sale even by mistake.

## Founder decisions this implements

- HCG Connect sign-in is **optional** at checkout. A guest buys an eligible standalone product with an email address.
- A guest is never given an HCG account, silently or otherwise. Purchases are **never** attached to an account because
  an email address matches. Claiming needs proof of email ownership **and** a signed-in HCG Connect session **and**
  explicit consent.
- HCG Payments is the only payment service and the only Stripe integration. HCG Store holds no Stripe credential.
- A LifeOS customer can stay a LifeOS customer without becoming an HCG ecosystem member.

## Phases

| Phase | Status |
| --- | --- |
| A. Inspect Store, HCG Payments, LifeOS boundaries | Done (below) |
| B. Store ⇄ Payments contract | Done on the Store side: [`contracts/hcg-store-payments-v1.md`](contracts/hcg-store-payments-v1.md). HCG Payments must implement it |
| C. Guest checkout, ownership, fulfilment with a simulated provider | Done, test mode |
| D. Recovery and claiming | Done, test mode; mail delivery blocked (no approved service) |
| E. LifeOS licence contract | Store side done: [`contracts/hcg-license-v1.md`](contracts/hcg-license-v1.md). LifeOS must implement verification |
| F. HCG Payments in Stripe test mode | **Blocked** on HCG Payments implementing the store-orders API |
| G. End-to-end qualification | Simulated-provider e2e passes; the real Payments test-mode run waits for F |
| H. Readiness report | This document |

## What was reused

- Store server, sessions, HCG Connect sign-in, `assertSameOrigin` CSRF protection, sealed-at-rest secrets (`seal`).
- The HCG service HMAC signature scheme of the existing HCG Payments client (now used in both directions).
- The offer registry and its server-clock availability windows (`offerWindow`), including the Founding Player boundary.
- Protected artifacts, private storage and `streamArtifact` (byte ranges, `no-store`, `no-referrer`), and
  `deliverableArtifacts` (only files of the approved current release of that product edition).
- The central grant outbox (`CentralGrantOutbox`) and the entitlement authority, used only when a guest **claims**.
- The append-only audit pattern (triggers) from publishing and privacy.

## New components

| Component | File |
| --- | --- |
| Guest commerce routes, order state machine, fulfilment, downloads, recovery, claims | `server/src/guest-commerce.ts` |
| Contract types, HCG Payments store-orders client, simulated HCG Payments, signature verification | `server/src/payments-contract.ts` |
| Licence issuer, reference verifier, keys, signed revocation list | `server/src/licensing.ts` |
| Mail adapter (`none`, `test-capture`) | `server/src/mailer.ts` |
| Migration 18 (guest customers, orders, order events, entitlements, licences, event receipts, nonces, download grants, purchase/recovery sessions, recovery challenges, mail outbox, claims, simulated payment requests) | `server/src/db.ts` |
| Offer fields `customerTypes`, `tax`, `licence` | `server/src/registry.ts` |
| Pages `/buy/:productId`, `/purchase/complete`, `/purchases/recover` (noindex) | `src/pages/GuestPurchasePages.tsx` |

Configuration: `HCG_STORE_GUEST_COMMERCE` (`disabled`|`test`), `HCG_STORE_GUEST_PAYMENTS` (`simulated`|`hcg-payments`),
`HCG_STORE_PAYMENTS_EVENTS_SECRET`, `HCG_STORE_LICENSE_SIGNING_KEY_FILE` + `HCG_STORE_LICENSE_KEY_ID` (a `test-` key id
is refused outside test mode; test mode without a key uses an ephemeral test key), `HCG_STORE_MAIL`
(`none`|`test-capture`), `HCG_STORE_TERMS_VERSION`.

## Contract versions

- `hcg.store-payments/1` — Store ⇄ HCG Payments (payment requests, events).
- `hcg.license/1`, `hcg.license-keys/1`, `hcg.license-revocations/1` — licences.
- Claim consent text version `claim-consent-2026-12-13`; terms version `draft-2026-12-13` (draft, not reviewed).

## Security boundaries

- **Prices:** the client sends the price it saw only as a confirmation; a mismatch is refused (`409 price_changed`) and
  the server's price is shown again. Unknown fields are refused. Tax is computed by the server from the offer.
  HCG Payments must re-check the amount against its own catalogue.
- **Fulfilment:** only after a signed HCG Payments event **and** an authenticated read-back of the payment request
  showing `succeeded` with the order's amount, currency and mode. A success page, redirect or client flag grants
  nothing. Event IDs are applied once; nonces are single use; timestamps must be within ±300 s.
- **Ownership:** an order is visible only to the browser that bought it (HttpOnly `hcg_purchase` cookie, hashed in the
  database), to a browser that verified the email address within 30 minutes (`hcg_recovery`), or to the HCG account
  that claimed it. An order ID or reference alone gives nothing; unknown and not-yours look the same (`404`).
- **Downloads:** `POST /api/v1/orders/:id/downloads` gives a 10-minute grant for one file of the purchased product and
  edition, bound to the requesting browser's purchase, recovery or HCG session, usable 8 times (byte ranges for resume),
  stored only as a hash. Refunds, lost disputes and suspended entitlements stop it at once.
- **Recovery:** always `202` with the same body, so it never reveals whether an address bought anything. 8-digit code or
  link token, 15 minutes, single use, 5 attempts, rate limits per address and per IP. Mail never contains a download
  link or any lasting credential.
- **Account linking switch (St-7):** claiming is its own switch, `HCG_STORE_GUEST_CLAIMS=enabled`, off by default and
  refused with live guest commerce at the opening. While off, `POST /api/v1/claims` answers `403 claim_not_available`,
  `claims/status` and the order view report it as unavailable, and the storefront shows no linking control or promise.
  Recovery, ownership and purchases already claimed are unaffected. See [COMMERCIAL-READINESS-003.md](COMMERCIAL-READINESS-003.md).
- **Claiming:** atomic (`UPDATE … WHERE claimed_sub IS NULL`), idempotent for the same account, refused for any other
  account (`409`, takeover protection), audited (`guest_claims`, append-only). The original guest order is kept.
- **Data:** guest emails are sealed at rest (AES-GCM) and found by a keyed hash. Licences contain no personal data.

### Residual risks to accept or mitigate

- **Download links are bearer tokens within a browser.** A grant URL copied to another browser fails (binding), but
  anyone with access to the same browser profile (cookie + URL) can use it within its 10 minutes and 8 uses. This is a
  session-authenticated gateway in effect; it cannot stop a customer from sharing the downloaded file itself.
- **Grant URLs carry the token in the path.** The server does not log request URLs, the pages set `no-referrer`, and
  there is no analytics on these pages. A reverse proxy or CDN in front of the Store must not log full paths for
  `/api/v1/guest-downloads/` (infrastructure requirement).
- **Offline licences** can be copied and cannot be recalled from a device that stays offline (see the licence contract).
- Rate limits are in memory, per Store process (the Store runs one instance). A multi-instance deploy needs shared limits.

## Tests (synthetic data only; no live payments)

`server/test/guest-commerce.test.ts`, 26 tests, all passing, covering every item in §15: guest purchase without
registration; unauthorized recovery; cross-customer order access; cross-product and cross-edition downloads; copied
completion URLs; expired and used-up download grants; replayed and duplicate payment events; forged confirmations
(unsigned, wrong secret, stale, wrong client, not confirmed by Payments, live mode, wrong order); client price
manipulation; the Founding Player boundary (refused at 00:00 Oslo; a checkout started before and paid after is honoured;
an expired order paid late is fulfilled and flagged); payment success with fulfilment failure and safe retry; licence
signature tampering and wrong product/edition/key; full and partial refunds; disputes opened, won and lost; unauthorized
and takeover claiming; HCG Connect customer regression (existing checkout and Library unchanged). Plus the HCG Payments
store-orders client signs, sends integer minor units, an idempotency key and destination IDs, and rejects off-contract
answers.

`e2e/guest-purchase.spec.ts` (Playwright, 390 px): guest checkout → simulated HCG Payments → completion page with
licence and download → the same URL in another browser shows nothing.

Full suites at the time of writing: `npm run check` passes (unit 503 passed, 2 skipped); e2e 102 passed, 2 skipped, 1 failed — `admin.spec.ts:162`, which
fails identically on 27f00f0 before this work.

## Remaining blockers (none can be bypassed by enabling production purchases)

1. **HCG Payments store-orders API** (contract above) — reviewed by the HCG Payments session, which asked for changes now adopted (35-minute window, Payments-held price versions, tax as a Store assertion, email minimisation, refunds only in the ERP, contract versioning). It will implement it only after **the founder confirms, in the HCG Payments session, that guest purchases are Store-fulfilled until claimed** (its rules otherwise keep ownership with central licensing). HCG Payments also has no LifeOS product or price yet. Required for Phase F.
2. **Mail delivery** — no approved HCG email service for the Store. Recovery cannot work in production without it. Prepared: docs/EMAIL.md (provider-neutral transport, recommendation, founder actions F-E1–F-E6).
3. **Licence verification in LifeOS** — the app has none yet. Required before any LifeOS sale.
4. **Production licence signing key** — generation, storage (not in the repo, not in `VITE_`), rotation and backup
   procedure need founder approval.
5. **Legal review:** terms of sale, consumer disclosures, right of withdrawal and the immediate-delivery consent text,
   Norwegian MVA treatment (the 25 % rate in the tests is a placeholder), refund policy (including partial refunds),
   and the privacy declaration for guest data (email, order history, retention).
6. **Offer approval:** the LifeOS offers need `tax`, `licence` (update policy) and `approved-for-sale`, which also needs
   an approved current LifeOS release (no preorders).
7. **LifeOS release evidence package** (§14) — requested from the LifeOS session; none received yet.
8. **Artwork** — the LifeOS artwork shows a proposed subscription price; revised artwork or explicit approval is needed
   before commercial publication. The partnership contact stays pending.

## Required HCG Payments changes

See "What HCG Payments needs to implement" in the contract: store-orders endpoints, guest customers without `sub` and
without central grants, signed event delivery with retries, refund/dispute events, registered return URLs for the
destination identifiers, and its own price re-check.

## Required LifeOS changes

Embed the `hcg.license/1` public key(s); implement offline verification (reference: `verifyLicense`); a licence entry
and storage UI that never requires HCG Connect; refuse test licences in production builds; optional revocation check
when online; never lock or delete data on expiry. Provide the §14 release evidence package.

## Required infrastructure configuration

The Store server deployed (it is not yet: docs/PRODUCTION-DEPLOY.md); `HCG_STORE_PAYMENTS_EVENTS_SECRET` and the Store
client secret shared with HCG Payments through a secret store; the licence signing key file; a reverse proxy that does
not log `/api/v1/guest-downloads/` paths; a reachable `/api/s2s/v1/payments/events` for HCG Payments only.

## Settlement dependencies

Stripe account, payouts, VAT registration and invoicing are HCG Payments' and the company's responsibility. The Store
records the authoritative amount and tax per order for reconciliation (`orders`, `order_events`); HCG Payments remains
the source of truth for money.

## Offers architecture

Supported now: one-time perpetual licences (699 NOK Founding Player until 1 January 2027 00:00 Europe/Oslo, 999 NOK
regular from then). Architected but not issued: monthly and annual subscriptions (`typ: subscription`, needs a renewal
policy), organizational volume licences (`typ: organization`), Founding Technology Partnerships, future FR33D0M. No
79 NOK subscription price is set or hardcoded. FR33D0M is not included in any LifeOS purchase, and no future
technology entitlement is granted automatically: an offer grants exactly what its `grants` list.

## Rollback

- Turn it off: `HCG_STORE_GUEST_COMMERCE=disabled` (the default). All guest routes then answer "not available"; the
  existing HCG Connect checkout is unaffected.
- Code: revert this branch's commits; migration 18 only adds tables, so an older Store ignores them (no destructive
  down-migration is needed, and existing purchase records are kept).
- A wrongly issued licence: refund or revoke the order; it appears in the signed revocation list.

## Legal evidence, delivery choice and customer notices (STORE-LEGAL-001)

These are drafts for founder and counsel review; see `legal/README.md` and `legal/READINESS.md`. Nothing here publishes a legal text or opens a sale.

- **Pinned documents.** With `HCG_STORE_LEGAL_DIR` set, checkout loads `legal/registry.json` and checks every
  text's SHA-256. It then shows the buyer's language set: Terms of Service, Digital Content Purchase Terms, EULA, and
  Refund/Withdrawal/Cancellation Policy are *accepted*; the privacy policy, cookie policy, withdrawal form and complaints
  information are *for information*. Test mode uses drafts, labelled as drafts. **Live mode uses only texts that are
  `active` and have a founder approval record and no placeholders.** Otherwise guest checkout stays closed, as it
  also does without a customer-support contact for the seller. `terms.version` is the set id (`legalset-…`), and a stale set gets `409 terms_changed`.
- **Seller and VAT.** The verified seller (`legal/seller.json`: HAKMI CAPITAL GROUP, ENK, 936 378 625, Jerpefaret 4B,
  0788 Oslo, not VAT registered) is shown before payment and on every confirmation. A seller that is not VAT registered
  can sell only offers with a 0 % tax block, and the page says that no VAT is charged.
- **Checkout disclosures.** Shown before payment: the product summary, system requirements and compatibility limits (`systemRequirements`
  and `compatibility` on the offer; required for a guest offer approved for sale), the licence scope, the total price,
  the delivery timing and the offer end in Oslo time.
- **Delivery choice, never preselected.**
  - *Deliver immediately* needs two unticked statements: the express request, and the acknowledgement that the right of withdrawal is lost.
  - *Keep my right of withdrawal* delivers the licence the day after the 14-day period ends. The server releases it (`releaseDue`, every 15 minutes and before an order is read), never earlier, and never while a withdrawal is pending.
  - Toward HCG Payments the deferred mode needs contract amendment A1 (`docs/contracts/hcg-store-payments-v1.md`).
- **Evidence.** These tables are append-only (triggers):
  - `order_agreements`: document, language, version, SHA-256, state and role per order;
  - `order_consents`: consent id, text version, language, SHA-256 of the exact text;
  - `withdrawal_requests`.
  A later document version never rewrites what an earlier order agreed to. Superseded texts stay retrievable under `legal/archive/` and at `/legal/<id>/<lang>/<version>`.
- **Durable confirmation.** When payment is confirmed, the Store emails a confirmation in the buyer's language. The same text is at `GET /api/v1/orders/:id/confirmation` (owner only, a .txt download). It contains:
  - the seller, order reference, product, licence scope, total and VAT line;
  - the delivery mode, and either the consent statements given with their times or the withdrawal deadline and delivery date;
  - every document with its version, link and SHA-256;
  - how to withdraw and complain.
  It never contains the licence or a download link.
- **Withdrawal online.** `POST /api/v1/orders/:id/withdrawal` (owner: the purchase cookie, email recovery, or a claimed account) records the notice. The customer gets an email acknowledgement and deferred delivery is held. The answer says whether the notice is within the period, after it, or after a consented delivery. The refund itself is made in HCG ERP through HCG Payments, never by the Store.
- **Notices.** Each notice is emailed, and its sending (not its content) is recorded in `order_events`:
  - `licence-revoked` on a full refund or a lost dispute, with the reason, a statement that app data is not deleted, encrypted or locked, and how to ask for a correction;
  - `refund-confirmed`, when nothing had been delivered;
  - `licence-delivered`, for deferred orders;
  - `withdrawal-received`.
- **Blocker: email.** The mailer has only `none` and `test-capture`. A confirmation on a durable medium is a legal condition before the right of withdrawal can lapse. So **an approved transactional mail service is a launch blocker**, not just a recovery feature.
