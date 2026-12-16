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
