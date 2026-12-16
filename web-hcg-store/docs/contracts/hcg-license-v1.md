# Licence format `hcg.license/1`

Contract version: **1.0.0**

Status: **the one shared licensing contract between HCG Store and LifeOS**, proposed for joint adoption.
- **Implementations:** HCG Store (issuer and reference verifier: `server/src/licensing.ts`); LifeOS (verifier).
- **Architecture:** confirmed by the founder on 16 Dec 2026.
- **Keys:** test keys only; no production key exists yet.

## Governance (one contract, no local redefinitions)

- **This file is the contract.** It lives in the HCG Store repository, `docs/contracts/hcg-license-v1.md`. Neither
  application redefines any part of it: not in code comments, not in its own documents, not in tests. An app's
  documents may only refer to it by version.
- **Versioning.**
  - **Patch** (1.0.x): wording only.
  - **Minor** (1.x.0): additive and backward compatible, for example a new optional field. Old licences stay
    valid, and old apps keep accepting what they accepted before.
  - **Major:** a new format prefix (`HCGL2.`).
  - Every change names its version in the change log below.
- **Conformance vectors:** `docs/contracts/hcg-license-v1.vectors.json`, SHA-256
  `32a0b35b8eb64d8c478191e285b3e33f8d9db9e79cc1baee115f15c08bcfa7f6`.
  - Both applications run every vector in their own test suites and must reproduce every expected result: HCG Store
    in `server/test/licence-contract-vectors.test.ts`, LifeOS in its licence tests.
  - An app pins the contract version and this SHA-256.
  - The vectors are regenerated (`npx tsx scripts/licence-vectors.ts`) only together with a version change.
  - They hold public material only, made with throwaway keys that are not HCG Store keys.
- **Change process.** Either side proposes a change in a handoff (`docs/handoffs/`). Both implementations confirm
  that their tests pass, and the founder approves before the version changes. A production build ships only with a
  contract version both sides have confirmed.
- **Confirmation record.**
  - HCG Store: 1.0.0, vectors pass (this branch).
  - LifeOS: **pending** (`docs/handoffs/LIFEOS-CONTRACT-1.0.0.md`).

### Change log

| Version | Change |
| --- | --- |
| 1.0.0 | First shared version. It reconciles HCG Store and LifeOS on five points, listed below |

The five points reconciled in 1.0.0:
1. **Verification order.** Revocation is checked before time, product and edition.
2. **The `canary.` namespace.** The restricted canary licence is part of the contract.
3. **The keys app requirements** (rotation and recovery).
4. **The network identity of app requests.**
5. **The Store-side key configuration names.**

## Principles

- A licence is **commercial proof of purchase**, not an identity. Signing in with HCG Connect is never licence
  activation, and a licence never requires an account.
- **Perpetual licences verify offline**, with a public key embedded in the app. No network connection is ever required
  to use a product the customer bought.
- Only public keys ship in apps. The signing key is the Store's own Ed25519 key, separate from any payment credential
  (HCG Store holds no Stripe credential at all).
- No personal data in the licence: no email, name, account, device or hardware identifier.
- Expiry or revocation never deletes, encrypts or locks the customer's data.

## Format

```
HCGL1.<base64url(JSON payload)>.<base64url(Ed25519 signature over the ASCII bytes "HCGL1." + payload part)>
```

| Field | Meaning |
| --- | --- |
| `v` | `1` (contract version) |
| `kid` | signing key id; keys whose id starts with `test-` are test keys |
| `lic` | licence id (`lic_…`, opaque, public) |
| `iss` | `"hcg-store"` |
| `prod`, `ed` | catalogue product id and edition id (`null` for a product without editions) |
| `typ` | `perpetual` (issued now); `subscription`, `organization` reserved, not issued until approved |
| `pref` | purchase reference shown to the customer (order reference, not a payment identifier) |
| `iat`, `nbf`, `exp` | seconds; `exp: null` for perpetual |
| `upd` | update entitlement: `{ "policy": "all" \| "same-major", "major": n \| null }` |
| `mode` | `test` or `live`; production app builds refuse `test` licences and `test-` keys |
| `ent` | *optional*: entitlement keys granted with the purchase, from the offer's licence description (`licence.entitlements` in `server/data/offers.json`); each `[a-z0-9._-]{1,100}`, at most 32. Omitted when there are none. A key unlocks no software by itself |
| `pat` | *optional*: original purchase time (seconds): when the money was confirmed — HCG Payments' `succeeded_at` if it is within bounds (no earlier than the order, at most 2 minutes after the Store received the confirmation), otherwise the time the Store recorded HCG Payments' verified confirmation (`orders.paid_at`, recorded once at `payment_confirmed`; orders confirmed before it fall back to `orders.confirmed_at`). Never the order's creation or fulfilment time, never rewritten |

`ent` and `pat` were added within `/1`; they are optional, so licences issued before them stay valid. Any **other**
unknown field still makes a licence `malformed`.

### Founding Player (`ent`)

An offer whose licence lists entitlements gives them to an order only if the order was paid within its own payment
window (`licenceEntitlements()` in `server/src/guest-commerce.ts`, the only place this rule lives). An order can be
created only while its offer is on sale and is locked to that offer, so an order created before the offer ends and paid
within its window keeps the entitlements; a payment that arrives after the order expired (honoured and flagged as late)
receives the licence without them. **This rule is provisional** (LifeOS's recommendation; founder decision F-15 in
`legal/READINESS.md`).

The LifeOS Founding Player offer is proposed to carry `["lifeos.founding-player", "lifeos.founding-generation.2026",
"pip.founding-player.2026"]` with `upd: {policy: "all", major: null}` (docs/handoffs/LIFEOS-FOUNDING-ENTITLEMENTS-REPLY.md).
The shipped offer is still `announced` with no licence description, so nothing is issued for it.

### Entitlement keys and the ecosystem namespace

Every key an offer may carry is defined once in `server/src/entitlement-keys.ts`. HCG Store is the only issuer: the
registry refuses an offer that lists an undefined or retired key, and no app mints its own. A defined key is never
removed, reused for another meaning or renamed, because licences already issued carry it for life.

- **Product keys**, `<product>.<name>…` (e.g. `lifeos.founding-player`, `lifeos.founding-generation.2026`), mean
  something to one product. Only that product's offers carry them; test-only offers are exempt, so fixtures can use them.
- **Ecosystem keys** live in an ecosystem namespace, today `pip`. Format `<character>.<cosmetic>.<generation>`: three
  lower-case ASCII segments (`[a-z0-9]+(-[a-z0-9]+)*`), naming no app or renderer. Example: `pip.founding-player.2026`,
  PIP's Founding Player cosmetic, a permanent ecosystem entitlement for qualifying Founding Players that is never sold on
  its own. Every HCG app that supports PIP recognises it.

**Where apps find them:**
- in the signed licence, verified with the Store's public keys, which needs no account;
- or, once the customer has connected an HCG account, in the central grant. The grant carries the same keys copied
  from the issued licence, never recomputed (`entitlements` on the D5 grant body, PROPOSED in
  `docs/MAIN-SITE-INTEGRATION.md`).

Both come from the same purchase. A full refund or a lost dispute revokes the licence and the central grant, which
removes the keys everywhere.

### Re-issue (key rotation, format migration)

`reissue()` re-signs an order's licence with another key. Only `kid`, `iat` and the signature change; `lic`, `pref`,
`pat`, `ent` and every other claim are copied, so a revocation by `lic` covers every copy. A licence issued before
`pat`/`ent` existed gets them from its order (the recorded confirmation time; the offer, under the rule above). The
replaced token is archived (`licence_reissues`, append-only). Revoked licences are not re-issued. Recovery, the
completion page and claiming deliver the stored token; none of them mints a new licence or purchase time.

## Keys

`GET /api/public/v1/licences/keys` returns `hcg.license-keys/1`: `{ format, keys: [JWK…] }`, each an OKP/Ed25519 public
JWK with `kid`, `use: "sig"`, `alg: "EdDSA"` and `status`:

- `current`: the key the Store signs with now;
- `retired`: a key that signed licences in the past and is still valid for verifying them (lifetime licences must keep
  verifying after a rotation);
- `next`: the key the Store will sign with after the next rotation, published in advance so apps can ship it first.

A compromised key is removed from the list, not marked. Retired and next keys are public keys only, configured with
`HCG_STORE_LICENSE_VERIFICATION_KEYS_FILE` (`{ "keys": [{ kid, kty, crv, x, status }] }`; a private key, a duplicate
`kid`, two `next` keys or a `test-` key outside test mode is refused). Apps embed the keys at build time; fetching them
at run time is optional and must never be required.

**Rotation:**
1. Publish the new key as `next`.
2. Ship app updates that embed it.
3. Switch the Store's signer: the new key becomes `current`, the old one `retired`.
4. Optionally re-issue stored licences under the new key.

Apps keep retired keys unless a key was compromised.

**Loss and compromise** (consequences in `docs/LICENCE-KEY-CEREMONY.md` §3.1):
- Losing a key never invalidates issued licences, because apps verify with public keys.
- Losing both private keys stops new licences until apps ship a new key.
- A compromised key is removed from the document. Apps that update refuse it (`unknown_key`), and the Store re-issues
  genuine licences under `next` with the same `lic`, `pref` and `pat`.

## Verification (what an app does)

`verifyLicense()` in `server/src/licensing.ts` is the reference. Any failure means "not activated". It never deletes
or hides user data.

### Verification order (normative)

An app checks in this order and reports the **first** failure. The order matters because apps show the reason.
1. `malformed`: wrong prefix, not exactly two parts, invalid JSON, a field missing, or an unknown field.
2. `unknown_key`: `kid` is not among the embedded (or pinned) public keys.
3. `bad_signature`.
4. `test_licence`: a production build and `mode: "test"` or a `test-` key id.
5. `revoked`: `lic` is in the last revocation list whose signature the app verified.
   - Checked before time, product and edition, so every app gives the same answer for a revoked licence: also
     after it expires, and in an app it was never meant for.
   - An app that has never fetched a list skips this step.
6. `not_yet_valid` (`nbf` after now), then `expired` (`exp` not null and not after now).
7. `wrong_product`: `prod` is not the running app's catalogue product id.
8. `wrong_edition`: `ed` is not the edition being checked.

Signature acceptance (steps 1–4) and entitlement acceptance (steps 6–8) are separate questions. A licence can carry a
valid HCG signature and still give nothing in this app. The canary below relies on this.

### What a valid licence gives

- It activates `prod`/`ed` in the app whose catalogue product id is `prod`, and nothing in any other app.
- `ent` keys are additive designations (see above). They unlock no software by themselves, and an app recognises only
  keys defined in `server/src/entitlement-keys.ts`.

## Restricted canary licence (normative)

HCG Store may issue a canary: a correctly signed licence that proves, with the production key, that apps refuse a
licence for another product. A canary always has:
- `prod` in the reserved namespace `canary.<name>` (`^canary\.[a-z0-9-]{1,40}$`). HCG Store enforces this in its
  database. No catalogue, offer or draft product id can contain a dot, so a canary can never be a sellable product;
- `ed: null`, `pref: "CANARY"`, a `lic` beginning `lic_canary`, no `ent` and no `pat`;
- an expiry at most 24 hours after issue.

Requirements for apps:
- **Never activate a canary.** It fails at step 7 (`wrong_product`), or at step 5 once revoked.
- **Never treat `canary.` as an entitlement.** An app must not map any `canary.` product to features, editions,
  Founder or Founding Player status.
- The ceremony's canary for LifeOS is `canary.lifeos-ceremony` (`docs/LICENCE-KEY-CEREMONY.md` §5). The vectors
  `canary-not-lifeos` and `canary-revoked` are its test form.

## Requirements for apps (normative)

1. **Embed the keys at build time.**
   - Embed `current` and `next`, and every `retired` key, from `/api/public/v1/licences/keys`.
   - Fetching keys at run time is optional and never required.
   - Production builds embed no `test-` key and accept no `test` licence.
2. **Ship `next` before the Store promotes it.** An app that does not embed a key cannot verify licences or
   revocation lists signed with it.
3. **Keep `retired` keys** for lifetime licences. Drop a key only when the published document no longer lists it
   (compromise).
4. **Revocation lists.**
   - Verify the signature with an embedded key before using a list.
   - Keep only a list with a newer `issued_at` than the one held.
   - A missing or unverifiable list means "unknown", never "nothing revoked". The licence stays activated, because
     revocation is best effort offline.
5. **Requests to HCG Store carry no identifier.** The only requests are the ones in "Network identity" below.
6. **Pin this contract.** Record the contract version and the vectors SHA-256 in the app's own test, and run every
   vector.

## Network identity of app requests (normative)

An app may send only the following requests to `store.hakmicapitalgroup.com`, over HTTPS, from a session with no
cookies, credentials or cache:
- `GET /api/public/v1/licences/revocations`;
- `GET /api/public/v1/licences/keys` (optional);
- product-specific public reads named in the product's privacy declaration (LifeOS: `GET /api/public/v1/offers/hcg-lifeos`).

Each request:
- has no query string and no body;
- carries no account, licence, order, device or hardware identifier;
- sends only `Host`, `Accept: application/json`, `Accept-Language: en`, `Accept-Encoding: gzip, deflate`,
  `Connection: keep-alive` and `User-Agent: <ProductName>`, with no version or OS.

Request identity is declared in the product's privacy declaration (`docs/privacy/LIFEOS-NETWORK-FLOWS.md` for LifeOS),
including what timing reveals.

## HCG Store configuration (for the operator; not seen by apps)

- **The private signing key:** the platform secret `HCG_STORE_LICENSE_SIGNING_KEY`, a PEM.
  - It is **not** `…_PEM`: that name is ignored.
  - Alternatively, a file named by `HCG_STORE_LICENSE_SIGNING_KEY_FILE`, never on the snapshotted data volume. The
    two sources are mutually exclusive.
- **Its id:** `HCG_STORE_LICENSE_KEY_ID`, in `fly.toml`.
- **Retired and next keys (public):** `HCG_STORE_LICENSE_VERIFICATION_KEYS_FILE`.
- **Custody and ceremony:** `docs/LICENCE-KEY-CEREMONY.md`.
  - Generated offline.
  - Only the current private key goes to the signer; next stays offline.
  - Encrypted recovery copies on two media.
  - No start-up copy of the key to a file.

## Revocation

`GET /api/public/v1/licences/revocations` returns `hcg.license-revocations/1`: `{ format, kid, issued_at, revoked: [lic…],
signature }`, where `signature` is Ed25519 over the JSON of the other fields in that order. Apps **may** fetch it when
online and cache it.

- The path is stable within `/1`. The request needs no cookie, identifier or licence id, and none is read.
- `issued_at` strictly increases from one response to the next, even if the server clock is corrected backwards (it is
  persisted), so an app can keep only a list newer than the one it holds (rollback protection).
- It is signed by the **current** key. After a rotation an app that does not yet embed the new key cannot verify newer
  lists and keeps the one it has; the rotation procedure above (ship `next` first) avoids that gap.

Limits that must be stated honestly to customers and the founder:

- A device that never goes online cannot learn of a revocation. Refunds and lost disputes cannot immediately disable an
  offline perpetual licence.
- A licence string can be copied. Deterrence is the purchase reference inside it, optional online revocation, and (if
  approved later) a per-licence activation count. Intrusive hardware fingerprinting and continuous connectivity checks
  are out of scope by decision.

## Open questions for LifeOS (and the founder)

1. Where the app stores the licence (Keychain item vs. file in Application Support) and how it is backed up and
   migrated to a new Mac (it is portable by design).
2. Whether to add an optional, privacy-preserving activation count (e.g. 3 Macs) via an online check-in that can be
   skipped offline — needs a policy decision.
3. ~~Update policy per offer~~: LifeOS proposes `all` (including future major versions) for both lifetime offers;
   awaiting the founder's confirmation (standard-eula 0.2.0 B4.1).
4. Subscription licences: a separately approved renewal policy (e.g. short-lived signed renewals with a generous
   offline grace period). Not issued in this contract version.
