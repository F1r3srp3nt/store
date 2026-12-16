/**
 * The Founding Player campaign window (founder direction, 16 Dec 2026): 30 calendar days from the authorised commercial
 * opening, Europe/Oslo calendar. The opening day counts as day 1; the campaign ends at 24:00 Oslo time on day 30. The
 * standard lifetime price applies from that instant. Prices stay 699 NOK (Founding) and 999 NOK (standard lifetime).
 * [[FOUNDER: confirm "opening day = day 1, ends 24:00 Oslo on day 30" rather than exactly 30 × 24 hours]]
 *
 * Nothing here opens sales: the offers stay "announced" until the founder approves commercial activation, and the
 * opening instant is the moment of that approval.
 */
import { osloDate, osloMidnight } from "./withdrawal-period";

export const FOUNDING_OFFER_ID = "lifeos-founding-player";
export const STANDARD_OFFER_ID = "lifeos-standalone";
export const CAMPAIGN_DAYS = 30;
export const PRICES = { [FOUNDING_OFFER_ID]: 69900, [STANDARD_OFFER_ID]: 99900 } as const;

/** ISO 8601 with the Oslo offset (+01:00 or +02:00), as the offers file uses. */
export function osloIso(ms: number): string {
  const d = osloDate(ms);
  const offsetMin = Math.round((Date.UTC(d.y, d.m - 1, d.d) - osloMidnight(d)) / 60000);
  const local = new Date(ms + offsetMin * 60000).toISOString().replace(/\.\d{3}Z$/, "");
  const sign = offsetMin >= 0 ? "+" : "-";
  const a = Math.abs(offsetMin);
  return `${local}${sign}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
}

export function campaignWindow(openingMs: number, days = CAMPAIGN_DAYS) {
  if (!Number.isFinite(openingMs)) throw new Error("The opening time is not a valid instant.");
  const first = osloDate(openingMs);
  const lastDay = new Date(Date.UTC(first.y, first.m - 1, first.d + days - 1));
  const after = new Date(Date.UTC(first.y, first.m - 1, first.d + days));
  const endsAt = osloMidnight({ y: after.getUTCFullYear(), m: after.getUTCMonth() + 1, d: after.getUTCDate() });
  return { opensAt: osloIso(openingMs), firstDay: `${first.y}-${String(first.m).padStart(2, "0")}-${String(first.d).padStart(2, "0")}`, lastDay: lastDay.toISOString().slice(0, 10), endsAt: osloIso(endsAt), endsAtMs: endsAt };
}

type OfferLike = { id: string; unitAmount: number; currency: string; availableFrom?: string | null; availableUntil?: string | null; status: string };

/** Sets the two LifeOS offers' windows for an opening; refuses if a price or currency is not the approved one. */
export function applyCampaign<T extends OfferLike>(offers: T[], openingMs: number): { offers: T[]; window: ReturnType<typeof campaignWindow> } {
  const w = campaignWindow(openingMs);
  const find = (id: string) => {
    const o = offers.find((x) => x.id === id);
    if (!o) throw new Error(`Offer ${id} is missing.`);
    if (o.unitAmount !== PRICES[id as keyof typeof PRICES] || o.currency !== "NOK") throw new Error(`Offer ${id} is ${o.unitAmount / 100} ${o.currency}, not the approved ${PRICES[id as keyof typeof PRICES] / 100} NOK.`);
    return o;
  };
  find(FOUNDING_OFFER_ID);
  find(STANDARD_OFFER_ID);
  return {
    window: w,
    offers: offers.map((o) =>
      o.id === FOUNDING_OFFER_ID ? { ...o, availableFrom: w.opensAt, availableUntil: w.endsAt }
        : o.id === STANDARD_OFFER_ID ? { ...o, availableFrom: w.endsAt, availableUntil: null }
          : o),
  };
}
