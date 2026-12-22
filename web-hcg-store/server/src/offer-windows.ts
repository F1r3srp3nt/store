/**
 * Commercial campaign authority (founder direction "Shared Commercial Contracts & Gate Consolidation", 16 Dec 2026):
 * HCG Payments is authoritative for campaign timing and offer availability. The Store consumes HCG Payments'
 * `GET /v1/store-orders/offers` (HCG Payments docs/STORE-ORDERS.md; src/campaign.ts `offers`) and keeps NO campaign
 * deadline of its own: an offer marked `windowAuthority: "hcg-payments"` in server/data/offers.json carries no
 * availableFrom/availableUntil, and its window is HCG Payments' alone.
 *
 * Fail closed: when HCG Payments' offers are unavailable, stale, unlisted, or disagree with the Store's offer (price,
 * currency, HCG Payments price id, campaign end, the standard price starting exactly at the campaign end), the offer
 * is "unavailable": not sold, and no deadline is shown. The Store's clock decides only where now lies inside HCG
 * Payments' window; it never moves a boundary.
 *
 * What stays fixed (founder decisions, enforced by HCG Payments' reviewed catalogue, checked here): Founding Player
 * 699 NOK, Standard Player 999 NOK from the campaign end, a 30-calendar-day campaign on the Europe/Oslo calendar from
 * the commercial opening that HCG Payments records once after the founder's authorization; the end may be extended,
 * never shortened. Nothing here opens a campaign or changes a price.
 *
 * Before the opening (rolling 30-day campaign, as relayed by HCG Payments on 17 Dec 2026) the campaign price is
 * ANNOUNCED and never sellable: no dates, sellable_now false, availability "announced". The Store shows it as an
 * upcoming announced price and refuses a pre-opening answer that says it is sellable.
 */
import { z } from "zod";
import type { Offer } from "./registry";

export const PaymentsOfferSchema = z.object({
  store_product_id: z.string().max(100).nullable(),
  offer_id: z.string().max(100),
  price_id: z.string().max(120),
  amount: z.number().int().min(0),
  currency: z.string().max(10),
  valid_from: z.string().max(40).nullable(),
  valid_until: z.string().max(40).nullable(),
  sellable_now: z.boolean(),
  campaign: z.object({
    starts: z.literal("commercial_opening"),
    duration_calendar_days: z.number().int().min(1).max(366),
    opened_at: z.string().max(40).nullable(),
    ends_at: z.string().max(40).nullable(),
  }).nullable(),
  after_campaign: z.string().max(120).nullable().optional(),
  commercial_status: z.string().max(40).optional(),
  /**
   * HCG Payments' availability (additive, 17 Dec 2026). When present it must agree with sellable_now. Before a campaign
   * opens it is required ("announced"): an answer without it comes from a build that still sold before the opening.
   */
  availability: z.enum(["announced", "on_sale", "ended"]).optional(),
  /**
   * PROPOSED (Store → HCG Payments, 20 Dec 2026; docs/RELEASE-AUTHORITY.md): the product's commercial release as HCG
   * Payments records it (its catalogue `preorder.released_at`). HCG Payments is the only authority for it. Absent
   * (today's HCG Payments) means "not reported": the Store then treats the product as not commercially released.
   */
  release: z.object({ state: z.enum(["not_released", "released"]), released_at: z.string().max(40).nullable() }).optional(),
  /**
   * HCG Payments' LC-F30 release hold (Payments `32e88b0`, PR-4): whether new purchases of the product are closed by an
   * open hold. Absent means "not reported": the Store then never treats a hold as ended (release-authority.ts).
   */
  release_hold: z.object({ open: z.boolean(), opened_at: z.string().max(40).nullable() }).optional(),
  /**
   * HCG Payments' release incident (Payments `f87bf4c`, RELEASE-AUTHORITY-1 §2): null, or the reason the product is
   * closed (withdrawn, time_changed, authorization_changed, evidence_invalid; state open or withdrawn) until the
   * founder's settlement. Absent means "not reported": the Store then infers the state (release-authority.ts).
   * Lenient on purpose: an unknown state or reason is still an incident, never a reason to reject the whole answer.
   */
  release_incident: z.object({ state: z.string().max(40), reason: z.string().max(60).nullable().optional(), since: z.string().max(40).nullable().optional() }).passthrough().nullable().optional(),
});
export type PaymentsOffer = z.infer<typeof PaymentsOfferSchema>;
export const PaymentsOffersListSchema = z.object({ object: z.literal("list"), data: z.array(PaymentsOfferSchema).max(500) });

export type WindowState = "upcoming" | "open" | "ended" | "unavailable";
export interface EffectiveWindow {
  state: WindowState;
  /** HCG Payments' bounds (ISO), shown to customers; null when unbounded or unavailable. */
  validFrom: string | null;
  validUntil: string | null;
  /** The campaign, when the offer is a campaign price: its end is HCG Payments' (null before the opening). */
  campaign: { durationCalendarDays: number; openedAt: string | null; endsAt: string | null } | null;
  /** Why the offer is unavailable (staff diagnostics; customers see only that it cannot be bought right now). */
  reason?: UnavailableReason;
}
export type UnavailableReason =
  | "offers_not_loaded" | "offers_stale" | "offer_not_listed" | "price_mismatch" | "price_id_mismatch" | "window_invalid"
  | "campaign_inconsistent" | "campaign_shortened" | "transition_inconsistent" | "sellable_inconsistent";

export type OfferWindowResolver = (o: Offer, now: number) => EffectiveWindow;

/**
 * A product's commercial release as HCG Payments reports it. "unknown" whenever the Store cannot rely on the answer
 * (not loaded, stale, not reported, inconsistent): it is never treated as released.
 */
export interface CommercialRelease {
  state: "released" | "not_released" | "unknown";
  releasedAt: string | null;
  reason?: "offers_not_loaded" | "offers_stale" | "product_not_listed" | "release_not_reported" | "release_inconsistent";
}
export type ReleaseResolver = (productId: string, now: number) => CommercialRelease;

/**
 * What one HCG Payments answer says about a product's release (release-authority.ts): the release, its hold and when
 * the answer was read. `hold` is "unknown" unless every listed offer of the product reports the same hold.
 */
export interface PaymentsReleaseView {
  release: CommercialRelease;
  hold: "open" | "closed" | "unknown";
  /**
   * HCG Payments' release incident. `reported` only when every listed offer of the product carries the field; then
   * `open` is true if any of them reports one (disagreement counts as open).
   */
  incident?: { reported: boolean; open: boolean; state: string | null; reason: string | null };
  /** When the Store read this answer (null: never read). */
  readAt: number | null;
}
export type PaymentsReleaseViewResolver = (productId: string, now: number) => PaymentsReleaseView;

/** How old a snapshot may be before the Store stops selling authority offers. */
export const OFFERS_MAX_AGE_MS = 5 * 60_000;
/** Order creation refreshes a snapshot older than this first (purchases near a boundary use a recent view). */
export const OFFERS_CHECKOUT_FRESHNESS_MS = 30_000;

const ms = (v: string | null) => (v === null ? null : Date.parse(v));

export class OfferWindows {
  private snapshot: { at: number; byOffer: Map<string, PaymentsOffer[]>; byPrice: Map<string, PaymentsOffer> } | null = null;
  private inflight: Promise<void> | null = null;
  /** The latest campaign end seen per HCG Payments price: an end may be extended, never shortened. */
  private readonly endsSeen = new Map<string, number>();
  lastError: string | null = null;
  /** Called after each successful read of HCG Payments' offers (release-authority.ts observes releases and holds). */
  onSnapshot: ((at: number) => void) | null = null;

  constructor(
    private readonly fetchOffers: () => Promise<unknown>,
    private readonly now: () => number,
    private readonly maxAgeMs = OFFERS_MAX_AGE_MS,
  ) {}

  /** Loads HCG Payments' offers. A failed or malformed answer keeps the previous snapshot (which then ages out). */
  refresh(): Promise<void> {
    if (this.inflight) return this.inflight;
    this.inflight = (async () => {
      try {
        const parsed = PaymentsOffersListSchema.safeParse(await this.fetchOffers());
        if (!parsed.success) throw new Error("HCG Payments' offers are not in the expected form.");
        const byOffer = new Map<string, PaymentsOffer[]>();
        const byPrice = new Map<string, PaymentsOffer>();
        for (const x of parsed.data.data) {
          byOffer.set(x.offer_id, [...(byOffer.get(x.offer_id) ?? []), x]);
          byPrice.set(x.price_id, x);
        }
        // A campaign end earlier than one already seen is refused (the snapshot is still taken; those offers fail closed).
        for (const x of parsed.data.data) {
          const e = x.campaign?.ends_at ? Date.parse(x.campaign.ends_at) : NaN;
          if (Number.isFinite(e)) this.endsSeen.set(x.price_id, Math.max(this.endsSeen.get(x.price_id) ?? e, e));
        }
        this.snapshot = { at: this.now(), byOffer, byPrice };
        this.lastError = null;
        try {
          this.onSnapshot?.(this.snapshot.at);
        } catch (e) {
          // Observing never makes a snapshot unusable; a failed observation leaves every pause as it was.
          this.lastError = `release observation failed: ${e instanceof Error ? e.message.slice(0, 160) : "error"}`;
        }
      } catch (e) {
        this.lastError = e instanceof Error ? e.message.slice(0, 200) : "offers_unavailable";
      } finally {
        this.inflight = null;
      }
    })();
    return this.inflight;
  }

  /** Refreshes when the snapshot is older than `maxAge` (checkout and page reads). */
  async ensureFresh(maxAge = OFFERS_CHECKOUT_FRESHNESS_MS): Promise<void> {
    if (!this.snapshot || this.now() - this.snapshot.at > maxAge) await this.refresh();
  }

  snapshotAge(): number | null {
    return this.snapshot ? this.now() - this.snapshot.at : null;
  }

  /**
   * HCG Payments' commercial release of a product (every listed offer of the product must report the same release, and
   * a release must have a time no later than HCG Payments' answer). Anything else is "unknown", never "released".
   */
  releaseOf: ReleaseResolver = (productId, now) => {
    const unknown = (reason: NonNullable<CommercialRelease["reason"]>): CommercialRelease => ({ state: "unknown", releasedAt: null, reason });
    if (!this.snapshot) return unknown("offers_not_loaded");
    if (now - this.snapshot.at > this.maxAgeMs) return unknown("offers_stale");
    const entries = [...this.snapshot.byOffer.values()].flat().filter((x) => x.store_product_id === productId);
    if (!entries.length) return unknown("product_not_listed");
    if (entries.some((x) => x.release === undefined)) return unknown("release_not_reported");
    const r0 = entries[0]!.release!;
    if (entries.some((x) => x.release!.state !== r0.state || x.release!.released_at !== r0.released_at)) return unknown("release_inconsistent");
    if (r0.state === "not_released") return r0.released_at === null ? { state: "not_released", releasedAt: null } : unknown("release_inconsistent");
    const at = r0.released_at === null ? NaN : Date.parse(r0.released_at);
    // Released means released when HCG Payments answered (5 s for clocks): a future or missing time is not a release.
    if (!Number.isFinite(at) || at > this.snapshot.at + 5_000) return unknown("release_inconsistent");
    return { state: "released", releasedAt: new Date(at).toISOString() };
  };

  /** HCG Payments' release, its hold, and when that answer was read (release-authority.ts). */
  releaseViewOf: PaymentsReleaseViewResolver = (productId, now) => {
    const release = this.releaseOf(productId, now);
    if (!this.snapshot) return { release, hold: "unknown", readAt: null };
    const entries = [...this.snapshot.byOffer.values()].flat().filter((x) => x.store_product_id === productId);
    const stale = now - this.snapshot.at > this.maxAgeMs;
    const holds = entries.map((x) => x.release_hold?.open);
    const hold = stale || !entries.length || holds.some((x) => x === undefined) ? "unknown" : holds.every((x) => x === false) ? "closed" : holds.every((x) => x === true) ? "open" : "unknown";
    const incidents = entries.map((x) => x.release_incident);
    const reported = !stale && entries.length > 0 && incidents.every((x) => x !== undefined);
    const first = incidents.find((x) => x) ?? null;
    const incident = { reported, open: reported && !!first, state: first?.state ?? null, reason: first?.reason ?? null };
    return { release, hold, incident, readAt: this.snapshot.at };
  };

  /** HCG Payments' window for an authority offer at `now`, checked against the Store's own offer. */
  windowOf: OfferWindowResolver = (o, now) => {
    const none = (reason: UnavailableReason): EffectiveWindow => ({ state: "unavailable", validFrom: null, validUntil: null, campaign: null, reason });
    if (!this.snapshot) return none("offers_not_loaded");
    if (now - this.snapshot.at > this.maxAgeMs) return none("offers_stale");
    const entries = this.snapshot.byOffer.get(o.id) ?? [];
    if (!entries.length) return none("offer_not_listed");
    for (const x of entries) {
      if (x.amount !== o.unitAmount || x.currency.toUpperCase() !== o.currency.toUpperCase()) return none("price_mismatch");
      if (o.payments?.priceId && x.price_id !== o.payments.priceId) return none("price_id_mismatch");
      const f = ms(x.valid_from), u = ms(x.valid_until);
      if ((f !== null && !Number.isFinite(f)) || (u !== null && !Number.isFinite(u)) || (f !== null && u !== null && f >= u)) return none("window_invalid");
      if (x.availability !== undefined && (x.availability === "on_sale") !== x.sellable_now) return none("sellable_inconsistent");
      if (x.campaign) {
        const ends = ms(x.campaign.ends_at);
        if (x.campaign.opened_at === null) {
          // Before the opening: announced, no dates, never sellable (a sellable answer here is a contradiction).
          if (x.valid_from !== null || x.valid_until !== null || x.campaign.ends_at !== null) return none("campaign_inconsistent");
          if (x.sellable_now || x.availability !== "announced") return none("sellable_inconsistent");
          continue;
        }
        // Opened: the price ends exactly when HCG Payments says its campaign ends, and starts at the opening
        // (valid_from = opened_at; null is accepted from HCG Payments builds before 17 Dec 2026).
        const opened = ms(x.campaign.opened_at);
        if (opened === null || !Number.isFinite(opened) || ends === null || !Number.isFinite(ends) || ends !== u || (f !== null && f !== opened)) return none("campaign_inconsistent");
        if (ends < (this.endsSeen.get(x.price_id) ?? ends)) return none("campaign_shortened");
      }
      if (x.after_campaign) {
        // The standard price starts exactly at its campaign's end (never a gap, never an overlap); before the opening
        // HCG Payments gives it no start (valid_from null) and does not sell it.
        const c = this.snapshot.byPrice.get(x.after_campaign);
        if (!c || !c.campaign) return none("transition_inconsistent");
        if (c.campaign.opened_at === null) {
          if (x.valid_from !== null || x.sellable_now || x.availability !== "announced") return none("transition_inconsistent");
          continue;
        }
        if ((c.valid_until ?? null) !== (x.valid_from ?? null)) return none("transition_inconsistent");
      }
      // HCG Payments' own sellable_now must agree with its window at the time it answered.
      // (HCG Payments answered slightly before the Store received it: a boundary in the last 5 s is not a disagreement.)
      const inside = (at: number) => (f === null || f <= at) && (u === null || at < u);
      if (inside(this.snapshot.at) !== x.sellable_now && inside(this.snapshot.at - 5_000) !== x.sellable_now) return none("sellable_inconsistent");
    }
    // A campaign that has not opened: an announced price, not sellable, with no date.
    const unopened = entries.find((x) => x.campaign !== null && x.campaign.opened_at === null);
    if (unopened) return { state: "upcoming", validFrom: null, validUntil: null, campaign: { durationCalendarDays: unopened.campaign!.duration_calendar_days, openedAt: null, endsAt: null } };
    // A standard price waiting for a campaign that has not opened: it follows the campaign, date not known yet.
    const waiting = (x: PaymentsOffer) => !!x.after_campaign && this.snapshot!.byPrice.get(x.after_campaign)?.campaign?.opened_at === null;
    const w0 = entries.find(waiting);
    if (w0) return { state: "upcoming", validFrom: null, validUntil: w0.valid_until, campaign: null };
    // The entry whose window holds now; else the next one; else the offer has ended.
    const holds = (x: PaymentsOffer) => (ms(x.valid_from) === null || ms(x.valid_from)! <= now) && (ms(x.valid_until) === null || now < ms(x.valid_until)!);
    const current = entries.find(holds);
    const next = entries.filter((x) => ms(x.valid_from) !== null && ms(x.valid_from)! > now).sort((a, b) => ms(a.valid_from)! - ms(b.valid_from)!)[0];
    const pick = current ?? next ?? entries.reduce((a, b) => ((ms(a.valid_until) ?? 0) >= (ms(b.valid_until) ?? 0) ? a : b));
    return {
      state: current ? "open" : next ? "upcoming" : "ended",
      validFrom: pick.valid_from, validUntil: pick.valid_until,
      campaign: pick.campaign ? { durationCalendarDays: pick.campaign.duration_calendar_days, openedAt: pick.campaign.opened_at, endsAt: pick.campaign.ends_at } : null,
    };
  };
}

// ------------------------------------------------------------------ simulated HCG Payments (TEST MODE ONLY)

/**
 * The simulated gateway's stand-in for HCG Payments' offers (test mode only): windows from a fixture file
 * (server/data/simulated-payments-offers.json) that mirrors HCG Payments' reviewed catalogue for tests. It is never
 * read with HCG Payments configured, and never in live mode.
 */
export const SimulatedOffersFileSchema = z.strictObject({
  $comment: z.string().optional(),
  offers: z.array(z.strictObject({
    offerId: z.string(), priceId: z.string(), validFrom: z.string().datetime({ offset: true }).nullable(), validUntil: z.string().datetime({ offset: true }).nullable(),
    campaign: z.strictObject({ durationCalendarDays: z.number().int(), openedAt: z.string().datetime({ offset: true }).nullable() }).nullable().default(null),
    afterCampaign: z.string().nullable().default(null),
    /** Test only: HCG Payments' reported commercial release of the offer's product (absent: not reported). */
    release: z.strictObject({ state: z.enum(["not_released", "released"]), releasedAt: z.string().datetime({ offset: true }).nullable() }).optional(),
    /** Test only: HCG Payments' LC-F30 release hold for the offer's product (absent: not reported). */
    releaseHold: z.strictObject({ open: z.boolean(), openedAt: z.string().datetime({ offset: true }).nullable() }).optional(),
    /** Test only: HCG Payments' release incident for the offer's product (absent: not reported; null: none). */
    releaseIncident: z.strictObject({ state: z.string(), reason: z.string().nullable(), since: z.string().datetime({ offset: true }).nullable() }).nullable().optional(),
  })),
});

export function simulatedOffersWire(file: z.infer<typeof SimulatedOffersFileSchema>, storeOffers: Offer[], now: number) {
  return {
    object: "list" as const,
    data: file.offers.flatMap((f) => {
      const o = storeOffers.find((x) => x.id === f.offerId);
      if (!o) return [];
      const iso = (v: string | null) => (v === null ? null : new Date(Date.parse(v)).toISOString());
      // A campaign not yet opened, and the price that follows it, are announced: no dates and never sellable
      // (HCG Payments, 17 Dec 2026).
      const campaignOf = f.afterCampaign ? file.offers.find((x) => x.priceId === f.afterCampaign)?.campaign ?? null : f.campaign;
      const unopened = !!campaignOf && !campaignOf.openedAt;
      const from = unopened ? null : iso(f.validFrom), until = unopened ? null : iso(f.validUntil);
      const sellable = !unopened && (from === null || Date.parse(from) <= now) && (until === null || now < Date.parse(until));
      return [{
        store_product_id: o.productId, offer_id: o.id, price_id: f.priceId, amount: o.unitAmount, currency: o.currency.toUpperCase(),
        valid_from: from, valid_until: until,
        sellable_now: sellable,
        availability: unopened ? ("announced" as const) : sellable ? ("on_sale" as const) : until !== null && now >= Date.parse(until) ? ("ended" as const) : ("announced" as const),
        campaign: f.campaign ? { starts: "commercial_opening" as const, duration_calendar_days: f.campaign.durationCalendarDays, opened_at: iso(f.campaign.openedAt), ends_at: f.campaign.openedAt ? until : null } : null,
        after_campaign: f.afterCampaign, commercial_status: o.status,
        ...(f.release ? { release: { state: f.release.state, released_at: f.release.releasedAt === null ? null : new Date(Date.parse(f.release.releasedAt)).toISOString() } } : {}),
        ...(f.releaseHold ? { release_hold: { open: f.releaseHold.open, opened_at: iso(f.releaseHold.openedAt) } } : {}),
        ...(f.releaseIncident !== undefined ? { release_incident: f.releaseIncident === null ? null : { state: f.releaseIncident.state, reason: f.releaseIncident.reason, since: iso(f.releaseIncident.since) } } : {}),
      }];
    }),
  };
}
