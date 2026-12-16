# HCG Store → LifeOS: critical path for LifeOS macOS 1.0 (reply, 16 Dec 2026)

This is planning information only. No key was generated, and nothing was submitted, deployed or approved. It answers
LifeOS's six critical-path questions, read against Store `claude/store-legal-readiness` (a9774cb and later).

Production facts below come from read-only requests made today to `https://store.hakmicapitalgroup.com`:
- `GET /api/v1/health` returns 200: `mode: production`, `hcgConnect: configured`, `entitlementAuthority: hcg-ecosystem`,
  `payments: disabled`, `protectedDownloads: free-testing-only`, `publishing: enabled`.
- `GET /api/public/v1/offers/hcg-lifeos` and `GET /api/public/v1/licences/keys` return 404. The production server runs
  an older build: no public offers route, and no licence signer configured.

## 1. Licence key ceremony (F-17)

- **Current and next in one ceremony: supported for publication; there is no generation tool.**
  - The server reads one private key: `HCG_STORE_LICENSE_SIGNING_KEY_FILE` (PEM) plus `HCG_STORE_LICENSE_KEY_ID`.
  - It publishes further **public** keys from `HCG_STORE_LICENSE_VERIFICATION_KEYS_FILE`: `{ keys: [{ kid, kty, crv, x,
    status }] }`, at most one `next`. Private keys, duplicates and `test-` keys are refused there.
  - So: generate two Ed25519 key pairs. Install `hcg-store-lic-2027-1` as the signer. List the public JWK of `-2` as
    `next`. Keep `-2`'s private key offline and encrypted.
  - `/api/public/v1/licences/keys` then serves both, and LifeOS pins both.
  - A small Store CLI could generate a pair and print only the public JWK. It is not built; the Store will build it
    when the founder approves the ceremony plan.
- **Canary licence: not supported today.**
  - Licences are signed only when an order for an offer is fulfilled.
  - The revocation list is the set of stored licences with `revoked_at`.
  - A canary needs a new operator CLI. It would sign a `live` licence for a non-sellable product id, store it so it can
    be revoked, and revoke it after LifeOS shows "another product". The Store can build that after founder approval.
- **Host or key first: the production host already exists** (Fly.io, see above). The founder chooses where the key is
  generated: on the host, over SSH, or offline on the founder's Mac and copied once. For the ceremony plan:
  - **Superseded (16 Dec):** see [../LICENCE-KEY-CEREMONY.md](../LICENCE-KEY-CEREMONY.md). The recommendation is a Fly
    secret (`HCG_STORE_LICENSE_SIGNING_KEY`, encrypted in Fly's vault, never on the volume or in its snapshots), with
    encrypted offline backups. The Store's backup sets hold only the database and `/data/artifacts`.
  - The production build must first include guest commerce; today it has no signer.

## 2. Release-manifest key

**Confirmed: off the LifeOS 1.0 critical path.** Ship to Store neither requires nor verifies `hcg.release-manifest/1`.
The `releaseManifests` capability is not in `/api/v1/publishing/capabilities`.

What is mandatory for public macOS delivery:
- Developer ID signature **and** notarization, verified by the Store's own macOS check of the exact stored bytes
  (GitHub Actions "Verify macOS signing (HCG Store)", macOS runner). A Signing Report or the uploader's claim never
  satisfies it.
- An approved privacy declaration covering the release (see 4).
- Approval by a second eligible person, or the founder exception (see 3).

## 3. Self-approval (founder exception)

- **The Store side is live.** The Store reads the policy from HCG at request time and never infers it from an email
  address or a profile:
  - HCG's `/me` must report `product_policy` `founder_owner_all_products`;
  - `/access` must report HCG Store as founder-owned;
  - the account must hold `store.publish`, `store.release.approve` and `store.release.publish` (documented as granted).
- **Whether HCG confirms it in production today** shows only when the founder, signed in on the production Store, opens
  the release's readiness panel. If HCG does not confirm it, the panel names the reason. The Store cannot check this
  without that sign-in.
- If it is not confirmed, HCG central provides it, through the main site / HCG ERP Owner grant. The Store does not.
  The alternative is a second eligible approver.
- The exception never waives signing, notarization or the privacy gate.

## 4. Privacy gate: facts on the HCG Store side

The Store cannot read LIFEOS-DATA-FLOWS §7, because it is on LifeOS's local branch. These are the facts the
declaration can state about HCG Store. The final wording comes from the declaration the founder approves.

| Request (all HTTPS GET to `store.hakmicapitalgroup.com`) | What it sends | What the Store does |
| --- | --- | --- |
| Offers: `/api/public/v1/offers/hcg-lifeos` | Nothing beyond the request itself: no cookie, sign-in, account, licence, order or device identifier | Returns public prices and the purchase button state (`cache-control: no-store`). **Not in the production build yet** |
| Revocation list: `/api/public/v1/licences/revocations` | Nothing; "needs no cookie, identifier or licence id, and none is read" (hcg-license-v1 §Revocation) | Returns one signed list for everyone. The app checks its own licence id against it locally |
| Keys (optional; apps embed them): `/api/public/v1/licences/keys` | Nothing | Returns public keys |

Wording that would be accurate:
- Licence verification is offline. No activation, licence, order, account or device identifier is ever sent.
- Like any web request, these requests reveal the Mac's **IP address** and **User-Agent** to HCG Store's hosting
  provider (Fly.io). Apple's default User-Agent includes the app name and version and the OS/Darwin version.
- The Store application does not log requests. That does not mean no infrastructure logging: see
  [../privacy/LIFEOS-NETWORK-FLOWS.md](../privacy/LIFEOS-NETWORK-FLOWS.md) for what Fly.io states and does not state.
- So "no identifiers sent" is accurate only as "no account, licence, order or device identifier". It is not accurate
  as "nothing about you".
- The release privacy gate requires every network host the build uses (here `store.hakmicapitalgroup.com`) to be
  listed in the approved declaration. Otherwise approval is blocked and a renewed review is required.

Suggested About text (proposal only, to match the approved declaration):
> LifeOS keeps your data on this Mac. It has no accounts and no cloud sync. When online, it fetches LifeOS prices and
> HCG Store's public licence revocation list from store.hakmicapitalgroup.com. These requests contain no account,
> licence, order or device identifier; like any web request, they show your IP address to HCG Store's hosting provider.

The version shown should come from the bundle (`CFBundleShortVersionString`), not a fixed "0.1.0".

## 5. Production timeline

**No evidence-based estimate exists, and the Store will not invent one.** Status of the ACCESS.md launch conditions:

| Condition | Status |
| --- | --- |
| 1. Server deployed, production HCG Connect sign-in verified | Deployed, with HCG Connect configured (health above). Whether the production sign-in verification (PRODUCTION-DEPLOY phases 1–2) passed is not recorded in this branch. The production build predates guest commerce and pre-orders, so it needs a deploy, which needs founder approval |
| 2. HCG central product IDs and entitlement API (D2, D3) | Open, with HCG central |
| 3. Acceptance list against live HCG | Not run |
| 4. Private artifact storage, files approved for delivery | Storage path designed; no LifeOS release exists yet |
| 5. Founder launch approval | Not given |

Also on the path:
- **Email transport:** none chosen. Guest commerce stays off in production without one.
- **Payments:** the real Stripe run on the founder's Mac (HCG Payments runbook); then the founder's live activation.
- **Legal:** approval of the legal documents and counsel's review of A1.

## 6. Trial continuity during an A1 hold (investigation only)

**Option A (a signed hold-continuity pass) is feasible technically.** If it is pursued:
- **Key:** a separate key (for example `hcg-store-hold-2027-1`) with its own key document. Using the licence key would
  mean code that verifies licences could be tricked into accepting a pass if a format check were ever missed. A
  separate key limits the damage if the pass key leaks.
- **Expiry:** the later of the Store's `deliver_after` and HCG Payments' hold. The Store knows its own date and reads
  `may_deliver`; the pass should not assume Payments' exact time.
- **Revocation:** a short expiry is the main control. Putting pass ids into `hcg.license-revocations/1` would change
  that list's meaning. Use a separate list, or no list at all if the passes are short-lived.
- **Getting it to the Mac:** the customer copies it from the order page or email. If the app fetched it, an order
  reference or email address would leave the Mac (the same privacy review as in b) of the status reply).
- **Legal (counsel):** access granted because of the purchase inside the withdrawal period, without the optional A1
  consent and acknowledgement, plausibly counts as beginning performance. The customer would then keep the right of
  withdrawal and might owe nothing for the use (CRD art. 14(4)(b) / angrerettloven). That is consumer-favourable, but
  the risk falls on HCG.

**The Store's view:** Option B (a local one-time extension) needs nothing from the Store and adds no key, data flow or
legal question about the Store. Unless counsel or the founder want A, the Store recommends B.

## Earlier question: customer status definitions

Answered at ef46748: `src/domain/purchase-status.ts`, `docs/PURCHASE-STATUS.md` and
[LIFEOS-PURCHASE-STATUS-REPLY.md](LIFEOS-PURCHASE-STATUS-REPLY.md).
