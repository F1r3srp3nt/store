# LifeOS Founding Player campaign (prepared, not active)

Founder direction (16 Dec 2026, "Shared Commercial Contracts & Gate Consolidation"):
- **HCG Payments is authoritative** for the campaign's timing and for offer availability. The Store consumes them
  through `GET /v1/store-orders/offers` and keeps **no campaign deadline of its own**.
- Founding Player Edition **699 NOK**; standard lifetime licence **999 NOK** after the campaign.
- **30 calendar days, Europe/Oslo.** The opening is recorded once, after explicit founder authorisation. The end may be
  extended, never shortened.
- The temporary Founding **offer** is distinct from the permanent Founding Player **entitlements** it grants.
- Delivery dates remain non-binding.

Nothing is active: both offers stay `announced` (purchasing disabled), the shipped pre-order policy is
`approved: false` with no dates, and the campaign has not been opened. This change neither opens it nor changes any
production price.

## What the Store does

`server/data/offers.json`: `lifeos-founding-player` and `lifeos-standalone` carry `"windowAuthority": "hcg-payments"`
and no `availableFrom` / `availableUntil`. The registry refuses a Store date on such an offer.

`server/src/offer-windows.ts` (`OfferWindows`) reads HCG Payments' list and gives every authority offer an effective
window, **or none**. An offer is sold only while its window is open. Without a window it is `unavailable`, which means
never sold, no date shown, and on the page the Founding offer as the current announced price with the standard one
after it (`windowConfirmed: false`).

| Situation | Store result |
|---|---|
| List not loaded yet, HCG Payments unreachable, malformed answer | `unavailable` (`offers_not_loaded`); the last good list is kept until it is 5 minutes old (`offers_stale`) |
| Offer not listed | `unavailable` (`offer_not_listed`) |
| HCG Payments' amount or currency ≠ the Store's offer | `unavailable` (`price_mismatch`); the displayed, quoted and charged price can never differ |
| HCG Payments' price id ≠ the Store's `payments.priceId` (when set) | `unavailable` (`price_id_mismatch`) |
| `valid_from` ≥ `valid_until` | `unavailable` (`window_invalid`) |
| Campaign opened but `ends_at` ≠ `valid_until`, or not opened but a date is set | `unavailable` (`campaign_inconsistent`) |
| A later answer with an earlier end than seen before | `unavailable` (`campaign_shortened`); an extension is accepted |
| The standard price does not start exactly at its campaign's end (gap or overlap) | `unavailable` (`transition_inconsistent`) |
| `sellable_now` disagrees with HCG Payments' own window, or with its `availability` field (when sent) | `unavailable` (`sellable_inconsistent`) |
| Before the opening, HCG Payments says the campaign price is sellable, or gives it a date | `unavailable` (`sellable_inconsistent` / `campaign_inconsistent`) |
| Before the opening | Founding and standard both `upcoming`: **announced, not purchasable**, no date; the page button says "Pre-order opening soon" |
| After the opening | Founding open from the opening (`valid_from = opened_at`; null accepted from earlier HCG Payments builds) until `valid_until`, then `ended`; standard open from the same instant |

Rolling campaign (confirmed directly by the founder, 17 Dec 2026): Founding Edition 699 NOK, Standard Edition 999 NOK.
The campaign lasts 30 full calendar days following the authorised opening day, whenever that is; the opening day does
not count towards the 30 days. Time zone Europe/Oslo. There is no fixed 1 January 2027 deadline. An extension requires
recorded founder authorisation; shortening the campaign or reopening one that has ended is prohibited. HCG Payments
remains the authoritative source of campaign information. Before activation, both prices are announced and cannot be
bought. HCG Payments'
`availability` field (`announced` / `on_sale` / `ended`) must agree with `sellable_now`. Before the opening it is
required to be `announced`, and an order is refused with 409 `offer_not_open`.

**Checkout.** Before an order or a connected checkout is created for an authority offer, the Store refreshes the list
when it is older than 30 seconds. If no window results, it answers `503 offer_unavailable` ("This offer cannot be
bought right now. Try again in a few minutes. Nothing was charged."). Inside the 30 seconds, the Store's clock decides
where *now* falls in HCG Payments' window, so the boundary is exact without a call per request. The checkout quote
must equal the displayed amount (existing `quote` check), and the order records the offer and its entitlements. HCG
Payments then charges its price for the same price id. Founding status stays as before: a payment confirmed within the
checkout's reservation, before the end; a late payment is refunded automatically (docs/PREORDERS.md, "late-founding
automatic refund").

**The page.** The bundled static page shows **no campaign date** ("Limited-time introductory price. Its end date
appears here once HCG confirms it."). With the server, the page shows HCG Payments' dates once they are known. The
promotional artwork no longer carries "Introductory offer ends January 1, 2027" or "From 1 Jan 2027"
(`scripts/lifeos-promo-correction.py`, correction 4). The licence cards say: "The Founding price is a limited-time
offer. The Founding Player status and the Founding PIP cosmetic it includes are permanent."

**Test mode only.** With the simulated gateway, the windows come from `server/data/simulated-payments-offers.json`,
which mirrors HCG Payments' reviewed catalogue (16 Dec 2026). It is never used with HCG Payments or in live mode.

Removed: `scripts/founding-campaign.ts` (`npm run offers:founding-campaign`), the Store's own end-date calculation and
its tests. `server/src/founding-campaign.ts` now keeps only the identifiers, prices and the 30-day figure for
cross-checks.

Tests: `server/test/payments-offer-windows.test.ts` covers unavailable data, stale answers, price transitions, concurrent
purchases at the boundary, inconsistent offers and displayed = checkout = entitlement. `src/app.test.tsx` covers the
undated static page.

## For the founder: how the 30 days are counted

The two proposals differ by one day:

| | Opening 1 Feb 2027 12:00 Oslo | Rule |
|---|---|---|
| Store's earlier proposal (withdrawn) | ends **3 Mar 2027 00:00** | the opening day is day 1; ends 24:00 on day 30 |
| **HCG Payments (now authoritative)** (`src/campaign.ts`, `campaignEndsAt`) | ends **4 Mar 2027 00:00** | 30 full calendar days *after* the opening day; ends 24:00 on opening day + 30 |

HCG Payments' rule gives customers one more day and is what the Store now shows. **[[FOUNDER: confirm the counting
rule with HCG Payments before the opening.]]** The Store needs no change either way.

## Opening (a founder action; not authorised now)

1. Founder authorises the commercial opening (Gate A).
2. HCG Payments records the opening once (its procedure). The catalogue it serves then has the 30-day campaign with
   `opened_at` / `ends_at`.
3. The Store needs no deploy: it reads the window within 30 seconds of the next checkout or 60 seconds of the next
   page load.
4. Separately approved: offers to `approved-for-sale`, the pre-order policy with its dates, HCG Payments'
   `commercial_status`.

Today HCG Payments' active catalogue still has the fixture end `2027-01-01T00:00+01:00` with no campaign object. The
30-day configuration is its unpublished proposal (`data/proposals/catalog.founding-30d.json`). See
handoffs/HCG-PAYMENTS-SHARED-CONTRACTS-2026-12-16.md for the joint test-date recommendation.
