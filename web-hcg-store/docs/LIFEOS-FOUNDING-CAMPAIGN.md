# LifeOS Founding Player campaign (prepared, not active)

Founder direction (16 Dec 2026):
- The Founding Player campaign lasts **30 calendar days from the authorised commercial opening**.
- Prices stay **699 NOK** for the Founding Player Edition and **999 NOK** for the standard lifetime licence.
- Delivery dates remain non-binding.

Nothing is active: both offers stay `announced` (purchasing disabled), and the shipped pre-order policy is
`approved: false` with no dates.

## Rule (proposed; [[FOUNDER: confirm]])

- **Opening:** the instant the founder authorises commercial opening.
- **The campaign:** the opening day (Europe/Oslo) is day 1. The campaign ends at **24:00 Oslo time on day 30**. From
  that instant the standard 999 NOK price applies.
- **The alternative** is exactly 30 × 24 hours from the opening instant. That gives a mid-day end, which is harder to
  state clearly to customers; hence the proposal above.
- **Founding status** follows the existing rule: a payment confirmed within the checkout's reservation, before the
  end. A late payment is refunded automatically (docs/PREORDERS.md, "late-founding automatic refund").

Example: opening 1 February 2027 12:00 → last day 2 March → ends 3 March 2027 00:00 Oslo (`+01:00`). Across DST the
offset follows Oslo time (tested).

## How it is applied at opening

```bash
npm run offers:founding-campaign -- --opening 2027-02-01T12:00:00+01:00
```

This dry run prints the before and after windows. Adding `--write` writes `server/data/offers.json`. The script:
- sets `lifeos-founding-player` `availableFrom` = opening and `availableUntil` = the end;
- sets `lifeos-standalone` `availableFrom` = the end;
- refuses if either price or currency is not 699/999 NOK;
- never changes a status.

Moving the offers to `approved-for-sale`, approving the pre-order policy with its dates, and HCG Payments'
`commercial_status` are separate founder approvals (Gate A). The shipped `availableUntil: 2027-01-01` for the
Founding offer is a placeholder that the script replaces.

Code: `server/src/founding-campaign.ts`, `scripts/founding-campaign.ts`. Tests: `server/test/founding-campaign.test.ts`.
