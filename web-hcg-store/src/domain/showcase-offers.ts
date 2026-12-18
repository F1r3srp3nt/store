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
/**
 * The server's decision for the product page's main button (LIFEOS-PREORDER-001). "preorder-open" and "available" only
 * when a checkout can really start; the page never decides this itself.
 */
export type CommerceStateId = "coming-soon" | "preorder-open" | "preorder-unavailable" | "founding-expired" | "available";
export interface CommerceState {
  state: CommerceStateId;
  offerId: string | null;
  preorder: { expectedDelivery: string | null; longStop: string | null; platforms: string[]; includedAtDelivery: string[] } | null;
  interestRegistration: boolean;
  interestConsent?: { version: string; text: string } | null;
  foundingEnded?: boolean;
  reason: string | null;
}
export interface ShowcaseOffersDoc {
  format: "hcg.store.offers/1";
  product: { id: string; slug: string; name: string };
  serverTime: string;
  checkoutAvailable: boolean;
  offers: ShowcaseOffer[];
  commerce?: CommerceState;
}

/**
 * The commercial state on a static host (no server): never purchasable. "founding-expired" once the founding offer (or an offer
 * carrying licence recognition) has ended by the visitor's clock, otherwise "coming-soon".
 */
export function snapshotCommerce(productId: string, now: number, foundingOfferId: string | null = null, source: { offers: RegistryOffer[] } = registry as { offers: RegistryOffer[] }): CommerceState {
  const ended = source.offers.some(
    (o) => o.productId === productId && !o.testOnly && (o.id === foundingOfferId || (o.licence?.entitlements?.length ?? 0) > 0) &&
      offerWindowAt({ availableFrom: o.availableFrom ?? null, availableUntil: o.availableUntil ?? null }, now) === "ended",
  );
  return { state: ended ? "founding-expired" : "coming-soon", offerId: null, preorder: null, interestRegistration: false, interestConsent: null, foundingEnded: ended, reason: "no_server" };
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
  /** "hcg-payments": the window is HCG Payments' (campaigns); the bundled snapshot never shows a date for it. */
  windowAuthority?: "catalogue" | "hcg-payments";
  testOnly?: boolean;
  licence?: { entitlements?: string[] } | null;
}

export function offerWindowAt(o: { availableFrom: string | null; availableUntil: string | null }, now: number): "upcoming" | "open" | "ended" {
  if (o.availableFrom && now < Date.parse(o.availableFrom)) return "upcoming";
  if (o.availableUntil && now >= Date.parse(o.availableUntil)) return "ended";
  return "open";
}

/** The bundled registry's public view of a product's offers at `now` (never purchasable: no server, no checkout). */
export function snapshotOffers(productId: string, now: number, foundingOfferId: string | null = null, source: { offers: RegistryOffer[] } = registry as { offers: RegistryOffer[] }): ShowcaseOffer[] {
  const out: ShowcaseOffer[] = [];
  for (const o of source.offers) {
    if (o.productId !== productId || o.testOnly || (o.status !== "announced" && o.status !== "approved-for-sale")) continue;
    const w = { availableFrom: o.availableFrom ?? null, availableUntil: o.availableUntil ?? null };
    // A campaign offer's window is HCG Payments'; without the server the page knows no date: the product's Founding offer
    // (catalogue showcase.founding.offerId) is the current announced price, the standard one follows it.
    const window = o.windowAuthority === "hcg-payments" ? (o.id === foundingOfferId ? "open" : "upcoming") : offerWindowAt(w, now);
    if (window === "ended") continue;
    out.push({ id: o.id, title: o.title, editionId: o.editionId, kind: o.kind, interval: o.interval, currency: o.currency, unitAmount: o.unitAmount, status: o.status, ...w, window, purchasable: false });
  }
  return out;
}

/** Why the main button cannot start a checkout (the server's reason, or "no_server" on a static host). */
export const REASON_TEXT: Record<string, string> = {
  payments_unavailable: "The payment service is not responding right now. No order is created and nothing is charged. Try again later.",
  checkout_not_available: "Pre-orders are paused while checkout is being prepared. Nothing can be charged.",
  preorders_not_supported_by_payments: "Pre-orders are paused while the payment service is being prepared for them. Nothing can be charged.",
  delivery_commitment_not_approved: "Pre-orders open once the delivery commitment and launch terms are confirmed. Nothing can be bought yet.",
  commercial_activation_pending: "Pre-orders open once HCG approves the commercial launch. Nothing can be bought yet.",
  campaign_authority_unavailable: "The offer could not be confirmed right now, so nothing can be bought. Try again later.",
  no_server: "Pre-orders open once HCG approves the commercial launch. Nothing can be bought or charged yet.",
};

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

/**
 * The founder-announced prices of a showcase product, for listing cards: the product's licensing offers whose status
 * is "announced", from the same registry the server loads. Never an offer on sale (those come from the server).
 */
export function announcedPricing(productId: string, offerIds: string[], source: { offers: RegistryOffer[] } = registry as { offers: RegistryOffer[] }): { id: string; title: string; amount: string }[] {
  return offerIds.flatMap((id) => {
    const o = source.offers.find((x) => x.id === id && x.productId === productId && x.status === "announced" && !x.testOnly);
    return o ? [{ id: o.id, title: o.title.replace(/\s+Edition$/, ""), amount: formatAmount(o) }] : [];
  });
}
