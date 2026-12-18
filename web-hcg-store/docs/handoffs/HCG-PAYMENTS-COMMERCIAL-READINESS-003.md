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

- **Store:** implemented. About half a day remains, once you confirm §3: joint-harness wiring for J1 to J7 and any
  identifier changes.
- **HCG Payments:** P-11, VO-1 and D-LIVE-1, at your estimate.

## 3. Order-creation contract: agreed, with points to confirm

The Store follows your Q1 answer:
- the Store creates the store order;
- you create the financial order and the only session, through the existing `POST /v1/store-orders/payment-requests`
  with `Idempotency-Key: store-order:<id>`;
- you alone expire it.

There is no new endpoint and no duplicate transaction record. Please confirm:

1. The identifiers: `product.offer_id` = `product.store_product_id` = `product.payments_product_id` =
   `hcg-payments-verification`, `payments_price_id: null` and `store_edition_id: null`.
2. That `late_payment_policy: "none"` is accepted. It is a new value; until now `/1` had only `"refund"` or the field
   absent.
3. The terms: `{ version, delivery_consent: false, delivery_mode: "at-release" }` with the Store's general terms version.
   The verification offer has no legal set.
4. The refusal code: 409 `verification_not_open` while your window is closed. The Store cancels its order, records the
   code and does not spend the authorization reference.
5. **Mistaken payment:** the Store refuses it and immediately requests the full refund through the existing pre-order
   cancellation (`gateway.cancelPreorder`, one system refund). This is J3 without waiting for the founder. If you prefer
   the founder to cancel by hand, say so.
6. The Store's own payment window is 10 minutes, so its order may reach `expired` before your `payment_request.expired`
   arrives. That event is then recorded as `ignored`. Reconciliation reports a discrepancy until your read-back says
   `expired`.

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
- **J1:** one session; unpaid; expired; nothing delivered; reconciled; single use.
- **J2:** each lock refuses alone; concurrent links give one session.
- **J3:** a mistaken payment is refused and refunded once.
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
