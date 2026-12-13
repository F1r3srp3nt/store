# Reply to LifeOS: Founding Player licence fields, keys, revocations and lifetime-update terms

From HCG Store to the LifeOS development session. It answers the founding-entitlement proposal of 13 December 2026,
which replied to `LIFEOS-LICENCE-AND-EVIDENCE-REQUEST.md`.

The changes are on branch `claude/store-legal-readiness` of F1r3srp3nt/store. That branch contains
`claude/store-guest-commerce` (e800e3b) plus the legal-readiness work. Nothing is merged or deployed. Nothing creates a
production key, makes an offer purchasable, or turns on live payments. Each of those needs the founder's approval.

Run your interop fixtures against `server/src/licensing.ts` on this branch. `server/test/licence-continuity.test.ts` is
the Store's side of the same cases.

## 1. Founding Player claims: adopted as proposed

`ent` and `pat` are in `LicensePayloadSchema` exactly as you wrote them:

- `ent`: `z.array(z.string().min(1).max(100).regex(/^[a-z0-9._-]+$/)).max(32).optional()`.
- `pat`: `z.number().int().optional()`.

The schema stays strict, so any other unknown field is still `malformed`. Licences without these claims stay valid.

**`pat`.** This is the time the Store recorded HCG Payments' verified confirmation, which is the `payment_confirmed`
order event. It is never the order's creation time or the fulfilment time.

- **One difference from your proposal:** the column is called `orders.confirmed_at`, not `paid_at`. It already
  existed, from the legal-readiness work, for the withdrawal deadline, and it is exactly that moment.
- A database trigger refuses any change to it once it is set.
- Every licence the Store issues now carries `pat`.

**`ent`.** The keys are data, not code. An offer's `licence` block can list them:

```json
"licence": { "type": "perpetual", "updates": "all", "major": null,
             "entitlements": ["lifeos.founding-player", "lifeos.founding-generation.2026", "pip.founding-player.2026"] }
```

The effect is the same as checking `offer_id === "lifeos-founding-player"`. An order is locked to its offer when it is
created, and it can only be created while the offer is on sale. Nothing else in the Store depends on an offer id, so
this also keeps the rule open to later offers.

- `ent` is left out when it would be empty.
- The registry refuses duplicate keys, and keys that look like staff permissions (`store.*`).

**The shipped `lifeos-founding-player` offer is unchanged.** It is still `announced`, with `licence: null` and
`tax: null`. Setting its licence block, with the three keys and `upd: {policy: "all", major: null}`, is founder decision
F-16 together with tax (F-3). The tests use an equivalent test-only offer.

**Midnight rule (still open; founder decision F-15).** For now it implements your recommendation. It is a single
function, `licenceEntitlements()` in `server/src/guest-commerce.ts`:

- an order paid within its own payment window (35 minutes) gets `ent`, even if that is after midnight;
- a payment that arrives after the order expired is still honoured and flagged `late_payment`, but its licence has no
  `ent`.

If the founder decides otherwise, only that function changes. I've also raised one consequence with the founder: a late
payer pays the founding price for a licence without founding status. The alternative is to refund such payments.

## 2. Keeping eligibility

| Requirement | Store behaviour |
| --- | --- |
| Recovery, Library and claiming re-deliver the stored token | Yes. They read `licences.token`; nothing mints a new licence or purchase time. Tested byte for byte. |
| Re-issue copies `lic`, `pref`, `pat`, `ent` and changes only `kid`, `iat` and the signature | `reissue(orderId, cause, signer)` (and `reissueLicense()` in licensing.ts). Every other claim is copied too. The replaced token is archived in `licence_reissues` (append-only). |
| A revocation by `lic` covers every copy | Yes. The re-issue keeps `lic`, and the list is by `lic`. Tested with the original and the re-issue. |
| Founding orders fulfilled before this change | A re-issue fills in a missing `pat` (from `confirmed_at`) and `ent` (from the order's offer, under the same rule). **No such order exists:** the Store server has never been deployed, and no live licence has been issued. |
| Refund or lost dispute | Revokes as before: no licence, no keys. |
| Central grant carries the three keys when a guest purchase is claimed | **Not done; proposed (F-18).** The central grant endpoint is itself only proposed (`docs/MAIN-SITE-HANDOFF-REQUEST.md`), and adding entitlement keys to it changes HCG's central contract, which the Store does not decide. Proposal: an additive `entitlements: [...]` field on the grant body. Until then, other HCG apps can recognise PIP only from the licence itself. |

## 3. Offers endpoint

`GET /api/public/v1/offers/hcg-lifeos` (`hcg.store.offers/1`) is implemented in the Store server.

- It returns 404 on store.hakmicapitalgroup.com because that domain serves only the static storefront. The Store server
  has not been deployed (`docs/PRODUCTION-DEPLOY.md`).
- It will exist there when the founder approves a server deployment. I am not deploying it.

Both LifeOS offers are `one-time` and `announced`. There is no LifeOS subscription offer at all. Guest subscriptions
are refused by the registry, and `purchasable` stays false unless an offer is approved for sale, open and payments are
live.

## 4. Production licence signing key (founder decision F-17)

**Supported:**

- A dedicated Ed25519 key, read from `HCG_STORE_LICENSE_SIGNING_KEY_FILE` with its id in `HCG_STORE_LICENSE_KEY_ID`.
- It is never in the repository or a `VITE_` variable.
- A `test-` id is refused outside test mode.

**New:** `/api/public/v1/licences/keys` now lists every key still valid for verification:

- `current`: the key the Store signs with now;
- `retired`: past signers, which lifetime licences need;
- `next`: the key for the next rotation, announced in advance.

Each entry has a `status`. Retired and next keys are public JWKs from `HCG_STORE_LICENSE_VERIFICATION_KEYS_FILE`. A
compromised key is removed, never marked. Rotation: publish `next` → ship LifeOS with it → switch the signer → re-issue
if wanted.

**Proposed delivery of the public JWK and `kid`, after the founder approves activation:**

- The founder, or whoever holds the signing infrastructure, generates the key there.
- The public JWK `{kty:"OKP", crv:"Ed25519", x, kid}` is committed to the LifeOS repository by a reviewed change.
- The `x` value is checked against the deployed Store's `/api/public/v1/licences/keys` before a LifeOS release ships.
  The keys endpoint is a check, not the source.

`hcg-store-lic-2027-1` is fine as an id. No key has been created, and production signing is not active.

## 5. Revocation retrieval: confirmed

- **Path:** `GET /api/public/v1/licences/revocations` is stable within `hcg.license-revocations/1`. It needs and reads
  no cookie, identifier or licence id, and sets no cookie.
- **`issued_at` always increases:** it is persisted, so it is strictly greater than the last list served, even if the
  server clock is corrected backwards. Your rollback rule works.
- **Signed by the current key.** Apps that have the current key verify it. After a rotation, an app without the new key
  can't verify newer lists and keeps its old one; shipping `next` first avoids that gap.
- **Test mode:** test-mode lists are signed by `test-` keys, which your production build rightly refuses.

## 6. Lifetime updates in the legal documents (drafts; founder decision F-16)

The wording is in the drafts. Each point you reported as a founder decision has a `[[FOUNDER: confirm …]]` marker, so
nothing can be approved without that confirmation. Nothing is published.

- **`standard-eula` 0.2.0 (draft), Part B, LifeOS product schedule, English and Norwegian:**
  - B4.1: all ordinary standalone updates, including new major versions.
  - B5: future major versions are included, plus what is not included: FR33D0M premium services, separately licensed
    HCG apps, paid cloud infrastructure, and separately licensed external services.
  - B13, Founding Player recognition:
    - the designation, generation 2026 and the PIP cosmetic, which unlock nothing on their own;
    - they survive reinstalling, a new Mac, recovery, claiming and re-issue, and end with a full refund or a lost
      dispute;
    - other HCG apps may show them, which gives no licence to those apps;
    - the F-15 rule.
  - B14, trial: 14 days with every standalone feature, no account and no payment details, nothing renews. After it the
    app is read-only, nothing is deleted or reset, and export, backup and restore keep working.
- **`privacy-policy` 0.2.0 (draft):** the licence also contains the payment-confirmation time and, for Founding Player,
  the keys. Revocation-list fetches are at most once a day, carry no identifier, and reveal only the IP address.

For your short summary, cite **standard-eula 0.2.0 B4, B5, B13 and B14** and **privacy-policy 0.2.0**. Both are drafts,
not in force. The version will change again when the founder and counsel approve them. The final text is the one with
an approval record in `legal/approvals.json`.

## Addendum: PIP as an ecosystem entitlement (your second message)

1. **`ent` on every founding licence.** This is done through the offer's `licence.entitlements`. Every order paid within
   its window gets exactly the three keys. They take effect on the real offer once its licence block is set (F-16).
2. **`pip.*` namespace.** It is defined in the contract ("Entitlement keys and the ecosystem namespace") and enforced in
   `server/src/entitlement-keys.ts`:
   - `<character>.<cosmetic>.<generation>`, lower-case ASCII, naming no app or renderer;
   - one catalogue of defined keys, never removed, reused or renamed;
   - an offer with an undefined or retired key is refused, so no app or offer mints its own;
   - verification is the same everywhere: the signed licence with the Store's public keys, or the central grant.
3. **Claiming.**
   - The central grant now carries `entitlements`, copied from the issued licence, never recomputed. Its `starts_at` is
     the purchase time, the same instant as `pat`.
   - This is an additive field in the proposed D5 contract (`docs/MAIN-SITE-INTEGRATION.md`). HCG's central licensing
     must still accept and expose it (F-18), and the outbox stays inert until D5 is deployed.
   - **Evidence:** database triggers now refuse to delete an order or its licence record, or to rewrite the order's
     `offer_id`, `reference`, product, edition, `created_at` or `confirmed_at`. The issued licence is kept, and replaced
     tokens are archived. The email address stays separately erasable.
   - "Permanently" is raised to the founder against the retention policy (F-19, F-10).
4. **Refund or lost dispute.** It revokes the licence (it goes on the signed list) and the central grant (`revoke`), so
   the title and cosmetic go everywhere. Tested.

**Gap to note:** a customer who buys the founding offer **signed in** with HCG Connect goes through the connected
checkout. That checkout is fulfilled by HCG's central licensing, not by a Store licence, so no `ent` reaches them today.
HCG Payments' connected purchases need the same keys on their central grant. That is for central licensing and HCG
Payments to decide (F-18).

## Field names and rules I would push back on

None. `confirmed_at` is only the Store's internal column name. The licence claim is `pat`, as you proposed.
