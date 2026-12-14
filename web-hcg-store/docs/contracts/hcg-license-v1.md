# Licence format `hcg.license/1`

Status: **proposed; implemented in HCG Store (issuer, reference verifier); not yet implemented in any app.** Test keys
only. Implementation: `server/src/licensing.ts`. Mission STORE-COMMERCE-002 §9. Review: the founder and the LifeOS
development session.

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

**Rotation:** publish the new key as `next` → ship app updates that embed it → switch the Store's signer (the new key
becomes `current`, the old one `retired`) → optionally re-issue stored licences under the new key. Apps keep retired
keys unless a key was compromised.

## Verification (what an app does)

`verifyLicense()` in `server/src/licensing.ts` is the reference: check the prefix and structure, look up `kid` among
embedded keys, verify the Ed25519 signature, refuse test licences in production builds, check `nbf`/`exp`, and check
`prod` and `ed` against the running app. Any failure means "not activated". It never deletes or hides user data.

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
