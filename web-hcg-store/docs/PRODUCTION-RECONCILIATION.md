# Production reconciliation and controlled upgrade plan

Status: **proposal for founder review.** Nothing here deploys, migrates or activates anything. The existing deployment
at `store.hakmicapitalgroup.com` is the operational baseline. Payments stay disabled through every step below.

## 1. Observed facts (16 Dec 2026, read-only)

These facts come from public HTTPS requests and this repository's GitHub Actions history. No Fly.io command was run,
and no production credential was used.

| Fact | Evidence |
| --- | --- |
| The HCG Store **server** serves `store.hakmicapitalgroup.com` from Fly.io (not GitHub Pages) | `server: Fly/617e1449`, `via: 2 fly.io`, `fly-request-id: …-ord` on `/` and `/api/v1/health`. The storefront answers with `x-robots-tag: noindex, nofollow` |
| Health | `GET /api/v1/health` → `{"status":"ok","mode":"production","hcgConnect":"configured","entitlementAuthority":"hcg-ecosystem","payments":"disabled","protectedDownloads":"free-testing-only","anonymousFreeProducts":["hcg-mail"],"publishing":"enabled","packageManagerProvider":"disabled"}` |
| Deployed commit | `1768176` on `main` ("Control Center: official HCG STORE logo; …" (#46)), which is **current `main`** |
| Deploy run | Actions run 46412579067, `workflow_dispatch` (Deploy Store server to Fly.io), 30 Nov 2026 11:47 UTC, success: `flyctl deploy --app hcg-store --remote-only --ha=false --build-arg GITHUB_SHA=1768176…` |
| Running image (last recorded) | `hcg-store:deployment-01M8P4J8595P2XA0G74NMNPQCT` on Machine `8dd969be196598`, region `arn`, state `started` (status output of run 46412972243, 30 Nov 11:50 UTC) |
| Later deploy-workflow runs | None (newest run listed is 30 Nov 11:50 UTC) |
| Published releases | `GET /api/public/v1/published`: one, `hcg-mail` `windows-desktop` `1.0.0-beta.1`, channel beta, free |
| Routes not in the deployed build | `/api/public/v1/offers/:product`, `/api/public/v1/licences/*`, `/api/public/v1/privacy` → 404 |
| Schema | The deployed code has 16 migrations. This branch has 25 (adds 17–25) |

**Not verifiable read-only:** whether anything was deployed outside the workflow (for example `flyctl` from a Mac),
Fly secret names, volume snapshot retention, and the live database schema version. Step U0 below reads them.

## 2. Authorisation history: recorded, versus observed

The observations above show **what runs.** They do not show **who authorised it.** The repository records these
authorisations in `fly.toml` and the docs at `1768176`:
- **Free public downloads of HCG Mail, including without an account:** "founder-approved 27 Nov 2026"
  (`HCG_STORE_FREE_TESTING_APPROVED`, `HCG_STORE_ANONYMOUS_FREE_APPROVED`).
- **Publishing:** enabled, with approval, publication and delivery for `hcg-mail` only
  (`HCG_STORE_PUBLICATION_PRODUCTS`).
- **HCG Connect:** the production client `hcg-store-web-production`, recorded in `fly.toml` as `configured_untested`.
  Whether the production sign-in verification (PRODUCTION-DEPLOY phase 2) passed is not recorded in this repository.

None of this authorises commercial functionality. Guest purchases, pre-orders, licence issuance, payments, protected
paid downloads and the LifeOS listing each still need their own approval (docs/ACCESS.md, CLAUDE.md).

**Documentation reconciled in this change:**
- `CLAUDE.md`: the storefront is served by the Store server on Fly.io.
- `docs/PRODUCTION-DEPLOY.md`: "Where things run today" and "Status".

The rest of PRODUCTION-DEPLOY (phases, rollback) stays valid as procedure.

## 3. Controlled upgrade plan (from `1768176` to this branch)

Each step needs the founder's go-ahead. Steps U0 and U1 change nothing.

| Step | What | How | Changes production? |
| --- | --- | --- | --- |
| U0 | Read the baseline | Actions → Deploy Store server to Fly.io → `mode=status` (machines, image, certificate, DNS, health). On the Mac: `fly releases --app hcg-store --image`, `fly secrets list --app hcg-store` (names only), `fly volumes list` and `fly volumes show <id>` (snapshot retention) | No |
| U1 | Migration rehearsal on a copy | `mode=migration-dry-run`: copies the database **on the Machine**, applies migrations 17–25 to the copy, reports integrity, foreign keys and the publishing audit chain, and stops if anything would be lost | No (copy only) |
| U2 | Rollback rehearsal (local) | Run the `1768176` image against a database migrated to 25 (the old code skips migrations when the version is higher, and ignores the new tables and columns). Confirm health, the HCG Mail download, sign-in and Control Center. **Schema part rehearsed 16 Dec 2026, see §3.1**; the image run with production configuration remains | No |
| U3 | Decide behaviour that changes even with commerce off | See "What the upgrade changes" below | — |
| U4 | Deploy | `mode=deploy`: test suite, migration dry run, a consistent pre-deploy backup (`/data/backups/hcg-store-predeploy-…`), then deploy. `fly.toml` keeps `HCG_STORE_PAYMENT_PROVIDER=none`; guest commerce, mail and the canary stay at their defaults (off) | **Yes** (founder approval) |
| U5 | Production health checks | `/api/v1/health` unchanged except new keys (`guestCommerce: disabled`, `licenceKeyId: null`). `/api/public/v1/published` unchanged. HCG Mail download (anonymous) works. Sign-in, Control Center and the readiness panel work. `/api/public/v1/offers/hcg-lifeos` answers with `purchasable: false`. `/api/public/v1/licences/keys` answers 404 (no key yet) | Read-only |
| U6 | Roll back if U5 fails | `fly deploy --image hcg-store:deployment-01M8P4J8595P2XA0G74NMNPQCT` (rehearsed in U2). For damaged data: restore the pre-deploy backup (PRODUCTION-DEPLOY, Backups) | Yes |

### 3.1 Rehearsal results (16 Dec 2026, local, no production access)

**Commit to deploy:** the head of `claude/store-legal-readiness` once the founder approves the merge into `main`. The
deploy workflow builds from `main` and stamps the commit into `hcg-build.json`; U5 checks it with
`node scripts/smoke-deployment.mjs https://store.hakmicapitalgroup.com/ --expect-commit <sha>`.

**Migrations 17–27** (all additive: new tables, new columns with defaults, triggers only on the new tables):

| # | Adds |
| --- | --- |
| 17 | Privacy declarations, events, release manifests, rights requests |
| 18 | Guest commerce: customers, orders, order events, Store entitlements, licences, payment-event receipts, server-to-server nonces, download grants, purchase sessions, recovery challenges, mail outbox, claims, simulated payments |
| 19 | Order agreements, consents, withdrawal requests; delivery and legal-set columns on `orders` |
| 20 | Licence reissues, revocation clock |
| 21 | `central_grants.entitlements` (default `[]`): the **only** change to a table the deployed build already uses; immutability triggers on `orders` and `licences` |
| 22 | Payment-time and Founding late-refund columns on `orders` |
| 23 | Interest registrations; pre-order columns on `orders` |
| 24 | `orders.preorder_released_at` |
| 25 | Licence canaries and the ceremony audit (append-only) |
| 26 | HCG Payments' withdrawal record on `orders` (`withdrawal_record`, `withdrawal_ends_at`, `withdrawal_last_day`, `withdrawal_deliver_after`, `withdrawal_recorded_at`, `delivery_hold_reason`), recorded once (trigger) |
| 27 | Mail delivery queue on `mail_outbox` (idempotency key, status, retries, sealed subject) and append-only `mail_attempts` diagnostics without content |

**Dry run** (`server/src/migration-check-cli.ts`, the tool `mode=migration-dry-run` uploads): a database created by
the deployed build (version 16) upgrades to 25 with `ok: true` (rehearsed before migrations 26–27; they change only `orders` and `mail_outbox`, tables the deployed build does not use, and `server/test/migration.test.ts` covers 16 → 27), integrity `ok`, 0 foreign-key problems, and the
publishing audit chain intact. This database was **empty**; the result on a copy of the live data needs U1 on the
Machine.

**Image rollback needs no restore:**
- The deployed build's own test suite (`1768176`, 419 tests) passes on a schema built with all 25 migrations. The one
  failure is its assertion that the migration count is 16.
- The deployed build, started on a real database file migrated from 16 to 25, starts, answers health and
  `/api/public/v1/published`, and stops cleanly.
- What a rollback loses, without corrupting anything: everything written in the new tables is ignored. The privacy
  gate, licences, canary, keys and revocation endpoints disappear (404). LifeOS must treat a missing revocation list as
  "unavailable", never as "nothing revoked". `central_grants` rows rewritten by the old build fall back to
  `entitlements = []` until the new build refreshes them from HCG.

**Preservation qualification: the browser suites, deployed build versus branch** (16 Dec 2026, local):
- `1768176`: the Control Center browser suite (`e2e/admin.spec.ts`, 10 tests) passes.
- The branch before this fix: 2 tests failed. Second-person approval and the Founder's own release were refused,
  because the privacy gate (enforce) blocked public approval of the TEST product, which had no approved declaration.
  The release readiness panel showed **no reason**: it did not display blockers of the category `privacy`.
- **Fixed on the branch:**
  - The readiness panel shows a "Privacy declaration" group.
  - It never drops a blocker of an unknown category; such blockers appear under "Configuration".
  - The browser suite now asserts that the reason is shown, then approves a TEST declaration through the real API.
    The publisher prepares and submits it; a different person with `store.privacy.review` approves it in the browser.
    After that, approval and publication proceed.
  - Result: all 10 Control Center tests and the full browser suite pass (118 passed, 2 skipped by design).
- **Production meaning:** this is U3 item 1, now visible. After U4, the next public HCG Mail approval in Ship to Store
  shows "No approved privacy declaration exists for this product" until HCG Mail's declaration is approved.
  - `fly.toml` sets no `HCG_STORE_PRIVACY_REVIEWER_CENTRAL_ID`, so only HCG's confirmed Founder can approve it.
  - Already-published releases and downloads are unaffected. They are flagged for remediation in Privacy &
    Compliance, never removed.

**Flags that stay off at U4** (unchanged `fly.toml` unless noted):

| Setting | Value at upgrade | Effect |
| --- | --- | --- |
| `HCG_STORE_PAYMENT_PROVIDER` | `none` | No checkout of any kind |
| `HCG_STORE_GUEST_COMMERCE` | unset (off) | Production refuses any other value today; it waits for mail and approval |
| `HCG_STORE_GUEST_PAYMENTS`, `HCG_STORE_PAYMENTS_*` | unset | No HCG Payments client or event secret |
| `HCG_STORE_MAIL` | unset | No mail; interest registration stays closed |
| `HCG_STORE_LAUNCH_APPROVED` | unset | Licensed and paid downloads stay closed (ACCESS.md) |
| `HCG_STORE_PROTECTED_DOWNLOADS` | `free-testing-only` (as today) | Free HCG Mail only |
| `HCG_STORE_PUBLICATION_PRODUCTS` | `hcg-mail` (as today) | Nothing of LifeOS can be approved or published |
| `HCG_STORE_LICENSE_SIGNING_KEY`, `HCG_STORE_LICENSE_KEY_ID`, `HCG_STORE_LICENCE_CANARY` | unset | No key, no licence, no canary; keys and revocation endpoints 404 |
| Offers (`server/data/offers.json`) | `lifeos-founding-player`, `lifeos-standalone`: `announced` (none `approved-for-sale`) | Shown, not purchasable; set them to `draft` if the listing must stay hidden (U3) |
| `HCG_STORE_PRIVACY_GATE` | default `enforce` | See U3 item 1 |

**Smoke checks at U5** (in this order; any failure → U6):
1. `smoke-deployment.mjs … --expect-commit <sha>`: built storefront, assets, no source or server data reachable, http→https.
2. `GET /api/v1/health`: `mode: production`, `payments: disabled`, `protectedDownloads: free-testing-only`,
   `anonymousFreeProducts: ["hcg-mail"]`, `publishing: enabled`, `guestCommerce: disabled`, `licenceKeyId: null`.
3. `GET /api/public/v1/published`: the same HCG Mail release as before.
4. Anonymous HCG Mail download completes and its SHA-256 matches the approved file.
5. Sign-in with HCG Connect, the account page ("My HCG apps"), the Control Center and a release readiness panel.
6. `GET /api/public/v1/offers/hcg-lifeos`: `checkoutAvailable: false` and `purchasable: false` for every listed offer (offers set to `draft` are not listed).
7. `GET /api/public/v1/licences/keys` and `/revocations`: 404.
8. `mode=status`: one Machine, the new image, certificate valid; the daily backup appears in `/data/backups` the next day.

**What the upgrade changes even with commerce off** (decide in U3):
1. **The privacy release gate is enforced by default.** The next public approval of an HCG Mail release is refused
   until a person approves HCG Mail's privacy declaration (today `unreviewed` in `catalogue/privacy-declarations.json`).
   Already-published releases keep being served. Options:
   - approve the declaration first (recommended);
   - or deploy with `HCG_STORE_PRIVACY_GATE=report` for a stated period.
2. **The LifeOS showcase and its announced prices become public.** The page shows 699 NOK and 999 NOK, announced,
   with purchasing disabled (`/api/public/v1/offers/hcg-lifeos` and the storefront). The founder's instruction keeps
   the pre-order listing unpublished. Options:
   - deploy only after the listing is approved;
   - or set both LifeOS offers to `draft` in `server/data/offers.json` for the upgrade.
3. **The interest registration and Privacy Centre pages appear.** Interest registration stays off without a mail
   service.
4. **No licence is signed and no payment can start:** guest commerce cannot be enabled in production mode
   (config refuses it), and the payment provider stays `none`.

**Preserved functionality to check:** HCG Mail public beta (Windows) download, with and without an account; sign-in;
Ship to Store uploads from Executable Maker; Control Center; release exceptions; Store profiles; the operator modes of
the deploy workflow; daily backups (`/data/backups`, 14 sets).

**D15 preservation matrix** (what `1768176` does today → where the branch proves it still works → the U5 live check):

| Function today | Branch qualification (local) | Live check at U5 |
| --- | --- | --- |
| HCG Mail public beta (Windows), anonymous and signed-in download | `server/test/hcg-mail-public-beta.test.ts`, `e2e/store.spec.ts` | Smoke 3 and 4 |
| Sign-in with HCG Connect, account page | `e2e/account.spec.ts`, `server/test/acceptance.test.ts` | Smoke 5 |
| Ship to Store: uploads, second-person approval, publication, supersede, rollback | `e2e/admin.spec.ts` (10 tests, including the privacy-gate fix above) | Smoke 5 (readiness panel); the next real HCG Mail release |
| Founder exception, founder indicator | `e2e/admin.spec.ts`, `server/test/founder-status.test.ts` | Overview shows "HCG confirms you as Founder: Yes" |
| Release exceptions, Store profiles, operator modes | `server/test/admin-*.test.ts`, `server/test/release-*.test.ts` | `mode=status` |
| Payments disabled | `fly.toml` `HCG_STORE_PAYMENT_PROVIDER=none`; production config refuses guest commerce | Smoke 2 (`payments: disabled`) |
| Old image on the new schema (rollback) | §3.1 rehearsal: 419 tests, start, health | U6 only if needed |

Whole suites at the qualified state: `npm run check` and `npm run test:e2e` (118 passed, 2 skipped by design).

## 4. Commercial migrations still required (each separately approved)

1. Licence key ceremony (docs/LICENCE-KEY-CEREMONY.md): key in a Fly secret, `next` published, canary.
2. A mail service for receipts, recovery codes and the interest notice. Not chosen yet; the transport, templates and the recommendation (SES `eu-north-1`, `transactional.hakmicapitalgroup.com`) are in docs/EMAIL.md.
3. Guest commerce in production: today config refuses it outside test mode ("Live purchases need the founder's
   explicit approval"). It needs a code change after approval, the HCG Payments client settings and the event secret.
4. HCG Payments live activation: their own Gate A, then the founder's approval.
5. Protected paid downloads: ACCESS.md conditions 1–5.
6. Founding Player campaign window: recorded by HCG Payments at the authorised opening. The Store reads it from
   `GET /v1/store-orders/offers` and needs no deploy for it (docs/LIFEOS-FOUNDING-CAMPAIGN.md).

## 5. Founder self-approval: physical verification (no local override)

The Store has no override, and none is being added. To verify, with the founder present, on a trusted device:
1. Sign in at `https://store.hakmicapitalgroup.com` with the founder's HCG account (HCG Connect production client).
2. Open Control Center → Release readiness for any unpublished release of a publication-enabled product (today
   `hcg-mail` only; a LifeOS release needs `hcg-lifeos` in `HCG_STORE_PUBLICATION_PRODUCTS`, a separate approval).
3. Read the separation-of-duties section:
   - **Confirmed:** the founder exception is offered, because HCG's `/me` reports `founder_owner_all_products` and
     `/access` reports HCG Store as founder-owned.
   - **Not confirmed:** the panel shows the reason, for example "HCG does not confirm the Founder policy
     (founder_owner_all_products) for your account and HCG Store". The missing HCG governance requirement is then
     on HCG's side:
     - `/me` must report `product_policy {active, policy_key: "founder_owner_all_products"}`;
     - `/access` must report HCG Store `ownership.kind: "founder_owner"`;
     - the account must hold `store.publish`, `store.release.approve` and `store.release.publish`.
     HCG ERP (Owner) provides these. The Store cannot.
4. Record the outcome (screenshot without account IDs) in `docs/qualification/`. Recording an exception for a real
   release is a separate act, with its own reason and digest.

The deployed build (`1768176`) already contains this check (`server/src/publishing.ts`, founder exception), so the
verification does not need the upgrade.

**Earlier, without a release (from the upgrade on):** the Control Center Overview shows a read-only line, "HCG
confirms you as Founder for HCG Store: Yes / No / Unavailable", with "Check again".
- It calls `GET /api/v1/publishing/founder-status`, which runs the same check as step 3 (`centralFounder`). It lists
  exactly what is missing (the Founder policy, HCG Store founder-owned, the three permissions, or the Store's
  `HCG_STORE_FOUNDER_WEB_EXCEPTIONS` setting).
- Store administration only; it records nothing and grants nothing. When HCG cannot answer it says "Unavailable",
  never "Yes".
- Tests: `server/test/founder-status.test.ts` and the Control Center end-to-end tests (`e2e/admin.spec.ts`). It is not
  in the deployed build, so before the upgrade use steps 1–3 or the account page's "My HCG apps".
