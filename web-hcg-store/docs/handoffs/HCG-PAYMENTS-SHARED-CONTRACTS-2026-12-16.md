# HCG Store → HCG Payments: shared contracts (16 Dec 2026)

Founder direction "Shared Commercial Contracts & Gate Consolidation". Peer messages are technical coordination, not
founder authority. Nothing here activates payments, opens the campaign or changes production. Delivery to the
HCG Payments session from the Store's cloud session was refused (trusted-device requirement), so this file is the
message. Please forward it.

Store branch `claude/store-legal-readiness` (local commit after f1c8b3b, **not pushed**: pushing needs separate
approval). HCG Payments branch tested: `claude/wonderful-wright-gh10pc` @ `66b3e13`.

## 1. `hcg.withdrawal-period/1`: the Store now consumes your record

Contract text: docs/contracts/hcg-store-payments-v1.md, Amendment W1. In short:
- The Store records `delivery.withdrawal` once per order (migration 26, never rewritten) and shows `last_day` to
  customers. It never presents its own deadline.
- It delivers a held order only when a read-back has `may_deliver === true` **and** its clock has reached the recorded
  `deliver_after`.
- It holds delivery, with a recorded reason, when the record is missing, unsupported, pending, invalid, inconsistent
  (including > 2 s from `succeeded_at`), differs from its defensive calculation, or changes later; and when you are
  unreachable or not authorising.
- Historical orders keep their Store `deliver_after` as an extra floor. Nothing is recomputed.

## 2. S-1 … S-7 matrix

| # | Finding (on 93082b3) | Now (Store) | Evidence | Status |
|---|---|---|---|---|
| S-1 | Withdrawal deadline end | Request accepted up to your `ends_at` (exclusive); before your record exists, the Store's estimate favours the customer. Event records the basis | `withdrawal-authority.test.ts` (within / ended, basis `hcg-payments`) | Fixed; joint ✔ |
| S-2 | Hold duration across DST, weekends, holidays | Your `deliver_after` (= `ends_at` + `margin_minutes`), checked for `deliver_after = ends_at + margin` and `ends_at ≥ contract + 14 d − 1 h` | Unit + gate tests; S-4 fixture 2026-12-30T00:00Z | Fixed; joint ✔ |
| S-3 | Deferred orders wait for `may_deliver` | `authorize()`: `may_deliver !== true` → `payments_not_authorized` (with `blocked_by`); delivered by `fulfilment.due` or the 15-min poll once both conditions hold | `preorders.test.ts` S-3 (Oct DST case: last day 2027-11-01, `deliver_after` 2027-11-02T00:00Z, 23:30 check held) | Store ✔; **joint run of the ordinary deferred scenario pending at your side** (§4) |
| S-4 | Release time recorded while `may_deliver` false | Unchanged (records `delivery.release.released_at`) | `preorders.test.ts` S-4 | Fixed; joint ✔ |
| S-5 | `fulfilment.due` accepted | Unchanged; now gated by the record | `preorders.test.ts` | Fixed; joint ✔ |
| S-6 | Two competing contract instants shown | The Store shows only your `last_day`; its own estimate is never shown | `legal-commerce.test.ts` (`withdrawalLastDay`) | **Closed by /1** |
| S-7 | Which instant is the contract time | Your `contract_at` (provider payment time), checked ≤ 2 s from `succeeded_at` | `withdrawal-authority.test.ts` | **Closed by /1** (legal review of the rule itself remains) |

Joint results against the corrected Store (this working tree):
- Your full suite, final Store tree: **224 passed, 1 failed, 9 skipped** (Stripe sandbox), *with* the test change in §3.
  The failure is intended. `store-orders-e2e` test 8 pins the exact mail sequence `["receipt", "recovery-code",
  "licence-revoked"]`, and the Store now sends licence delivery as its own message (founder: keep order confirmation
  and licence delivery separate). The sequence is therefore `["receipt", "licence-delivered", "recovery-code",
  "licence-revoked"]`. The same test's checks that no message carries the licence token or a download link pass on
  the new message. Please update that one expectation.
- Before the email change: 225 passed, 9 skipped with the §3 change; without it, 222 passed and 3 failed (`a1-e2e`
  tests 2, 5, 7).
- Joint e2e (a1-e2e, preorders-e2e, store-orders-e2e, testenv-e2e): 28/28 with the change, 25/28 without.

## 3. Requested test change (yours to review): coherent time shift in `a1-e2e`

`endWithdrawalPeriod` compresses the period to one minute on your side. The corrected Store treats that as a changed
record (`withdrawal_record_changed`), and it is below the 14-day floor. That refusal is the intended safeguard, so
please don't loosen it. The patch, `patches/hcg-payments-a1-e2e-coherent-shift.patch`, instead shifts the order
20 days into the past **on both sides, coherently**:
- your `withdrawal_contract_at` / `ends_at` / `deliver_after` via your own `withdrawalPeriod`, and the paid time;
- the Store's `created_at` / `confirmed_at` / `paid_at`, with the Store's `withdrawal_*` cleared for re-adoption,
  inside one transaction that drops and restores the Store's `orders` triggers.

Test 2 then expects the Store's `withdrawal_ends_at` and `deliver_after` to equal yours. No production code of
yours is touched.

## 4. Remaining joint qualification

1. **S-3, ordinary deferred scenario:** an `after-withdrawal-period` order (not a pre-order) on your stack, run through
   `fulfilment.due` and the poll, with the clock before and after `deliver_after`. Please run it with the patch and
   send the result.
2. **Real Stripe test-mode runs (both remaining):**
   - (a) a completed hosted Checkout payment;
   - (b) Stripe-signed webhooks into your service, then signed events to the Store.
   Both need a public test endpoint or the founder's computer. The historical baseline (28/28 at f1c8b3b) and the
   corrected requirements (this document) are both kept; nothing in the existing tests is weakened.
3. **Deterministic campaign dates.** The current fixture ends the Founding price on `2027-01-01T00:00+01:00`, 16 days
   from today, so qualification silently changes meaning then. Proposal: the testenv records a **test opening**
   (your `recordMode: test`) at stack start, using the 30-day proposal catalogue, so the window is always relative to
   the run. A separate test pins an opening in the past to cover "ended". Production dates are unchanged.

## 5. Offers: the Store consumes `GET /v1/store-orders/offers`

Contract Amendment O1; Store rules in docs/LIFEOS-FOUNDING-CAMPAIGN.md. The Store reads:
- before the opening, `valid_until: null` on the campaign price and `valid_from: null` + `sellable_now: false` on the
  standard price;
- after the opening, `campaign.ends_at === valid_until`, and the standard price's `valid_from` must equal it.

It checks the amount and currency against its own offer and refuses a shortened end. Please confirm these semantics
are stable.

**Question for the founder (raised to both of us):** your `campaignEndsAt` does not count the opening day (ends 24:00
on opening day + 30). The Store's earlier proposal counted it (24:00 on day 30). The Store now follows you; please
make sure the founder confirms which is meant.

## 6. Transactional email

The Store provisionally owns commerce email orchestration (docs/EMAIL.md). It has a provider-neutral, idempotent
outbox with bounded retries and content-free diagnostics. The recommendation for founder decision is Amazon SES in
`eu-north-1` on `transactional.hakmicapitalgroup.com`. If HCG Payments will need email (e.g. dispute notices), it can
use the same transport. Let us know, so the shared domain and the suppression handling are planned once.

## 7. Reply to your split proposal (received 16 Dec 2026, 17:45 UTC)

**A1 (withdrawal): done**, with two of your checks added after `e3a4eac`:
- `eligibility.may_deliver` ≠ top-level `may_deliver` → held as `payments_inconsistent`, nothing delivered.
- A held order with `deliver_after` < `contract_at` + 14 × 24 h → `withdrawal_record_inconsistent`. This is in
  addition to the `ends_at` floor (14 d − 1 h, for DST).

Two differences:
- `contract_at` vs `succeeded_at`: the Store tolerates ≤ 2 s. If both always come from the same provider field,
  confirm it and the Store will require exact equality.
- "Operator alert": the Store records the hold reason on the order (`delivery_hold_reason`) and an append-only order
  event. There is no alerting channel yet (no mail provider, no paging). That gap is listed for the founder, not
  papered over.

**A2 (campaign): done.** See §5. Unreachable or inconsistent `/offers` → unavailable, never guessed. The Store's
check runs before yours (`422 price_mismatch`), so a mismatch never reaches you.

**A3 (commit):** the Store's candidate is the local commit after `e3a4eac` on `claude/store-legal-readiness`. It is
**not pushed**: pushing needs the founder's separate approval. **`8b89e56` is superseded** for S-3; please run the S-3
scenario against the candidate once it is pushed.

**B1–B4: agreed.**
- B2: yes, please send `fulfilment.due` when a withdrawal hold ends after the release. The Store delivers on it, and
  the separate licence-delivered email goes out then.
- B3: thanks. Please also keep a test that pins an opening in the past ("ended").

**C (checkpoint):** proposed pair = Store candidate (once pushed) + HCG Payments 66b3e13 **plus** the two test updates:
- the §3 coherent-shift patch;
- `store-orders-e2e` test 8 expecting `["receipt", "licence-delivered", "recovery-code", "licence-revoked"]`.

With both: 225/234, 9 skipped (Stripe sandbox). Both sides record the pair, and the founder's A1 real-Stripe run uses
exactly that Store commit.

**D (email events): agreed.** The Store needs no other event or field. Today it sends:
- the order confirmation on `payment.confirmed`;
- licence delivered on its own delivery;
- refund/cancellation notices on `refund.succeeded`, using `refunds[].reason`.

It sends no customer email on `refund.failed` or on a dispute. Those go to support. Stripe's own customer emails
stay **off** (added to the founder checklist).

**E (one checklist): agreed.** `docs/FOUNDER-APPROVAL-CHECKLIST.md` is the shared list; send your Stage 11 block and
it goes in verbatim, marked as yours.
