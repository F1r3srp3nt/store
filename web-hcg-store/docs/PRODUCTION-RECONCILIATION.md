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
| U2 | Rollback rehearsal (local) | Run the `1768176` image against a database migrated to 25 (the old code skips migrations when the version is higher, and ignores the new tables and columns). Confirm health, the HCG Mail download, sign-in and Control Center | No |
| U3 | Decide behaviour that changes even with commerce off | See "What the upgrade changes" below | — |
| U4 | Deploy | `mode=deploy`: test suite, migration dry run, a consistent pre-deploy backup (`/data/backups/hcg-store-predeploy-…`), then deploy. `fly.toml` keeps `HCG_STORE_PAYMENT_PROVIDER=none`; guest commerce, mail and the canary stay at their defaults (off) | **Yes** (founder approval) |
| U5 | Production health checks | `/api/v1/health` unchanged except new keys (`guestCommerce: disabled`, `licenceKeyId: null`). `/api/public/v1/published` unchanged. HCG Mail download (anonymous) works. Sign-in, Control Center and the readiness panel work. `/api/public/v1/offers/hcg-lifeos` answers with `purchasable: false`. `/api/public/v1/licences/keys` answers 404 (no key yet) | Read-only |
| U6 | Roll back if U5 fails | `fly deploy --image hcg-store:deployment-01M8P4J8595P2XA0G74NMNPQCT` (rehearsed in U2). For damaged data: restore the pre-deploy backup (PRODUCTION-DEPLOY, Backups) | Yes |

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

## 4. Commercial migrations still required (each separately approved)

1. Licence key ceremony (docs/LICENCE-KEY-CEREMONY.md): key in a Fly secret, `next` published, canary.
2. A mail service for receipts, recovery codes and the interest notice. Not chosen yet.
3. Guest commerce in production: today config refuses it outside test mode ("Live purchases need the founder's
   explicit approval"). It needs a code change after approval, the HCG Payments client settings and the event secret.
4. HCG Payments live activation: their own Gate A, then the founder's approval.
5. Protected paid downloads: ACCESS.md conditions 1–5.
6. Founding Player campaign window: `npm run offers:founding-campaign -- --opening <instant>` at the authorised
   opening (docs/LIFEOS-FOUNDING-CAMPAIGN.md).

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
