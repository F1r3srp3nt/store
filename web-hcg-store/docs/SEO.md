# Search and social metadata (STORE-SEO-001)

Status: **prepared 17 Dec 2026 on `claude/store-seo-001` (from production `main` a763e85), not merged, not deployed.**
Search indexing stays off in production until the founder approves it (§9). Nothing here changes payments, licensing,
withdrawal handling, customer delivery, the Founding campaign, or the A1-W1/A1-W2 qualification pairs: the branch does
not touch `server/src/offer-windows.ts`, the HCG Payments client, `offers.json` or any contract.

Having metadata does not mean a page is indexed. Indexing is only confirmed by Google Search Console and Bing Webmaster
Tools after production allows it (§8).

## 1. Baseline audit (production, 17 Dec 2026, before any change)

Production: Fly.io app `hcg-store`, `main` a763e85. Measured from this session's cloud container with `curl` and a
headless Chromium (desktop 1440×900, mobile Pixel 7). These are lab measurements, not Core Web Vitals field data: the
site is not indexed, so Chrome UX Report has no data for it.

| Area | Finding | Effect |
| --- | --- | --- |
| Indexability | Every page sends `X-Robots-Tag: noindex, nofollow` and `<meta name="robots" content="noindex, nofollow">` | **Nothing can be indexed.** Deliberate: the production image is built without `VITE_ALLOW_INDEXING=true` ([DEPLOYMENT.md](DEPLOYMENT.md)) |
| robots.txt | `User-agent: * / Disallow: /` | Crawlers may not fetch any page, so they do not even see the noindex |
| sitemap.xml | `200 text/html`: the app shell, not a sitemap | A soft 200; no sitemap exists |
| Status codes | Unknown paths (`/does-not-exist`), draft products (`/apps/hcg-ads`), `/checkout`: **200** with the app shell | Soft 404s; the app shows "Page not found" but the status says the page exists |
| Duplicates | `/apps/hcg-lifeos/` (trailing slash) answers 200; the short link `/lifeos` answers 200 and redirects only in JavaScript | Several URLs for one page |
| Canonical | None in the server HTML; added by JavaScript only in an indexable build | — |
| Server-rendered head | Product pages: title, description, `og:*`, `twitter:*`. LifeOS: `<title>HCG LifeOS · HCG Store</title>` and `og:title` "HCG LifeOS", while the page itself sets "HCG LifeOS: Your life. Your world. Your progression." Store pages (`/`, `/apps`, `/getting-started`) all get the generic "HCG Store" head | Previews and the rendered page disagree |
| Structured data | HCG Mail: `SoftwareApplication` with a 0 NOK Offer (free, published). LifeOS and every other page: none. No `Organization`, `WebSite` or `BreadcrumbList` | — |
| Content without JavaScript | `<div id="root"></div>` and "HCG Store needs JavaScript to show the catalogue." | Google renders JavaScript; crawlers and previews that do not see nothing |
| Social image | LifeOS `og:image` is the banner, 2000×667 (3:1) WebP, with no width, height or type | Cropped at the sides on 1.91:1 cards (§7); some platforms handle WebP poorly |
| Rendered pages | One `<h1>` per page, ordered headings, every `<img>` has `alt`, most images `loading="lazy"`, no horizontal overflow at either size | Good |
| HTTPS | `http://` → 301 → `https://` | Good. `www.store.…` not checked: this environment may not reach it |
| Private pages | `/account`, `/library`, `/release-manager`, `/control-center` answer 200; noindex today only because the whole site is noindex. `/account`, `/library` and `/checkout/return` would have become indexable with indexing switched on | Must be fixed before indexing (done, §4) |
| Build-time sitemap (unused today) | Would list draft products, superseded products and `/apps/<slug>/releases` for products with no release | Fixed (§4) |
| JavaScript | One bundle: 852 KB, 307 KB compressed (Brotli). CSS 46 KB compressed | Main remaining performance cost |

Lab load times on production (largest contentful paint, ms, desktop / mobile): home 2976 (first, cold load) / 1220;
`/apps` 764 / 644; LifeOS 880 / 672; HCG Mail 740 / 760; Getting started 748 / 788. Layout shift (CLS) ≤ 0.031
everywhere except HCG Mail (0.071 desktop, 0.067 mobile; under Google's 0.1 "good" threshold). The raw measurements
were delivered with the STORE-SEO-001 report, not committed. Nothing on this branch changes images or the bundle, so it has no
performance effect beyond a few hundred bytes of head.

## 2. Architecture: one module, catalogue overrides

`src/domain/seo.ts` decides every page's title, description, canonical path, social image and structured data. The
server (`server/src/product-head.ts`), the build (`build/hosting-plugin.ts`: robots.txt, sitemap.xml) and the browser
(`PageMeta`) all use it. There is no separate SEO database: products carry an optional `seo` block in
`catalogue/products.json`.

| Field | Default without an override | Override (`seo`) |
| --- | --- | --- |
| Title | Released: `<name>: <landing headline>`. Announced: the showcase social title. Otherwise the name. Then ` · HCG Store` | `seo.title`, used as written (≤ 70 characters) |
| Description | Released: tagline + version + platforms (+ "Free download" when free). Announced: showcase social description. Otherwise the summary | `seo.description` (50–170 characters) |
| URL / canonical | `/apps/<slug>`. Canonical only in an indexable build | — |
| Social image | Landing `ogImage` (1200×630) → artwork cover | `seo.image` {src, width, height, alt} |
| Category | Mapped from the catalogue category (e.g. communication → CommunicationApplication) | `seo.applicationCategory` |
| Language | `en` (`<html lang>`, `og:locale en_GB`, JSON-LD `inLanguage`) | — |
| Indexing | Public products are indexable; drafts have no page; superseded products are noindex | `seo.noindex` |

`validateCatalogue` rejects SEO text that states a price, a currency, a date, a rating, reviews, download counts or a
ranking, and SEO metadata on draft products. Prices and availability come only from HCG Payments and HCG Store's
release records, never from fixed text.

Structured data, by page:

| Page | JSON-LD |
| --- | --- |
| `/` | `WebSite`, `Organization` (Hakmi Capital Group; name only: no logo or URL until the founder confirms which to use) |
| Product, released | `SoftwareApplication` with version and operating systems from the live publication; `Offer` (price 0 NOK) **only** when the edition is free; `BreadcrumbList` |
| Product, announced (showcase) | `SoftwareApplication` without `offers`, `softwareVersion` or availability; `BreadcrumbList` |
| Product, other | `BreadcrumbList` only (no claim that software exists to use) |

Never emitted: `aggregateRating`, `review`, `Product` with `Offer` for a product that cannot be bought, `PreOrder` or
`PreSale` availability, `priceValidUntil`, campaign dates. Consequence: Google's software rich result needs `offers` plus
`aggregateRating` or `review`, so **LifeOS will not get a software rich result until it is on sale and has genuine
ratings**. That is the honest outcome; breadcrumbs remain eligible.

## 3. HCG LifeOS metadata

| | Value |
| --- | --- |
| Title | **HCG LifeOS – Gamify Your Life \| RPG Productivity for Mac** (56 characters; as suggested in the brief) |
| Description | **Turn your ambitions into quests, earn XP and level up as you finish them. HCG LifeOS is a local-first productivity RPG for Mac, preparing for release.** (150 characters) |
| Category | `LifestyleApplication` |
| Social image | The official banner for now; a 1200×630 card is proposed for approval (§7) |

**Why the description differs from the suggested one.** The suggestion said "develop skills and track your wellbeing".
Neither appears on the LifeOS page or in its feature list (quests, realms, XP, levels, achievements, local-first,
offline, export). The description may only say what the page says, so those two claims were replaced by "level up" and
"preparing for release", which also keeps an announced product from reading as available. If LifeOS gains a skills or
wellbeing feature, add it to the page first, then to the description.

**Search intents, checked against the page.**

| Intent from the brief | Supported by the page? | Used |
| --- | --- | --- |
| gamify your life, real-life RPG, RPG task manager, quest-based task management | Yes (quests, missions, XP, levels, PIP) | Title, description |
| Mac productivity, offline productivity | Yes (native macOS 14+, local-first, works offline, no account) | Title, description |
| personal progression, personal development | Yes ("develop your capabilities", progression ledger, achievements) | Page text |
| AI-assisted task planning | **No.** The page says "LifeOS itself calls no AI"; you can paste a list from an AI assistant. Priority Planning is a local planning engine, not AI | Not used, and must not be |

**Keyword evidence (17 Dec 2026, web search, no search-volume data).** No keyword-volume tool is available to this
session, so no volume is claimed. What the results show: the "life RPG" / "gamified to-do" space is crowded with
iPhone-first apps (App Store listings such as Taskadia, taskQu3st, Do It Now, Quest Leveling, LifeForge), several of
them subscription-based, and few presented as native Mac apps. The defensible angle is therefore **native Mac +
local-first / offline / no account + one-time purchase**, which the title and description lead with. Volumes should be
checked with Google Search Console query data once indexed (§8), or the Google Ads Keyword Planner (needs an Ads
account: founder decision).

**Not to be advertised as available:** experimental 3D PIP, future AI integrations, HCG Worlds, the iPhone Companion,
sync, PIP wardrobe and LifeOS Pets. The page and the no-JavaScript content show each roadmap item with its own label
("In development · separate app", "Founders Beta · experimental", "Prototype", "Planned").

**FAQ (proposal, not built).** The brief asks for an FAQ. The LifeOS page has none, and adding one changes the
approved presentation, so it is left for the founder. Note that Google shows FAQ rich results only for well-known
government and health sites, so an FAQ helps readers, not rich results. Suggested questions, each answerable from
the page today: Does LifeOS need an account? Does it work offline? Which Macs does it run on? Is it a subscription?
What is the difference between the Founding Edition and the Founders Beta? Does LifeOS use AI? When can I buy it
(answer: when HCG opens pre-orders; no date)?

## 4. Technical changes on this branch

- **Status codes.** Unknown paths, draft products, unknown sub-pages and `/checkout` answer **404** (with
  `noindex`). The app still renders its own "Page not found" page. Every route in `src/App.tsx` is known to the server;
  a unit test fails if a new top-level route is added without telling the server (`STOREFRONT_ROUTES`).
- **Redirects (301).** `/lifeos` (any catalogue short path, any letter case) → `/apps/hcg-lifeos`, query kept. Trailing
  slash → no trailing slash. The Location header is always a path on this site, built from the still-encoded request
  path (`/%2F%2Fevil.example/` → `/%2F%2Fevil.example`; tested).
- **Head.** Server-rendered title, description, canonical (indexable builds only), `og:*` including image type, size
  and alt, `twitter:*`, and JSON-LD for product and store pages. Client and server titles now agree.
- **No-JavaScript content.** Product pages replace the generic `<noscript>` text with the page's own content: name,
  headline, description, release stage, features with their status, platform statement, roadmap with labels. Nothing
  is added that the page does not show, and no prices (HCG Payments is the source of truth for those).
- **Private paths** (`/account`, `/library`, `/checkout`, `/control-center`, `/release-manager`, `/api/`, `/auth/`,
  publishing, test checkout, and the purchase paths of the commerce branch): `X-Robots-Tag: noindex, nofollow` on every
  response, in every build, and `noindex` in the page. **Robots directives are not access control**: every one of
  these paths still checks the session on the server, unchanged.
- **robots.txt** (indexable build): `Allow: /`; `Disallow` for `/api/`, `/auth/`, `/repo-api/`, `/publishing`,
  `/test-checkout`, `/control-center`, `/release-manager`; `Sitemap:`. Account and library pages are *not*
  disallowed, so crawlers can see their noindex. Non-indexable builds keep `Disallow: /`.
- **sitemap.xml** (indexable build only; 404 otherwise): `/`, `/apps`, `/getting-started`, every public product page,
  and `/apps/<slug>/releases` only when the product has a release. No drafts, superseded products, private paths or
  `<lastmod>` (HCG Store has no reliable modification date, and an invented one misleads). The server builds it from
  the live catalogue and publications; the static build uses the same function.

## 5. Verification

- `npm run check`: catalogue valid, typecheck, **464/464** unit tests, build.
- New tests: `server/test/seo.test.ts` (8: statuses, redirects, open-redirect guard, private noindex, robots, sitemap,
  canonical, LifeOS JSON-LD without Offer, no-JavaScript content, non-indexable build unchanged) and
  `src/domain/seo.test.ts` (7: every public product's metadata free of prices/dates/ratings, no Offer without a free
  delivered release, LifeOS claims present on the page, drafts excluded, robots, catalogue guard, route coverage).
- End-to-end (`playwright`): 78 passed, 2 skipped (env-gated), 1 failed under full-suite load and passed when its spec
  was rerun alone (10/10), 8 did not run after it.
- Local production-like run: an indexable production build (`VITE_DEPLOY_ENV=production`, `VITE_ALLOW_INDEXING=true`)
  served by the HCG Store server with the real catalogue. Every sitemap page (14) has exactly one canonical, valid
  JSON-LD (`@context`, breadcrumb positions and URLs, required SoftwareApplication fields) and no rating, review,
  price or availability property. `/zz` → 404 + noindex; `/apps/hcg-ads` → 404; `/lifeos` and `/apps/hcg-lifeos/` →
  301; `/account` and `/api/v1/health` → noindex.
- **Not done here:** Google's Rich Results Test and Schema Markup Validator need a public URL or a pasted snippet in a
  browser; run them after deployment (§8). Performance after the change was not measured on production; local
  timings are not comparable with the production baseline.

## 6. Ecosystem links (proposal for the corporate site and HCG News)

The Store stays the commercial destination: corporate and news pages link to the Store product page
(`https://store.hakmicapitalgroup.com/apps/hcg-lifeos`) instead of repeating its description. Suggested: a "Products"
link from the corporate site to `/apps`; a link from each HCG News article about a product to its Store page; the
Store footer links back to the corporate site once its public URL is confirmed. Use different wording on each domain
(news: what happened; corporate: who HCG is; Store: what the product does and costs). No change was made to those
sites.

## 7. Social previews

Simulated 1.91:1 link cards (desktop and mobile) built from the LifeOS page's `og:` tags were delivered with the
STORE-SEO-001 report (not committed). They are simulations, not captures from real platforms.
The current banner is cut off at the sides ("HCG Life…"). A candidate **1200×630 JPEG** (82 KB) made only from the
official banner, centred on its own edge colour with nothing added, was delivered
with the same report. It is **not** committed: publishing it needs founder approval. Once
approved: add it under `public/media/products/hcg-lifeos/` and set `seo.image` (src, 1200, 630, alt).

## 8. Search engine registration (founder, after indexing is allowed)

No account was connected, no DNS record was changed and no tracking was added.

1. **Google Search Console** → Add property → **Domain** `hakmicapitalgroup.com` (needs a DNS TXT record:
   founder's DNS, separate approval) or **URL prefix** `https://store.hakmicapitalgroup.com/` (verify with an HTML file
   or meta tag: needs a small Store change, or DNS). Domain verification covers all subdomains and is recommended.
2. Sitemaps → submit `https://store.hakmicapitalgroup.com/sitemap.xml`. Expect "Success" and 15 discovered URLs.
3. URL Inspection → `/apps/hcg-lifeos` → "Test live URL" → check "Page can be indexed", the rendered HTML and the
   detected structured data (Breadcrumbs). Then "Request indexing" for the home page and LifeOS.
4. Rich Results Test (search.google.com/test/rich-results) and validator.schema.org on the LifeOS URL: expect valid
   `BreadcrumbList` and a `SoftwareApplication` reported as not eligible for the software rich result (no offers or
   ratings, by design).
5. **Bing Webmaster Tools** → Import from Google Search Console (simplest), or add the site and verify with DNS
   (CNAME) or a file. Submit the same sitemap. IndexNow is optional and not set up.
6. Monitoring: Search Console → Pages (indexed / not indexed and why), Performance (queries, impressions, clicks,
   CTR, position), Core Web Vitals (field data appears once Chrome has enough visits), Enhancements (Breadcrumbs).

**Privacy-conscious reporting.** Search Console and Bing report aggregated search data from the search engine's side;
they add no script, cookie or tracking to the Store. Report monthly: indexed pages, impressions, clicks, CTR, top
queries, and the queries that led to LifeOS. Conversion (search visit → pre-order) is not measured: that would need
on-site analytics, which needs a separate founder decision and a privacy review. No analytics was added.

## 9. Founder actions and proposed deployment sequence

Founder decisions:

1. Approve or change the LifeOS title and description (§3).
2. Approve the 1200×630 social card, or supply one (§7).
3. Approve switching production indexing on (`VITE_ALLOW_INDEXING=true` in the production build). This is what makes
   the Store visible to search engines; everything else is preparation.
4. Choose Search Console verification (DNS TXT: needs DNS approval; or URL prefix) and connect the accounts (§8).
5. Optional: the FAQ (§3), the corporate and news links (§6).

Sequence (each deploy is a separate founder approval; payments, campaign and downloads stay as they are):

1. Review and merge `claude/store-seo-001` into `main`, deploy. Production **stays noindex**. Verify: 404s, 301s,
   private `X-Robots-Tag`, product heads, `/sitemap.xml` 404, robots `Disallow: /`.
2. If approved, a one-line change sets `VITE_ALLOW_INDEXING=true` in the `Dockerfile` (production build); deploy.
   Verify: no `noindex` on public pages, canonical present, robots `Allow`, sitemap lists 15 URLs, private pages still
   noindex.
3. Search Console and Bing setup, sitemap submission, URL inspection (§8).
4. Two to four weeks later: first report (indexed pages, queries).
5. The commerce branch (`claude/store-legal-readiness`) merges independently of this one. When both reach `main`,
   add its public routes (for example the legal pages) to `STOREFRONT_ROUTES` and `SITE_PAGES`; the route-coverage
   test points at any route that is missing.

Rollback: revert the merge commit and redeploy; or, for indexing only, remove `VITE_ALLOW_INDEXING` and redeploy
(Search Console's Removals tool hides URLs quickly if needed).
