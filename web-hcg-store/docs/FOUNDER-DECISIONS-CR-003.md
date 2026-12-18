# Founder decisions before the opening (CR-003)

Four decisions. Each is independent of the others. None activates anything: merging, deploying, live payments,
opening pre-orders and the campaign each still need their own authorization.

## 1. Licence-signing key: Option A or Option B

**The question.** Pre-orders are delivered at the release, so a licence is signed only then. Does the key ceremony have
to happen before the opening (Gate A), or only before the release (Gate B)?

| | Option A: ceremony before the opening (recommended) | Option B: ceremony before the release (St-10) |
| --- | --- | --- |
| Setting | None (the default) | `HCG_STORE_LICENCE_ISSUANCE=deferred-until-release` |
| What can be sold | Everything that is approved for sale | Only pre-orders of unreleased products. Anything needing a licence now is refused at order time, before payment (409 `licence_issuance_deferred`) |
| Published keys | Before the first sale, so LifeOS can pin them in its 1.0 build | Not until the ceremony. The key endpoints answer 404 |
| Risk | The ceremony must finish before the opening date | The ceremony becomes a **delivery-date** dependency. If it slips, paid pre-orders wait in `fulfillment_pending` (retried, nothing lost) |
| Safeguard | Kept: a key exists before any sale | Relaxed by your explicit choice |
| Afterwards | — | The setting must be removed once a key is configured (the server refuses both together) |

**Recommendation: A.** It keeps the existing safeguard, and the LC-F27 verification licence needs the production key
anyway. Choose B only if the ceremony (target 31 Jan) cannot happen before the opening.

## 2. Partial-refund policy

**What the Store does now** (`hcg.store-payments/1` §refunds):
- a full refund, including partial refunds that add up to the full amount, or a lost dispute, ends the purchase: the
  licence is revoked (signed revocation list) and every entitlement and grant is removed;
- a partial refund is treated as a **price adjustment**. The purchase, its licence and its entitlement keys (Founding
  included) stay exactly as issued. The order records `refund_status: partial` and the amount.

**Decide:**
- **2a. Confirm "a partial refund keeps the purchase"** (recommended). This matches consumer-law price reductions: the
  buyer keeps what they bought.
- **2b. Founding.** A partial refund never removes Founding status. To downgrade a buyer, make a full refund and a new
  order, never a partial refund. Recommended: confirm.
- **2c. Who may issue partial refunds,** and for what reasons (goodwill, a defect, a pricing error). They are issued in
  HCG Payments; the Store only follows. Recommended: founder only until a written refund policy exists.

## 3. LC-5: customer wording (Legal Centre)

These texts need Legal Centre approval before customers see them:

| Text | Needed for | Status |
| --- | --- | --- |
| Pre-order checkout, confirmation and cancellation texts (nb/en) | The opening | Drafted in the Store; awaiting LC-5 |
| Account linking ("add this purchase to your HCG account") | Only when St-7 is switched on. It is **off at the opening** (live guest commerce refuses to start with it on) | Drafted; hidden while off |
| LifeOS's proposed licence line: "Your licence records your Founding status. No skin or other cosmetic item is part of this purchase." | LifeOS purchase texts | Proposed by LifeOS; awaiting LC-5 |
| "All updates, including major versions" | Not to be used until decision D-6 is closed, and no LifeOS offer's licence terms may say `all` until then (the LifeOS offers have no licence terms yet) | Held |

**Decide:** send the pre-order texts to Legal Centre now, and the linking texts only when you want St-7 switched on.

## 4. St-2: production mail transport

**Why it matters.** Live guest commerce cannot start without it. Buyers need their order confirmation (a durable
record) and their recovery codes. There is no production transport today (`PRODUCTION_MAIL_TRANSPORTS = []`), so the
server refuses to start live.

| | Amazon SES, Stockholm (recommended) | Postmark |
| --- | --- | --- |
| Data location | EU (`eu-north-1`) | US only: needs a transfer assessment in the privacy notice |
| Cost at launch volume | About $0.10 per 1,000 | From $15 per month |
| Setup | Highest: sandbox exit, bounce events, scoped IAM key | Lowest |

Details and prices: `docs/EMAIL.md` §2.

**Decide** (EMAIL.md F-E1 to F-E6):
- the provider;
- the sending domain (recommended `transactional.hakmicapitalgroup.com`);
- the support Reply-To and the DMARC report mailbox.

Then the Store wires the adapter and adds it to `PRODUCTION_MAIL_TRANSPORTS`, and the real-inbox qualification runs.
DNS records are published by you, never by the Store.

## Summary

| # | Decision | Recommendation | Blocks |
| --- | --- | --- | --- |
| 1 | Licence key A or B | A | Opening (A) or release (B) |
| 2 | Partial refunds | Confirm 2a and 2b; 2c founder only | Opening (customer terms) |
| 3 | LC-5 | Send pre-order texts now; linking later | Opening |
| 4 | St-2 | SES Stockholm | Opening (live cannot start) |
