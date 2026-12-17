# HCG LifeOS commercial presentation (STORE-LIFEOS-SHOWCASE-001)

Status: **prepared for founder review. Not merged, not deployed, not pushed.**
Branch: `claude/lifeos-presentation`, created from production `main` at `1768176`. It contains only presentation work:
no payment, licensing, security or legal changes.

## 1. Why the live LifeOS page is old (root cause)

Observed on 17 Dec 2026:

| Check | Finding |
| --- | --- |
| What production runs | The Fly.io app `hcg-store` serves `main` at `1768176` (`/hcg-build.json`, built 30 Nov 2026). |
| Where LifeOS copy comes from | `catalogue/products.json` is bundled into the JavaScript at build time. The live bundle still holds the old LifeOS text ("Gamified, local-first", "Version 0.2.0") and no showcase, Founding or pre-order strings. |
| Caching | `index.html` is served `no-cache`, and assets are content-hashed. A browser cache cannot explain it. |
| Store-managed page overrides | `/api/public/v1/product-pages` lists only `hcg-mail`. There is no LifeOS override. |
| Offers | `/api/public/v1/offers/hcg-lifeos` returns 404. That endpoint does not exist on `main`. |
| Where the new page lives | Only on `claude/store-legal-readiness`, 118 commits ahead of `main` and interleaved with commerce, licensing and legal work. It was never merged, so it was never built or deployed. |

**Cause:** the redesigned LifeOS page was never merged to `main`, so no production build contains it. Nothing is stale in
a cache or a database.

## 2. What this branch changes

All content stays in the existing architecture. There is no second catalogue and no hard-coded product record.

- **Catalogue** (`catalogue/products.json`, `hcg-lifeos`):
  - new summary and description;
  - `developmentStatus: "release-preparation"`, shown as "Preparing for commercial release";
  - a `showcase` block (hero, story chapters, worlds, Founding Edition, roadmap, availability);
  - genuine screenshots in `media`.
  - LifeOS has no release, so it is not marked as released.
- **Prices** come only from the server's offer registry (`server/data/offers.json`). It holds two offers with the new
  status `announced`:
  - `lifeos-founding-player`, "Founding Edition", 699 NOK;
  - `lifeos-standalone`, "Standard Edition", 999 NOK.
  - Both are one-time purchases. Neither has a campaign date: `windowAuthority: "hcg-payments"`.
  - Every sale path on the server still requires `approved-for-sale`, so an announced offer can never be listed, checked
    out or granted (`server/test/announced-offers.test.ts`).
- **Page** (`src/pages/ProductShowcase.tsx`, `src/styles/showcase.css`):
  - Hero: the official banner and icon, the directed headline and description, three facts and the pricing panel.
  - Story: "Turn your ambitions into quests", "Build your personal operating environment", "Make progress visible",
    "Choose your world" (Cyber Empire, Fantasy Kingdom, Executive Mode, each with a genuine screenshot) and
    "Your data. Your control."
  - The screenshot gallery, using the existing gallery and lightbox.
  - The Founding Edition: what is confirmed, what is confirmed before pre-orders open, and what it is not (not the
    Founders Beta).
  - "The future of LifeOS", with each item labelled In development, Founders Beta or Planned, and no dates.
  - Availability.
- **Pre-order control.** The page never decides this state itself. It shows only what HCG Store's server decides
  (`commerce`):

  | Server state | Control |
  | --- | --- |
  | No server, 404, error, or no `commerce` in the response (today's production) | Disabled, dashed "🔒 Pre-order opening soon" with "Nothing can be bought or charged yet". Announced prices. |
  | `coming-soon` | As above, with the server's reason. |
  | `preorder-open` naming a listed offer | "Pre-order Founding Edition · 699 NOK", linking to `/buy/hcg-lifeos?offer=lifeos-founding-player` (the existing guest checkout on the commerce branch). |
  | `preorder-unavailable` | Disabled "Pre-orders temporarily unavailable", with the reason announced as a status. |
  | `founding-expired` | "The Founding Edition offer has ended". 699 NOK is no longer shown. Disabled "Standard Edition opening soon". |
  | `preorder-open` / `available` for the Standard offer | "Pre-order Standard Edition · 999 NOK" or "Buy Standard Edition · 999 NOK". |

- **Discover card.** It shows the new summary, "Preparing for commercial release", and the line
  "Announced · Founding 699 NOK · Standard 999 NOK".
- **Short link.** `/lifeos` redirects to `/apps/hcg-lifeos`.
- **Small shared fixes:**
  - long status pills wrap instead of overflowing at 320 px;
  - the screenshot viewer returns focus to the thumbnail that opened it, which also helps HCG Mail's gallery.

## 3. Screenshots

These come from the LifeOS session's delivery LIFEOS-MEDIA-001. They are 24 captures of the 1.0 release candidate
(build 1.0.0 (4)) with an invented demonstration dataset, and every SHA-256 checksum was verified. Nine are used:

- seven screens in Cyber Empire: Progression, Quest Board, Daily Missions, Command Deck, Priority Planning, Realm Map,
  Projects and Goals;
- the Quest Board in Fantasy Kingdom and in Executive Mode.

`scripts/lifeos-screenshots.py` re-checks the checksums, **crops only** (nothing is retouched) and writes WebP and AVIF
at 1600 and 960 px. The crops keep the following release-candidate wording out of view:

- the sidebar's Quest Registry;
- "HCG Connect not configured", Connections and Import Pack on the Command Deck;
- the "AI briefing" row on Daily Missions;
- the "district of HCG work" description and the "World Map" title on the Realm Map;
- the "sync as before" note on Priority Planning.

**Publication gate.** This Store repository is public, so pushing the screenshot commit publishes the
images. They therefore sit in their own commit, which needs the founder's approval to publish. Without that commit, the
page still works: each world shows a themed panel marked "Screenshot of this theme coming soon".

**Publication record (17 Dec 2026).** The founder approved publication at 08:22:01Z. The screenshot commit was first
pushed at 08:22:35Z (`claude/lifeos-presentation`), merged in PR #49 and deployed in `dc1a4cf`. No earlier push
carried the images, so there is no discrepancy. LifeOS confirmed that all nine show only synthetic demonstration data.

## 4. Verification (17 Dec 2026)

- `npm run check`: catalogue valid (19 products), typecheck, **449/449 unit tests**, build and the secret scan all pass.
- `npm run build && npm run build:fixture && npm run test:e2e -- --trace off`: **87 passed, 2 skipped**. The 2 skips
  are the documentation-screenshot captures, which run only with `HCG_CAPTURE_SCREENSHOTS=1`.
- Server:
  - announced offers are not listed in `/api/v1/offers`;
  - checkout with an announced offer id answers 404;
  - the product access view does not offer them;
  - the shipped registry has no offer approved for sale.
- Page, for each state in the table above:
  - no `/buy` link and no request other than GET in any inactive state;
  - clicking or pressing Enter on the inactive control does nothing.
  - The browser test repeats this at 1440, 820 and 390 px, with no horizontal overflow.
- axe-core (WCAG 2.1 AA and best practice): no violations on `/apps/hcg-lifeos`, `/apps` or `/`, at 1440 and 390 px.
- Other products and Store Manager: their existing unit and end-to-end tests pass unchanged.

## 5. Dependencies and integration plan

- **This branch needs nothing from `claude/store-legal-readiness`.** On `main`, the public offers endpoint does not
  exist, so the page always shows the inactive state.
- **Integration order:**
  1. Founder review.
  2. Merge `claude/lifeos-presentation` into `main`.
  3. Merge `main` into `claude/store-legal-readiness`. Expected conflicts, resolved in favour of this branch's
     presentation content and the commerce branch's hooks:
     - `ProductShowcase.tsx`
     - `schema.ts`
     - `catalogue.ts`
     - `account/api.ts`
     - `showcase-offers.ts`
     - `server/data/offers.json`
     - `products.json`
  4. On the commerce branch, use the offer titles "Founding Edition" and "Standard Edition".
- **Done (17 Dec 2026, founder-approved).** Steps 1–4: `main` (`a763e85`) was merged into
  `claude/store-legal-readiness`. The presentation content won every conflict and the commerce hooks were kept:
  - The page, styles, catalogue entry, showcase schema and validation, and `showcase-offers.ts` are `main`'s. The old
    commerce-branch LifeOS page and its tests are gone (the illustrative quest demo, the promotional art and the
    social card carrying the superseded names "Founding Player Edition" and "Lifetime License").
  - Kept from the commerce branch: the guest checkout routes, the offer fields (`customerTypes`, `tax`, `licence`,
    `legalDocuments`, `preorder`), campaign authority and the free interest registration. Interest registration is
    now on this page, shown only when HCG Store's server offers it.
  - `social.ogImage` is optional. The server-rendered head falls back to the approved banner.
  - The offer titles are "Founding Edition" and "Standard Edition", in the shipped offers and the test fixtures.
  - The pre-order journey e2e (`e2e/lifeos-preorder.spec.ts`) runs against this page. Its screenshots in
    `docs/qualification/lifeos-preorder/` were recaptured.
- **What the commerce branch adds later:** the `/buy/:product` guest checkout, the public offers endpoint with the
  server's `commerce` decision, and HCG Payments campaign authority. Until those are approved and deployed, the
  "Pre-order" link never appears.

## 6. Blockers and open items

| Item | Owner |
| --- | --- |
| Approve publishing the nine LifeOS screenshots (the repository is public) | Founder |
| Confirm the Founding Edition copy: lifetime licence and the FOUNDING PLAYER title and crown are confirmed by LifeOS; campaign dates, delivery date, updates and refund terms are shown as "confirmed before pre-orders open" | Founder, LifeOS, HCG Payments |
| Push `claude/lifeos-presentation` (needs explicit permission) | Founder |
| Production deployment (section 7) | Founder |
| Pre-orders, campaign activation and live payments: **not part of this work** and still off | Founder, separately |

## 7. Presentation-only production deployment plan (for separate approval)

1. Merge `claude/lifeos-presentation` into `main`. This brings no migrations, no new secrets and no new environment
   variables.
2. Deploy `main` the usual way: *Actions → Deploy Store server to Fly.io → `deploy`*, or `fly deploy` from the Mac.
3. Check production:
   - `/hcg-build.json` shows the new commit;
   - `/apps/hcg-lifeos` shows "Pre-order opening soon", disabled;
   - `/api/v1/offers` lists no LifeOS offer;
   - HCG Mail and the other product pages are unchanged.
4. Rollback: `fly deploy --image <previous image>` (`fly releases --app hcg-store --image`). No database restore is
   needed.

Payments, pre-orders, downloads and the Founding campaign stay off throughout.
