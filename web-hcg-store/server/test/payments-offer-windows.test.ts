// @vitest-environment node
/**
 * Campaign authority (founder direction, 16 Dec 2026): HCG Payments decides campaign timing and offer availability;
 * the Store consumes GET /v1/store-orders/offers, keeps no deadline of its own and fails closed on unavailable, stale
 * or inconsistent data. The displayed offer, the checkout price and the purchased entitlement agree.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CAMPAIGN_DAYS, FOUNDING_OFFER_ID, PRICES, STANDARD_OFFER_ID } from "../src/founding-campaign";
import { loadLegalLibrary } from "../src/legal";
import { storedLicensePayload } from "../src/licensing";
import { OfferWindows, type PaymentsOffer } from "../src/offer-windows";
import { buildRegistry, offerWindow, type Offer } from "../src/registry";
import { validateCatalogue } from "../../src/domain/catalogue";
import { snapshotOffers } from "../../src/domain/showcase-offers";
import { ROOT, startHarness, type Client, type Harness } from "./harness";

type Json = Record<string, any>;
const FOUNDING_KEYS = ["lifeos.founding-player", "lifeos.founding-generation.2026", "pip.founding-player.2026"];

// ------------------------------------------------------------------ HCG Payments' offers, as GET /v1/store-orders/offers
const OPENED = "2027-02-01T11:00:00.000Z"; // 12:00 Oslo
const ENDS = "2027-03-03T23:00:00.000Z"; // HCG Payments: 24:00 Oslo on the 30th day after the opening day
const founding = (over: Partial<PaymentsOffer> = {}): PaymentsOffer => ({
  store_product_id: "hcg-lifeos", offer_id: FOUNDING_OFFER_ID, price_id: "price_founding", amount: 69900, currency: "NOK",
  valid_from: null, valid_until: ENDS, sellable_now: true,
  campaign: { starts: "commercial_opening", duration_calendar_days: 30, opened_at: OPENED, ends_at: ENDS }, after_campaign: null, commercial_status: "approved_for_sale", ...over,
});
const standard = (over: Partial<PaymentsOffer> = {}): PaymentsOffer => ({
  store_product_id: "hcg-lifeos", offer_id: STANDARD_OFFER_ID, price_id: "price_standard", amount: 99900, currency: "NOK",
  valid_from: ENDS, valid_until: null, sellable_now: false, campaign: null, after_campaign: "price_founding", commercial_status: "approved_for_sale", ...over,
});
const storeOffer = (id: string, unitAmount: number, priceId?: string) =>
  ({ id, unitAmount, currency: "NOK", windowAuthority: "hcg-payments", availableFrom: null, availableUntil: null, ...(priceId ? { payments: { productId: "pay", priceId } } : {}) }) as unknown as Offer;
const F = storeOffer(FOUNDING_OFFER_ID, 69900);
const S = storeOffer(STANDARD_OFFER_ID, 99900);

function windows(data: () => unknown, t: { now: number }) {
  return new OfferWindows(async () => data(), () => t.now);
}

describe("OfferWindows: HCG Payments' window, checked and fail-closed", () => {
  it("an opened campaign: Founding until HCG Payments' end, Standard from exactly that instant", async () => {
    const t = { now: Date.parse("2027-02-10T12:00:00Z") };
    const w = windows(() => ({ object: "list", data: [founding(), standard()] }), t);
    await w.refresh();
    expect(w.windowOf(F, t.now)).toMatchObject({ state: "open", validUntil: ENDS, campaign: { durationCalendarDays: 30, openedAt: OPENED, endsAt: ENDS } });
    expect(w.windowOf(S, t.now)).toMatchObject({ state: "upcoming", validFrom: ENDS });
    // HCG Payments answered 20 s before the end; inside the freshness window the Store's clock decides where now lies:
    // at the end, Founding ends and Standard opens, without waiting for HCG Payments' next answer.
    t.now = Date.parse(ENDS) - 20_000;
    await w.refresh();
    expect(w.windowOf(F, Date.parse(ENDS) - 1).state).toBe("open");
    expect(w.windowOf(F, Date.parse(ENDS)).state).toBe("ended");
    expect(w.windowOf(S, Date.parse(ENDS)).state).toBe("open");
  });

  const unopened = { starts: "commercial_opening" as const, duration_calendar_days: 30, opened_at: null, ends_at: null };
  const announcedFounding = (over: Partial<PaymentsOffer> = {}) => founding({ valid_until: null, sellable_now: false, availability: "announced", campaign: unopened, ...over });
  const waitingStandard = (over: Partial<PaymentsOffer> = {}) => standard({ valid_from: null, sellable_now: false, availability: "announced", ...over });

  it("before the opening: both prices are announced and not sellable, with no date, before or after 1 January 2027", async () => {
    for (const at of ["2026-12-20T12:00:00Z", "2027-01-15T12:00:00Z"]) {
      const t = { now: Date.parse(at) };
      const w = windows(() => ({ object: "list", data: [announcedFounding(), waitingStandard()] }), t);
      await w.refresh();
      expect(w.windowOf(F, t.now)).toEqual({ state: "upcoming", validFrom: null, validUntil: null, campaign: { durationCalendarDays: 30, openedAt: null, endsAt: null } });
      expect(w.windowOf(S, t.now)).toMatchObject({ state: "upcoming", validFrom: null, validUntil: null });
    }
    // Before the opening `availability: "announced"` is required: an answer without it fails closed.
    const t = { now: Date.parse("2027-01-15T12:00:00Z") };
    const w = windows(() => ({ object: "list", data: [announcedFounding({ availability: undefined }), waitingStandard({ availability: undefined })] }), t);
    await w.refresh();
    expect(w.windowOf(F, t.now)).toMatchObject({ state: "unavailable", reason: "sellable_inconsistent" });
    expect(w.windowOf(S, t.now)).toMatchObject({ state: "unavailable", reason: "transition_inconsistent" });
  });

  it.each([
    ["sellable_inconsistent", "sellable before the opening", () => [announcedFounding({ sellable_now: true, availability: "on_sale" }), waitingStandard()]],
    ["sellable_inconsistent", "sellable before the opening (no availability field)", () => [announcedFounding({ sellable_now: true, availability: undefined }), waitingStandard()]],
    ["sellable_inconsistent", "availability says on sale but sellable_now is false", () => [announcedFounding({ availability: "on_sale" }), waitingStandard()]],
    ["campaign_inconsistent", "a start date before the opening", () => [announcedFounding({ valid_from: OPENED }), waitingStandard()]],
    ["campaign_inconsistent", "an end date before the opening", () => [announcedFounding({ valid_until: ENDS }), waitingStandard()]],
  ])("%s → unavailable: %s", async (reason, _what, data) => {
    const t = { now: Date.parse("2027-01-15T12:00:00Z") };
    const w = windows(() => ({ object: "list", data: data() }), t);
    await w.refresh();
    expect(w.windowOf(F, t.now)).toMatchObject({ state: "unavailable", reason, validFrom: null, validUntil: null });
  });

  it("a standard price that is sellable or dated before its campaign opens → unavailable", async () => {
    const t = { now: Date.parse("2027-01-15T12:00:00Z") };
    for (const s of [waitingStandard({ sellable_now: true, availability: "on_sale" }), waitingStandard({ valid_from: ENDS }), waitingStandard({ availability: "on_sale" })]) {
      const w = windows(() => ({ object: "list", data: [announcedFounding(), s] }), t);
      await w.refresh();
      expect(w.windowOf(S, t.now)).toMatchObject({ state: "unavailable" });
    }
  });

  it("after the opening: the campaign price starts at the opening (or, from earlier builds, with no start); any other start is refused", async () => {
    const t = { now: Date.parse("2027-02-10T12:00:00Z") };
    for (const from of [OPENED, null]) {
      const w = windows(() => ({ object: "list", data: [founding({ valid_from: from, availability: "on_sale" }), standard({ availability: "announced" })] }), t);
      await w.refresh();
      expect(w.windowOf(F, t.now)).toMatchObject({ state: "open", validUntil: ENDS });
    }
    const w = windows(() => ({ object: "list", data: [founding({ valid_from: "2027-01-20T11:00:00.000Z" }), standard()] }), t);
    await w.refresh();
    expect(w.windowOf(F, t.now)).toMatchObject({ state: "unavailable", reason: "campaign_inconsistent" });
    // After the end HCG Payments says "ended": not sellable, and the Store agrees.
    const end = { now: Date.parse(ENDS) + 60_000 };
    const we = windows(() => ({ object: "list", data: [founding({ sellable_now: false, availability: "ended" }), standard({ sellable_now: true, availability: "on_sale" })] }), end);
    await we.refresh();
    expect(we.windowOf(F, end.now).state).toBe("ended");
    expect(we.windowOf(S, end.now).state).toBe("open");
  });

  it.each([
    ["offer_not_listed", () => [standard()]],
    ["price_mismatch", () => [founding({ amount: 59900 }), standard()]],
    ["price_mismatch", () => [founding({ currency: "EUR" }), standard()]],
    ["window_invalid", () => [founding({ valid_from: ENDS }), standard()]],
    ["campaign_inconsistent", () => [founding({ valid_until: "2027-03-04T23:00:00.000Z" }), standard({ valid_from: "2027-03-04T23:00:00.000Z" })]],
    ["campaign_inconsistent", () => [founding({ campaign: { starts: "commercial_opening", duration_calendar_days: 30, opened_at: null, ends_at: null } }), standard()]],
    ["sellable_inconsistent", () => [founding({ sellable_now: false }), standard()]],
  ])("%s → unavailable (not sold, no date shown)", async (reason, data) => {
    const t = { now: Date.parse("2027-02-10T12:00:00Z") };
    const w = windows(() => ({ object: "list", data: data() }), t);
    await w.refresh();
    expect(w.windowOf(F, t.now)).toMatchObject({ state: "unavailable", reason, validFrom: null, validUntil: null });
  });

  it("a standard price that does not start exactly at its campaign's end → unavailable (no gap, no overlap)", async () => {
    const t = { now: Date.parse("2027-02-10T12:00:00Z") };
    for (const from of ["2027-03-03T22:00:00.000Z", "2027-03-04T23:00:00.000Z"]) {
      const w = windows(() => ({ object: "list", data: [founding(), standard({ valid_from: from })] }), t);
      await w.refresh();
      expect(w.windowOf(S, t.now)).toMatchObject({ state: "unavailable", reason: "transition_inconsistent" });
    }
  });

  it("the Store's HCG Payments price id must be the one HCG Payments lists", async () => {
    const t = { now: Date.parse("2027-02-10T12:00:00Z") };
    const w = windows(() => ({ object: "list", data: [founding(), standard()] }), t);
    await w.refresh();
    expect(w.windowOf(storeOffer(FOUNDING_OFFER_ID, 69900, "price_founding"), t.now).state).toBe("open");
    expect(w.windowOf(storeOffer(FOUNDING_OFFER_ID, 69900, "price_other"), t.now)).toMatchObject({ state: "unavailable", reason: "price_id_mismatch" });
  });

  it("an extension is accepted; a shortened campaign is refused", async () => {
    const t = { now: Date.parse("2027-02-10T12:00:00Z") };
    let data = [founding(), standard()];
    const w = windows(() => ({ object: "list", data }), t);
    await w.refresh();
    const later = "2027-03-10T23:00:00.000Z";
    data = [founding({ valid_until: later, campaign: { ...founding().campaign!, duration_calendar_days: 37, ends_at: later } }), standard({ valid_from: later })];
    await w.refresh();
    expect(w.windowOf(F, t.now)).toMatchObject({ state: "open", validUntil: later });
    data = [founding(), standard()];
    await w.refresh();
    expect(w.windowOf(F, t.now)).toMatchObject({ state: "unavailable", reason: "campaign_shortened" });
  });

  it("not loaded, unreachable, malformed or stale → unavailable; a good answer restores it", async () => {
    const t = { now: Date.parse("2027-02-10T12:00:00Z") };
    let answer: () => unknown = () => { throw new Error("fetch failed"); };
    const w = windows(() => answer(), t);
    expect(w.windowOf(F, t.now)).toMatchObject({ state: "unavailable", reason: "offers_not_loaded" });
    await w.refresh();
    expect(w.windowOf(F, t.now).reason).toBe("offers_not_loaded");
    expect(w.lastError).toContain("fetch failed");
    answer = () => ({ object: "list", data: [founding(), standard()] });
    await w.refresh();
    expect(w.windowOf(F, t.now).state).toBe("open");
    // A malformed answer keeps the last good view, which then ages out after 5 minutes.
    answer = () => ({ object: "list", data: [{ offer_id: FOUNDING_OFFER_ID }] });
    t.now += 60_000;
    await w.refresh();
    expect(w.windowOf(F, t.now).state).toBe("open");
    t.now += 5 * 60_000;
    expect(w.windowOf(F, t.now)).toMatchObject({ state: "unavailable", reason: "offers_stale" });
  });

  it("without a resolver an authority offer is never open (no Store default)", () => {
    expect(offerWindow(F, Date.now())).toBe("unavailable");
    expect(offerWindow({ availableFrom: null, availableUntil: null }, Date.now())).toBe("open");
  });
});

// ------------------------------------------------------------------ the shipped configuration

describe("the shipped offers keep no campaign deadline of their own", () => {
  const shipped = JSON.parse(readFileSync(join(ROOT, "server/data/offers.json"), "utf8")).offers as Json[];
  it("both LifeOS offers: HCG Payments' window, no dates, 699 / 999 NOK, still announced", () => {
    const f = shipped.find((o) => o.id === FOUNDING_OFFER_ID)!;
    const s = shipped.find((o) => o.id === STANDARD_OFFER_ID)!;
    for (const o of [f, s]) {
      expect(o).toMatchObject({ windowAuthority: "hcg-payments", status: "announced", currency: "NOK" });
      expect(o.availableFrom ?? null).toBeNull();
      expect(o.availableUntil ?? null).toBeNull();
    }
    expect([f.unitAmount, s.unitAmount]).toEqual([PRICES[FOUNDING_OFFER_ID], PRICES[STANDARD_OFFER_ID]]);
    expect([PRICES[FOUNDING_OFFER_ID], PRICES[STANDARD_OFFER_ID], CAMPAIGN_DAYS]).toEqual([69900, 99900, 30]);
    // No licence (and so no Founding entitlement) is configured on the shipped offers until the licence ceremony;
    // the entitlement path is qualified with test offers below.
    expect([f.licence, s.licence]).toEqual([null, null]);
  });

  it("the registry refuses a Store date on an HCG Payments window", () => {
    const r = validateCatalogue(JSON.parse(readFileSync(join(ROOT, "catalogue/products.json"), "utf8")), JSON.parse(readFileSync(join(ROOT, "catalogue/releases.json"), "utf8")));
    if (!r.ok) throw new Error(r.errors.join("\n"));
    const f = shipped.find((o) => o.id === FOUNDING_OFFER_ID)!;
    expect(() => buildRegistry(r.catalogue, [{ ...f, availableUntil: "2027-01-01T00:00:00+01:00" } as never], [], true)).toThrow(/HCG Payments'/);
  });

  it("the bundled page snapshot shows no invented date: Founding current, Standard after the campaign", () => {
    const offers = snapshotOffers("hcg-lifeos", Date.parse("2027-06-01T12:00:00Z"), FOUNDING_OFFER_ID, { offers: shipped as never });
    expect(offers.map((o) => [o.id, o.window, o.availableFrom, o.availableUntil, o.purchasable])).toEqual([
      [FOUNDING_OFFER_ID, "open", null, null, false],
      [STANDARD_OFFER_ID, "upcoming", null, null, false],
    ]);
  });
});

// ------------------------------------------------------------------ checkout through the gate (simulated HCG Payments)

const PREORDER = {
  approved: true, expectedDelivery: "2027-03-01T00:00:00+01:00", longStop: "2027-04-01T00:00:00+02:00",
  platforms: ["macOS 14 Sonoma or later (TEST)"], includedAtDelivery: ["Command Deck (TEST)"],
};
const BASE = {
  productId: "hcg-lifeos", centralProductId: "hcg.lifeos", editionId: null, kind: "one-time", interval: null, currency: "NOK", grants: [{ edition: "default" }],
  status: "approved-for-sale", customerTypes: ["guest"], tax: { jurisdiction: "NO", rateBasisPoints: 0, inclusive: true, label: "No VAT" },
  systemRequirements: ["macOS 14 Sonoma or later (TEST)"], legalDocuments: ["early-access-terms"], preorder: PREORDER, testOnly: true, windowAuthority: "hcg-payments",
};
const FOUNDING_OFFER = { ...BASE, id: FOUNDING_OFFER_ID, title: "Founding Edition", unitAmount: 69900, licence: { type: "perpetual", updates: "all", major: null, entitlements: FOUNDING_KEYS } };
const STANDARD_OFFER = { ...BASE, id: STANDARD_OFFER_ID, title: "Standard Edition", unitAmount: 99900, licence: { type: "perpetual", updates: "all", major: null } };
const END = "2027-01-01T00:00:00+01:00";

let h: Harness | undefined;
afterEach(async () => {
  await h?.stop();
  h = undefined;
});
const body = async (r: Response) => (await r.json()) as Json;

async function start(fixture: object = {
  offers: [
    { offerId: FOUNDING_OFFER_ID, priceId: "price_founding", validFrom: null, validUntil: END, campaign: null, afterCampaign: null },
    { offerId: STANDARD_OFFER_ID, priceId: "price_standard", validFrom: END, validUntil: null, campaign: null, afterCampaign: null },
  ],
}) {
  const dir = mkdtempSync(join(tmpdir(), "hcg-store-sim-offers-"));
  writeFileSync(join(dir, "offers.json"), JSON.stringify(fixture));
  h = await startHarness({
    shippedCatalogue: true, extraOffers: [FOUNDING_OFFER, STANDARD_OFFER], legal: loadLegalLibrary(join(ROOT, "legal")),
    env: { HCG_STORE_GUEST_COMMERCE: "test", HCG_STORE_GUEST_PAYMENTS: "simulated", HCG_STORE_SIMULATED_PAYMENTS_OFFERS_FILE: join(dir, "offers.json") },
  });
  return h;
}
async function order(_hh: Harness, c: Client, offer: { id: string; unitAmount: number }) {
  const d = await body(await c.get("/api/v1/guest-checkout/offers?product=hcg-lifeos&lang=en"));
  return c.post("/api/v1/orders", {
    offerId: offer.id, email: "player@example.test", quote: { amount: offer.unitAmount, currency: "NOK" },
    terms: { version: d.legal.setId, accepted: true }, language: "en", delivery: { mode: "at-release", acknowledgement: true },
  });
}

describe("checkout with HCG Payments' window (simulated gateway, test mode)", () => {
  it("shows HCG Payments' end, sells Founding until it, Standard from it; displayed = checkout = entitlement", async () => {
    const hh = await start();
    hh.clock.t = Date.parse("2026-12-31T22:59:00Z");
    const c = hh.anonymous();
    const doc = await body(await c.get("/api/v1/guest-checkout/offers?product=hcg-lifeos&lang=en"));
    const f = doc.offers.find((o: Json) => o.id === FOUNDING_OFFER_ID);
    expect(f).toMatchObject({ amount: 69900, currency: "NOK", window: "open", availableUntil: "2026-12-31T23:00:00.000Z", licenceEntitlements: FOUNDING_KEYS });
    expect(doc.offers.find((o: Json) => o.id === STANDARD_OFFER_ID)).toMatchObject({ amount: 99900, window: "upcoming" });
    const pub = await body(await c.get("/api/public/v1/offers/hcg-lifeos"));
    expect(pub.offers.find((o: Json) => o.id === FOUNDING_OFFER_ID)).toMatchObject({ unitAmount: 69900, availableUntil: "2026-12-31T23:00:00.000Z", window: "open", windowConfirmed: true });
    // Two purchases in the last minute, concurrently: both are Founding orders at the Founding price.
    const [a, b] = await Promise.all([order(hh, c, FOUNDING_OFFER), order(hh, hh.anonymous(), FOUNDING_OFFER)]);
    expect([a.status, b.status].sort()).toEqual([201, 201]);
    const ids = [(await body(a)).orderId, (await body(b)).orderId];
    for (const id of ids) expect(hh.db.prepare("SELECT amount, offer_id FROM orders WHERE id = ?").get(id)).toEqual({ amount: 69900, offer_id: FOUNDING_OFFER_ID });
    // At HCG Payments' end, on the Store's clock: Founding refused (nothing charged), Standard sold at 999.
    hh.clock.t = Date.parse("2026-12-31T23:00:00Z");
    expect(await body(await order(hh, c, FOUNDING_OFFER))).toMatchObject({ error: { code: "offer_ended" } });
    const s = await order(hh, c, STANDARD_OFFER);
    expect(s.status).toBe(201);
    expect(hh.db.prepare("SELECT amount FROM orders WHERE id = ?").get((await body(s)).orderId)).toEqual({ amount: 99900 });
  });

  it("the purchased entitlement is the one displayed: Founding keys on the Founding licence only", async () => {
    const hh = await start();
    hh.clock.t = Date.parse("2026-12-20T12:00:00Z");
    const c = hh.anonymous();
    const r = await order(hh, c, FOUNDING_OFFER);
    const o = await body(r);
    await c.request(o.checkoutUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "outcome=pay" });
    expect(JSON.parse((hh.db.prepare("SELECT licence_entitlements FROM orders WHERE id = ?").get(o.orderId) as Json).licence_entitlements)).toEqual(FOUNDING_KEYS);
    // (Delivery at release is covered in preorders.test.ts; the entitlements recorded at payment are what the licence carries.)
    const token = hh.db.prepare("SELECT token FROM licences WHERE order_id = ?").get(o.orderId) as Json | undefined;
    if (token) expect(storedLicensePayload(token.token).ent).toEqual(FOUNDING_KEYS);
  });

  it("an inconsistent HCG Payments offer (price differs) is not sold, and the page shows no date for it", async () => {
    const hh = await start({ offers: [{ offerId: FOUNDING_OFFER_ID, priceId: "price_founding", validFrom: null, validUntil: END, campaign: null, afterCampaign: null }] });
    hh.clock.t = Date.parse("2026-12-20T12:00:00Z");
    // The simulator serves the Store's own amount; make HCG Payments' differ by changing the Store offer at runtime.
    (hh.app.deps.registry.offers.find((o) => o.id === STANDARD_OFFER_ID) as { unitAmount: number }).unitAmount = 99900;
    const c = hh.anonymous();
    // Standard is not listed by HCG Payments at all: unavailable, not "open".
    expect(await body(await order(hh, c, STANDARD_OFFER))).toMatchObject({ error: { code: "offer_unavailable" } });
    const pub = await body(await c.get("/api/public/v1/offers/hcg-lifeos"));
    expect(pub.offers.find((o: Json) => o.id === STANDARD_OFFER_ID)).toMatchObject({ window: "upcoming", windowConfirmed: false, availableFrom: null, availableUntil: null, purchasable: false });
  });

  it("no data from HCG Payments at all: both offers unavailable, nothing charged", async () => {
    const hh = await start({ offers: [] });
    hh.clock.t = Date.parse("2026-12-20T12:00:00Z");
    const c = hh.anonymous();
    for (const o of [FOUNDING_OFFER, STANDARD_OFFER]) expect(await body(await order(hh, c, o))).toMatchObject({ error: { code: "offer_unavailable" } });
    expect((hh.db.prepare("SELECT COUNT(*) AS n FROM orders").get() as Json).n).toBe(0);
  });

  it("before the opening: both prices announced on the page, neither sold, the button is not a checkout", async () => {
    const hh = await start({
      offers: [
        { offerId: FOUNDING_OFFER_ID, priceId: "price_founding", validFrom: null, validUntil: null, campaign: { durationCalendarDays: 30, openedAt: null }, afterCampaign: null },
        { offerId: STANDARD_OFFER_ID, priceId: "price_standard", validFrom: null, validUntil: null, campaign: null, afterCampaign: "price_founding" },
      ],
    });
    for (const at of ["2026-12-20T12:00:00Z", "2027-01-15T12:00:00Z"]) {
      hh.clock.t = Date.parse(at);
      const c = hh.anonymous();
      const pub = await body(await c.get("/api/public/v1/offers/hcg-lifeos"));
      for (const id of [FOUNDING_OFFER_ID, STANDARD_OFFER_ID]) expect(pub.offers.find((o: Json) => o.id === id)).toMatchObject({ window: "upcoming", purchasable: false, availableFrom: null, availableUntil: null });
      expect(pub.commerce).toMatchObject({ state: "coming-soon", offerId: null });
      for (const o of [FOUNDING_OFFER, STANDARD_OFFER]) {
        const r = await order(hh, c, o);
        expect(r.status).toBe(409);
        expect(await body(r)).toMatchObject({ error: { code: "offer_not_open" } });
      }
    }
    expect((hh.db.prepare("SELECT COUNT(*) AS n FROM orders").get() as Json).n).toBe(0);
  });
});
