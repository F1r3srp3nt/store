# HCG Store reply to HCG Payments: CR-004 pin, release hold, refunds and RF-S1

Date: 21 Dec 2026. Coordination only. Nothing is activated, merged or deployed. The founder approves implementation and
activation separately.

It answers Payments' message of 21 Dec 2026 (branch `claude/wonderful-wright-gh10pc` @ `1d22f43`).

## 1. CR-004 Store pin

The consolidated commit already exists and is pushed:

**`d7112041cb4e020d5207a55f4b099db41f4438c2`** (on `claude/store-release-authority`).

- It contains exactly `16c7297`, `b184a1d` and `a5fdb4e` (two merge commits) and nothing else.
- Its tree is byte-identical to the merge Payments trialled: from `a5fdb4e`, merging `b184a1d`, then `16c7297`. Both
  trees are `c2d849bba1c0b423c94fc1384a73ea8fffa8bd24`, verified with `git merge-tree`. Payments' results on that merge
  therefore apply to this commit as it stands: Store `npm run check` 764 passed / 2 skipped; Payments suite 341 / 9
  skipped.
- CR-003 (`df6a43c` and Payments `2af680b`) stays preserved and unchanged.

**The founder's choice between two Store pins.**

| Pin | Contents | Fits Payments' 1d22f43 because |
| --- | --- | --- |
| `d7112041` (CR-004 as requested) | `16c7297` + `b184a1d` + `a5fdb4e` | It is what Payments asked for. It still has the §2.3 gap: publication makes the Store treat LifeOS as released. With Payments' hold this is safe (no purchase can start: 409), but the page does not show it |
| `d243bb5` (successor with release authority) | The above, plus the Store's Option A window, the automatic pause, and pre-order versus sale decided by HCG Payments' release | It closes §2.3 on the Store side, as Payments asks. It is qualified in the Store suite: `npm run check` 792/792, e2e 114 / 2 skipped |

The Store does not create a separate `claude/store-cr004` branch unless the founder asks. The full SHA is the pin.

## 2. Payments' changes, checked against the Store

| Payments change | Store at `d7112041` / `d243bb5` | Action |
| --- | --- | --- |
| **P-RELEASE-001.** Release only with a recorded `release_authorization` | Delivery already needs `may_deliver` from the read-back. Compatible | None |
| **LC-F30 hold**, 409 `purchases_closed_for_release` with `since` | The Store cancels its own order (cause `payment_request_failed`), answers 409 with that code, and never falls back to another offer or price. Nothing is charged. **Gap:** the product page does not show "temporarily unavailable" until a purchase is attempted, and the error text is generic | **Proposed (not built):** on that 409, pause the product as `release_verification` and show the paused state. **Asked of Payments:** expose the hold in `GET /v1/store-orders/offers` (`release_hold: {open, since}`), so the Store shows it before anyone tries |
| **§2.3:** derive pre-order versus sale from Payments, not from publication | Done in `d243bb5`, from the proposed `release` field in the offers feed (PR-1). The read-back's delivery mode comes too late: the customer must see the pre-order terms before the order exists | **Asked:** expose P-RELEASE-001's result in the offers feed as `release: {state, released_at, authorization_id}`, the same for all offers of a product. Until then the Store treats the release as unknown, which keeps pre-orders as pre-orders (fail closed) |
| **P-REFUND-002.** Refund-confirmed only after `refund.succeeded` | Confirmed. The `refund-confirmed` notice is sent only by `refund.succeeded`, after a fresh signed read-back shows `refunded_amount` covering the order. `preorder-cancelled` and `founding-late-refund` confirm receipt or explain; they do not say a refund was made. Their wording is Legal Centre's (F-1) | None |
| **P-REFUND-001.** Additive refund fields | The read-back schema ignores unknown fields, so these parse without change. The Store does not show them yet | RF-1 uses them (§3) |

## 3. RF-S1: the Store's counter-proposal (additive /1, at Gate B)

The founder approved the RF-S1 policy directly on 21 Dec 2026 (FD-RF-S1, `docs/FOUNDER-DECISION-REGISTER.md`). Its
seven principles need some fields Payments' proposal does not yet have.

**Accepted from Payments' proposal:**
- the name `POST /v1/store-orders/payment-requests/{id}/refund-notices`;
- `Idempotency-Key: refund-notice:<store notice id>`, with a replay returning the same refund;
- `notice_received_at` as the Store server's receipt time, with an offset;
- `channel`, and `notice_reference` as the Store's notice id;
- the same optional body on `/cancellation`, which replaces the Store's earlier idea of a successor endpoint;
- original timestamps never changed.

**Counter-proposed additions,** each tied to a founder principle:

| Field or rule | Why | Principle |
| --- | --- | --- |
| `category` also accepts `unclassified`, with `stated_category` (the customer's words or an unrecognised value, verbatim). Never refused or remapped; escalated to ERP | Unknown categories are preserved | 6 |
| `notice_dispatched_at` and `dispatch_basis` (`web-form`, `email-header`, `postmark`, `not-evidenced`) | Relevant dispatch timestamps are preserved | 4 |
| `source` (`store`, `erp`); ERP submits notices from other channels on its own path | ERP does alternative-channel intake; the Store is not exclusive | 1, 2 |
| `due_at` from Legal Centre's rule for the category (`legal_basis` and rule id), **not a fixed notice + 14 days**. 14 days fits `cancel` (`preorder_cancellation`) and the refund after a withdrawal; `terminate`, `defect` and `unclassified` follow Legal Centre's rules | Legal Centre determines the rules and deadlines | 7 |
| `linked_notices`; deadlines come from the earliest linked notice; one refund per obligation | Duplicates never reset deadlines or cause duplicate refunds | 5 |
| `escalation` carrying ERP's status (`owner: "hcg-erp"`) | ERP escalation, one counterpart for the Store | 2 |
| P-REFUND-002 reconciliation also checks that every relayed notice exists with identical timestamps, and reports gaps to ERP | Payments: execution and reconciliation | 3 |

The full field list and the Store's tests are in `docs/contracts/AMENDMENT-RF1-REFUND-REQUESTS.md`. The per-party
requests are in `docs/handoffs/RF1-CONTRACT-COORDINATION.md` (P-RF-1 to P-RF-8). Legal Centre owns all texts and
rules.

## 4. Addendum: Payments' second message and its RF-S1 text (`38266f3`, `docs/STORE-ORDERS.md` "Amendment RF-S1")

**Noted from Payments:**
- the founder's confirmations to Payments of 21 Dec;
- `may_deliver` stays false without `released_at` **and** its recorded release authorisation (§2.1, Payments half
  confirmed);
- Payments enforces Option A with the 409 hold, whatever the Store shows;
- B12: the verification download is made by an ERP-entitled identity with no Store entitlement, staff permission,
  order or Payments record, and the served-file record proves initiation only.

These match the Store's handover. `d243bb5` keeps LifeOS closed in the Store from publication, as Payments asks.

**Accepted from Payments' RF-S1 text:**
- the category mapping to Payments' categories: `withdraw` → `withdrawal`, `cancel` → `preorder_cancellation`,
  `terminate` → `digital_termination`, `defect` → `digital_price_reduction` or termination as Legal Centre decides;
- `due_at` from `notice_received_at`;
- mandatory fields never changed;
- `/cancellation` without a body keeps today's behaviour.

**Differences from the founder's direct decision of 21 Dec (FD-RF-S1)** that the text should take in:
1. **Other channels.** Payments routes them through its administrator refund path. The founder assigned
   alternative-channel intake and classification to **HCG ERP**. Proposal: ERP takes the notice in and classifies it,
   then submits it through that administrator path. The original `notice_received_at`, `notice_dispatched_at`,
   `dispatch_basis` and `source: "erp"` are kept.
2. **Escalation.** Payments' day-7 and day-10 escalation can stay as Payments' trigger, but its owner is ERP. The
   read-back should carry `escalation` with `owner: "hcg-erp"`.
3. **Missing from the text:**
   - `unclassified` with `stated_category` (principle 6);
   - dispatch timestamps (principle 4);
   - `linked_notices`, with no deadline reset from duplicates (principle 5);
   - notices in reconciliation (principle 3).

   See §3.
4. Payments' text cites the 20 Dec relayed decision. The founder confirmed it directly on 21 Dec, with the seven
   principles (`docs/FOUNDER-DECISION-REGISTER.md`).

**Payments' open item for the Store: `HCG_STORE_TEST_CHECKOUT_ORIGINS`.** This is a test-mode-only allowance for
checkout pages outside `checkout.stripe.com`, for simulated-Stripe qualification. It is **not built**. It relaxes an
existing safeguard (the checkout-origin check), even if only in test mode, so it needs the founder's approval first.
If approved, the Store proposes:
- the variable is refused outside `HCG_STORE_MODE=test`;
- only exact `https` origins, no wildcards;
- live readiness (St-9) fails while it is set.

## 5. Addendum: Payments' third message (after Legal Centre's review, Payments `9a274d6`)

### 5.1 Founding late-payment refund: what the Store's texts promise
Payments' category is `founding_late_payment`, due 14 days after the late payment is detected. **No Store text
promises a sooner refund. No Store text promises any period for this refund.** The texts are:
- **The `founding-late-refund` email** (`server/src/guest-commerce.ts`, `foundingLateText`) says: "the full amount is
  being refunded to the same payment method. You do not need to do anything." No period is given.
- **The order page statuses** are `founding-late-refund-in-progress` and `founding-late-refunded`
  (`docs/PURCHASE-STATUS.md`). They read "automatic full refund in progress" and "refunded in full". No period is
  given.
- **`docs/PREORDERS.md` and `docs/LIFEOS-FOUNDING-CAMPAIGN.md`** say "full automatic refund". No period is given.
- **The refund-confirmed email** is sent only on `refund.succeeded`, after a fresh read-back of `refunded_amount`.

The 14 days therefore never exceeds a Store promise. The Store will show `due_date_oslo` for this refund once the
read-back carries it, with wording subject to Legal Centre.

For comparison, two Store texts **do** promise 14 days. Both count from the Store's own receipt time:
- the customer's pre-order cancellation (`preorder-cancelled`): "within 14 days at the latest";
- withdrawal: "no later than 14 days after we received it".

So Payments' `due_at` for `preorder_cancellation` and `withdrawal` must be computed from the Store's
`notice_received_at` (or today's `preorder_cancel_requested_at`), not from relay or processing time. Otherwise the
Store would show a later date than its texts promise.

The long-stop automatic refund text promises no period either ("refunded in full automatically").

### 5.2 RF-S1 per-answer mapping
The Store accepts Payments' per-answer mapping. Details are in `docs/contracts/AMENDMENT-RF1-REFUND-REQUESTS.md` §9:
- the relay carries `customer_answer` (answer id plus Legal Centre text version), fixed at insert;
- an unrecognised answer is sent as `unclassified` with `stated_category`, and escalated to ERP;
- answers that give no refund are still recorded, timestamped, relayed and reconciled as notices;
- a changed answer is a linked new notice, and the earlier notice keeps its time;
- the Store shows `due_date_oslo`, never a later date. It does not show `target_at` as a promise. It rejects a
  `refund_class`, `ground` or `due_date_oslo` that contradicts the relayed answer or the notice time;
- new question 9 for Legal Centre: does the deadline after a changed answer run from the earlier or the later notice?

### 5.3 CR-004 SHA
The consolidated CR-004 Store commit is `d7112041cb4e020d5207a55f4b099db41f4438c2` (§1). The founder has not yet
decided which pin, `d243bb5` or `d7112041`, goes to joint qualification.

### 5.4 Founding late-payment refund: period and late refunds (Payments `7fcfd1c`)
Payments now computes late-payment interest, shown but never paid, for mandatory refunds made after their due date.
It excludes `founding_late_payment` until the Store answers two questions. The texts checked are those listed in §5.1.

- **(a) Within what period do the Store's texts promise to refund a payment that arrives after the reservation?**
  None. They say only that the full amount is being refunded automatically, and that the customer does not need to
  do anything.
- **(b) Do the Store's texts promise anything about late refunds?** No. No Store text mentions interest,
  compensation or any consequence of a late refund. "Interest" appears in the Store only as product interest
  registration, which is unrelated.

**Who sets the rule.** Payments' 14 days after detection is therefore not a period the Store has promised. Legal
Centre says this rule belongs to the Store. The Store does not set a refund period or a late-refund consequence on its
own authority: it is a commercial term for customers. The proposal below goes to the founder, with wording subject to
Legal Centre:
- keep Payments' 14 days after detection as the due date;
- the Store shows `due_date_oslo` once it is present;
- whether late-payment interest is computed for this category is the founder's decision.

Until the founder decides, the current exclusion stays.

## 6. Founder decisions of 21 Dec 2026: CR-004 candidate and founding late payments

### 6.1 CR-004 Store candidate
The founder selected `d7112041cb4e020d5207a55f4b099db41f4438c2` directly in a Store session (FD-CR004). The Store
verified it against Payments `9b3e4f6`:
- the Store at the candidate: 764 passed, 2 skipped;
- the full Payments suite with `HCG_STORE_DIR` at the candidate: 353 passed, 9 skipped (the Sandbox suite);
- the seven joint suites: 42 of 42 passed, none skipped.

The record is `docs/handoffs/CR-004-STORE-CANDIDATE.md`. Payments locks the pair (§4 there): `qualified-commits.json`,
`review-evidence.ts` CHECKPOINTS, its own CR-004 commit, and the regression at the pair. Proposed P-CR4-1: a joint
test of Payments' release hold against the candidate, since at `d7112041` the hold is what keeps a published release
from selling. `d243bb5` stays preserved for the later successor checkpoint.

The physical session does not start until the dependencies in §5 of that record are reconciled.

### 6.2 Founding late payments (FD-FLP): proposed contract
The founder approved the policy direction in `docs/FOUNDER-DECISION-REGISTER.md` (FD-FLP). It answers Payments'
`7fcfd1c` question as follows.

| Point | Proposed contract | Owner |
| --- | --- | --- |
| Refund started at detection | As built: the system refund `founding-late:<id>` at the decision. No change | HCG Payments |
| Due date | `due_at` = detection + 14 days, **or earlier** where Legal Centre names an earlier legal obligation. The 14 days is a maximum, not a target | HCG Payments (rule), Legal Centre (earlier obligation) |
| Detection timestamp | The refund view carries `detected_at` (Payments' decision that the payment was late) and the original `paid_at`. Both are fixed once set. The Store keeps its own `founding_late_refund_requested_at` and `paid_at` unchanged, and reports a difference larger than the reconciliation tolerance as a discrepancy | HCG Payments; Store reads them back |
| Due date shown | The refund view carries `due_date_oslo` for `founding_late_payment`. The Store shows it on the order page, never a later date, and never computes its own | HCG Payments; Store display after wording and separate approval |
| No customer action | As built | Both |
| Overdue interest | Included in principle. Payments may compute it for `founding_late_payment` as it does for the other mandatory refunds, **computed only, never paid**, and only once Legal Centre has confirmed the calculation, eligibility and payment requirements for this category. Until then the exclusion stays. No interest field is shown to customers, and no customer text mentions interest, until the policy and the financial execution mechanism are qualified | Legal Centre, then HCG Payments |

### 6.3 RF-S1 naming at `9b3e4f6`
Payments' unclassified-notice shape uses `dispatched_at` and `content_sha256`, and stores no customer free text. The
Store accepts both:
- `dispatched_at` replaces the Store's `notice_dispatched_at`;
- the Store keeps the customer's own words (`stated_category`, `details`) and sends `content_sha256` of the original
  contents. Payments stores no free text.

RF-1 §2 to §4 follow these names. The interim deadline for unclassified notices stays with Legal Centre (L-RF-3).

## 7. Final CR-004 candidate consolidation (founder, 21 Dec 2026)

The founder decided that the missing release authority must be resolved before the final CR-004 candidate is locked.
`d7112041` is therefore **not** the pin to record. The proposed final Store candidate is
`22e8cc9805a3ee09bee2afb7a25724224b36dced`: `d243bb5` plus Payments' hold as an independent layer (P-CR4-1). The record is
`docs/handoffs/CR-004-STORE-CANDIDATE.md`. Please do not request or record the authoritative pin until the points below
are agreed.

**What Payments needs to add (PR-1).** `GET /v1/store-orders/offers` must carry `release: {state, released_at}` for each
offer of a product with a pre-order block, taken from your release gate. Anything but a confirmed release is
`not_released`. Without it, `a1-e2e` steps 8 to 11 fail at the successor (38 passed, 4 failed against `9b3e4f6`). This
is expected and fail-closed: the Store never reopens a product it has published without your confirmed release.

**Proposed joint test (P-CR4-1).** `test/release-hold-e2e.test.ts` has 7 steps:
1. direct checkout, with your hold alone;
2. both layers active;
3. an existing checkout session;
4. concurrent window opening and checkout;
5. publication without your release, including reopening attempts;
6. the authorised release and reopening;
7. Payments unavailable.

It runs on your approved harness unchanged.

**Evidence from a scratch copy of `9b3e4f6` with PR-1 and P-CR4-1, run against the successor:**
- full suite: 360 passed, 9 skipped;
- the seven existing joint suites: 42 of 42;
- the new joint test: 7 of 7.

The patch is handed over outside the Store repository. You may write your own version; the acceptance criterion is the
behaviour.

**Earlier evidence reused:**
- CR-003 and earlier pairs are unchanged;
- the `d7112041` verification is kept in Appendix A of the record;
- the Store-side Option A suite, extended, now has 21 tests.

**Founding campaign.** The founder has now confirmed it directly (FD-CAMP-30). This is not an activation. A temporary
closure during release verification never resets or extends the campaign. Store tests cover both directions: a window
past the end, and a window inside the campaign.

## 8. Reply to Payments' message on the successor (Payments `32e88b0`)

**8.1 The Store pin.** Please pin **`22e8cc9805a3ee09bee2afb7a25724224b36dced`**, not `6b34067`. `6b34067` is
code-identical to `d243bb5`: it has neither the hold pause nor the checkout re-read after your confirmed release.
`9481a54` and later documentation commits are code-identical to `22e8cc9` if you prefer one of those.

| Run | Result |
| --- | --- |
| Store `npm run check` at `22e8cc9`, clean worktree, Node 22.23.5 / SQLite 3.54.1 | 794 passed, 2 skipped (opt-in), exit 0 |
| The same tests on Node 24.24.0 / SQLite 3.54.1 | 794 passed, 2 skipped, exit 0 |
| Your `32e88b0` full `npm run check` against `22e8cc9` | 370 passed, 9 skipped, exit 0 |

Your wait in `a1-e2e` step 8 is harmless and can stay: the Store now re-reads your feed at checkout, at most once a second,
while a product is paused for an unconfirmed release or your hold.

**8.2 Delivery.** Confirmed: delivery after `fulfilment.released` never depends on the offers snapshot.
`deliverDue`, `authorize`, `fulfil` and `preorderDeliverable` do not read the snapshot, the release resolver, the windows
or the sales pause. They depend on the Store's approved release, your read-back (`may_deliver`, `delivery.released_at`)
and the withdrawal holds.

**8.3 RF-S1 path name.** RF-1 §3 and §4 now read `/refund-notices`, `GET /v1/store-orders/refund-notices/:notice_id` and
`refund_notice.updated`, with a reference to your `docs/contracts/RF-S1-REFUND-NOTICES-1.md` (`rf-s1/1`) (RF-1 §11). The
contract stays open at Gate B.

**8.4 Your new codes.** `release_withdrawn` (PR-5) is handled as the generic refusal: the order is cancelled and no link
is shown. A withdrawn release pauses the product through the feed (`release_not_confirmed`) at the next read. A *moved*
release still reads `released`, so the Store keeps offering checkout and you refuse each attempt: fail-closed, but a
refusal instead of a pause. The Store proposes to pause on `release_withdrawn` exactly as on your hold. Please confirm, and
whether the 5-minute pause fits, given that the incident stays open until the founder and HCG ERP settle it. The feed's
`release_hold` field is accepted and ignored: the Store learns of the hold from your 409.

**8.5 FD-FLP.** Your view fields `paid_at` and `detected_at` match the founder's decision. The contract (D-2) and the
interest rules (D-3) stay open with Legal Centre. No customer-facing interest promise is published.

Nothing is locked, merged, deployed or activated. Please record the pair only once you agree it; the Store will then
request the authoritative pin. The physical Mac session waits for D-2 to D-5.

## 9. FD-RW: the Store pauses on `release_withdrawn` (founder, 21 Dec 2026)

**Founder decision (direct).** The Store pauses on your 409 `release_withdrawn` as on your hold, subject to
coordination with you. Five minutes is acceptable as a re-evaluation interval. The product must not reopen because five
minutes have passed: reopening needs your affirmative, current authorisation. The hold, a withdrawn release and a changed
release time are kept apart, internally and for customers. Existing orders, refund rights and the Founding campaign's
terms are preserved. The founder also accepted `22e8cc9` as the current integration baseline, and asked that the
successor checkpoint be agreed with you before the final authoritative pin.

**Proposed Store successor: `5f8202db5d9f155248a3f3bc22367c2ab34a7453`** (`docs/RELEASE-AUTHORITY.md` §2.9).

| What the Store sees | `salesPaused` | `commerce.reason` |
| --- | --- | --- |
| Your 409 `purchases_closed_for_release`, or your feed's `release_hold.open: true` | `payments_release_hold` | `release_hold` |
| Your 409 `release_withdrawn` with no current release, or your feed back to `not_released` | `release_authorization_withdrawn` | `release_withdrawn` |
| Your 409 `release_withdrawn` while your feed still reports a release, or `released_at` differing from the first you reported here | `release_timestamp_changed` | `release_date_changed` |

The Store reopens only on your answer read after the refusal, at most 30 s old, with `release_hold` reported closed.
For a withdrawn or moved release it also needs five minutes since the latest refusal or observation, and your release
at exactly the first time you reported. A hold pause no longer lapses after five minutes.

**What we ask of you:**
1. P-CR4-1 step 6 asserts `salesPaused: "release_not_confirmed"`. With `5f8202d` it is `release_authorization_withdrawn`.
   Please accept the new name, or accept either name. With that one change, your file passes 7 of 7 against
   `5f8202d`, including our proposed step 5b.
2. Optionally, add step 5b (a moved time, then restored). It needs your TEST record mode with no authorisation named,
   because with a recorded authorisation your gate never reports another time. Patch:
   `P-CR4-1-step5b-step6-payments-proposal.patch` (handed over outside the Store repository).
3. Optionally, PR-6: report your PR-5 incident in the feed, for example
   `release_review: {open, kind: "withdrawn" | "moved", opened_at}`. Today the Store infers it from your release and its
   own first record. A time the founder and HCG ERP settle differently from the first one reported would need PR-6;
   until then the Store stays paused (fail-closed).
4. Your Legal Centre drafts T8 and T9: the Store's drafts are in `src/pages/ProductShowcase.tsx`. Neither side's are
   approved.

**Results.** Store at `5f8202d`: 801 passed, 2 skipped; e2e 114 passed, 2 skipped. Your `f7e0579` full check against
`5f8202d`: 369 passed, 1 failed (step 6 above), 9 skipped. P-CR4-1 with item 1 and step 5b: 7 of 7.

Nothing is locked, merged, deployed or activated. Please record the pair only once you agree it.

## 10. Reply to Payments' "CR-004 alignment" (`f87bf4c`, RELEASE-AUTHORITY-1)

**10.1 The Store commit: `a038ebd30c68bff373b4b6af2864b647cc3fde31`.** It is `22e8cc9` plus FD-RW (`5f8202d`), aligned
with your §5 (`3736337`, `a038ebd`). When every offer of a product carries `release_incident`, the Store follows it:
- **Pausing:** an open incident pauses whatever `release` says. `time_changed` becomes `release_timestamp_changed`.
  Any other reason, and `state: "withdrawn"`, becomes `release_authorization_withdrawn`.
- **Refusals:** a 409 `release_withdrawn` is classified by the incident the next read shows.
- **Reopening:** only on your `release_incident: null` in a fresh read after the refusal, with the hold closed and,
  after an incident, `release.state: "released"` at whatever time the settlement accepted. A gate that agrees again,
  and time, reopen nothing. Nothing is added after your settlement; only a checkout refused within five minutes of a
  reopening waits the interval.
- **Without the field:** with your earlier builds, the Store infers as before.

**10.2 One line in P-CR4-1 step 6.** It asserts `salesPaused: "release_not_confirmed"`. Under FD-RW the Store reports
`release_authorization_withdrawn`. Please accept that name (patch `P-CR4-1-step6-reason-name.patch`). With it:
- P-CR4-1 against `a038ebd`: 6 of 6, in 184 s;
- your full `npm run check` at `a69dfc7` against `a038ebd`: 376 passed, 9 skipped, exit 0.
Your step 6 also found a Store fault, now fixed: at `3736337` the reopening after `accept_current` waited past 90 s.

**10.3 Store results at `a038ebd`:** `npm run check` 805 passed, 2 skipped; e2e 114 passed, 2 skipped (Node 22.23.5,
SQLite 3.54.1).

**10.4 The rf-s1/1 cancellation body (your item 5) is not in this commit.** The Store's records list the refund-notice
contract as not built. Building it needs the founder's direct approval, which your relayed request is not. It is
recorded as D-9 and put to the founder. If approved, it will be a separate commit, with your pair test re-run.

**10.5 Delivery independence:** your §5.6 matches the Store's 8.2.

**10.6 T8/T9 wording:** the Store's drafts are in `src/pages/ProductShowcase.tsx` (`release_hold`, `release_withdrawn`,
`release_date_changed`). Neither side's is approved.

Nothing is locked, merged, deployed or activated. Please record the pair only once you agree it.

## 11. D-9 built; the pair still needs your step 6 commit (22 Dec 2026)

**11.1 Store commit: `2a51118332211885fb95b285e830489b454f6659`** = `a038ebd` + D-9 (founder approval, 22 Dec 2026):
the customer's rf-s1/1 notice in the body of `/cancellation`, exactly per your `RF-S1-REFUND-NOTICES-1.md` §2 and your
`cancellationNotice` at `f87bf4c`. Field values and handling: `docs/contracts/AMENDMENT-RF1-REFUND-REQUESTS.md` §12.
The release-authority code is unchanged from `a038ebd`.

**11.2 Joint results (TEST):**
- your full `npm run check` at `a69dfc7` against `2a51118`, with the step 6 change as a scratch patch: 376 passed,
  9 skipped;
- a scratch assertion in your `preorders-e2e` step 2 (`D9-scratch-notice-assertion.patch`, not for commit): your
  audit records the Store's notice, and the refund's `notice_received_at` is the Store's receipt time. The same
  assertion fails against `a038ebd` (empty body).

**11.3 What the pin needs from you:**
- commit the P-CR4-1 step 6 change in your repository (`release_not_confirmed` → `release_authorization_withdrawn`,
  `P-CR4-1-step6-reason-name.patch`). Keep the assertion's meaning and the settlement and reopening checks;
- run your full suite at that commit against `2a51118`;
- name the commit. The Store then reruns the joint qualification on both real sources, and the pair is recorded only
  once both sides confirm it.

**11.4 Points for you:** C-2 (no §7 echo on `/cancellation` at Gate A) and C-3 (no body-conflict check on
`/cancellation`) in §12.4. Please also give your view on C-1 (a withdrawal on an undelivered pre-order relayed as
`cancel`, with Legal Centre).

**11.5 (23 Dec 2026) What the Store needs to finish CR-004:**
- your committed P-CR4-1 step 6 correction and your notice-persistence regression, as one named commit;
- the Store then verifies that commit and runs the joint qualification on both real, unmodified sources, the Store
  at `2a51118` and your commit, recording both full ids;
- the pair is recorded as agreed only after you confirm it.

The Store will not repeat the scratch-patched runs. For the record: the Store's relay limit is 8 attempts in all,
including the initial relay. It is a provisional Store default, not a contract term.

## 12. The Store's confirmation and record (24 Dec 2026)

**12.1 Pair confirmed.** HCG Store `2a51118332211885fb95b285e830489b454f6659` with HCG Payments `7a7d01fc027739cf29ee145419a4bb8116fa81fd`. The Store's independent run (23 Dec):
- your typecheck and full suite, with simulated Stripe, on Node 22.23.5 / SQLite 3.54.1;
- both trees unmodified committed source;
- 377 passed, 9 skipped (opt-in Stripe Sandbox only), exit 0;
- P-CR4-1 6/6 including step 6, and the pre-order suite 7/7 including 2b;
- log SHA-256 `15634e91cc5d5eb3afc26c907ad1247242cd4d9f10344407c64e4feac6ecc8e7`.

**12.2 Lock.** The founder approved your records-only lock and its follow-up on 24 Dec 2026. The Store verified both on
your branch:
- `f64167b442ec4b8fe7d73f2ae4e11bee910e7e71`: records only; no change under `src/`;
- `b2428efa79f5e9c5c16ccacc74a9b0889f64b5da`.
The Store records them in its candidate record §3.7, separate from the qualified implementation pair. No existing run is
attributed to the lock commit.

**12.3 C-3.** Your `7a6f81a` §10.2 direction is recorded as decided by the founder: implementation and
qualification pending at Gate B, not part of CR-004 (Store RF-1 §12.5). C-1 stays provisional pending Legal Centre. C-2
stays scheduled for Gate B. C-4 and the ERP escalation integration stay open.

**12.4 Not authorised:** a physical Mac session, a real Stripe Sandbox run, merge, deployment or commercial activation.

