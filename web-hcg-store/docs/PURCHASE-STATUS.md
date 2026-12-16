# Customer purchase status (authoritative definitions)

Status: provisional, like the rest of the commercial model. HCG ERP stays the source of truth for orders. This page and
`src/domain/purchase-status.ts` are the single definition that the Store uses and that other HCG applications reuse.
Applications use the ids and labels verbatim and do not invent commercial states.

Asked for by LifeOS (LIFEOS-PREORDER-001, 16 Dec 2026). Nothing here enables payments, publication or delivery.

## The five main states

The status is derived only from the Store's order view (`GET /api/v1/orders/:id`, owner only), which the server decides.

| # | Id | English | Norsk bokmål | Backed by (order view) |
| --- | --- | --- | --- | --- |
| 1 | `purchase-confirmed` | Purchase confirmed | Kjøpet er bekreftet | `status` `payment_confirmed` or `fulfillment_pending`, ordinary immediate delivery (being prepared). Also `fulfilled` without a licence |
| 2 | `awaiting-release` | Awaiting product release | Venter på utgivelse | `payment_confirmed`, `delivery.mode` `at-release`, `preorder.released` false |
| 3 | `awaiting-delivery` | Awaiting licence delivery | Venter på levering av lisensen | `payment_confirmed`, and either `at-release` with `preorder.released` true, or `after-withdrawal-period` |
| 4 | `licence-available` | Licence available | Lisensen er tilgjengelig | `status` `fulfilled` with `licence` |
| 5 | `licence-activated` | Licence activated | Lisensen er aktivert | **Owned by the application, on each device.** The Store never knows it |

Notes:
- The contract date is set when the Store confirms HCG Payments' payment confirmation (`confirmed_at`, digital-purchase-terms
  7.1). For a pre-order, state 1 is passed straight away: the page heading says "Pre-order confirmed" and the status says
  "Awaiting product release".
- `preorder.released` means the Store holds an approved current release for the purchased edition. In state 3, delivery
  waits for one of:
  - the end of the customer's withdrawal period (A1, no consent; `delivery.deliverAfter`);
  - HCG Payments' read-back saying `may_deliver` (its release, its own withdrawal hold).
- The licence can be retrieved again at any time through purchase recovery (email code) or an HCG Connect claim.

## Ended or paused

| Id | English | Norsk bokmål | Backed by |
| --- | --- | --- | --- |
| `payment-pending` | Waiting for payment confirmation | Venter på bekreftet betaling | `created`, `awaiting_payment`, `payment_processing` |
| `payment-not-completed` | Payment not completed | Betalingen ble ikke fullført | `payment_failed`, `expired`, `cancelled` (nothing charged) |
| `cancelled-refund-in-progress` | Cancelled · full refund in progress | Avbestilt · full refusjon pågår | `preorder.cancellation` `requested`, reason `customer` |
| `cancelled-refunded` | Cancelled and refunded in full | Avbestilt og refundert i sin helhet | cancellation `completed` (or `status` `refunded`), reason `customer` |
| `long-stop-refund-in-progress` | Not released in time · automatic full refund in progress | Ikke utgitt i tide · automatisk full refusjon pågår | cancellation `requested`, reason `long_stop` |
| `long-stop-refunded` | Not released in time · refunded in full | Ikke utgitt i tide · refundert i sin helhet | cancellation `completed`, reason `long_stop` |
| `founding-late-refund-in-progress` | Payment arrived after the Founding offer ended · automatic full refund in progress | Betalingen kom etter at Founding-tilbudet var over · automatisk full refusjon pågår | `foundingLateRefund` `requested` |
| `founding-late-refunded` | Payment arrived after the Founding offer ended · refunded in full | Betalingen kom etter at Founding-tilbudet var over · refundert i sin helhet | `foundingLateRefund` `completed` |
| `refund-handled-by-hcg` | Refund being completed by HCG · no action needed | HCG fullfører refusjonen · du trenger ikke gjøre noe | any automatic refund `failed` (HCG completes it manually) |
| `refunded` | Refunded | Refundert | `status` `refunded`, other causes (for example a withdrawal) |
| `licence-suspended` | Licence paused while a payment dispute is resolved | Lisensen er satt på pause mens en betalingstvist avklares | `status` `disputed` or `entitlement` `suspended` |
| `licence-revoked` | Licence revoked | Lisensen er trukket tilbake | `entitlement` `revoked` (refund or lost dispute after delivery) |

Precedence, most specific first: unpaid → not completed → revoked → suspended → Founding-late refund → pre-order
cancellation (customer or long-stop) → other refund → delivered → waiting.

## Where customers see it

- **States 1–4 and the ended states:** on the Store order page (the "Status" row) and in Store emails. Today the emails
  use full sentences, not these labels as subjects. Aligning them is a Store follow-up.
- **State 5 and a revoked licence on a device:** in the application only.
  - It learns about a revocation only from the signed revocation list (`docs/contracts/hcg-license-v1.md` §Revocation),
    which needs no identifier.
  - It links to the order page and to purchase recovery (`/purchases/recover`).
- There is **no order-status endpoint for applications.** A query would have to send an order reference or an email
  address off the device. That needs a privacy review and the founder's approval first.

## Delivery timing (A1, held delivery)

Authoritative from Store commit 91b29db:
- **The withdrawal period** (`server/src/withdrawal-period.ts`) counts 14 days from the Oslo contract date. A last day
  that falls on a weekend or Norwegian public holiday moves to the next working day. The period ends at 24:00 Oslo time.
  The rule is provisional until counsel confirms it.
- **Both sides compute it:**
  - The Store counts from its confirmation time and holds delivery until `deliver_after` (the end of the period).
  - HCG Payments counts from Stripe's payment time, adds a 60-minute margin, and says `may_deliver` when it may be
    delivered.
  - The Store delivers only when both allow it, so the later of the two applies. The date the Store shows is never
    earlier than the real delivery date.
- The earlier "contract date + 15 days" (Store 93082b3) is superseded.

## Not decided: attesting a confirmed, undelivered purchase

This question is under investigation only, as the founder directed: no implementation. Technically the Store could sign a
short-lived "confirmed, not yet delivered" record with its licence key. It raises two questions:
- **Privacy:** the device would have to fetch the record (sending an order reference or an email address), or the
  customer would have to paste it in.
- **Legal, for counsel:** would giving access because of the purchase, inside the withdrawal period, count as beginning
  performance of the contract? If it does, and the customer has not given the optional A1 consent and acknowledgement,
  they keep the right of withdrawal. Under the Consumer Rights Directive art. 14(4)(b) (angrerettloven) they may also
  owe nothing for what they used.

Both need review before any design.
