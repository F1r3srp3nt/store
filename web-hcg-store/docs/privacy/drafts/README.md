# Privacy declaration drafts (for review, not approved)

Each `*.json` file here is a request body for `POST /api/v1/privacy/products/:productId/declarations`
(docs/privacy/CONTRACTS.md). Creating the draft in HCG Store, submitting it and approving it are a person's actions in
the Control Center; nothing here is an approval, and none of it is in `catalogue/privacy-declarations.json`.
`src/domain/privacy-declaration-drafts.test.ts` keeps every draft valid.

The privacy API exists from migration 17 onward. The deployed build (`1768176`) does not have it, so these drafts can
only be entered after the controlled upgrade (docs/PRODUCTION-RECONCILIATION.md).

## hcg-lifeos-macos-1.0.0.json

HCG LifeOS for macOS 1.0.0, prepared on 16 Dec 2026 from the facts the LifeOS session reported for its 1.0 RC.
Supersedes the 0.2.0 draft in legal/privacy/LIFEOS-DATA-FLOWS.md §7 for Release 1.0.

Before submitting:

1. **LifeOS confirms the exact identity host** found by `strings` in the signed 1.0 binary. The draft lists
   `qggdyzoydveafkmjgkpq.supabase.co`, HCG Connect's production issuer in `fly.toml`. Replace it if the binary holds
   another host.
2. **LifeOS reconfirms the entitlements** on the signed 1.0 binary (`codesign -d --entitlements -`), and the release
   ID is added to `appliesTo.releaseIds` once the release exists in HCG Store.
3. **Founder:** release channel (`stable`), minimum age (`children` stays `unverified` until decided), and the DNS
   provider for hakmicapitalgroup.com.
4. **Fly.io:** the answer from compliance@fly.io on edge logs and retention, and the DPA. Until then
   `serverProcessing`, `thirdPartyRecipients`, `internationalTransfers` and `retention` keep their `unverified` items.
5. **Counsel:** `legalBases`, and whether health notes kept only on the Mac need any statement beyond this one.

Every answer is AI-assisted and therefore machine-only at approval: the approver confirms each topic explicitly.

## hcg-mail-windows-1.0.0-beta.1.json

HCG Mail for Windows 1.0.0-beta.1, release `rel-bc6c2096b73a977f`. This is the one HCG Mail release production
publishes (`/api/public/v1/published`, 16 Dec 2026).
- **Content:** identical to the prepared, unreviewed entry already in `catalogue/privacy-declarations.json` (from
  `docs/privacy/HCG-MAIL-AUDIT.md`). `src/domain/privacy-declaration-drafts.test.ts` keeps the two identical and
  checks the coverage.

**Published releases and future approvals stay separate:**
- **The published release is never affected.** With or without this declaration, `rel-bc6c2096b73a977f` stays
  published and downloadable. Until a declaration is approved, Privacy & Compliance flags it "remediation required".
- **Future public approvals need an approved declaration** covering the release's platform, version and channel.
  After the upgrade, with the gate at `enforce`, the next public approval of HCG Mail is refused without one.
  Ship to Store shows the reason ("No approved privacy declaration exists for this product").
- **This draft covers 1.0.0-beta.1 only.** For the next release:
  - create a revision of the approved declaration that extends `appliesTo` to the new version (and platform, for
    the macOS beta);
  - check the release's privacy manifest for new hosts, permissions or dependencies;
  - approve the revision before approving the release.

**Order:**
1. After the controlled upgrade (the privacy API exists from migration 17), sign in to the Control Center and go to
   Privacy & Compliance → HCG Mail.
2. Create the declaration from this file's `content`, then submit it.
3. Approve it, as HCG's confirmed Founder:
   - **Topic by topic:** every answer is AI-assisted, so the approval confirms each topic explicitly.
   - **The binding:** the approval binds this exact content (SHA-256).
4. `npm run privacy:sync` then records the approval in `catalogue/privacy-declarations.json`, through a reviewed
   change.

**Before approving, the founder decides or checks:**
- `children` stays `unverified` until a minimum age is decided.
- The audit's limit: the binary-to-source link is consistent but not proven byte for byte (HCG-MAIL-AUDIT §1).

**Alternative:** deploy the upgrade with `HCG_STORE_PRIVACY_GATE=report` for a stated period. Future approvals are
then warned, not refused. This is the founder's decision (PRODUCTION-RECONCILIATION U3 item 1).
