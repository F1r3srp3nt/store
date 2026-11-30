# HCG Store: HCG Repo's payment provider for Sileo and Zebra

HCG Store is the commercial and entitlement authority for HCG Repo. Package managers sign in with HCG Connect through
HCG Store, see prices from HCG Store's offers, buy through HCG Store's checkout, list earlier purchases, and get
short-lived download grants for the exact `.deb` HCG Store approved.

**Status (28 Nov 2026): implemented on `main` and qualified against TEST servers, HCG Repo's commercial test suite and
HCG Payments (simulated Stripe). Not deployed, not advertised, no live payments.**
- Production still runs an older build: `https://store.hakmicapitalgroup.com/api/sileo/v1/` answers 404 until the next
  deploy. Both `/api/sileo/v1/` and the alias `/repo-api/v1/sileo/` are one implementation on `main`.
- The Studio's default availability is **Disabled**.
- HCG Repo (`main` 93f5c92) configures `[payment_provider] url = …/api/sileo/v1/` with `advertise = false`, so no
  `payment_endpoint` is published.
- Live payments do not exist. The server accepts `none`, the TEST provider or HCG Payments, and both payment providers
  run only in test mode.
- Public availability also needs `HCG_STORE_SILEO_PUBLIC_APPROVED=founder-approved` on the server.

## 1. Protocol (what the clients actually do)

The documentation sites `developer.getsileo.app` and `standards.tale.me` did not resolve from the build environment.
So the contract was taken from the clients' own source and is pinned by contract tests
(`server/test/sileo-provider.test.ts`):
- **Sileo** `c9f7015` (8 Oct 2024): `Sileo/Backend/Payment Manager/PaymentProvider.swift`, `PaymentAuthenticator.swift`,
  `PaymentPackageInfo.swift`, `PaymentManager.swift`.
- **Zebra** `e2f3c27` (15 Nov 2026): `Zebra/Tabs/Sources/Helpers/ZBPaymentVendor.m`, `JSONParsing/ZBPaymentVendor*.h`,
  `ZBDatabaseManager.m`.

| Step | Request | HCG Store answers |
|---|---|---|
| Discovery | `GET <repo>/payment_endpoint` (https only) | One line: `https://store.hakmicapitalgroup.com/api/sileo/v1/`. Published by HCG Repo, not by the Store. |
| Provider | `GET info` | `{ name, description, icon, authentication_banner: { message, button } }` |
| Sign-in | `GET authenticate?udid=&model=` in `ASWebAuthenticationSession` | HCG Connect PKCE sign-in, then `302 sileo://authentication_success?token=…&payment_secret=…` |
| Account | `POST user_info` `{ token, udid, device }` | `{ items: [package ids], user: { name, email } }` |
| Price | `POST package/<id>/info` (token optional), or `GET` from Zebra when signed out | `{ price: "€9.99", purchased: 0\|1, available: 0\|1 }` |
| Purchase | `POST package/<id>/purchase` `{ token, payment_secret, udid, device }` | `{ status: 1, url }` (the Store's checkout page), `{ status: 0 }` (already owned or nothing to buy), or `{ status: -1, error }` |
| Payment done | the checkout page links to `sileo://payment_completed` | Sileo and Zebra close the sheet; the next `info` shows `purchased: 1` |
| Download | `POST package/<id>/authorize_download` `{ token, version, repo, architecture, udid, device }` | `{ url }`: a single-use https grant |
| Sign-out | `POST sign_out` | `{ success: true }` |
| Errors | — | `{ success: false, error, recovery_url?, invalidate? }`. `invalidate: true` makes the client forget its token. |

Client behaviour the implementation relies on:
- Sileo asks for `package/<id>/info` **without a token** when signed out. The first version of this API answered 401,
  so Sileo would never have shown a price. It is fixed and tested.
- Sileo only calls the provider for packages tagged `cydia::commercial`. Free packages never reach it.
- Sileo's payment callback reports `success: false` even when the payment completed (a client quirk). The package page
  refreshes when it is reopened.
- `/repo-api/v1/sileo/` (the first path) remains an alias of `/api/sileo/v1/`.

### Repository Payment Specification v2 and Zebra

- **v2 is not implemented, and its content could not be checked here.** `standards.tale.me` did not resolve, and nothing
  about v2 has been assumed.
- **Current Zebra already works with this provider.** Zebra (master, Nov 2026) implements the same contract as Sileo:
  `payment_endpoint` discovery, the same endpoints, the `sileo://` callback scheme, `recovery_url`, `invalidate`, and the
  `GET` package-info optimisation, which is supported.
- The provider profile lists its protocols (`sileo-payment-provider-v1`). A v2 surface would be added under its own
  namespace without changing v1.
- **To evaluate v2:** allow `standards.tale.me` in the build environment, compare v2's endpoints and fields with the
  table above, and add contract tests before advertising it.

## 2. Security model

- **Credentials.** Sign-in uses HCG Store's existing HCG Connect PKCE flow (S256, state, nonce, one-time login
  attempts). Sileo receives HCG Store's own token and payment secret:
  - random values, stored only as SHA-256 hashes, never an HCG Connect token;
  - bound to a Store session and to the device, by an HMAC of the device identifier keyed with the Store secret. The
    identifier itself is never stored. Only the model, e.g. `iPhone14,2`, is kept for the account page;
  - valid for at most the session's absolute lifetime. They end with HCG session expiry, sign-out in Sileo, or
    revocation on the account page. Revocation also ends the bound session and any download grant not yet used;
  - a wrong `payment_secret` ends the credential. A missing one, sent by devices without a passcode, still has to pass
    the checkout page.
- **Purchases never grant.** `purchase` creates a server-priced checkout: the amount and currency come from the offer,
  and the channel and the version current at purchase are recorded. Only the payment provider's signed webhook grants
  the entitlement:
  - verified HMAC, a 5-minute tolerance, idempotent per event;
  - the amount and currency must match the checkout;
  - out-of-order refunds and disputes are remembered.

  The checkout page, `sileo://payment_completed` and Sileo's success screen grant nothing.
- **Downloads.** `authorize_download` checks, in order:
  - the credential is valid and on the same device;
  - the package's channel is active;
  - the `repo` is associated with HCG Store, in the profile and on the channel;
  - the architecture is distributed;
  - the account is entitled (paid: an HCG entitlement; sign-in packages: any signed-in account);
  - the downloads launch switch is on;
  - the update policy allows the version;
  - an approved, deliverable `.deb` matches that exact version (or its Debian revision) and architecture.

  The answer is an opaque 43-character grant:
  - valid 120 s (`HCG_STORE_DOWNLOAD_URL_TTL_SECONDS`);
  - good for at most 10 requests, so an interrupted download can resume with byte ranges (206/416) or be retried;
  - spent by one complete whole-file download;
  - bound to the artifact and its SHA-256, carrying no account or credential data.

  Every request re-checks the credential, the session, the entitlement and the file hash, so refunds and revocations
  apply immediately, even to a transfer in progress. Refusals carry a stable code: `link_expired`, `link_used`,
  `link_exhausted`, `not_entitled` or `signed_out`. When the grant is gone, the package manager simply asks
  `authorize_download` again. The file is streamed
  from private storage with `Cache-Control: private, no-store`. No storage, CDN or repository path serves paid bytes,
  and HCG Repo indexes them under a `Filename` that is never deployed.
- **No secrets in logs.** Nothing logs tokens, secrets, codes or device identifiers. The audit stores references
  (`pms_…`) and models only. The tests assert this.
- **Rate limits.**
  - Sign-in: 60 per minute per address.
  - Purchases: 10 per minute per credential.
  - Download grants: 30 per minute per credential.
  - Package info: 240 per minute per address.

## 3. Gates (nothing goes live by merging)

| Gate | Default | Who changes it |
|---|---|---|
| Provider availability (Studio): `disabled` / `internal` / `public` | `disabled` | Pricing and Offers permission (`store.offers`, personal grant) |
| `public` really public | Runs as `internal` | Also needs `HCG_STORE_SILEO_PUBLIC_APPROVED=founder-approved` on the server |
| Internal testing | — | Only the Founder (confirmed by HCG's `/me` and `/access`) and people HCG grants an HCG Store permission can sign in |
| Payments (Studio): `off` / `test` (sandbox) | `off` | Sandbox needs `HCG_STORE_PAYMENT_PROVIDER=test` or `hcg-payments`, both test mode only. Live: not implemented |
| Paid downloads | off | `HCG_STORE_PROTECTED_DOWNLOADS=enabled` + `HCG_STORE_LAUNCH_APPROVED=founder-approved` (existing launch decision) |
| Advertisement | none | HCG Repo `config/repo.toml` → `[payment_provider] advertise = true` with the owner's approval record, then **Publish** with `advertise_payment_provider` (two keys, HCG Repo docs/STORE_PROVIDER.md) |

## 3a. Payments: HCG Payments (sandbox)

HCG Payments (F1r3srp3nt/HCG-Payments, branch `claude/wonderful-wright-gh10pc`) is HCG's payment orchestration
service. Its Store integration (F1r3srp3nt/store#18) is now on `main`, extended to package managers.
- `HCG_STORE_PAYMENT_PROVIDER=hcg-payments` works in test mode only. It needs `HCG_STORE_ENTITLEMENT_AUTHORITY=hcg-ecosystem`,
  `HCG_STORE_PAYMENTS_URL`, `HCG_STORE_PAYMENTS_CLIENT_ID` and `HCG_STORE_PAYMENTS_CLIENT_SECRET` (secret store).
- **Website and Sileo checkouts:** HCG Store asks HCG Payments for a checkout with a signed, idempotent
  server-to-server call (`POST /v1/checkout-sessions`, for the person's HCG `sub`).
  - HCG Payments prices it, and HCG Store refuses any amount or currency that differs from its offer.
  - Sileo opens HCG Store's page, which goes on to HCG Payments' hosted checkout (Stripe test mode), returns to HCG
    Store's page, shows HCG Payments' recorded status and links back to the app with `sileo://payment_completed`.
- **Ownership:** Stripe's signed event reaches HCG Payments, which asks HCG's central licensing to grant or revoke.
  HCG Store reads ownership only from HCG (`/check`); payment status is display only.
- **Offers** map to HCG Payments products and prices: `offers.json` → `payments: { productId, priceId }`.
- **History:** HCG Payments orders appear in the same account history, with receipts, marked as bought on the website
  or in a package manager.
- **Genuine Stripe test mode:** blocked until a Stripe test secret key (`sk_test_…`) is configured for HCG Payments.
  The key saved so far is live, and HCG Payments refuses it.

## 3b. Jailbreak Packages catalogue (`catalogue/jailbreak-packages.json`)

This is the reviewed, stable association for every Debian package HCG distributes: package identifier, HCG Store
product and edition, entitlement policy (`free`, `account` or `paid`), architectures, and, once a person approves one,
the exact build (release ID and SHA-256, the hash HCG Repo pins). It is validated with the catalogue, and every
declared jailbreak package must have an entry.
- Studio channels must agree with it.
- A pinned build is the only one any package manager receives.
- It never holds a price.

| Package | Product | Policy |
|---|---|---|
| `com.hakmicapitalgroup.hcgnexus` | HCG Nexus (jailbreak) | paid |
| `com.hakmicapitalgroup.hcgterminal.unleashed` | HCG Terminal (Unleashed) | account |
| `com.hakmicapitalgroup.animationcenter` | HCG Animation Center (draft) | paid |
| `com.hakmicapitalgroup.vortex` | HCG Vortex (draft) | free |

**HCG Animation Center** and **HCG Vortex** are unlisted catalogue drafts: no page, no price, no release and no central
product. HCG Repo's mapping resolves them by package identifier (`npm run check:repo-mapping`).

Not mapped, reported by the integration studio:
- `com.hakmicapitalgroup.halo`, `com.hakmicapitalgroup.portal` and `com.hakmicapitalgroup.hcgmail.unleashed`: in HCG
  Repo, but with no HCG Store product.
- HCG Sentinel: HCG Repo maps `com.hakmicapitalgroup.hcgsentinel` to it, but the Store catalogue declares no jailbreak
  package for Sentinel. This needs your decision.

## 4. Payment Provider Studio (Control Center → Payment provider)

- **Profile:** name, description, icon (the official `/brand/icon-512.png` or an https URL), sign-in banner and button,
  availability, payment mode, associated repositories and protocol. It is revisioned, so a stale save gets 409, and
  every change is audited.
- **Official defaults:**
  - Name: "HCG Store".
  - Description: "Official payment and distribution services for Hakmi Capital Group."
  - Banner: "Sign in with your HCG account to purchase packages and access your existing purchases."
  - Button: "Sign in with HCG Connect".
- **Health inspector:**
  - the info contract;
  - https;
  - the icon;
  - HCG Connect;
  - availability;
  - repositories;
  - payments;
  - downloads;
  - active packages;
  - per-package warnings: no offer, no approved `.deb`, an architecture mismatch.
- **Sileo preview:** a neutral rendering of the provider card and banner, plus the exact JSON bodies Sileo receives
  for `info` and for a package's signed-out `info`.
- **Repository packages (distribution channel):**
  - package ID → product and edition, with the status (draft, active or suspended);
  - access: `paid`, `account` (free with an HCG account) or `free` (public HCG Repo pool, never through the provider);
  - architectures, minimum and maximum iOS, update policy (`all-updates` / `same-major`) and repository.

  Saving is refused when:
  - the catalogue does not list the package ID on that edition;
  - an edition with approved offers is not `paid`;
  - a catalogue-free edition is `paid`;
  - another product already owns the package ID.

  Prices are never set here; they come from the offers. iOS limits are also enforced by the package's
  `Depends: firmware`, because Sileo does not send the iOS version.
- **Developers & sales:**
  - developers and their onboarding status (payout account, tax, identity; completed in HCG Payments, only recorded
    here);
  - product ownership: products without an owner are first-party;
  - commission agreements: added and ended, never edited, and overlaps are refused;
  - a sales report computed from the purchase records: gross, refunded, disputed, net, HCG commission and developer
    share per currency, with TEST and live sales kept apart. There is no second ledger;
  - **payout eligibility is always "not eligible"** while automated payouts are not activated, with the reasons listed.

Permissions:
- Reading: any HCG Store staff permission, or the Founder policy.
- Changes: the Pricing and Offers permission (`HCG_STORE_OFFERS_CENTRAL_ID` = `store.offers`, HCG's personal grant only;
  never the Founder policy), plus the session's
  CSRF token.
- Customers get 403.

## 5. Customer account (My Library)

- **Purchase history** is one list for the website and Sileo/Zebra ("Bought in"). It shows status, refund state and an
  on-demand **receipt**: number, item, amount, channel, refund, masked payment reference. TEST purchases are labelled
  "no money moved, not a tax invoice".
- **Package versions available to your account** shows the newest approved version per owned repository package and
  whether the update policy includes it. HCG Store has no install evidence, so it never claims what is installed.
- **Package managers and devices** lists each Sileo or Zebra connection: app, device model, connected and last used,
  with **Sign out** per connection and **Sign out every package manager**.

## 6. HCG Repo contract (authenticated, staff)

- **`GET /api/v1/repo/packages`** lists every channel with access, architectures, iOS range and update policy, plus the
  approved versions with SHA-256 and size. It also returns the provider endpoint, but only once public.
- **`POST /api/v1/repo/packages/verify`** takes `{ package, version, architecture, sha256, repository }` and returns
  `ok`, or the problems:
  - not distributed (an orphaned listing);
  - the channel is not active;
  - wrong architecture or repository;
  - SHA-256 mismatch;
  - version mismatch.
- **`GET /api/v1/repo/releases?destination=hcg-repo`** (existing) lists approved and withdrawn releases. HCG Repo's
  `import-store-release` pins the Store artifact's SHA-256.

HCG Repo's servers can use the HMAC-signed server-to-server contract instead of a staff sign-in
([REPO-ENTITLEMENTS.md](REPO-ENTITLEMENTS.md), `/api/s2s/v1/repo/`, off unless its key is set). It lists the same
channels, and verifies a package-manager token against the same access decision.

Release approval and artifact verification are unchanged: only releases approved in HCG Store, and their verified
files, are deliverable.

## 6a. HCG Repo integration studio (Control Center → HCG Repo integration)

A read-only report. For each associated source it reads HCG Repo's live `Packages` and `payment_endpoint`. For each
package it compares:
- the association, channel, offer and HCG Store releases;
- the deliverable files and the HCG Repo index entries (commercial tag, protected `Filename`, SHA-256 against HCG
  Store's approved file, architectures);
- the entitlement service, the payment environment (including HCG Payments' health) and the provider advertisement.

The result is a publication-readiness checklist per package: association, channel active, offer, approved `.deb`, same
build in HCG Repo, downloads launched, provider public and advertised, payments available. Every problem comes with its
exact fix.

The same data is available as `GET /api/v1/commerce/repo-integration` (staff). HCG Repo's `GET /api/v1/repo/profile`
(its patch 0001) is served too: the signed-in account's packages, purchases and package managers, with credentialed
CORS for HCG Repo's origins only.

## 7. Qualification

`npm test`, file `server/test/sileo-provider.test.ts`. The simulated clients send exactly what Sileo and Zebra send and
parse the answers the way they do.

| # | Requirement | Test |
|---|---|---|
| 1 | Sileo discovers HCG Store | `1. discovery…`: `payment_endpoint` of the internal source; HCG Repo receives the endpoint only when public; disabled answers nothing |
| 2 | Official branding | `GET info…` and `2. official HCG Store branding` |
| 3 | HCG Connect authentication | `3. HCG Connect authentication…`: PKCE S256, no cookie, hashes only, no device identifier stored, nothing logged |
| 4 | Purchased package identifiers | `4-9…` (`user_info.items`) |
| 5 | Prices | `package info is answered without a token…` and `4-9…` (`€9.99`) |
| 6 | TEST purchase | `4-9…` (status 1 → checkout page → TEST provider) |
| 7 | Verified confirmation grants | `4-9…`: forged and wrong-amount webhooks refused, duplicates idempotent, the page grants nothing |
| 8 | Sileo downloads the authorised `.deb` | `4-9…` (bytes and SHA-256 equal) |
| 9 | Re-download of earlier purchases | `4-9…` (new device, new sign-in) |
| 10 | Unauthorised and expired attempts denied | `10. …`: other account, version, architecture, repository, replay, expiry, tampering, a stolen credential on another device, public paths |
| 11 | Refunds and revocations | `11. …`: refund and dispute (including grants already issued), revocation from the account page, sign-out from Sileo |
| 12 | Free packages unaffected | `12. …` and the client facts in section 1 (Sileo never calls the provider for free packages) |
| — | Payments off, failed, cancelled, expired checkout, CSRF | `failed and cancelled TEST payments…` |
| — | Payment secret | `a wrong payment secret…` |
| — | Update eligibility | `same-major update policy…` |
| — | Gates | `internal testing…`, `moving from public back to internal testing…` and `is disabled by default…` |
| — | Studio, channel validation, health, preview, HCG Repo contract, developers and sales | `Payment Provider Studio…` |
| — | Browser | `e2e/admin.spec.ts`: the Founder configures the provider in the Studio and reads the integration studio |
| — | Retries, interrupted downloads, expired grants | `package-manager retries, interrupted downloads and expired grants` (byte ranges on one grant, bounded requests, `link_expired` then re-authorise, refund mid-download, path parity, profile) |
| — | Jailbreak Packages catalogue | `Jailbreak Packages catalogue…`, `src/domain/jailbreak-packages.test.ts` |
| — | HCG Repo integration studio | `HCG Repo integration studio` (stub index: match, SHA-256 mismatch, unmapped package, readiness, remedies) |
| 1-10 across services | Sandbox lifecycle with HCG Payments | `server/test/hcg-payments-journey.test.ts`: Sileo × HCG Store × HCG Payments (real server) × simulated Stripe × licensing stand-in. Covers discovery, sign-in, $1.99, sandbox payment, verified grant, download and resume, denial, second-device re-download, refund, device revocation, and declined or cancelled payment |
| HCG Repo | HCG Repo's commercial suite against this Store | `python3 -m unittest tests.test_commercial_acceptance` in HCG Repo with `HCG_STORE_CHECKOUT`: 28/28; whole HCG Repo suite 278/278 |

## 8. Testing on your iPhone

You need a jailbroken iPhone with **Sileo**, a rootless jailbreak (`iphoneos-arm64`), and a Mac with this repository.

### Stage A: a private candidate repository and the complete flow on your iPhone

This runs on your Mac and needs no production, real accounts or money.
- Sign-in is a **TEST identity** from the mock HCG Connect.
- The private source (`/candidate/`) lists two harmless TEST packages, each installing one text file under
  `/var/jb/usr/share/doc/<package>/README.txt`:
  - `com.hakmicapitalgroup.test.animationcenter`: paid, USD 1.99 TEST, tagged commercial, delivered only by HCG Store;
  - `com.hakmicapitalgroup.test.free`: free, an ordinary public download with no account.

1. Prepare the Mac. In `web-hcg-store/`:

   ```bash
   npm ci
   ```

   ```bash
   npm run build:fixture
   ```

   For the HCG Payments mode, also install HCG Payments next to this repository:

   ```bash
   git clone -b claude/wonderful-wright-gh10pc https://github.com/F1r3srp3nt/HCG-Payments ../../hcg-payments
   ```

   ```bash
   (cd ../../hcg-payments && npm ci)
   ```

2. Start an HTTPS tunnel. Sileo requires https, and iOS requires a trusted certificate for the sign-in sheet:

   ```bash
   cloudflared tunnel --url http://127.0.0.1:4180
   ```

   Copy the `https://….trycloudflare.com` address and keep the tunnel running.
3. Start the kit in a second terminal. With HCG Payments and the simulated Stripe page:

   ```bash
   DEVICE_ORIGIN=https://<the address> DEVICE_PAYMENTS=hcg-payments HCG_PAYMENTS_CHECKOUT=../../hcg-payments npm run sileo:device-test
   ```

   Or with HCG Store's own TEST provider:

   ```bash
   DEVICE_ORIGIN=https://<the address> npm run sileo:device-test
   ```

4. **Discovery (1).** Sileo → Sources → **+** → `https://<the address>/candidate/`. Refresh.
5. **Free package, anonymous (12).** Install **HCG Free Package (TEST)** without signing in. It downloads directly; HCG
   Store is not involved.
6. **Branding (2) and price (5).** Sileo → Settings → payment providers shows **HCG Store** with the official icon.
   **HCG Animation Center (TEST)** shows **$1.99**.
7. **Sign-in (3).** Tap the price. The sign-in sheet opens and closes by itself (TEST identity). Settings → HCG Store
   shows "TEST device tester".
8. **Sandbox purchase (6, 7).** Tap **$1.99** and authenticate with Face ID or your passcode.
   - HCG Payments mode: the SIMULATED Stripe page opens; tap **Pay (card succeeds)**.
   - TEST mode: tap **Simulate successful payment**.

   HCG Store's page then says **Purchase confirmed**. Tap **Return to your package manager** and reopen the package: it
   shows **Get**. Optional: try **Card declined** or **Cancel** first; the price stays.
9. **Purchased packages (4)** appear under Settings → HCG Store.
10. **Install (8).** Get → Queue → Confirm. Sileo downloads through a grant, checks the SHA-256 against the index, and
    installs. Check the README in Filza, then on the Mac:

    ```bash
    curl http://127.0.0.1:4181/state
    ```

11. **Interrupted download (retry).** Remove the package, then reinstall with Airplane Mode switched on partway through.
    Turn it off and retry. It resumes on the same grant, or re-authorises if the grant expired; it is never a partial
    install.
12. **Previously purchased (9).** Remove and reinstall: no payment. A second device signed in with the TEST identity
    also sees it as purchased.
13. **Refund (10, 11).** On the Mac:

    ```bash
    curl -X POST http://127.0.0.1:4181/refund
    ```

    Refresh in Sileo: the price returns and **Reinstall** is refused ("Your HCG account does not include this
    package."). The installed copy stays; no client removes installed packages.
14. **Revocation (11).** Buy again. In Safari open `https://<the address>/library` → **Package managers and devices**
    → **Sign out** next to Sileo. Sileo asks you to sign in again.
15. **Zebra (optional, not yet qualified).** Repeat steps 4 to 10 in Zebra. Zebra speaks the same protocol but does not
    verify the SHA-256.
16. Record the results in HCG Repo's `docs/device-tests/` (its DEVICE_QUALIFICATION_COMMERCIAL.md, Phase B). Then remove
    the TEST packages and the source, and stop both terminals. Everything was in memory.

### Stage B: real HCG Connect on store.hakmicapitalgroup.com (after you approve a deploy)

1. Deploy main. On the site, open Control Center → **Payment provider**.
2. Set **Availability: Internal testing** and **Payment mode: Off**. Production has no TEST provider and no live
   provider, so purchases answer "not available yet".
3. Under **Repository packages**, add `com.hakmicapitalgroup.hcgnexus` → HCG Nexus (Jailbreak), **Paid**,
   `iphoneos-arm64`, repository `https://store.hakmicapitalgroup.com/api/sileo/v1/internal-source/` for the test (and
   add that URL to the profile's repositories).
4. In Sileo, add `https://store.hakmicapitalgroup.com/api/sileo/v1/internal-source/`.
5. Sign in with your **real HCG account** (3). Settings → HCG Store shows your account and, because HCG's Founder policy
   covers every product, HCG Nexus as purchased (4).
   If HCG Store has not yet published an approved HCG Nexus `.deb`, the internal source lists no package. Sign-in, the
   account and revocation can still be checked.
6. Downloads stay refused ("Downloads are not available yet.") until protected downloads are launched. Sign out from
   the account page and confirm Sileo asks again (11).
7. Set availability back to **Disabled** when done. HCG Repo's public `payment_endpoint` stays empty throughout.

## 9. Deployment and activation (each step needs your explicit approval)

Merging to `main` changes nothing in production. Every step below is separate.

**A. Deploy the Store (makes `/api/sileo/v1/` live; nothing is sold or advertised).**
1. GitHub → Actions → **Deploy Store server to Fly.io** → mode `deploy` (from `main`). The workflow takes a backup,
   runs the migration dry run, then migrates 11 → 14 (additive) and deploys.
2. Check:
   - `GET https://store.hakmicapitalgroup.com/hcg-build.json` shows the merged commit;
   - `GET /api/v1/health` shows `packageManagerProvider: "disabled"` and `payments: "disabled"`;
   - `GET /api/sileo/v1/info` answers 503 ("not available yet"), proving the route is live and gated;
   - the HCG Mail Windows download still returns the same bytes and SHA-256.
3. HCG Repo: `bin/hcgrepo store status` now finds the provider path. It reports it unavailable until the next step.

**B. Internal testing on production (real HCG Connect, no payments).**
1. Control Center → Payment provider → Availability **Internal testing**, Payment mode **Off**, repositories:
   - `https://repo.hakmicapitalgroup.com/repo/` (HCG Repo);
   - `https://store.hakmicapitalgroup.com/api/sileo/v1/internal-source/` (for the phone, until HCG Repo advertises).
2. Jailbreak Packages: add the channels the catalogue lists. HCG Nexus (paid) needs an approved, published `.deb`
   before anything can be delivered.
3. Stage B of §8 on the phone: real sign-in, purchased list, revocation.

**C. Sandbox payments (before any real money).** This needs a staging Store in test mode; production refuses test
providers.
1. HCG Payments: deploy it to a staging host and register the Store as a commerce client (`config/clients.json`:
   `hcg-store`, the staging Store origin in `return_origins`).
2. Configure a Stripe **test** secret key (`sk_test_…`) and its webhook secret in HCG Payments' secret store, plus
   HCG's grant endpoint and secret (`HCG_PAYMENTS_GRANT_API_URL` / `_SECRET`).
3. Staging Store: `HCG_STORE_MODE=test`, `HCG_STORE_PAYMENT_PROVIDER=hcg-payments`, `HCG_STORE_PAYMENTS_URL`,
   `HCG_STORE_PAYMENTS_CLIENT_ID=hcg-store`, `HCG_STORE_PAYMENTS_CLIENT_SECRET` (Fly secret),
   `HCG_STORE_ENTITLEMENT_AUTHORITY=hcg-ecosystem`, HCG Connect's staging client, and offers with their
   `payments: { productId, priceId }`.
4. Run §8 Stage A's steps against it from the phone, with a Stripe test card (4242 4242 4242 4242).

**D. Launch (founder decisions, in this order).**
1. HCG registers the central product (e.g. `hcg.animation.center`) and sets the price in HCG ERP. The offer is added to
   `server/data/offers.json` with its HCG Payments mapping. The release is approved and published in HCG Store, and the
   build pinned in `catalogue/jailbreak-packages.json`.
2. A reviewed live payment provider in HCG Payments and the Store. Today live mode is locked in both, by code.
3. `HCG_STORE_PROTECTED_DOWNLOADS=enabled` with `HCG_STORE_LAUNCH_APPROVED=founder-approved`.
4. `HCG_STORE_SILEO_PUBLIC_APPROVED=founder-approved`, then Studio availability **Public**.
5. HCG Repo: record the release (`import-store-release`), open the product's commercial gates, then
   `[payment_provider] advertise = true` with the approval record and **Publish** with `advertise_payment_provider`.
6. The integration studio must show every readiness gate green for the package before step 5.
