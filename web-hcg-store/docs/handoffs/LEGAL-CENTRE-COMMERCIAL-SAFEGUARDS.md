# HCG Store handover to HCG Legal Centre: commercial safeguards

**Authoritative Store handover, version of 21 Dec 2026.** It replaces the 20 Dec 2026 version of this file. The 20 Dec
reply (§1–§6) is preserved word for word in Appendix A, and its §7 is carried into Part 1 below.

**Status update, 21 Dec 2026 (after Legal Centre's initial review).** RF-S1 is now **FOUNDER-APPROVED (direct)**: the
founder confirmed it in a Store session on 21 Dec 2026, including unknown-category preservation. The authoritative
record is FD-RF-S1 in `docs/FOUNDER-DECISION-REGISTER.md`. Only the RF-S1 status lines below changed; the rest of this
handover is as reviewed.

Coordination only. This handover authorises no implementation, merge, deployment, key ceremony, publication,
commercial release, paid pre-order, campaign or live payment. Every commercial switch is off. Production runs `main`
`1768176` (observed 16 Dec 2026). It has payments disabled and offers free HCG Mail downloads only. None of the work
below is in production.

## Part 1. Current state

### 1. Status legend and checkpoints

| Status | Meaning |
| --- | --- |
| **IMPLEMENTED** | Code exists on a named Store branch. It is not merged or deployed, and its switch is off |
| **QUALIFIED (Store suite)** | The Store's automated tests pass at the named checkpoint, using rehearsal keys and simulated HCG Payments. Not jointly or production qualified unless the line says so |
| **FOUNDER-APPROVED** | A decision the founder gave in a Store session |
| **FOUNDER-APPROVED (relayed)** | A founder decision relayed verbatim by another HCG session. It is recorded as relayed, and its confirmation in a Store session is pending |
| **PROPOSED** | A contract or text the Store proposes. It is not agreed by the counterpart and not built |
| **UNRESOLVED** | An open requirement, with its owner |

| Checkpoint | Branch | What | Status |
| --- | --- | --- | --- |
| `df6a43c` | `claude/store-commercial-readiness-003` | CR-003 implementation checkpoint (St-4, St-7 to St-10). **Pinned and unchanged** | IMPLEMENTED, QUALIFIED (Store suite) |
| `4902190` | same | CR-003 documentation handover. **Preserved** | — |
| `a5fdb4e` | `claude/store-cr003-joint-qualification` | Joint-qualification preparation: skipped tests documented; one-time link expiry, replay and concurrency; unresolved Checkout Sessions held (Q-1 to Q-3) | IMPLEMENTED, QUALIFIED (Store suite) |
| `b184a1d` | `claude/store-verification-licence` | RA-S1 non-commercial verification licence (LC-F27) | IMPLEMENTED, QUALIFIED (Store suite) |
| `16c7297` | `claude/store-download-records` | RA-S3 per-grant download records. Earlier reply to Legal Centre | IMPLEMENTED, QUALIFIED (Store suite): 750/750, e2e 114 passed, 2 skipped |
| `d243bb5` | `claude/store-release-authority` | Combines the three branches above. Adds RA-S2 release authority and the Option A release-verification window, plus the revocation-endpoint qualification | IMPLEMENTED, QUALIFIED (Store suite): `npm run check` 792/792 (75 files), e2e 114 passed, 2 skipped |
| `96e54ad` | same | **RF-S1 amendment checkpoint.** The relayed founder decision on the entry point, non-exclusive channels, original receipt timestamps and ERP escalation | PROPOSED (docs only) |
| this handover's commit | same | Unknown-category preservation, replacing the refusal rule at `96e54ad`, and this handover | PROPOSED (docs only) |

The two skipped end-to-end tests write documentation screenshots and assert nothing (`docs/CR-003-JOINT-QUALIFICATION.md`
§1). `d243bb5` is the proposed **successor** to `df6a43c`. The founder and HCG Payments choose which one goes to the
joint Mac qualification.

### 2. Summary

| Item | Implemented | Qualified | Founder decision | Contract | Unresolved |
| --- | --- | --- | --- | --- | --- |
| RA-S1 verification licence | Yes (`b184a1d`) | Store suite | Off unless `authorized`; production needs `founder-approved` and the production key | — | Production key; ERP central grant; access check before protected downloads |
| RA-S2 commercial release authority | Store side (`d243bb5`) | Store suite | Founder directive, 20 Dec 2026: HCG Payments authoritative | PROPOSED PR-1 to PR-5 | HCG Payments `release` field; protected release-authorisation contract (Legal Centre, ERP) |
| Option A, offers closed during verification | Yes (`d243bb5`) | Store suite, including e2e | **FOUNDER-APPROVED**, 20 Dec 2026 | — | Paused-state wording; procedure for an abandoned verification |
| RA-S3 durable download evidence | Stages 1–2 (`16c7297`) | Store suite | Directive §4 | — | Stages 3–6 are recorded on the device by the operator |
| RF-S1 refund notices | No | — | **FOUNDER-APPROVED (direct)**, 21 Dec 2026 (relayed 20 Dec) | PROPOSED RF-1 | Payments, ERP and Legal Centre agreement; Legal Centre texts and rule ids |
| Revocation endpoints | Yes (upgraded build) | Store suite, rehearsal keys | — | `hcg-license-v1` | Production upgrade **and** key ceremony |

### 3. RA-S1: non-commercial verification licence

- **IMPLEMENTED, QUALIFIED (Store suite)** at `b184a1d`, included in `d243bb5`.
  - `issue-verification` issues one `hcg-lifeos` licence: no `ent`, prefix `HCG-VERIFICATION`, no order, no payment,
    no revenue record.
  - At most one is unrevoked at a time, and it has a revoke-by deadline of 1 to 168 hours.
  - It is recorded in `verification_licences` (no delete, revoke once) and in the hash-chained ceremony audit.
  - Once revoked it appears in the signed revocation list.
  - Details: `docs/LC-F27-VERIFICATION-LICENCE.md`.
- **Locks.** It is off unless `HCG_STORE_VERIFICATION_LICENCE=authorized`. Outside test mode it also needs
  `HCG_STORE_VERIFICATION_LICENCE_APPROVED=founder-approved` and the production signing key, which does not exist
  (§8).
- **Entitlement: by design, none from the Store.** Access to the build uses the existing central entitlement through
  HCG ERP (directive §3). The Store issues no entitlement of its own. The verification identity:
  - holds no Store staff permission;
  - receives only the LifeOS verification entitlement;
  - has no purchase or revenue;
  - is time-limited and revoked after verification.
- **UNRESOLVED, before protected downloads are enabled (directive §3).**
  - `HCG_STORE_PROTECTED_DOWNLOADS=enabled` is one switch for every paid product, not a per-product setting. With it
    on, every identity HCG confirms as holding a central LifeOS entitlement can download an internal-testing build.
  - The founder lists every central `hcg-lifeos` entitlement and grant in HCG ERP, every publishing permission in
    HCG Connect, the other paid products, and the Store tables (Appendix A2.2).
  - **Do not enable protected downloads while any unintended holder remains.** The Store cannot see central holders.
  - LifeOS records this check as P15, done by the founder.
  - A Store-side narrowing to named verification identities (a further restriction, never a grant) is PROPOSED only.

### 4. RA-S2: protected commercial release authority

- **Founder directive (20 Dec 2026).** HCG Payments is the authoritative source of commercial release status. This is
  subject to the protected release-authorisation contract being developed with Legal Centre and ERP.
- **IMPLEMENTED, QUALIFIED (Store suite)** at `d243bb5` (`docs/RELEASE-AUTHORITY.md`). It covers six separate stages:
  1. listing publication;
  2. artefact publication;
  3. internal verification availability;
  4. pre-order availability;
  5. commercial release authorisation, decided by **HCG Payments**;
  6. delivery eligibility for each order, decided by **HCG Payments** `may_deliver`.
- **What changed.**
  - Publishing an artefact no longer turns pre-orders into ordinary sales. An offer stays a pre-order until HCG
    Payments reports the release.
  - The Store never sets, infers or caches the release state beyond 5 minutes.
  - Missing, stale, contradictory or future-dated answers count as "unknown", never as "released".
- **Gap closed.** The HCG Connect and package-manager checkouts could have sold a current pre-order as an ordinary
  purchase. They now refuse it, and pre-orders are placed only through the guest checkout with their terms.
- **PROPOSED contract (HCG Payments):**
  - **PR-1:** a `release` field on each offer in `GET /v1/store-orders/offers`;
  - **PR-2:** set only by the protected authorisation process;
  - **PR-3:** written confirmation that `may_deliver` stays false while `released_at` is unset;
  - **PR-4:** optionally, Payments also refuses new orders during verification;
  - **PR-5:** a release is never withdrawn silently.
- **UNRESOLVED.** Until PR-1 exists, the Store treats every release as unknown. A release-verification window can then
  be opened but not closed.
- **Recorded by Legal Centre as RA-S4 (Option B):** offers stay open during a later release. Not built, not enabled.

### 5. Option A: every LifeOS offer closed during final release verification

- **FOUNDER-APPROVED** (20 Dec 2026). **IMPLEMENTED, QUALIFIED (Store suite, including end-to-end)** at `d243bb5`,
  as a fail-closed safeguard, not only a checklist.
- **What closes LifeOS.**
  - An open release-verification window (`release-window open`, before the artefact is published).
  - Automatically: a Store release exists that HCG Payments has not confirmed.
  - Any error reading the state.
- **Paths checked.** Guest checkout (three times per order, including during payment-request creation), reuse of an
  unpaid checkout, HCG Connect checkout, package-manager checkout and every offer list. Client flags are ignored.
- **Publication gate.** Ship to Store refuses to publish the LifeOS artefact unless both hold:
  - the window is open;
  - no payment begun before the window can still complete. Unpaid checkouts are actively expired after 30 minutes.
- **Reopening.** The window closes only on a fresh HCG Payments answer of `released`. That answer is stored with the
  window, and the window records are immutable.
- **Unchanged, each covered by a test.**
  - Existing orders, their terms version, expected delivery and long-stop.
  - Cancellation and refunds, and the long-stop refund.
  - No delivery before `may_deliver`.
  - The Founding campaign: not restarted or extended. After its end it stays ended.
  - The public listing stays visible.
- **Public metadata.** `commerce.state: "paused"`, `purchasable: false` and `salesPaused` on every LifeOS offer. The
  page shows "Purchases temporarily paused" with: "New purchases are paused while the release is verified. Existing
  orders, cancellations and refunds are not affected. Nothing can be bought or charged now."
- **UNRESOLVED.**
  - **Legal Centre** approves or replaces the wording above.
  - **Founder:** a procedure for reopening pre-orders after an abandoned verification. Proposed: `close --abandon`,
    with the release withdrawn, HCG Payments `not_released` and a recorded founder approval. Not built.
- **LifeOS alignment.** V5 is "publish with every LifeOS offer closed". The founder's pre-publication check is
  `docs/RELEASE-AUTHORITY.md` §4.3.

### 6. RA-S3: durable download evidence

- **IMPLEMENTED, QUALIFIED (Store suite)** at `16c7297`. Each download grant gets a public id, `dlg_` plus 24 hex
  characters, derived one way from its token hash.
  - The grant and each served file are written to append-only logs: `pub_audit` for customers and staff,
    `order_events` for guest orders.
  - Each record carries the basis, SHA-256 and expiry.
  - The records survive the cleanup of grants.
- **Accepted by Legal Centre as proof of initiation only.** A file-serving record alone does not establish delivery.
  The six stages are kept separate:

| Stage | Evidence | Established by |
| --- | --- | --- |
| 1. Download authorisation | `artifact.download-granted` / `download_granted` | HCG Store |
| 2. Download initiation | `artifact.downloaded` / `download_served`: the request was authorised and streaming began | HCG Store |
| 3. Completed transfer | Not visible to the Store. The device records the received size | Verification device |
| 4. Verified artefact integrity | The device computes SHA-256 independently and compares it with the qualified reference (the Ship to Store release record and R0) | Device; the operator records it |
| 5. Successful installation | Installation on macOS | Device / LifeOS |
| 6. Successful licence activation | LifeOS activates the verification licence. The Store shows only issuance and revocation | LifeOS |

- **Integrity, stated as it actually is.** An earlier Store report called these logs "tamper-proof". That was
  inaccurate.
  - `pub_audit` and `licence_ceremony_audit` are append-only by SQLite triggers and hash-chained.
  - `order_events`, `withdrawal_requests`, `verification_licences`, `licence_canaries` and
    `release_verification_windows` are trigger-protected only.
  - None of them protects against someone with write access to the database file or the machine. A changed hash
    chain is detectable only against a chain head kept elsewhere.
  - These are application-level controls, with no absolute tamper-proof claim.

### 7. RF-S1: non-exclusive refund notice channels and original receipt timestamps

- **FOUNDER-APPROVED (direct), 21 Dec 2026** (FD-RF-S1, `docs/FOUNDER-DECISION-REGISTER.md`). The founder confirmed
  in a Store session the policy below, which the HCG LifeOS session had relayed verbatim on 20 Dec 2026, including
  unknown-category preservation:

  > "I approve HCG Store as the customer-facing entry point for termination, defect and other applicable refund
  > requests under RF-S1. Payments remains responsible for financial execution, ERP for governance and escalation, and
  > Legal Centre for contractual and statutory requirements. Preserve the original customer notice timestamp and
  > applicable legal deadlines. Do not make Store the exclusive means of exercising statutory consumer rights."

- **PROPOSED contract amendment RF-1** (`docs/contracts/AMENDMENT-RF1-REFUND-REQUESTS.md`; checkpoint `96e54ad`, then
  this handover's commit). **Not built**, except the Gate A subset: since D-9 (22 Dec 2026, `2a51118`, TEST) the pre-order
  `/cancellation` carries the customer's rf-s1/1 notice (`AMENDMENT-RF1-REFUND-REQUESTS.md` §12).
  - **Original receipt timestamp.** `notice_received_at` is the time HCG first received the notice, on whichever
    channel.
    - In the Store it is the Store server's receipt time, never a client time.
    - It is fixed at insert and carried unchanged on every retry and in every system.
    - Deadlines run from it, whenever a relay arrives.
  - **Non-exclusive.** Email, letter and support notices are equally valid.
    - HCG ERP records their own original time and submits them to HCG Payments.
    - The Store never re-times or relays a notice it did not receive.
    - The Store's pages say that other channels remain available, in Legal Centre's wording.
    - No account is needed.
  - **Duplicates.** If the same issue is raised on two channels, both notices are kept and the earliest governs.
    There is one refund, never two.
  - **Unknown-category preservation (changed after `96e54ad`).** A notice that fits no defined category, or carries
    one the receiver does not recognise, is never refused, dropped or remapped.
    - It is stored as `unclassified`, with the customer's `stated_category` verbatim.
    - It is escalated to HCG ERP for classification.
    - ERP's classification is added as a new record and never overwrites what the customer stated.
    - The deadline runs from the original time.
  - **ERP escalation.** HCG ERP governs escalation, including relays HCG Payments has not acknowledged after 1 hour.
    HCG Payments carries ERP's escalation status, so the Store has one counterpart.
  - **The answer the Store shows**, all computed by HCG Payments: statutory and contractual deadlines with rule ids,
    eligibility, escalation status, and the confirmed outcome. A refund is shown as made only with `confirmed_at`.
    F-1 stays unfinalised until then.
  - **While HCG Payments is unreachable,** the Store records the notice, confirms receipt with the original time and
    retries. The customer never has to resend.

### 8. Production signing key and revocation-endpoint blockers

- **UNRESOLVED (Gate B blocker recorded by the founder).** Production answers 404 for
  `/api/public/v1/licences/revocations` and `/keys` (read-only check, 20 Dec 2026).
- **Cause, established by two independent observations.**
  - `main` `1768176` does not contain these routes: they were introduced by `1caa548`, which is not in `main`.
  - Production's own `/api/v1/health` answer has none of the fields the upgraded build adds.
  - So today's 404 comes from the **missing production upgrade**.
- **Second prerequisite.** The upgraded build also answers 404 until the **production signing key** from the key
  ceremony is configured. After the upgrade, `health.licenceKeyId` tells the two cases apart. No ceremony is
  authorised.
- **QUALIFIED (Store suite, rehearsal keys)** at `d243bb5`:
  - E-1: served, `hcg.license-revocations/1`;
  - E-2: kid and fingerprint (SHA-256 of the raw Ed25519 key, 16 groups of 4 hex characters), signed-list
    authenticity;
  - E-3: exactly the revoked order, canary and verification licence ids, ids only;
  - E-8: no in-process cache, `cache-control: public, max-age=300`, `issued_at` strictly increasing across clock
    changes and restarts.
- **Combined effect with LifeOS.** With LifeOS' 24-hour refresh, the worst case is about 24 h 5 min for an online
  device, longer during an outage. An offline device never learns of a revocation.
- **Open items.**
  - A restore from an older backup needs revocations re-applied.
  - Monitoring is PROPOSED only.
  - Details: `docs/REVOCATION-ENDPOINTS.md`.

### 9. Gate A and Gate B qualification requirements (as recorded in Store documents)

The founder's own gate lists are authoritative. This is the Store's view of what each gate needs. Each item is a
separate authorisation.

**Gate A: commercial opening (paid pre-orders).**

| Requirement | Owner | State |
| --- | --- | --- |
| Choice of Store checkpoint for the joint Mac qualification (`df6a43c` or successor `d243bb5`) | Founder, HCG Payments | UNRESOLVED (20 Dec). **Resolved 24 Dec 2026:** CR-004, Store `2a51118` with HCG Payments `7a7d01f`, lock `f64167b` (`CR-004-STORE-CANDIDATE.md` §3.7). Other rows unchanged here |
| Joint checkpoint pinned; joint simulated regression (A1 joint run, three-way reconciliation, `gate-b-e2e`, J1 to J8) | HCG Payments, Store | UNRESOLVED |
| Founder Mac session: S-T1 (A1 re-run) and S-T2 (verification rehearsal in TEST) | Founder | UNRESOLVED |
| Licence key: ceremony before the opening (Option A, recommended) or St-10 deferral (Option B) | Founder | UNRESOLVED |
| Live readiness conditions (St-9): HCG Payments as provider, approved legal documents with a seller contact, a production mail transport (**St-2: none exists**), account linking off, deferred delivery and pre-orders agreed, licence key or St-10, persistent secret key and production database | Store, founder | UNRESOLVED |
| Lifting the Store's test-only HCG Payments client (the activation change) | Founder | UNRESOLVED |
| Customer wording: LC-5, pre-order terms 0.2.0, paused-state text | Legal Centre | UNRESOLVED |
| Partial-refund policy (2a to 2c) | Founder | UNRESOLVED |
| Founding counting rule confirmed with HCG Payments; offers to `approved-for-sale`; pre-order policy and dates; HCG Payments' own Gate A | Founder, HCG Payments | UNRESOLVED |
| Production Store upgrade (`docs/PRODUCTION-RECONCILIATION.md`) | Founder | UNRESOLVED |

**Gate B: release (verification and delivery).**

| Requirement | Owner | State |
| --- | --- | --- |
| Production upgrade **and** key ceremony; revocation endpoints served and checked (§8, E-1 to E-8 in production) | Founder | UNRESOLVED |
| Founder Mac session S-T3 (Gate B) | Founder | UNRESOLVED |
| HCG Payments PR-1 (`release` field) and PR-3 (`may_deliver` confirmation) | HCG Payments | UNRESOLVED |
| Option A procedure: open the window, no payments in flight, publish, verify, HCG Payments authorises, close (`docs/RELEASE-AUTHORITY.md` §4) | Founder | IMPLEMENTED (Store); not yet run |
| RA-S1: ERP central grant for the verification identity; access check (P15) before enabling protected downloads; protected downloads enabled as a separate activation | HCG ERP, founder | UNRESOLVED |
| RA-S3 evidence stages 1 to 6 recorded for the verification download | Founder, LifeOS | Procedure prepared |
| Verification licence issued (production key and founder approval) and revoked after verification; revocation visible in the signed list (V7) | Founder | UNRESOLVED |
| Commercial release authorised by HCG Payments under the protected contract; pre-orders delivered only on `may_deliver` for each | HCG Payments, Legal Centre, ERP | UNRESOLVED |

### 10. Outstanding dependencies by owner

- **HCG Payments**
  - PR-1 to PR-5 (release field, protected setting, `may_deliver` confirmation, optional refusal during verification,
    no silent withdrawal).
  - RF-1 endpoint and response shape, idempotency, linked duplicate notices.
  - Joint checkpoint and J1 to J8; P-11 and D-LIVE-1.
- **HCG ERP**
  - RA-S1 central grant for the verification identity, and the list of entitlement holders for the access check.
  - RF-1: submitting notices from other channels with their original time; classifying `unclassified` notices;
    escalation.
  - The protected release-authorisation contract.
  - 7.4: production central-grant caller, including suspension during a dispute.
- **HCG Legal Centre**
  - Paused-state wording; LC-5; final pre-order terms 0.2.0 consent text.
  - RF-1: en/nb texts for terminate, defect and "something else", for "other channels remain available" and for the
    receipt confirmation; rule ids per category; the deadline rule for `unclassified` notices.
  - F-1 refund-confirmed message; the protected release-authorisation contract; RA-S4.
- **Founder**
  - ~~Confirm the relayed RF-S1 decision in a Store session.~~ Done 21 Dec 2026 (FD-RF-S1).
  - Checkpoint choice; key Option A or B; partial-refund policy; St-2 mail transport.
  - The abandoned-verification procedure; where monitoring runs.
  - Each activation, separately.
- **HCG Store**
  - Build RF-1 once agreed.
  - St-2 transport qualification.
  - Production checks after the upgrade and ceremony.

### 11. References (all on `claude/store-release-authority`)

| Topic | Document |
| --- | --- |
| Release authority and Option A | `docs/RELEASE-AUTHORITY.md` |
| Revocation endpoints | `docs/REVOCATION-ENDPOINTS.md` |
| RF-1 proposal | `docs/contracts/AMENDMENT-RF1-REFUND-REQUESTS.md` |
| Verification licence | `docs/LC-F27-VERIFICATION-LICENCE.md` |
| CR-003 | `docs/COMMERCIAL-READINESS-003.md`, `docs/CR-003-JOINT-QUALIFICATION.md`, `docs/FOUNDER-DECISIONS-CR-003.md` |
| Store ⇄ Payments contract | `docs/contracts/hcg-store-payments-v1.md` |
| Licence contract | `docs/contracts/hcg-license-v1.md` |

---

## Appendix A. The 20 Dec 2026 reply (§1–§6), preserved as written

Checkpoint references are as of 20 Dec 2026: implementation checkpoint `df6a43c`, handover `4902190`.
- References to "§7" point to Part 1 above.
- Where A2.3 and the P7/V5 row in A6 differ from Part 1 §4–§5, Part 1 applies.
- A4 (RF-S1) is superseded by Part 1 §7. It was written before the founder's entry-point decision.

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

### A1. RA-S1: verification identity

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

### A2. RA-S2: what internal-testing approval and publication deliver

#### A2.1 Pre-order buyers: nothing while Payments' `released_at` is unset (confirmed)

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

#### A2.2 Who can download a LifeOS build before release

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

#### A2.3 Gap: publication turns pre-order offers into ordinary sales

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

### A3. RA-S3: per-grant download records (built)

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

### A4. LC-F29 / RF-S1: notice time and category on every refund request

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

### A5. Open items acknowledged

- **F-1.** The refund-confirmed message stays unfinalised until it is qualified for the long-stop and cancellation cases.
  It also depends on the production mail transport (St-2, a founder decision).
- **Pre-order terms 0.2.0.** The new `preorder-acknowledgement` text covers:
  - cancel until the later of release or the end of the withdrawal period;
  - the right to cancel until delivery;
  - the automatic refund if the product is not released by the deadline.

  The Store adds it as a new consent version, with a new hash, when Legal Centre provides the final en/nb text. Orders
  keep the version they were placed under. No Store behaviour changes until the contract and terms are agreed.

### A6. LifeOS release-verification procedure (P2, P5–P7, V2–V7)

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
