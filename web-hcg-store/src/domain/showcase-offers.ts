/**
 * Offers for a product showcase. The live source is HCG Store's server (`/api/public/v1/offers/<product>`), which
 * applies each offer's availability window with its own clock. A static host has no server, so the page falls back
 * to the offer registry the server itself loads (server/data/offers.json), bundled at build time and windowed with
 * the visitor's clock. Either way an offer is shown, never sold, from here: `purchasable` is true only when the
 * server says so, and checkout re-checks everything (docs/PAYMENTS.md).
 */
import registry from "../../server/data/offers.json";
/** GET /api/public/v1/offers/<product> (docs/PAYMENTS.md): announced and current offers, priced by HCG Store. */
export interface ShowcaseOffer {
  id: string;
  title: string;
  editionId: string | null;
  kind: "one-time" | "subscription";
  interval: "month" | "year" | null;
  currency: string;
  unitAmount: number;
  status: "announced" | "approved-for-sale";
  availableFrom: string | null;
  availableUntil: string | null;
  window: "upcoming" | "open";
  purchasable: boolean;
}
export interface ShowcaseOffersDoc {
  format: "hcg.store.offers/1";
  product: { id: string; slug: string; name: string };
  serverTime: string;
  checkoutAvailable: boolean;
  offers: ShowcaseOffer[];
}


interface RegistryOffer {
  id: string;
  productId: string;
  editionId: string | null;
  title: string;
  kind: "one-time" | "subscription";
  interval: "month" | "year" | null;
  currency: string;
  unitAmount: number;
  status: string;
  availableFrom?: string | null;
  availableUntil?: string | null;
  testOnly?: boolean;
}

export function offerWindowAt(o: { availableFrom: string | null; availableUntil: string | null }, now: number): "upcoming" | "open" | "ended" {
  if (o.availableFrom && now < Date.parse(o.availableFrom)) return "upcoming";
  if (o.availableUntil && now >= Date.parse(o.availableUntil)) return "ended";
  return "open";
}

/** The bundled registry's public view of a product's offers at `now` (never purchasable: no server, no checkout). */
export function snapshotOffers(productId: string, now: number, source: { offers: RegistryOffer[] } = registry as { offers: RegistryOffer[] }): ShowcaseOffer[] {
  const out: ShowcaseOffer[] = [];
  for (const o of source.offers) {
    if (o.productId !== productId || o.testOnly || (o.status !== "announced" && o.status !== "approved-for-sale")) continue;
    const w = { availableFrom: o.availableFrom ?? null, availableUntil: o.availableUntil ?? null };
    const window = offerWindowAt(w, now);
    if (window === "ended") continue;
    out.push({ id: o.id, title: o.title, editionId: o.editionId, kind: o.kind, interval: o.interval, currency: o.currency, unitAmount: o.unitAmount, status: o.status, ...w, window, purchasable: false });
  }
  return out;
}

/** "699 NOK": whole amounts without decimals. */
export function formatAmount(o: Pick<ShowcaseOffer, "unitAmount" | "currency">): string {
  const n = o.unitAmount / 100;
  return `${n.toLocaleString("en-GB", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })} ${o.currency}`;
}

/** The calendar day of an instant in Oslo, e.g. "31 December 2026". */
export function osloDate(ms: number): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Oslo", day: "numeric", month: "long", year: "numeric" }).format(ms);
}

/**
 * The headline offer (the first named offer on sale or announced now) and the offers that follow it. An offer that
 * starts later is a *planned* price, never a "was" price.
 */
export function arrangeOffers(offers: ShowcaseOffer[], order: string[]) {
  const named = order.map((id) => offers.find((o) => o.id === id)).filter((o): o is ShowcaseOffer => !!o);
  const current = named.filter((o) => o.window === "open");
  const upcoming = named.filter((o) => o.window === "upcoming");
  return { primary: current[0] ?? null, others: current.slice(1), upcoming };
}
