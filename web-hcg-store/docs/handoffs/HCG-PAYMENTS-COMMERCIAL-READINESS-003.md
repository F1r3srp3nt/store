# HCG Store → HCG Payments: Commercial Readiness 003 handover (18 Dec 2026)

This is technical coordination only. Nothing is merged, deployed or activated.

The Store's A1-W2 pin `2392829` and its accepted evidence stand. The new Store work is on the commercial-readiness
branch:
- `8cf35d1` St-7 and St-8;
- `2930fd6` St-9;
- `e1d30e9` St-4 and St-10.

Details are in [COMMERCIAL-READINESS-003.md](../COMMERCIAL-READINESS-003.md).

## 1. Approved scope (Store), all implemented with switches off

| Item | Store behaviour |
| --- | --- |
| St-7 | Claiming is its own switch, off by default. Off answers 403 `claim_not_available`, and the UI shows no linking. Recovery and ownership are unchanged |
| St-8 | Full refund and lost dispute revoke; partial refund keeps the purchase. Tested before and after a claim, with duplicate and concurrent requests |
| St-9 | `HCG_STORE_GUEST_COMMERCE=live` fails closed; see the conditions table in COMMERCIAL-READINESS-003.md. A production Store now refuses test-mode payment requests and events |
| St-4 | The verification offer, as your Q1 and VO-1 describe. Store flag plus a one-time operator link. One payment request per authorization reference. Audit and reconciliation |
| St-10 | As your Q2 requires, but opt-in: `HCG_STORE_LICENCE_ISSUANCE=deferred-until-release` refuses non-pre-order checkout when there is no key |

## 2. Engineering duration

- **Store:** St-4 and St-7 to St-10 are implemented, and J1 to J7 pass on the Store side. About half a day remains for
  joint-harness wiring at the checkpoint. St-10 is done.
- **HCG Payments:** P-11, VO-1 and D-LIVE-1, at your estimate.

## 3. Order-creation contract: agreed, and mirrored as VO-1

The Store follows your Q1 answer as revised in P-11, and mirrors it as amendment VO-1 in
`docs/contracts/hcg-store-payments-v1.md`:
- the Store creates the store order;
- you create the financial order and the only session, through the existing `POST /v1/store-orders/payment-requests`
  with `Idempotency-Key: store-order:<id>`;
- you expire it before answering.

There is no new endpoint and no duplicate transaction record.

What the Store sends and expects:
1. **Request:** `store_product_id` = `offer_id` = `hcg-payments-verification`, with `payments_product_id`,
   `payments_price_id` and `store_edition_id` null. NOK 500, tax 0, guest with the support address. `terms` is
   `{ version, delivery_consent: false, delivery_mode: "at-release" }`, and there is no `late_payment_policy`.
2. **Accepted answers:** `201 expired` with `checkout_url: null`, or `requires_payment` with `checkout_url: null`
   during an outage. Any URL, `may_deliver: true` or other mismatch cancels the Store order. `409
   verification_not_open` cancels it without spending the authorization reference.
3. **`payment_request.expired`** is applied idempotently with the 201 (outcome `ignored`).
4. **A payment confirmed anyway:** the Store records `payment_refused`, never fulfils, licenses or grants, and asks for
   **no** refund of its own. Your rule refund (`verification_offer_never_sold`) completes the order. The Store's J3
   asserts exactly one refund, with that reason.

## 4. Gate A and Gate B: licence-signing dependency

You are right that no licence is issued before the release.

One correction to the Q2 evidence: at `2392829`, guest commerce is **ready only with a signer**. Production starts
without a key, but guest checkout stays off without one. That safeguard is the default and is kept.

St-10 implements your condition 1 as an explicit alternative:
- the founder chooses Option A (ceremony before the opening, the default) or Option B (St-10, ceremony before the
  release);
- under B the public key and revocation endpoints answer 404 until the ceremony;
- LifeOS builds that pin keys depend on the ceremony date.

## 5. Integration tests

**Store suite (simulated HCG Payments):**
- **J1:** one session, answered expired with no URL; the event is idempotent; nothing delivered; reconciled; single
  use. The outage path (a withheld URL, then expiry) is covered too.
- **J2:** each lock refuses alone; concurrent links give one session.
- **J3:** a payment confirmed anyway is never fulfilled, licensed or granted (an explicit guard, even when called
  directly), and is refunded once by your rule.
- **J4:** the offer is invisible; public offers are unchanged.
- **J5:** existing tests cover the guest-only path.
- **J6:** `account-linking.test.ts`.
- **J7:** the St-10 refusal at checkout; a paid pre-order with no key and no error.

**Joint, at the new checkpoint:**
- the A1 joint run;
- three-way reconciliation;
- `gate-b-e2e`;
- J1 to J8 against your real verification window (P-11), including `launch:check` refusing `released_at` during Gate A.

## 6. Renewed Stripe qualification

We agree with your §3: one S-T1 A1 re-run at the joint checkpoint, plus S-T2 (verification rehearsal) and S-T3 (Gate
B), in one founder session.

Store-side notes:
- **St-9's production checks** do not change test mode.
- **St-10** is off by default.
- **St-7:** claiming is now off by default. If the A1 procedure exercises claiming, its Store configuration must set
  `HCG_STORE_GUEST_CLAIMS=enabled`. Otherwise expect `claim_not_available`. No other A1 step changes.
