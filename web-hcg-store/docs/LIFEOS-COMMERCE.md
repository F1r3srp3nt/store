# HCG LifeOS: commercial presentation and licensing (mission STORE-LIFEOS-001)

**Status (13 December 2026): prepared for founder review. Nothing is for sale, nothing can be downloaded, and the
redesigned page is not in production.** The page is on branch `claude/stoic-meitner-gqcok1` (preview builds only).
Merging publishes it to store.hakmicapitalgroup.com (GitHub Pages), so a merge is itself a founder decision.

## What was built

| Area | What exists now | Where |
| --- | --- | --- |
| Showcase page | Pre-release presentation for an announced product without a release: hero with the founder's artwork shown whole, positioning, 12 features with status labels, illustrative demo, standalone/connected/FR33D0M, licensing, organizations, platform and development | `src/pages/ProductShowcase.tsx`, `src/styles/showcase.css`, catalogue `showcase` (schema `ShowcaseSchema`) |
| Prices | Two **announced** offers in HCG Store's offer registry, never purchasable: Founding Player Edition 699 NOK (until 1 Jan 2027 00:00 Europe/Oslo) and Lifetime License 999 NOK (from that instant) | `server/data/offers.json`, [PAYMENTS.md](PAYMENTS.md#offer-status-and-availability-window) |
| Expiry | Server-enforced from **HCG Payments' window** (`GET /v1/store-orders/offers`; founder direction 16 Dec 2026): the founding offer leaves every listing and checkout answers 410 at HCG Payments' end, applied with the Store's clock. Unavailable or inconsistent data: never sold, no date shown. No countdown, no per-visitor timer, no reset | `server/src/offer-windows.ts`, `offerWindow`/`offerOnSale` in `server/src/registry.ts`; tests in `server/test/payments-offer-windows.test.ts` and `server/test/offer-windows.test.ts` |
| Public offers API | `GET /api/public/v1/offers/hcg-lifeos` (CORS `*`, 60 s cache): announced and current offers with `serverTime` and `purchasable` | `server/src/app.ts` |
| Static hosting | GitHub Pages has no server: the page shows the same registry bundled at build time, windowed by the visitor's clock (display only; checkout does not exist there) | `src/domain/showcase-offers.ts` |
| Social | 1200×630 card (the whole artwork on its own edge colour), social title and description, canonical URL, SoftwareApplication data without version or offer; on Pages, `apps/hcg-lifeos.html` and `lifeos.html` carry that head | `server/src/product-head.ts`, `build/hosting-plugin.ts` (`staticProductPages`) |
| Short link | `https://store.hakmicapitalgroup.com/lifeos` → `/apps/hcg-lifeos`, query string kept (UTM). Store server: HTTP 301. Pages: the app forwards. | `server/src/app.ts`, `ShortLinkPage` |
| Artwork | Originals kept losslessly in `assets/products/hcg-lifeos/` (`showcase.png`, `pip.png`); web renditions only resized by `scripts/product-art.py` | `public/media/products/hcg-lifeos/` |

The page uses only the existing Store infrastructure: catalogue, offer registry, HCG Store checkout, HCG Connect
identity and HCG central entitlements. No second payment, identity or licensing system was added.

## Pricing rules the page follows

- 699 NOK is shown as the **Founding Player Edition** price, "through 31 December 2026". The date is computed from
  the offer's `availableUntil` in Europe/Oslo, not written in the page.
- 999 NOK is shown only as the **planned regular price from 1 January 2027**, never as a previous, "was" or crossed-out
  price, and the page says so in words.
- Subscriptions, organisational licences and Founding Technology Partnerships are shown **without prices**
  ("Price pending approval"). No subscription offer exists in the registry (a test enforces this).
- The purchase button reads "Purchasing opens after approval" and is disabled. It can only become active when the
  server returns `purchasable: true`, which requires `approved-for-sale`, an open window, an approved current release
  and checkout being available. An `announced` offer can never be bought (checkout answers 404).
- The catalogue (public) holds no prices: the showcase references offer IDs only (a test enforces this).

## Licensing model (proposal for founder approval)

| Licence | Offer | Status |
| --- | --- | --- |
| Founding Player (perpetual, standalone, macOS) | `lifeos-founding-player`, 699 NOK, until 2027-01-01 00:00 Oslo | announced |
| Regular perpetual (standalone, macOS) | `lifeos-standalone`, 999 NOK, from 2027-01-01 00:00 Oslo | announced |
| Monthly / annual subscription | none (prices not approved) | to be decided |
| Organisational licences | none (negotiated, not public) | to be decided |
| Founding Technology Partnerships | none | to be decided |
| FR33D0M premium integration | separate product/entitlement, not included in LifeOS | future, subject to security and operational qualification |

Both perpetual offers grant the product's default entitlement (`hcg.lifeos`, `edition: default`). Before either can
be approved for sale, HCG must decide what the perpetual licence covers over time (e.g. all 1.x updates, or
"same-major", which the Store already supports as an update policy).

## Optional accounts, purchase, recovery and offline use (investigation)

**Finding.** In today's Store, buying requires an HCG Connect session (`POST /api/v1/checkout` answers 401 without one)
and ownership is recorded centrally per HCG account. The LifeOS Mac app has **no licence check at all**: "activation"
in the LifeOS source means HCG Connect sign-in for sync. So "no mandatory account" is true for *using* LifeOS, but
today there is no way to tie a purchase to an app without one.

**Recommendation (uses only existing systems):**

1. **Account at purchase, not in the app.** Buying uses the HCG account the Store already requires (one identity, one
   payment path, one entitlement ledger). The app itself never asks the buyer to sign in.
2. **Offline licence file.** After purchase, the Store's Library offers a signed licence file (e.g. a compact JWS with
   `sub`-free claims: licence ID, product `hcg.lifeos`, edition, update policy, issue time), signed by a key HCG holds
   on the Store server. The app verifies it **offline** with the public key it ships with, and stores it locally.
   No phone-home is needed to use LifeOS.
3. **Recovery.** Sign in to the Store and download the licence file again from the Library; refunds or chargebacks
   revoke the central grant, and a revocation list can be checked opportunistically when the app is online (never
   blocking offline use).
4. **HCG Connect stays optional** in the app. A signed-in user may also activate by signing in, but it is never required.

**Not implemented** (needs founder approval and a LifeOS app change): licence-file issuance in the Store server,
the signing key and its custody, and offline verification in the LifeOS app. A guest checkout (no HCG account at all)
would need a second identity and licensing system and is therefore **not** recommended.

## Qualification before any transaction (§10)

Each item must pass and be recorded before an offer is moved from `announced` to `approved-for-sale`.

| Check | Current state |
| --- | --- |
| Payment processing | Only the TEST provider and HCG Payments in test mode exist; no live provider is approved ([PAYMENTS.md](PAYMENTS.md)). **Blocked.** |
| VAT (Norwegian MVA, and VAT for EU buyers) | Not configured. Consumer prices in Norway must include VAT; sales of digital services to consumers in the EU need EU VAT (for a Norwegian seller, typically through the non-Union OSS scheme). Needs HCG's accountant. **Open.** |
| Receipts | TEST receipts exist (`/api/v1/account/receipts/<id>`); live receipt content (seller, organisation number, VAT) not defined. **Open.** |
| Licence issuance | Central grants via the outbox exist; offline licence file does not (see above). **Blocked.** |
| Download authorisation | Implemented (`/api/v1/downloads/<file>` re-checks ownership on every request); downloads disabled by policy. Ready to qualify. |
| Artifact integrity | SHA-256 per file recorded at import and re-verifiable (`verify-checksums`). No LifeOS artifact imported yet. |
| Signing and notarisation | Developer ID signing and notarisation of the LifeOS release build must be verified (`signing-verification` CLI). Not done. **Blocked.** |
| Supported macOS / hardware | Development target macOS 14 (source). Must be confirmed on the qualified artifact (minimum OS in `Info.plist`, architectures arm64/x86_64). **Open.** |
| Licence recovery | Library re-download proposed above; not implemented. **Blocked.** |
| Offline operation | LifeOS is local-first; offline use with a licence is not implemented. **Blocked.** |
| Refund and cancellation terms | Consumer right of withdrawal for digital content (angrerettloven § 22 bokstav n): needs express consent and acknowledgement at checkout; terms not written. **Open.** |
| Failed-payment behaviour | Implemented and tested in TEST mode (failed/pending checkouts grant nothing). |
| Settlement timing | Depends on the chosen provider. **Open.** |

## Content facts and their sources

- "The founder has installed and visually demonstrated the 0.3.0 macOS candidate": the founder's statement in the
  mission. **The LifeOS source on every pushed branch says 0.2.0**; the 0.3.0 candidate is not in the repository.
- Features shown "In final qualification" exist in the LifeOS source (Command Deck, Daily Missions, Quest Board,
  Priority Planning, Realm Map, quest hierarchies, XP ledger and levels, PIP, the golden-die random quest, export,
  local storage).
- **Twister** and **intelligent quest organisation** do not appear in any pushed LifeOS branch: both are labelled
  "Planned". Import is present in the Companion; on the Mac it must be confirmed at qualification.
- No screenshot is shown: the repository holds no screenshot of the public Release edition, and Founder Beta captures
  may contain private quests. Feature cards have a screenshot slot that appears only when a genuine screenshot with
  provenance is added to the catalogue.
- PIP: the official `pip.die.hold` frame (matches the approved character reference).

## Blockers and decisions for the founder

1. **Subscription price inside the artwork.** The supplied artwork shows "Subscription from 79 NOK/month", which is
   not approved and cannot be edited (the artwork must not be recreated). The page says next to it that subscription
   pricing is not approved and not offered, and the social card shows the same artwork. Supply a revised artwork, or
   approve the subscription price.
2. **0.3.0 candidate** not in the repository: push it (or its tag) so the platform claims can be checked against it.
3. **Twister and intelligent organisation**: confirm what they are and whether they ship in the first release.
4. **Partnership inquiry channel**: no approved public address or form; the button is disabled until one is given
   (catalogue `showcase.organizations.inquiry`).
5. **Licensing model**: approve the offline licence-file approach (or another) before any sale.
6. **§10 checklist**: payment provider, VAT, receipts, refund terms, signing/notarisation.
7. **Publishing the page**: merging the branch publishes the page and the announced prices to production.
8. **Social short link**: `/lifeos` works on both the Store server and GitHub Pages; confirm it as the official link
   for Instagram, TikTok and LinkedIn.

## Guest purchases and licences (mission STORE-COMMERCE-002)

Guests can buy LifeOS with an email address only once it is approved; HCG Connect is optional. The architecture, the
Store ⇄ HCG Payments contract and the offline licence format are in [GUEST-COMMERCE.md](GUEST-COMMERCE.md),
[contracts/hcg-store-payments-v1.md](contracts/hcg-store-payments-v1.md) and
[contracts/hcg-license-v1.md](contracts/hcg-license-v1.md). The LifeOS offers now list `customerTypes: guest, connected`
and still have no tax or licence terms, so they remain announced and not purchasable.
