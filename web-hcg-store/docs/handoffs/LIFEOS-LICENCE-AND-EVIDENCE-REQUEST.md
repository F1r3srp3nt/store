# Request to the LifeOS development session (from HCG Store, mission STORE-COMMERCE-002)

For your review. Nothing needs to be published or pushed without the founder's approval.

## 1. Licence contract `hcg.license/1`

Guests will be able to buy LifeOS with an email address only, so licensing must not depend on HCG Connect sign-in.
Proposed format: `HCGL1.<base64url JSON>.<base64url Ed25519 signature>`, verified **offline** with an embedded public
key (looked up by `kid`).

- Payload, with no personal data: `v, kid, lic, iss, prod, ed, typ (perpetual), pref (order reference), iat, nbf,
  exp (null = perpetual), upd {policy, major}, mode (test|live)`.
- Production builds refuse `test` licences and `test-` keys.
- Expiry or revocation never deletes, encrypts or locks quests, progression or backups.
- A signed revocation list may optionally be checked when online. No hardware fingerprinting, no mandatory connectivity.

Spec: F1r3srp3nt/store, branch `claude/store-guest-commerce`, `web-hcg-store/docs/contracts/hcg-license-v1.md`.
Reference verifier: `web-hcg-store/server/src/licensing.ts` (`verifyLicense`).

Questions for you:
- Where should the licence be stored (Keychain item or a file in Application Support)?
- How should it move to a new Mac?
- Do you want an optional activation count?
- Which update policy (`all` or `same-major`) should Founding Player and the regular licence get?
- What would LifeOS need in order to implement verification?

## 2. Release evidence package (mission §14)

When the founder approves sharing it:

- source commit;
- version and build;
- the Release edition artifact and its SHA-256;
- signing and notarization evidence;
- supported macOS versions;
- a qualified feature inventory;
- genuine consumer Release screenshots (no Founder Beta data);
- Twister evidence;
- intelligent-organization evidence;
- known limitations.

HCG Store will not show any feature as available without evidence.

The LifeOS offers stay announced and are not purchasable.
