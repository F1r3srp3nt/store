# Commercial Readiness 003: St-7, St-8, St-9, St-4 and St-10 (HCG Store)

**Status:** implemented and tested on an isolated branch. **Every commercial switch is off.** Nothing here is merged,
deployed or activated, and no pre-order or campaign is opened. Each activation is a separate founder decision.

**Reference:** built on the approved A1-W2 Store checkpoint `2392829`, which descends from the superseded A1-W1 candidate
`c58f1c6`. The accepted Stripe qualification evidence for `2392829` is unchanged. This assignment adds no SEO, visual,
privacy or marketplace change.

| Item | What | Default | Commit |
| --- | --- | --- | --- |
| St-7 | Account linking (claiming guest purchases into an HCG account) is its own switch | off | `8cf35d1` |
| St-8 | Refund, partial refund and dispute decisions are consistent before and after linking | — | `8cf35d1` |
| St-9 | `HCG_STORE_GUEST_COMMERCE=live`, with readiness checks that fail closed | not set | `2930fd6` |
| St-4 | The never-paid verification offer | off | `e1d30e9` |
| St-10 | Licence issuance deferred until the release (no signing key at Gate A) | off | `e1d30e9` |

## St-7: account linking

- `HCG_STORE_GUEST_CLAIMS=enabled` switches it on. It is off by default, and live guest commerce refuses to start with it
  on (St-9).
- **The server enforces it.** While it is off, `POST /api/v1/claims` answers 403 `claim_not_available`. The order view
  carries `claimAvailable: false` and the claim status `available: false`.
- **The storefront hides the controls.** It shows no "add to your HCG account" promise or button unless the server says
  linking is available.
- **Nothing is lost.** Recovery by e-mail code, ownership, downloads and licences work exactly as before. Purchases
  already claimed stay claimed. Switched on later over the same database, each purchase can be claimed once, with one
  entitlement.
- The customer-facing wording is subject to Legal Centre approval (LC-5).

## St-8: refund and entitlement consistency

The entitlement decisions follow `hcg.store-payments/1` §refunds:
- a full refund or a lost dispute ends the purchase;
- a partial refund keeps it (the partial-refund policy is pending founder review).

| Case | Result (tested) |
| --- | --- |
| Full refund before linking | Licence revoked. A later claim grants nothing and references nothing |
| Partial refund before linking | Purchase kept. A later claim grants once. A later full refund revokes the grant |
| Lost dispute before linking | A later claim grants nothing |
| Dispute open at linking, won later | Granted once when the dispute is won. This was a gap and is now fixed |
| Duplicate claims (4 at once) | One claim and one grant. The others answer `already_claimed_by_you` |
| Refund and claim at the same time (3 interleavings) | No access in every order. The order ends refunded |
| Refund after linking | The central grant is revoked. The order is kept, as a guest order |

**Finding, not changed (proposed):** `dispute.opened` suspends the Store entitlement but not the central grant of an
account that already claimed the purchase. A lost dispute revokes both. Suspending the central grant while a dispute is
open needs a change to the central grant caller (7.4). It is listed for the founder.

## St-9: live guest commerce, implemented but not activated

`HCG_STORE_GUEST_COMMERCE=live` refuses to start unless every condition holds, and it lists every condition that does
not.

| Condition | How it is checked |
| --- | --- |
| Production mode only | `HCG_STORE_MODE=production` |
| The founder's explicit authorization | `HCG_STORE_GUEST_COMMERCE_APPROVED=founder-approved` |
| HCG Payments is the payment provider | `HCG_STORE_GUEST_PAYMENTS=hcg-payments`, configured, over https, with an event-signing secret. No simulated-payment settings |
| Approved legal documents | `HCG_STORE_LEGAL_DIR` set. At start-up the texts must load with no problems and with a seller support contact |
| Customer confirmation e-mails | An approved production mail transport. **None exists yet (St-2)**, so live cannot start today |
| Account linking off at the opening | `HCG_STORE_GUEST_CLAIMS` is not `enabled` |
| Deferred delivery and pre-orders agreed | `HCG_STORE_PAYMENTS_DEFERRED_DELIVERY=agreed`, `HCG_STORE_PAYMENTS_PREORDERS=agreed` |
| Production licence key | A configured key whose id does not start with `test-`. Or, as a founder decision, issuance deferred (St-10) |
| Persistent secret key, production database | `HCG_STORE_SECRET_KEY` set. `HCG_STORE_DATA_DIR` is an absolute path. At start-up the database must hold no test-mode payment, no licence signed with a test key and no simulated payment |

Two existing safeguards are kept on purpose:
- The HCG Payments client in the Store still refuses production ("HCG Payments can only be used in test mode"). Lifting
  it is the activation change, and it needs the founder's approval.
- There is still no production mail transport.

**Fixed:** a production Store accepted test-mode payment requests and events. It only refused live ones in test mode.
It now refuses a test-mode payment request at checkout (nothing is charged) and a test-mode event (422 `wrong_mode`).
Test-mode behaviour is unchanged.

## Gate A and Gate B: is the licence-signing key needed at Gate A?

**Finding:** not for issuing licences. Pre-orders are delivered at the release:
- `fulfil()` reaches the signer only after the release (Gate B);
- a missing key there throws `licence_signing_not_configured`;
- the order stays `fulfillment_pending` and is retried, so nothing is lost.

HCG Payments agrees (STORE-INTEGRATION-002 Q2).

**But the existing safeguard requires a key.** At `2392829`, guest commerce is ready only with a signer. That is why
the key ceremony comes before any sale: published keys can be pinned before anything is sold. This safeguard is kept as
the default.

**St-10** makes the alternative possible, but only as an explicit choice:
- **The setting:** `HCG_STORE_LICENCE_ISSUANCE=deferred-until-release` runs guest commerce with no signing key.
- **What can be bought:** only pre-orders of unreleased products. Anything that would need a licence now is refused at
  order time with 409 `licence_issuance_deferred`, before any payment.
- **The key endpoints:** they answer 404 until a key exists.
- **When a key is configured:** the setting is refused, so it must be removed once the ceremony has run.

**For the founder:**
- **Option A (default, recommended):** keep the key ceremony before the opening.
- **Option B:** St-10, with the ceremony before the release. That makes the key a delivery-date dependency, not an
  opening dependency.

## St-4: the never-paid verification offer

This follows HCG Payments STORE-INTEGRATION-002 Q1, as revised in their P-11 commit, and is mirrored as amendment
VO-1 in [the contract](contracts/hcg-store-payments-v1.md). Order ownership is unchanged:
- the Store creates the **store order** and calls the existing `POST /v1/store-orders/payment-requests`;
- HCG Payments creates the **only** financial order and Checkout Session, **expires it before answering**, and never
  returns its URL;
- nobody can pay it, and nobody opens a hosted page;
- the session's settings are checked from HCG Payments' Stripe read-back;
- the Store never calls Stripe.

| Requirement | Implementation |
| --- | --- |
| Absent from catalogues, search, sitemaps and structured data | Not in the registry or any catalogue file. `/api/v1/orders` refuses it (`not_for_sale`). Its pages are `noindex` |
| Explicit server-side authorization, off by default | `HCG_STORE_VERIFICATION_OFFER=authorized`, plus the founder's authorization reference (`HCG_STORE_VERIFICATION_AUTHORIZATION_REF`). Reached only by a one-time operator link (`node server-dist/verification.mjs link`). With the flag off, the route is a plain 404. HCG Payments' own window is the second lock |
| Narrowly scoped identity | HCG's support address (`HCG_STORE_VERIFICATION_EMAIL`), never a customer's |
| Single use | At most one payment request per authorization reference, checked and recorded in one transaction. A request HCG Payments refuses (`verification_not_open`) does not use it up |
| Never accept or capture payment | Accepted answers: `expired` with no URL, or `requires_payment` with no URL (HCG Payments is still retrying the expiry). Any URL or deliverable view cancels the order. The order is an at-release pre-order with no consent. A payment confirmed anyway is refused: nothing is delivered or confirmed. HCG Payments refunds it in full by its rule, and the Store asks for no second refund |
| Never a licence or entitlement | An explicit guard in fulfilment returns before anything for a verification order, whatever an event says. The product is never released, and the offer has no licence |
| Never starts the Founding campaign | It touches no offer, offer window or campaign. Public offers are byte-identical before and after |
| Auditable records | `verification_audit`, append-only, ids only (no address or card data): link issued or refused, order created, every state change, payment request created, refused or mismatched, and a refused payment. Reconciliation (`verification.mjs reconcile`, V8) compares with HCG Payments' read-back: still waiting on both sides is `pending`, and any gap is a `discrepancy` |

The simulated gateway models HCG Payments' verification offer: the single-use window, expiry at creation, a withheld
URL during an outage, and the full refund by rule. J1 to J4 therefore run in the Store's suite.

## Tests

| Suite | Covers |
| --- | --- |
| `server/test/account-linking.test.ts` (11) | St-7, St-8 |
| `server/test/live-readiness.test.ts` (26) | St-9: every condition, test-mode payments refused in production, database separation |
| `server/test/verification-offer.test.ts` (20) | St-4 (J1–J4), J5 on the Store side, and St-10 (J7) |

Results at the branch head (after VO-1 as revised):
- `npm run check` passes: secrets, catalogue, privacy drafts, legal, typecheck, 749 of 749 unit and server tests, and
  the build;
- the end-to-end suite (`npm run build:fixture`, then Playwright) gives 114 passed and 2 skipped (the existing
  skips);
- the existing guest-commerce, pre-order and licence suites run with linking switched on, as their claim scenarios
  need.

## Remaining dependencies

| Id | Owner | Blocks |
| --- | --- | --- |
| St-2 | Store | Production mail transport. Live cannot start without it |
| P-11, D-LIVE-1 | HCG Payments | Landed on HCG Payments' branch; joint checkpoint and J1–J8 still to run |
| LC-5 | Legal Centre | Customer wording for account linking and pre-orders |
| Key ceremony 8.2 | Founder | Before the opening (Option A) or before the release (Option B) |
| Partial-refund policy | Founder | Confirms "a partial refund keeps the purchase" |
| 7.4 | HCG | Production central-grant caller. Also needed for suspending a grant during a dispute |
| Lifting the test-only HCG Payments client | Founder | The activation change itself |

## Recommended integration sequence

1. HCG Payments reviews [the handover](handoffs/HCG-PAYMENTS-COMMERCIAL-READINESS-003.md) and confirms the VO-1
   identifiers and codes.
2. HCG Payments lands P-11 and D-LIVE-1. Both sides pin one joint checkpoint, with this branch's head on the Store
   side.
3. The joint simulated regression runs: the existing A1 joint run, three-way reconciliation, `gate-b-e2e`, and J1 to
   J8.
4. One founder Mac session runs S-T1 (A1 re-run), S-T2 (verification rehearsal in TEST) and S-T3 (Gate B).
5. Founder decisions:
   - Option A or B for the licence key;
   - the partial-refund policy;
   - LC-5 wording;
   - St-2 transport choice and qualification.
6. Then, each separately authorized: merge, production deploy, the live verification V1 to V8 (flag on with an F-11
   reference, then off), and the opening.
