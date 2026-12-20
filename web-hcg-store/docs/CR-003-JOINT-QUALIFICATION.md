# CR-003: preparation for joint qualification (HCG Store)

**Branch:** `claude/store-cr003-joint-qualification`, from the documentation handover `4902190`. The implementation
checkpoint `df6a43c` and the handover `4902190` are unchanged; `claude/store-commercial-readiness-003` still points at
`4902190`. Every commercial switch is still off. Nothing is merged, deployed or activated.

This branch adds tests and one correctness fix to the St-4 verification offer. No existing safeguard is removed or
relaxed. The sections below are the four items asked for before joint qualification.

## 1. The two skipped end-to-end tests

The end-to-end suite reports 114 passed and 2 skipped. Both skips are the same file, `e2e/screenshots.spec.ts`. It is
skipped unless `HCG_CAPTURE_SCREENSHOTS=1` is set (`npm run screenshots`), because it writes documentation images and
asserts nothing.

| Skipped test | What it does | Commercial relevance | Covered where |
| --- | --- | --- | --- |
| `capture documentation screenshots` | Saves 11 page images (home, browse, product, account, release panels) at fixed sizes | None. No order, payment, licence or download | Pages are exercised by `visual-v3`, `store`, `product-pages` and the release specs |
| `capture TEST-mode account screenshots` | Signs in to the mock HCG Connect, buys a fixture with a **simulated** TEST payment, saves 4 images | None as a test: it asserts nothing. The flow it walks through is tested elsewhere | `e2e/account.spec.ts` (signed-in TEST purchase), `e2e/guest-purchase.spec.ts` (guest purchase), `e2e/lifeos-preorder.spec.ts` (pre-order journey) |

Neither skip hides a commercial check. No test is skipped, disabled or quarantined to make the suite pass.

## 2. One-time authorization: expiry, replay, concurrent submission

The verification offer starts only from a one-time operator link (`verification.mjs link`). The link is valid for 30
minutes. Only the link's SHA-256 is stored.

| Case | Result (tested in `server/test/verification-offer.test.ts`) |
| --- | --- |
| Link at 29:59 | Works (GET 200) |
| Link at 30:00 or later | GET and POST answer 410. No order, no payment request |
| A used link, POSTed or opened again | 410. One order and one payment request in total |
| A new link after the verification ran | Refused (`spent`) |
| The same link submitted 5 times at once | Exactly one 200; the rest are 409 or 410. One order, one payment request |
| Two different links submitted at once | One verification (existing test) |
| A cross-origin POST, or no "never pay" confirmation | 403 or 400, and the link is **not** used up |
| A forged token, or the flag turned off | 404, like any unknown path (existing tests) |

How it holds: using the link, checking the authorization and creating the order happen in one database transaction.
The update that marks the link used succeeds only once (`used_at IS NULL AND expires_at > now`).

## 3. Unresolved Checkout Sessions are never reported as expired or reconciled

**Finding (fixed here).** At `4902190`, if HCG Payments' answer to the verification payment request was lost (no
answer, a timeout, a 5xx or an unreadable answer), the Store:
- cancelled the order and said "Nothing was created there and nothing was charged";
- freed the authorization, so a second link could start a second verification;
- reported the reconciliation as `ok`, because the order had no payment request to read back.

But HCG Payments may have created and expired the session before the answer was lost. The same applied to:
- an answer outside VO-1 (for example with a checkout URL): its payment request id was dropped;
- reconciliation without HCG Payments' read-back, which could also end `ok` on the Store's own records;
- an order left `created` because the Store stopped mid-request.

**Now:**

| Situation | Store behaviour |
| --- | --- |
| Lost or unreadable answer (no answer, timeout, 5xx, `payments_contract_mismatch`) | The order is cancelled with cause `payment_request_unresolved`. The page says the outcome is unknown. The authorization is held (`unresolved`): no new link, no new order |
| Order still `created` when its window passes (the Store stopped mid-request) | Expired, and marked unresolved too |
| An answer arriving after the window expired the order | Changes nothing. Recorded as `payment_request_late_answer` |
| `verification.mjs resolve` | Replays the identical request under the same idempotency key (`store-order:<order id>`). The request is rebuilt from the stored order, byte for byte |
| Replay returns a payment request | Its id is attached to the order (spent), and reconciliation reads it back. An answer outside VO-1 is a discrepancy |
| Replay answers `verification_not_open` | No request exists under that key. The authorization is free again |
| Any other replay answer, including `idempotency_conflict` | Still unresolved |
| An answer outside VO-1 at creation | The session's id is kept (spent). Reconciliation reports a **discrepancy** even after HCG Payments expires it. No URL from the answer is ever shown |
| Reconciliation without HCG Payments' read-back | `pending`, never `ok` |
| The Store's own window expired an order that HCG Payments still reports open | `discrepancy` (unchanged) |

Reconciliation is `ok` only with HCG Payments' read-back of every payment request, and no unresolved request.

**Kept as it was:**
- order ownership: one store order, one financial order in HCG Payments;
- never paid, never delivered, never licensed;
- a payment confirmed anyway is refused and refunded only by HCG Payments' rule;
- the flag and both windows;
- the audit with ids only.

The order is never paid or reopened. `resolve` changes only the payment request id and the audit.

**Tests:** 10 new tests, 30 in the file. Undoing each fix makes at least one of them fail:
- every failure treated as a definite refusal: 3 fail;
- a missing read-back ignored: 1 fails;
- the mismatched answer's id dropped: 1 fails;
- a stale `created` order freed: 1 fails.

**For HCG Payments to confirm before J1–J8:**
1. A replayed `POST /v1/store-orders/payment-requests` with the same idempotency key and body returns the original
   answer, also after the verification window has closed (the simulated gateway does this).
2. With no request under that key, a closed window answers `409 verification_not_open`.
3. The same holds for P-11's expired-at-creation sessions.

**Noted, not changed (ordinary checkout).** A lost answer at checkout also cancels the store order ("Nothing was
charged"). No checkout URL ever reached the customer, so nothing can be paid through the Store. HCG Payments' own
expiry and reconciliation cover the session. Changing that path is outside this assignment.

## 4. Existing commercial safeguards

None is removed or relaxed. The fix only makes the verification offer more restrictive.

The checks at this branch head:
- `npm run check` passes: 759 of 759 tests in 72 files, typecheck and build;
- end to end: 114 passed, 2 skipped (section 1).

## Operator procedure (S-T2 and the live V1–V8), updated

1. `verification.mjs link`, then the founder opens it once.
2. If the page says the outcome is unknown, or the order's window passed: `verification.mjs resolve`.
3. `verification.mjs reconcile` until it reports `ok`. `pending`: wait for HCG Payments' expiry or read-back, and run
   it again. `discrepancy`: stop and investigate with HCG Payments.
4. Turn the flag off.
