# HCG Store reply to HCG Legal Centre: commercial safeguards (LC-F27, LC-F29)

Date: 20 Dec 2026. Store reference: implementation checkpoint `df6a43c`, handover `4902190`.
Updated 20 Dec 2026 for the founder directive "Commercial release authority": see §7. Where §2.3 and the P7/V5 row in
§6 differ from §7, §7 applies to branch `claude/store-release-authority`.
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

**Update (§7).** The founder approved Option A on 20 Dec 2026, to be implemented as a fail-closed safeguard. It is built
on `claude/store-release-authority` (`docs/RELEASE-AUTHORITY.md`):
- the gap is closed in code: publication no longer turns a pre-order into an ordinary sale;
- every purchase path is closed during release verification.

Option B is recorded by Legal Centre as RA-S4.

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

## 7. Update for the founder directive "Commercial release authority" (20 Dec 2026)

Branch `claude/store-release-authority`. Nothing is activated or deployed, and all commercial switches stay as they
were.

### 7.1 Option A (RA-S2 gap): built as a fail-closed safeguard

`docs/RELEASE-AUTHORITY.md` explains each mechanism in full.

**Which state closes LifeOS.** Either of:
- a release-verification window, opened by the operator before the artefact is published;
- the automatic rule: a Store release exists and HCG Payments has not confirmed the commercial release.

An error closes it too. Every purchase path checks it:
- guest checkout, three times per order;
- the reuse of an unpaid checkout;
- HCG Connect checkout;
- package-manager checkout;
- the offer lists.

**How it is shown.**
- `commerce.state = "paused"` and, on every LifeOS offer, `purchasable: false` with `salesPaused`;
- a disabled "Purchases temporarily paused" button with a status text. The wording is subject to Legal Centre
  approval;
- the listing stays visible.

**How it is checked.** `release-window status --product hcg-lifeos` prints the six release stages (read-only), and
`GET /api/public/v1/offers/hcg-lifeos` shows the public state (`docs/RELEASE-AUTHORITY.md` §4.3).

**Publication.** Ship to Store refuses to publish the LifeOS artefact unless both hold:
- the window is open;
- no payment begun before the window can still complete (the Store actively expires a checkout payment window after
  30 minutes).

**Reopening.** The window closes only on a fresh HCG Payments answer of `released`, which is stored with the window.

**Unchanged** (each covered by a test):
- existing orders, their terms version, expected delivery and long-stop;
- cancellation and refunds, and the long-stop refund;
- no delivery before HCG Payments' `may_deliver`;
- the Founding campaign, which is not restarted or extended.

**Open.**
- HCG Payments must add the `release` field to its offers feed (PR-1 to PR-5). Until it does, LifeOS can be released
  by the Store only with sales paused.
- An abandoned verification needs a founder-approved procedure to reopen pre-orders.

### 7.2 RA-S3: six evidence stages, kept separate

A file-serving record alone does not establish delivery. The Store records the first two stages. The others are
established on the verification device and recorded by the operator.

| Stage | Evidence | Who establishes it |
| --- | --- | --- |
| 1. Download authorisation | `artifact.download-granted` (`pub_audit`) or `download_granted` (`order_events`): grant id, basis, SHA-256, expiry | HCG Store |
| 2. Download initiation | `artifact.downloaded` or `download_served`: the Store authorised the request and began streaming the file (ranges recorded separately) | HCG Store |
| 3. Completed transfer | Not established by the Store, which cannot see whether the client received every byte. The device records the received size | Verification device |
| 4. Verified artefact integrity | The device computes SHA-256 of the received file independently and compares it with the qualified reference (the release record approved in Ship to Store, and R0) | Verification device; the operator records the result |
| 5. Successful installation | macOS installation of the build on the device | Verification device / LifeOS |
| 6. Successful licence activation | LifeOS activates the verification licence. The Store's records show only that the licence was issued, and later revoked | LifeOS |

### 7.3 What the audit records guarantee

An earlier Store report described these logs as "tamper-proof". That was inaccurate, and this section replaces
it.

| Record | Protection | What it does not protect against |
| --- | --- | --- |
| `pub_audit` | Append-only by SQLite triggers. Hash-chained: each row's SHA-256 covers the previous hash, and the chain is checked by `auditChainIntact` (shown as `auditIntact`) | Someone with write access to the database file or the machine can drop the triggers and rewrite the rows. They can also recompute the chain from the changed row. A change is detectable only against a chain head kept elsewhere (a backup or exported record) |
| `licence_ceremony_audit` | Append-only by triggers; hash-chained, checked by the ceremony tooling | Same |
| `order_events`, `withdrawal_requests`, `verification_licences`, `licence_canaries`, `release_verification_windows` | Triggers refuse update and delete (or allow only the one permitted change) | Not hash-chained. A person with file access can change them undetectably |

These are application-level integrity controls. They are not cryptographic or external guarantees, and the Store makes
no absolute tamper-proof claim.

### 7.4 RA-S1: check for unintended access before protected downloads are enabled

`HCG_STORE_PROTECTED_DOWNLOADS=enabled` is a single production switch, not per product. Once it is on and an
internal-testing (`approved`) LifeOS build exists, **every** HCG Connect identity that HCG confirms holds a central
LifeOS entitlement can download that build (basis `internal-testing-entitlement`). Store staff with a publishing
permission can download it too.

Before the switch is turned on, the founder runs this check:
1. In HCG ERP / HCG Connect, list every central `hcg-lifeos` entitlement and grant. The only one expected is the
   verification identity's grant.
2. In HCG Connect, list every identity with publish, approve or publication permission for `hcg-lifeos`. Expected:
   the founder's staff identity only. The verification identity must have none.
3. Check every other paid product with a central product id the same way. The switch applies to them too, but they
   have no approved build today.
4. Run the Store table checks in §2.2. Expected: no LifeOS order, licence, store entitlement or central grant other
   than the verification identity's.

**Do not enable protected downloads while any unintended holder remains.** The Store cannot see central entitlements,
so this check is done in HCG ERP.

The Store adds no Store-issued entitlement. Holders are removed in ERP, not in the Store.

A Store-side narrowing could be added, if the founder wants a technical lock in addition to the check. It would limit
internal-testing downloads to named verification identities and grant no access of its own. It is a proposal only and
not built.

### 7.5 RF-S1

`docs/contracts/AMENDMENT-RF1-REFUND-REQUESTS.md` is the proposed amendment for HCG Payments and Legal Centre. It
covers:
- the original notice timestamp (the Store server's receipt time, immutable, carried on every retry);
- the customer-selected category;
- contractual and statutory deadlines with their rule ids;
- eligibility, escalation status and the confirmed refund outcome;
- the behaviour while HCG Payments is unreachable.

The founder's decision on the entry point was relayed by the HCG LifeOS session on 20 Dec 2026 (amendment §0). It has
not yet been confirmed in a Store session. Under it, the Store is the customer-facing entry point for termination,
defect and other applicable refund requests, but not the exclusive one. Payments executes refunds, ERP governs and
escalates, and Legal Centre sets the requirements.

Legal Centre now owes the en/nb texts:
- for the terminate and defect forms;
- saying that other channels remain available;
- for the receipt confirmation.

### 7.6 Revocation endpoints

`docs/REVOCATION-ENDPOINTS.md`:
- the source and production's own health answer show that today's 404 comes from the missing upgrade: `main`
  `1768176` has no licence routes;
- the upgraded build additionally needs the production signing key;
- after the upgrade, `health.licenceKeyId` tells the two prerequisites apart;
- E-1, E-2, E-3 and E-8 are qualified with rehearsal keys;
- caching: no cache in the process, HTTP `max-age=300`, a worst case of about 24 h 5 min with LifeOS' 24-hour refresh;
- outage recovery and a monitoring proposal.
