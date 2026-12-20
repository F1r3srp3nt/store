# HCG Store reply to HCG Legal Centre: commercial safeguards (LC-F27, LC-F29)

Date: 20 Dec 2026. Store reference: implementation checkpoint `df6a43c`, handover `4902190`.
Coordination only. This reply authorises no publication, activation, deployment or merge. Founder decisions are
marked **Founder** and stay open until the founder records them.

| Item | Store answer |
| --- | --- |
| LC-F27 principle | Accepted |
| RA-S1 verification licence | Accepted, built (`claude/store-verification-licence`, b184a1d) |
| RA-S1 internal-testing entitlement | Accepted only as a central grant through HCG ERP / HCG Connect. A Store-minted entitlement is rejected unless the founder approves it |
| RA-S2 written confirmation | Given below, with one gap that needs a decision (§2.3) |
| RA-S3 download records | Accepted, built (`claude/store-download-records`) |
| LC-F29 principle | Accepted |
| RF-S1 notice time and category | Accepted in principle. It needs a Store ⇄ Payments contract amendment and Legal Centre texts before it is built |
| F-1 reopened | Acknowledged. "We email you when the refund has been made" stays unfinalised |
| Pre-order terms 0.2.0 consent text | Acknowledged. The Store wires the final text as a new consent version when Legal Centre provides it |

## 1. RA-S1: verification identity

**Licence (built).** `issue-verification` in the licence ceremony CLI issues one non-commercial `hcg-lifeos`
production licence:
- no `ent`, no `pat`, prefix `HCG-VERIFICATION`, no expiry, same-major updates;
- no order and no payment;
- one unrevoked at a time;
- a revoke-by deadline of 1–168 hours;
- recorded in `verification_licences` (no-delete and revoke-once triggers) and in the ceremony audit;
- listed by the public revocations endpoint once revoked.

It is off unless `HCG_STORE_VERIFICATION_LICENCE=authorized`. Outside test mode it also needs
`HCG_STORE_VERIFICATION_LICENCE_APPROVED=founder-approved` and the production signing key. Details:
`docs/LC-F27-VERIFICATION-LICENCE.md` on that branch.

**Entitlement (not built, by design).** The protected download path accepts only an HCG Connect identity whose central
LifeOS entitlement `authority.check` confirms. The Store recommends that ERP issues the verification identity a central
grant (option B in the LC-F27 document). This needs no Store code and keeps one access path.

A Store-side grant (option C) would add a second way to obtain access to a paid product, so the Store rejects it unless
the founder approves it as a safeguard change.

Conditions on the identity:
- it holds no Store staff permission (publish, approve, publication), otherwise it downloads as staff, not as a customer;
- it is not a guest order and has no Payments record.

**Activation dependency.** Step 2 (download as a customer) requires `HCG_STORE_PROTECTED_DOWNLOADS=enabled` in production. Protected (paid) downloads are
off today, and turning it on is a separate activation with its own checks (see §2.2).

## 2. RA-S2: what internal-testing approval and publication deliver

### 2.1 Pre-order buyers: nothing while Payments' `released_at` is unset (confirmed)

With the HCG Payments gateway (production configuration), a paid pre-order is delivered only through
`deliverDue → authorize(view)` (`server/src/guest-commerce.ts` ~686–704). This requires a fresh HCG Payments read-back
with `may_deliver === true`, and `eligibility.may_deliver` equal to it. Two disagreeing answers authorise nothing.

The Store's own release state never substitutes for this:
- `releaseDue()` returns 0 with HCG Payments (~1640–1642);
- `preorderReleasable` / `preorderDeliverable` (~521–541) only make an order a candidate; they authorise nothing;
- a pre-order buyer receives no licence, no Store entitlement, no central grant and no download grant before fulfilment.
  The central grant (`grantCentral`) is written only for orders with status `fulfilled` and an active entitlement (~1952).

So internal-testing approval delivers nothing to pre-order buyers, and neither does public publication, unless HCG Payments
sets `released_at` and answers `may_deliver`. Payments must confirm the other half: `may_deliver` stays false while
`released_at` is unset.

### 2.2 Who can download a LifeOS build before release

`authorizeDownload` (`server/src/publishing.ts` ~1081–1125) serves an internal-testing build (`approved`) or a public
build (`published`, current) to:
- **Store staff** with the publish, approve or publication permission for the product. Browser sessions without the admin
  grant are treated as customers.
- **Customers.** Any HCG Connect identity that HCG confirms holds a central LifeOS entitlement, but only when:
  - publication is on for the product;
  - `HCG_STORE_PROTECTED_DOWNLOADS=enabled`;
  - the product has a central product id.

  The basis is recorded as `internal-testing-entitlement` or `entitlement`.

The Store does not know who holds central entitlements. For the founder's pre-release check, read-only:

| Where | What to look for |
| --- | --- |
| HCG ERP / HCG Connect | every central `hcg-lifeos` entitlement and grant, with its source (the only complete list) |
| Store `central_grants` | rows with `product_id = 'hcg-lifeos'` and `state = 'active'` (grants the Store asked HCG to make) |
| Store `store_entitlements`, `licences`, `orders` | LifeOS orders with an entitlement or licence (expected: none before release) |
| Store `test_entitlements`, `purchases`, `checkout_sessions` | legacy test-mode records for `hcg-lifeos` (expected: none in production) |
| Store `verification_licences` | the verification licence (once issued) |
| Store staff permissions (HCG Connect) | who holds publish, approve or publication for `hcg-lifeos` |

The Store holds no production data in this environment, so it cannot state the list itself.

### 2.3 Gap: publication turns pre-order offers into ordinary sales

`isPreorder(offer)` (~339) is `preorder.approved && !productReleased(...)`. `productReleased` (`server/src/registry.ts`
370) is true once the catalogue names a current release or once a public release is **published** in HCG Store.
Internal-testing approval does not change it.

At step 3 (publication while `released_at` is unset), the LifeOS offers would therefore:
- stop being pre-orders: no pre-order disclosure and no long-stop;
- become ordinary purchases, if checkout is otherwise open.

Paid orders would still be held until Payments answers `may_deliver` (§2.1), so nothing is delivered early. But the
customer would buy under the wrong terms. This conflicts with "LifeOS is not marked as released" and with the pre-order
terms.

Options for the founder and HCG Payments:
- **Option A (no code).** Keep all LifeOS offers closed (not sellable) from step 3 until step 7.
- **Option B (Store change).** Decide "released" for pre-order purposes from HCG Payments' release (`released_at`), not from
  the Store's publication.

The Store recommends A for the first release and B before any later pre-order. **Founder** decision.

## 3. RA-S3: per-grant download records (built)

Branch `claude/store-download-records`. No schema migration: both records go to existing append-only logs.

**Grant id.** Each grant gets a public grant id, `dlg_` followed by 24 hex characters, derived one-way from the grant's
token hash. The token itself is never recorded.

| Path | Grant issued | File served |
| --- | --- | --- |
| Customer and staff (Ship to Store) | `pub_audit` `artifact.download-granted`: grant, basis, sha256, expiresAt | `pub_audit` `artifact.downloaded`: grant, basis, sha256 |
| Guest order | `order_events` `download_granted`: grant, artifact, sha256, expiresAt | `order_events` `download_served`: grant, artifact, sha256, redemption, range |

- **Time.** The time is the log row's own `at`.
- **Durability.** The records stay after the grant row is cleaned up (guest grants are deleted a day after expiry or on
  revocation).
- **What the SHA-256 means.** The recorded SHA-256 is HCG Store's own hash of the stored file. It was computed at upload
  and verified against the declared hash, and the file is stored read-only. The file is not re-hashed on each download.
- **What "served" means.** "Served" means the Store authorised the request and began streaming. It does not prove the
  transfer completed. A range request is a separate record.

Tests:
- `server/test/guest-commerce.test.ts` "RA-S3: records each grant…";
- the publishing approver-review download test.

Each fails if its record is removed.

## 4. LC-F29 / RF-S1: notice time and category on every refund request

Today the Store relays one request: a pre-order cancellation (`POST /v1/store-orders/payment-requests/{id}/cancellation`)
with an empty body. Withdrawal notices are recorded only in the Store's append-only `withdrawal_requests`; they are not
relayed. The Store has no terminate or report-a-defect categories.

The Store accepts RF-S1 with the following conditions.

**What the Store would send:**
- `notice_received_at`: the Store server's receipt time, never a client-supplied time;
- `category`: one of `cancel`, `withdraw`, `terminate`, `defect`;
- the channel.

**Who computes due dates:** HCG Payments computes them. The Store shows no due date it did not receive from Payments.

**What it needs before it is built:**
1. A Store ⇄ Payments contract amendment:
   - a body on `/cancellation`;
   - a relay for withdrawal (and later terminate and defect), idempotent per notice;
   - Payments' answer carrying the computed due date.
2. Legal Centre texts (en/nb) for the terminate and defect forms and their confirmations, and the customer-facing category
   names.
3. A founder decision that termination and defect reports go through the Store at all, rather than through HCG support.

## 5. Open items acknowledged

- **F-1.** The refund-confirmed message stays unfinalised until it is qualified for the long-stop and cancellation cases.
  It also depends on the production mail transport (St-2, a founder decision).
- **Pre-order terms 0.2.0.** The new `preorder-acknowledgement` text covers:
  - cancel until the later of release or the end of the withdrawal period;
  - the right to cancel until delivery;
  - the automatic refund if the product is not released by the deadline.

  The Store adds it as a new consent version, with a new hash, when Legal Centre provides the final en/nb text. Orders
  keep the version they were placed under. No Store behaviour changes until the contract and terms are agreed.

## 6. LifeOS release-verification procedure (P2, P5–P7, V2–V7)

These answers are for the LifeOS release-verification procedure, which is prepared but not executed and runs only after
Gate B. The founder is the operator.

| Step | Store answer |
| --- | --- |
| **P5 revocation list** | On 20 Dec 2026, `GET /api/public/v1/licences/revocations` and `/api/public/v1/licences/keys` return 404 in production (read-only check). In the upgraded build both routes exist, but both return 404 until a production licence signing key is configured. Once it is, the list is signed with that key's `kid` and lists revoked order licences, canaries and verification licences. So the endpoint is served only after the upgrade **and** the production key ceremony, each separately authorised. `issued_at` is the server time, strictly increasing between lists. Responses carry `cache-control: public, max-age=300`, so a list fetched within 5 minutes of a revocation may be a cached copy. |
| **P2 / V2 key ceremony record** | Not created: production key generation is not authorised. The ceremony outputs the public `kid` and a fingerprint (SHA-256 of the raw Ed25519 public key, hex in groups of four). It records fingerprints only, and `/api/public/v1/licences/keys` then publishes the public key. LifeOS compares only these public values. The Store never exposes the private key. |
| **P6 / V3 verification licence** | Built (§1, `claude/store-verification-licence`): `hcg-lifeos`, no `ent`, marked verification (`HCG-VERIFICATION`), no order, no payment, no transaction or revenue record. It cannot start or affect the Founding campaign (no order and no offer are involved), and is recorded and revocable. Not on `main`; it ships only with an approved upgrade. |
| **V3 internal-testing approval and digest** | The Store computes SHA-256 of the stored bytes at upload and rejects a mismatch with the declared hash. The release view shows it, and approval is bound to that file set. The founder compares it with R0. From `claude/store-download-records`, each download grant and each served file is recorded with the same SHA-256 (§3). |
| **V3 protected download as a customer** | Needs `HCG_STORE_PROTECTED_DOWNLOADS=enabled` in production and a central LifeOS grant for the verification identity through ERP (§1). The identity must hold no Store staff permission. |
| **P7 / V5 confirmation before publication** | Pre-order buyers receive nothing from internal-testing approval or publication while HCG Payments' `released_at` is unset (§2.1, confirmed). **Not confirmed: "enables no public purchase".** A public publication makes the Store treat LifeOS as released, so pre-order offers stop being pre-orders (§2.3). No purchase opens only if every LifeOS offer stays closed from publication until Payments writes `released_at` (Option A), or checkout stays disabled. HCG Store has no "controlled" listing: a published public release is shown to every visitor of the product page. |
| **V6 download through the production listing** | Same conditions as V3 (protected downloads on, central grant), plus the explicit publication step. |
| **V7 revocation** | `revoke-verification` records `revoked_at` and prints it. The next signed list contains the licence id, with `issued_at` after that time (subject to the 5-minute cache above). |
