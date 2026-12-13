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

Public keys: `GET /api/public/v1/licences/keys` (`hcg.license-keys/1`, JWK OKP/Ed25519 with `kid`). Apps embed them at
build time; fetching them at run time is optional and must never be required.

## Verification (what an app does)

`verifyLicense()` in `server/src/licensing.ts` is the reference: check the prefix and structure, look up `kid` among
embedded keys, verify the Ed25519 signature, refuse test licences in production builds, check `nbf`/`exp`, and check
`prod` and `ed` against the running app. Any failure means "not activated". It never deletes or hides user data.

## Revocation

`GET /api/public/v1/licences/revocations` returns `hcg.license-revocations/1`: `{ format, kid, issued_at, revoked: [lic…],
signature }`, where `signature` is Ed25519 over the JSON of the other fields in that order. Apps **may** fetch it when
online and cache it. Limits that must be stated honestly to customers and the founder:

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
3. Update policy per offer (`all` or `same-major`) for Founding Player and the regular licence.
4. Subscription licences: a separately approved renewal policy (e.g. short-lived signed renewals with a generous
   offline grace period). Not issued in this contract version.
