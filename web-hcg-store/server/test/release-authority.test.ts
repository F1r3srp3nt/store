// @vitest-environment node
/**
 * Founder directive "Commercial Release Authority" (20 Dec 2026), Option A and §7 (docs/RELEASE-AUTHORITY.md), on
 * SIMULATED payments with a simulated HCG Payments offers feed the test rewrites:
 *   - artefact publication while pre-orders remain unreleased (never an ordinary sale);
 *   - direct purchase API requests during the verification window;
 *   - existing checkout sessions and concurrent purchase requests;
 *   - preservation of existing order deadlines, cancellation and refunds;
 *   - unauthorized commercial release attempts;
 *   - HCG Payments unavailable or contradictory;
 *   - authorized reopening after commercial release;
 *   - the Founding campaign's original rules;
 *   - HCG Payments' release hold as an independent layer (P-CR4-1, Store side; LC-F30 409 purchases_closed_for_release);
 *   - a withdrawn or moved release (409 release_withdrawn, PR-5; founder, 21 Dec 2026): kept apart from the hold, never
 *     reopened by time alone, reopened only on HCG Payments' affirmative, current answer.
 * The offers are TEST copies with an approved pre-order policy; the shipped offers stay announced.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadLegalLibrary } from "../src/legal";
import { OfferWindows, type PaymentsOffer, type PaymentsReleaseView } from "../src/offer-windows";
import { GatewayError, signServiceRequest, STORE_PAYMENTS_CONTRACT } from "../src/payments-contract";
import {
  closeReleaseWindow, listPaymentsRefusals, listReleaseWindows, openPaymentsRefusalOf, openReleaseWindow, PAYMENTS_RELEASE_EVIDENCE_MAX_AGE_MS, PAYMENTS_RELEASE_REEVALUATION_MS,
  paymentsRefusalEvidence, publicationGuard, ReleaseWindowError, releaseStages, salesPauseOf, type PaymentsRefusalRow,
} from "../src/release-authority";
import { ROOT, startHarness, type Client, type Harness } from "./harness";

type Json = Record<string, any>;
const FOUNDING_KEYS = ["lifeos.founding-player", "lifeos.founding-generation.2026", "pip.founding-player.2026"];
const PREORDER = {
  approved: true, expectedDelivery: "2027-03-01T00:00:00+01:00", longStop: "2027-04-01T00:00:00+02:00",
  platforms: ["macOS 14 Sonoma or later (TEST)"], includedAtDelivery: ["Command Deck (TEST)"],
};
const BASE = {
  productId: "hcg-lifeos", centralProductId: "hcg.lifeos", editionId: null, kind: "one-time", interval: null, currency: "NOK", grants: [{ edition: "default" }],
  status: "approved-for-sale", customerTypes: ["guest", "connected"], tax: { jurisdiction: "NO", rateBasisPoints: 0, inclusive: true, label: "No VAT" },
  systemRequirements: ["macOS 14 Sonoma or later (TEST)"], legalDocuments: ["early-access-terms"], preorder: PREORDER, testOnly: true, windowAuthority: "hcg-payments",
};
const FOUNDING = { ...BASE, id: "lifeos-founding-player", title: "Founding Edition", unitAmount: 69900, licence: { type: "perpetual", updates: "all", major: null, entitlements: FOUNDING_KEYS } };
const STANDARD = { ...BASE, id: "lifeos-standalone", title: "Standard Edition", unitAmount: 99900, licence: { type: "perpetual", updates: "all", major: null } };
const END = "2027-01-01T00:00:00+01:00";
const AT_RELEASE = { mode: "at-release", acknowledgement: true };
const OPERATOR = "Founder (TEST)";

type Release = { state: "not_released" | "released"; releasedAt: string | null } | undefined;
type Hold = { open: boolean; openedAt: string | null } | undefined;
const HOLD_CLOSED: Hold = { open: false, openedAt: null };
/** HCG Payments' release incident (Payments `f87bf4c`): undefined = not reported, null = none. */
type Incident = { state: string; reason: string | null; since: string | null } | null | undefined;
/**
 * The simulated HCG Payments offers feed (re-read on every refresh). `release` is what HCG Payments reports; `hold` its
 * LC-F30 release hold (absent: not reported, as before Payments `32e88b0`).
 */
function feed(release: Release | [Release, Release] = undefined, hold: Hold = undefined) {
  const dir = mkdtempSync(join(tmpdir(), "hcg-store-release-authority-"));
  const path = join(dir, "offers.json");
  const write = (r: Release | [Release, Release], founding: { validUntil: string } = { validUntil: END }, hl: Hold = hold, incident?: Incident) => {
    const [rf, rs] = Array.isArray(r) ? r : [r, r];
    const h = { ...(hl ? { releaseHold: hl } : {}), ...(incident !== undefined ? { releaseIncident: incident } : {}) };
    writeFileSync(path, JSON.stringify({ offers: [
      { offerId: FOUNDING.id, priceId: "price_founding", validFrom: null, validUntil: founding.validUntil, campaign: null, afterCampaign: null, ...(rf ? { release: rf } : {}), ...h },
      { offerId: STANDARD.id, priceId: "price_standard", validFrom: founding.validUntil, validUntil: null, campaign: null, afterCampaign: null, ...(rs ? { release: rs } : {}), ...h },
    ] }));
  };
  write(release);
  return { path, dir, write, broken: () => writeFileSync(path, "{ not json") };
}

let h: Harness | undefined;
let feedDir: string | undefined;
let feedFile: ReturnType<typeof feed> | undefined;
afterEach(async () => {
  await h?.stop();
  h = undefined;
  if (feedDir) rmSync(feedDir, { recursive: true, force: true });
  feedDir = undefined;
  feedFile = undefined;
});
const body = async (r: Response) => (await r.json()) as Json;
async function start(f: ReturnType<typeof feed>, extra: Parameters<typeof startHarness>[0] = {}) {
  feedDir = f.dir;
  h = await startHarness({
    shippedCatalogue: true, extraOffers: [FOUNDING, STANDARD], legal: loadLegalLibrary(join(ROOT, "legal")),
    ...extra,
    env: { HCG_STORE_GUEST_COMMERCE: "test", HCG_STORE_GUEST_PAYMENTS: "simulated", HCG_STORE_SIMULATED_PAYMENTS_OFFERS_FILE: f.path, ...(extra.env ?? {}) },
  });
  h.clock.t = Date.parse("2026-12-20T12:00:00Z");
  await refresh();
  return h;
}
const refresh = () => h!.app.guest.offerWindows!.refresh();
const reg = () => h!.app.deps.registry;
/** The Store's own release of LifeOS (TEST): an approved current release, as Ship to Store approval would provide. */
function storeRelease() {
  const p = reg().catalogue.products.find((x) => x.id === "hcg-lifeos")!;
  reg().catalogue.releases.push({ id: "hcg-lifeos-test-release", productId: "hcg-lifeos", status: "approved", artifacts: [] } as never);
  (p as { currentReleaseId: string | null }).currentReleaseId = "hcg-lifeos-test-release";
}
const openWindow = () => openReleaseWindow(h!.db, reg(), { productId: "hcg-lifeos", by: OPERATOR, reason: "LifeOS 1.0 release verification (TEST)", now: h!.clock.now() });
const paymentsRelease = () => reg().release!("hcg-lifeos", h!.clock.now());
async function order(c: Client, opts: { offer?: { id: string; unitAmount: number }; delivery?: Json; extra?: Json } = {}) {
  const d = await body(await c.get("/api/v1/guest-checkout/offers?product=hcg-lifeos&lang=en"));
  const offer = opts.offer ?? FOUNDING;
  return c.post("/api/v1/orders", {
    offerId: offer.id, email: "player@example.test", quote: { amount: offer.unitAmount, currency: "NOK" },
    terms: { version: d.legal.setId, accepted: true }, language: "en", delivery: opts.delivery ?? AT_RELEASE, ...opts.extra,
  });
}
async function pay(c: Client, checkoutUrl: string) {
  const r = await c.request(checkoutUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "outcome=pay" });
  expect(r.status).toBe(302);
}
const commerce = async (c: Client) => (await body(await c.get("/api/public/v1/offers/hcg-lifeos"))).commerce as Json;
const guestOffers = async (c: Client) => (await body(await c.get("/api/v1/guest-checkout/offers?product=hcg-lifeos&lang=en"))).offers as Json[];
const publicOffers = async (c: Client) => (await body(await c.get("/api/public/v1/offers/hcg-lifeos"))).offers as Json[];
const orderCount = () => (h!.db.prepare("SELECT COUNT(*) AS n FROM orders").get() as { n: number }).n;
const row = (id: string) => h!.db.prepare("SELECT * FROM orders WHERE id = ?").get(id) as Json;
const licences = () => (h!.db.prepare("SELECT COUNT(*) AS n FROM licences").get() as { n: number }).n;

// ------------------------------------------------------------------ HCG Payments' release (unit)

describe("HCG Payments' commercial release (offer-windows.ts releaseOf)", () => {
  const T = Date.parse("2026-12-20T12:00:00Z");
  const entry = (release: PaymentsOffer["release"], offer = "a"): PaymentsOffer => ({
    store_product_id: "hcg-lifeos", offer_id: offer, price_id: `price_${offer}`, amount: 1, currency: "NOK", valid_from: null, valid_until: null, sellable_now: true, campaign: null,
    ...(release ? { release } : {}),
  });
  const of = async (entries: PaymentsOffer[], at = T) => {
    const w = new OfferWindows(async () => ({ object: "list", data: entries }), () => T);
    await w.refresh();
    return w.releaseOf("hcg-lifeos", at);
  };
  it("is released only on a consistent, past release time; anything else is unknown, never released", async () => {
    expect(await of([entry({ state: "released", released_at: "2026-12-20T11:00:00Z" })])).toEqual({ state: "released", releasedAt: "2026-12-20T11:00:00.000Z" });
    expect(await of([entry({ state: "not_released", released_at: null })])).toEqual({ state: "not_released", releasedAt: null });
    // Today's HCG Payments does not report it: not released.
    expect(await of([entry(undefined)])).toMatchObject({ state: "unknown", reason: "release_not_reported" });
    expect(await of([entry({ state: "released", released_at: "2026-12-21T00:00:00Z" })])).toMatchObject({ state: "unknown", reason: "release_inconsistent" }); // future
    expect(await of([entry({ state: "released", released_at: null })])).toMatchObject({ state: "unknown", reason: "release_inconsistent" });
    expect(await of([entry({ state: "released", released_at: "yesterday" })])).toMatchObject({ state: "unknown", reason: "release_inconsistent" });
    expect(await of([entry({ state: "not_released", released_at: "2026-12-20T11:00:00Z" })])).toMatchObject({ state: "unknown", reason: "release_inconsistent" });
    // Two offers of the product that disagree: contradictory, so unknown.
    expect(await of([entry({ state: "released", released_at: "2026-12-20T11:00:00Z" }, "a"), entry({ state: "not_released", released_at: null }, "b")])).toMatchObject({ state: "unknown", reason: "release_inconsistent" });
    expect(await of([entry({ state: "released", released_at: "2026-12-20T11:00:00Z" }, "a"), entry(undefined, "b")])).toMatchObject({ state: "unknown", reason: "release_not_reported" });
    // Stale (older than 5 minutes) or never loaded: unknown.
    expect(await of([entry({ state: "released", released_at: "2026-12-20T11:00:00Z" })], T + 6 * 60_000)).toMatchObject({ state: "unknown", reason: "offers_stale" });
    expect(new OfferWindows(async () => { throw new Error("down"); }, () => T).releaseOf("hcg-lifeos", T)).toMatchObject({ state: "unknown", reason: "offers_not_loaded" });
    expect(await of([])).toMatchObject({ state: "unknown", reason: "product_not_listed" });
  });
});

// ------------------------------------------------------------------ artefact publication while unreleased

describe("artefact publication while pre-orders remain unreleased", () => {
  it("the Store's own release never makes a pre-order an ordinary sale: every purchase is paused, the listing stays", async () => {
    await start(feed());
    const c = h!.anonymous();
    expect((await commerce(c)).state).toBe("preorder-open");
    const before = await publicOffers(c);
    storeRelease();
    // Paused, not "available": the offer is still a pre-order (its terms are shown), and nothing can be bought.
    expect(await commerce(c)).toMatchObject({ state: "paused", reason: "release_verification", offerId: FOUNDING.id, preorder: { longStop: PREORDER.longStop } });
    const g = await guestOffers(c);
    expect(g.map((o) => [o.id, o.purchasable, o.salesPaused, !!o.preorder])).toEqual([[FOUNDING.id, false, "release_not_confirmed", true], [STANDARD.id, false, "release_not_confirmed", true]]);
    const pub = await publicOffers(c);
    expect(pub.every((o) => o.purchasable === false && o.salesPaused === "release_not_confirmed")).toBe(true);
    // The public listing is otherwise unchanged: the same offers, prices and HCG Payments' dates.
    const strip = (o: Json) => ({ id: o.id, unitAmount: o.unitAmount, availableFrom: o.availableFrom, availableUntil: o.availableUntil, window: o.window });
    expect(pub.map(strip)).toEqual(before.map(strip));
    // A direct request is refused before anything is created or charged.
    const r = await order(c);
    expect(r.status).toBe(409);
    expect(await body(r)).toMatchObject({ error: { code: "release_verification" } });
    expect(orderCount()).toBe(0);
    expect(salesPauseOf(h!.db, reg(), "hcg-lifeos", h!.clock.now())).toEqual({ reason: "release_not_confirmed" });
    expect(releaseStages(h!.db, reg(), "hcg-lifeos", h!.clock.now())).toMatchObject({
      listing: true, artefactPublished: true, internalVerification: false, commercialRelease: { state: "unknown", reason: "release_not_reported" }, salesPause: { reason: "release_not_confirmed" }, window: null,
    });
  });

  it("refuses, server-side, an order claiming a release or a different delivery: the client never decides", async () => {
    await start(feed());
    storeRelease();
    const c = h!.anonymous();
    for (const extra of [{ released: true }, { preorder: false }]) expect((await order(c, { extra })).status).not.toBe(201);
    expect((await order(c, { delivery: { mode: "immediate", consent: true, acknowledgement: true } })).status).toBe(409);
    expect((await order(c, { offer: STANDARD })).status).toBe(409);
    expect(orderCount()).toBe(0);
  });

  it("Ship to Store refuses to publish a pre-order product's artefact outside its window (guard)", async () => {
    await start(feed());
    expect(publicationGuard(h!.db, reg(), "hcg-lifeos")).toMatchObject({ code: "release_verification_window_required" });
    openWindow();
    expect(publicationGuard(h!.db, reg(), "hcg-lifeos")).toBeNull();
    // A product sold without a pre-order (HCG Mail: free) is not gated.
    expect(publicationGuard(h!.db, reg(), "hcg-mail")).toBeNull();
  });
});

// ------------------------------------------------------------------ the verification window

describe("release-verification window: direct requests, existing checkouts, concurrency", () => {
  it("closes every purchase path the moment it opens, before any artefact is published", async () => {
    await start(feed());
    const c = h!.anonymous();
    expect((await order(c)).status).toBe(201);
    openWindow();
    expect(await commerce(c)).toMatchObject({ state: "paused", reason: "release_verification" });
    expect((await guestOffers(c)).every((o) => o.purchasable === false && o.salesPaused === "release_verification")).toBe(true);
    // Guest checkout (also the reuse of this browser's unpaid checkout: no checkout link is handed out again).
    const again = await order(c);
    expect(again.status).toBe(409);
    expect(await body(again)).toMatchObject({ error: { code: "release_verification" } });
    expect((await order(h!.anonymous())).status).toBe(409);
    expect(orderCount()).toBe(1);
    // HCG Connect checkout and the public offer list.
    const signedIn = await h!.signIn({ sub: "user-buyer", email: "buyer@example.test", name: "Buyer" });
    const cx = await body(await signedIn.post("/api/v1/checkout", { offerId: FOUNDING.id }));
    expect(cx, JSON.stringify(cx)).toMatchObject({ error: { code: "release_verification" } });
    expect(((await body(await c.get("/api/v1/offers"))).offers as Json[]).filter((o) => o.productId === "hcg-lifeos")).toEqual([]);
    // Recorded: who opened it, when and why; only one open window per product.
    expect(listReleaseWindows(h!.db, "hcg-lifeos")).toMatchObject([{ opened_by: OPERATOR, closed_at: null }]);
    expect(() => openWindow()).toThrow(ReleaseWindowError);
  });

  it("an unpaid checkout opened before the window completes on its original pre-order terms; nothing is delivered", async () => {
    await start(feed());
    const c = h!.anonymous();
    const o = await body(await order(c));
    const before = row(o.orderId);
    openWindow();
    // Ship to Store refuses to publish while that payment could still complete.
    expect(publicationGuard(h!.db, reg(), "hcg-lifeos")).toMatchObject({ code: "payments_in_flight" });
    // The customer was already on the payment page: the payment completes on the terms accepted before the window.
    await pay(c, o.checkoutUrl);
    expect(publicationGuard(h!.db, reg(), "hcg-lifeos")).toBeNull();
    storeRelease();
    const after = row(o.orderId);
    expect(after).toMatchObject({ status: "payment_confirmed", delivery_mode: "at-release", preorder_long_stop: before.preorder_long_stop, preorder_expected_delivery: before.preorder_expected_delivery, terms_version: before.terms_version, amount: 69900 });
    expect(licences()).toBe(0);
  });

  it("an unpaid checkout opened before the window blocks publication until it has expired (30 minutes); nothing is charged", async () => {
    await start(feed());
    const o = await body(await order(h!.anonymous()));
    openWindow();
    expect(publicationGuard(h!.db, reg(), "hcg-lifeos")).toMatchObject({ code: "payments_in_flight" });
    expect(releaseStages(h!.db, reg(), "hcg-lifeos", h!.clock.now()).paymentsInFlight).toBe(1);
    h!.clock.advance(30 * 60 + 1);
    await h!.app.guest.expireStale();
    expect(row(o.orderId).status).toBe("expired");
    expect(publicationGuard(h!.db, reg(), "hcg-lifeos")).toBeNull();
  });

  it("a window opened while HCG Payments creates the request: no checkout link is handed out, the order is cancelled, nothing charged", async () => {
    let openOnce = true;
    await start(feed(), { guestHooks: { beforeGatewayCreate: () => { if (openOnce) { openOnce = false; openWindow(); } } } });
    const c = h!.anonymous();
    const r = await order(c);
    expect(r.status).toBe(409);
    const b = await body(r);
    expect(b).toMatchObject({ error: { code: "release_verification" } });
    expect(b.checkoutUrl).toBeUndefined();
    const rows = h!.db.prepare("SELECT id, status FROM orders").all() as Json[];
    expect(rows.map((x) => x.status)).toEqual(["cancelled"]);
    expect(h!.db.prepare("SELECT cause FROM order_events WHERE order_id = ? ORDER BY id DESC LIMIT 1").get(rows[0]!.id)).toEqual({ cause: "release_verification" });
  });

  it("concurrent purchase requests when the window opens: none gets a checkout link", async () => {
    let first = true;
    await start(feed(), { guestHooks: { beforeGatewayCreate: () => { if (first) { first = false; openWindow(); } } } });
    const rs = await Promise.all([0, 1, 2, 3].map(() => order(h!.anonymous())));
    expect(rs.map((r) => r.status).every((s) => s === 409)).toBe(true);
    expect((h!.db.prepare("SELECT COUNT(*) AS n FROM orders WHERE status IN ('awaiting_payment', 'payment_processing', 'payment_confirmed')").get() as { n: number }).n).toBe(0);
  });
});

// ------------------------------------------------------------------ existing orders

describe("existing orders during release verification", () => {
  it("keep their deadlines; cancellation and the refund work; the long-stop refund still runs; nothing is delivered early", async () => {
    await start(feed());
    const c = h!.anonymous();
    const o = await body(await order(c));
    await pay(c, o.checkoutUrl);
    const o2c = h!.anonymous();
    const o2 = await body(await order(o2c));
    await pay(o2c, o2.checkoutUrl);
    const deadlines = (id: string) => { const x = row(id); return [x.preorder_long_stop, x.preorder_expected_delivery, x.withdrawal_until ?? null]; };
    const kept = [deadlines(o.orderId), deadlines(o2.orderId)];
    openWindow();
    // Cancellation of a paid pre-order: refunded in full during the window.
    const cancel = await c.post(`/api/v1/orders/${o.orderId}/cancel-preorder`, { confirm: true });
    expect(cancel.status).toBe(202);
    expect(row(o.orderId)).toMatchObject({ preorder_cancel: "completed", status: "refunded" });
    // Deadlines are the ones locked at purchase.
    expect([deadlines(o.orderId), deadlines(o2.orderId)]).toEqual(kept);
    expect(licences()).toBe(0);
    // The automatic refund at the long-stop still happens while the window is open (nothing released in time).
    h!.clock.t = Date.parse(PREORDER.longStop) + 60_000;
    await refresh();
    expect(await h!.app.guest.preorderLongStop()).toBe(1);
    expect(row(o2.orderId)).toMatchObject({ status: "refunded" });
    expect(licences()).toBe(0);
  });
});

// ------------------------------------------------------------------ unauthorized release attempts, unavailability

describe("unauthorized commercial release attempts and HCG Payments unavailable or contradictory", () => {
  it("the window closes only on HCG Payments' confirmed release; nothing else reopens sales", async () => {
    const f = feed();
    await start(f);
    storeRelease();
    openWindow();
    const close = () => closeReleaseWindow(h!.db, { productId: "hcg-lifeos", by: OPERATOR, now: h!.clock.now(), release: paymentsRelease() });
    // Not reported (today's HCG Payments), not released, a future time, contradictory offers.
    const cases: [Release | [Release, Release] | "broken", string][] = [
      [undefined, "release_not_reported"],
      [{ state: "not_released", releasedAt: null }, "not_released"],
      [{ state: "released", releasedAt: "2026-12-21T12:00:00Z" }, "release_inconsistent"],
      [[{ state: "released", releasedAt: "2026-12-20T11:00:00Z" }, { state: "not_released", releasedAt: null }], "release_inconsistent"],
    ];
    for (const [r, why] of cases) {
      if (r === "broken") f.broken(); else f.write(r);
      await refresh();
      expect(() => close(), why).toThrow(/has not confirmed the commercial release/);
      const res = await order(h!.anonymous());
      expect(res.status, `${why}: ${JSON.stringify(await res.clone().json())}`).toBe(409);
    }
    // HCG Payments unreachable: the last answer ages out (5 minutes) and nothing reopens, even after a release answer.
    f.write({ state: "released", releasedAt: "2026-12-20T11:00:00Z" });
    await refresh();
    f.broken();
    h!.clock.advance(6 * 60);
    await refresh();
    expect(paymentsRelease()).toMatchObject({ state: "unknown", reason: "offers_stale" });
    expect(() => close()).toThrow(ReleaseWindowError);
    expect(listReleaseWindows(h!.db, "hcg-lifeos")).toMatchObject([{ closed_at: null }]);
    // A forged (unsigned) HCG Payments event claiming a release is refused and changes nothing.
    const forged = await fetch(h!.origin + "/api/s2s/v1/payments/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ contract: STORE_PAYMENTS_CONTRACT, type: "fulfilment.released", event_id: "evt_forged", store_order_id: "ord_x" }) });
    expect(forged.status).toBe(401);
    // HCG Payments is still unreachable, so its offer windows are unknown too: refused (503) before the pause is reached.
    const n = orderCount();
    expect(await body(await order(h!.anonymous()))).toMatchObject({ error: { code: "offer_unavailable" } });
    expect(orderCount()).toBe(n);
    expect(salesPauseOf(h!.db, reg(), "hcg-lifeos", h!.clock.now())).toMatchObject({ reason: "release_verification" });
  });

  it("closing the window is not enough while HCG Payments has not released; a release reported but then contradicted pauses again", async () => {
    const f = feed({ state: "released", releasedAt: "2026-12-20T11:00:00Z" });
    await start(f);
    storeRelease();
    openWindow();
    closeReleaseWindow(h!.db, { productId: "hcg-lifeos", by: OPERATOR, now: h!.clock.now(), release: paymentsRelease() });
    expect(salesPauseOf(h!.db, reg(), "hcg-lifeos", h!.clock.now())).toBeNull();
    // HCG Payments then contradicts itself: the Store's release is no longer confirmed, so every purchase pauses again.
    f.write([{ state: "released", releasedAt: "2026-12-20T11:00:00Z" }, { state: "not_released", releasedAt: null }]);
    await refresh();
    expect(salesPauseOf(h!.db, reg(), "hcg-lifeos", h!.clock.now())).toEqual({ reason: "release_not_confirmed" });
    expect((await order(h!.anonymous(), { delivery: { mode: "immediate", consent: true, acknowledgement: true } })).status).toBe(409);
  });

  it("a closed window keeps HCG Payments' answer as evidence and can never be reopened, edited or deleted", async () => {
    await start(feed({ state: "released", releasedAt: "2026-12-20T11:00:00Z" }));
    const w = openWindow();
    closeReleaseWindow(h!.db, { productId: "hcg-lifeos", by: OPERATOR, now: h!.clock.now(), release: paymentsRelease() });
    const closed = listReleaseWindows(h!.db, "hcg-lifeos")[0]!;
    expect(JSON.parse(closed.release_evidence!)).toEqual({ source: "hcg-payments", state: "released", releasedAt: "2026-12-20T11:00:00.000Z", observedAt: "2026-12-20T12:00:00.000Z" });
    expect(() => h!.db.prepare("UPDATE release_verification_windows SET closed_at = NULL, closed_by = NULL, release_evidence = NULL WHERE id = ?").run(w.id)).toThrow(/only be closed, once/);
    expect(() => h!.db.prepare("UPDATE release_verification_windows SET reason = 'x' WHERE id = ?").run(w.id)).toThrow(/only be closed, once/);
    expect(() => h!.db.prepare("DELETE FROM release_verification_windows WHERE id = ?").run(w.id)).toThrow(/kept/);
    expect(() => h!.db.prepare("INSERT INTO release_verification_windows (id, product_id, opened_at, opened_by, reason, closed_at) VALUES ('rvw_x', 'hcg-lifeos', 1, 'x', 'xxxx', 2)").run()).toThrow();
  });
});

// ------------------------------------------------------------------ authorized reopening, Founding campaign

describe("authorized reopening after commercial release, and the Founding campaign's original rules", () => {
  it("after HCG Payments' release and the window's close, the product is sold as an ordinary purchase (not a pre-order)", async () => {
    const f = feed();
    await start(f);
    openWindow();
    storeRelease();
    f.write({ state: "released", releasedAt: "2026-12-20T11:59:00Z" });
    await refresh();
    // Released by HCG Payments, but the window is still open: still paused until the operator closes it.
    expect((await commerce(h!.anonymous())).state).toBe("paused");
    closeReleaseWindow(h!.db, { productId: "hcg-lifeos", by: OPERATOR, now: h!.clock.now(), release: paymentsRelease() });
    const c = h!.anonymous();
    expect(await commerce(c)).toMatchObject({ state: "available", offerId: FOUNDING.id, preorder: null });
    expect((await order(c)).status).toBe(409); // "at-release" is refused: it is no longer a pre-order
    const r = await order(c, { delivery: { mode: "immediate", consent: true, acknowledgement: true } });
    expect(r.status, JSON.stringify(await r.clone().json())).toBe(201);
    expect(row((await body(r)).orderId)).toMatchObject({ delivery_mode: "immediate", preorder_long_stop: null, amount: 69900 });
  });

  it("a window opened and closed inside the campaign shortens nothing: Founding keeps HCG Payments' end and is sold until then", async () => {
    const f = feed();
    await start(f);
    const c = h!.anonymous();
    const endOf = async () => (await publicOffers(c)).find((o) => o.id === FOUNDING.id)?.availableUntil ?? null;
    const end = await endOf();
    openWindow();
    storeRelease();
    f.write({ state: "released", releasedAt: "2026-12-20T11:59:00Z" });
    await refresh();
    h!.clock.advance(3 * 86_400);
    await refresh();
    closeReleaseWindow(h!.db, { productId: "hcg-lifeos", by: OPERATOR, now: h!.clock.now(), release: paymentsRelease() });
    expect(await endOf()).toBe(end);
    const immediate = { delivery: { mode: "immediate", consent: true, acknowledgement: true } };
    // Still sold at the Founding price until HCG Payments' end, one hour before it.
    h!.clock.t = Date.parse(end!) - 3_600_000;
    await refresh();
    const r = await order(c, immediate);
    expect(r.status, JSON.stringify(await r.clone().json())).toBe(201);
    expect(row((await body(r)).orderId)).toMatchObject({ amount: 69900, offer_id: FOUNDING.id });
    // At the end it ends, as it would have without the window.
    h!.clock.t = Date.parse(end!) + 1000;
    await refresh();
    expect(await body(await order(h!.anonymous(), immediate))).toMatchObject({ error: { code: "offer_ended" } });
  });

  it("the window never restarts or extends the Founding campaign: its end is HCG Payments' own, before and after", async () => {
    const f = feed();
    await start(f);
    const c = h!.anonymous();
    const endOf = async () => (await publicOffers(c)).find((o) => o.id === FOUNDING.id)?.availableUntil ?? null;
    const end = await endOf();
    expect(end).toBe("2026-12-31T23:00:00.000Z");
    openWindow();
    storeRelease();
    expect(await endOf()).toBe(end);
    // The window lasts past the campaign's end; HCG Payments then releases.
    h!.clock.t = Date.parse("2027-01-02T10:00:00Z");
    f.write({ state: "released", releasedAt: "2027-01-02T09:00:00Z" });
    await refresh();
    closeReleaseWindow(h!.db, { productId: "hcg-lifeos", by: OPERATOR, now: h!.clock.now(), release: paymentsRelease() });
    // Founding stays ended (no restart, no extension for the time sales were paused); Standard is sold at 999.
    const immediate = { delivery: { mode: "immediate", consent: true, acknowledgement: true } };
    const fe = await body(await order(c, { ...immediate }));
    expect(fe, JSON.stringify(fe)).toMatchObject({ error: { code: "offer_ended" } });
    const s = await order(c, { offer: STANDARD, ...immediate });
    expect(s.status).toBe(201);
    expect(row((await body(s)).orderId)).toMatchObject({ amount: 99900, offer_id: STANDARD.id });
  });
});

// ------------------------------------------------------------------ HCG Payments' release hold (independent layer)

describe("HCG Payments' release hold: an independent layer (P-CR4-1, Store side)", () => {
  const hold = () => new GatewayError(409, "purchases_closed_for_release", "New purchases of this product are closed until HCG Payments confirms its release.");

  it("refuses a checkout the Store itself would allow: no link, order cancelled, product paused, never retried", async () => {
    let refuse = false;
    let asked = 0;
    feedFile = feed();
    await start(feedFile, { guestHooks: { beforeGatewayCreate: () => { if (refuse) { asked++; throw hold(); } } } });
    const c = h!.anonymous();
    // An order started before HCG Payments' hold: unaffected by it.
    const before = await body(await order(c));
    expect(before.checkoutUrl).toBeTruthy();
    // No Store window is open and the Store has published nothing: the Store alone would sell. HCG Payments refuses.
    expect(salesPauseOf(h!.db, reg(), "hcg-lifeos", h!.clock.now())).toBeNull();
    refuse = true;
    const other = h!.anonymous();
    const r = await order(other);
    expect(r.status).toBe(409);
    const b = await body(r);
    expect(b).toMatchObject({ error: { code: "release_verification" } });
    expect(b.checkoutUrl).toBeUndefined();
    expect(asked).toBe(1);
    const refused = h!.db.prepare("SELECT id, status FROM orders WHERE id != ?").all(before.orderId) as Json[];
    expect(refused.map((x) => x.status)).toEqual(["cancelled"]);
    const ev = h!.db.prepare("SELECT cause, detail FROM order_events WHERE order_id = ? ORDER BY id DESC LIMIT 1").get(refused[0]!.id) as Json;
    expect(ev.cause).toBe("payment_request_failed");
    expect(JSON.parse(ev.detail)).toMatchObject({ code: "purchases_closed_for_release" });
    // The Store now pauses the product on every path, without asking HCG Payments again (no retry, no fallback).
    expect(await commerce(other)).toMatchObject({ state: "paused" });
    expect((await guestOffers(other)).every((o) => o.purchasable === false && o.salesPaused === "payments_release_hold")).toBe(true);
    expect((await order(h!.anonymous())).status).toBe(409);
    const signedIn = await h!.signIn({ sub: "user-hold", email: "hold@example.test", name: "Hold" });
    expect(await body(await signedIn.post("/api/v1/checkout", { offerId: FOUNDING.id }))).toMatchObject({ error: { code: "release_verification" } });
    expect(asked).toBe(1);
    // The order begun before the hold keeps its terms and can still be paid (HCG Payments decides that payment).
    expect(row(before.orderId)).toMatchObject({ status: "awaiting_payment", amount: 69900, delivery_mode: "at-release" });
    // Time alone never reopens (founder, 21 Dec 2026): long after the refusal the product is still paused and HCG
    // Payments is not asked again, because its feed does not report the hold (not reported is not closed).
    h!.clock.advance((2 * PAYMENTS_RELEASE_REEVALUATION_MS) / 1000 + 1);
    expect((await order(h!.anonymous())).status).toBe(409);
    expect(asked).toBe(1);
    // HCG Payments' affirmative, current answer: its feed now reports the hold closed. Sold again.
    feedFile!.write(undefined, undefined, HOLD_CLOSED);
    h!.clock.advance(2);
    refuse = false;
    expect((await order(h!.anonymous())).status).toBe(201);
    expect(listPaymentsRefusals(h!.db, "hcg-lifeos").map((r) => [r.kind, r.refusals, !!r.cleared_at])).toEqual([["release_hold", 1, true]]);
  });

  it("HCG Payments' confirmed release ends the Store's hold pause at once (its hold ends by itself at that release)", async () => {
    let refuse = true;
    const f = feed();
    await start(f, { guestHooks: { beforeGatewayCreate: () => { if (refuse) { refuse = false; throw hold(); } } } });
    expect((await order(h!.anonymous())).status).toBe(409);
    expect(salesPauseOf(h!.db, reg(), "hcg-lifeos", h!.clock.now())).toMatchObject({ reason: "payments_release_hold" });
    storeRelease();
    f.write({ state: "released", releasedAt: "2026-12-20T11:59:00Z" }, undefined, HOLD_CLOSED);
    // The checkout re-reads HCG Payments itself (its snapshot is older than a second): no wait for the page refresh.
    // A first hold, ended by HCG Payments' current answer (released, hold closed), needs no re-evaluation interval.
    h!.clock.advance(2);
    const r = await order(h!.anonymous(), { delivery: { mode: "immediate", consent: true, acknowledgement: true } });
    expect(r.status, JSON.stringify(await r.clone().json())).toBe(201);
    expect(salesPauseOf(h!.db, reg(), "hcg-lifeos", h!.clock.now())).toBeNull();
  });

  it("another refusal from HCG Payments does not pause the product, and nothing the client sends opens a hold", async () => {
    let once = true;
    await start(feed(), { guestHooks: { beforeGatewayCreate: () => { if (once) { once = false; throw new GatewayError(409, "offer_not_open", "TEST"); } } } });
    const r = await order(h!.anonymous());
    expect(r.status).toBe(409);
    expect(await body(r)).toMatchObject({ error: { code: "offer_not_open" } });
    expect(salesPauseOf(h!.db, reg(), "hcg-lifeos", h!.clock.now())).toBeNull();
    // A client claiming a release or "not paused" is refused outright (strict body); a plain order is sold.
    expect((await order(h!.anonymous(), { extra: { salesPaused: null, release: { state: "released" } } })).status).toBe(400);
    expect((await order(h!.anonymous())).status).toBe(201);
  });
});

// ------------------------------------------------------------------ withdrawn or moved release (PR-5)

describe("HCG Payments' withdrawn or moved release (409 release_withdrawn; founder, 21 Dec 2026)", () => {
  const R1 = "2026-12-20T11:00:00.000Z";
  const R2 = "2026-12-20T11:30:00.000Z";
  const I = PAYMENTS_RELEASE_REEVALUATION_MS / 1000;
  const IMMEDIATE = { delivery: { mode: "immediate", consent: true, acknowledgement: true } };
  const withdrawn = () => new GatewayError(409, "release_withdrawn", "New purchases of this product are closed: its reported release is under review.");
  const holdErr = () => new GatewayError(409, "purchases_closed_for_release", "New purchases of this product are closed until HCG Payments confirms its release.");
  const pause = () => salesPauseOf(h!.db, reg(), "hcg-lifeos", h!.clock.now());
  const refusals = () => listPaymentsRefusals(h!.db, "hcg-lifeos");

  it("withdrawn: its own reason on every path; existing orders, refunds and the campaign kept; never reopened by time; reopened only on HCG Payments' current answer", async () => {
    let refuse = false;
    let asked = 0;
    const f = feed(undefined, HOLD_CLOSED);
    await start(f, { guestHooks: { beforeGatewayCreate: () => { if (refuse) { asked++; throw withdrawn(); } } } });
    const c = h!.anonymous();
    // A paid pre-order from before the release: its terms and deadlines are locked and must survive everything below.
    const pre = await body(await order(c));
    await pay(c, pre.checkoutUrl);
    const terms = (id: string) => { const x = row(id); return [x.status, x.amount, x.delivery_mode, x.preorder_long_stop, x.preorder_expected_delivery, x.terms_version]; };
    const kept = terms(pre.orderId);
    const endOf = async () => (await publicOffers(h!.anonymous())).find((o) => o.id === FOUNDING.id)?.availableUntil ?? null;
    const end = await endOf();
    // HCG Payments confirms its commercial release (R1): the Store records it as the first release it was told of.
    f.write({ state: "released", releasedAt: R1 });
    h!.clock.advance(2);
    await refresh();
    expect(releaseStages(h!.db, reg(), "hcg-lifeos", h!.clock.now()).firstReportedRelease).toBe(R1);
    // HCG Payments withdraws it. The Store's view is still the earlier (stale) one, so the Store would sell; HCG Payments
    // refuses on its own authority.
    f.write({ state: "not_released", releasedAt: null });
    refuse = true;
    const r = await order(h!.anonymous(), IMMEDIATE);
    expect(r.status).toBe(409);
    const b = await body(r);
    expect(b).toMatchObject({ error: { code: "release_verification" } });
    expect(b.checkoutUrl).toBeUndefined();
    expect(asked).toBe(1);
    const refused = h!.db.prepare("SELECT id, status FROM orders WHERE id != ? ORDER BY created_at DESC LIMIT 1").get(pre.orderId) as Json;
    expect(refused.status).toBe("cancelled");
    expect(JSON.parse((h!.db.prepare("SELECT detail FROM order_events WHERE order_id = ? ORDER BY id DESC LIMIT 1").get(refused.id) as Json).detail)).toMatchObject({ code: "release_withdrawn" });
    // Kept apart from a hold and from a moved date, internally and for customers. No date is given.
    expect(pause()).toMatchObject({ reason: "release_authorization_withdrawn" });
    expect(refusals().map((x) => [x.kind, x.refusals, x.cleared_at])).toEqual([["release_withdrawn", 1, null]]);
    expect(await commerce(h!.anonymous())).toMatchObject({ state: "paused", reason: "release_withdrawn" });
    expect((await guestOffers(h!.anonymous())).every((o) => o.purchasable === false && o.salesPaused === "release_authorization_withdrawn")).toBe(true);
    expect((await publicOffers(h!.anonymous())).every((o) => o.purchasable === false && o.salesPaused === "release_authorization_withdrawn")).toBe(true);
    const signedIn = await h!.signIn({ sub: "user-withdrawn", email: "withdrawn@example.test", name: "Withdrawn" });
    expect(await body(await signedIn.post("/api/v1/checkout", { offerId: FOUNDING.id }))).toMatchObject({ error: { code: "release_verification" } });
    expect((await order(h!.anonymous(), IMMEDIATE)).status).toBe(409);
    expect(asked).toBe(1); // never retried: no request reaches HCG Payments while paused
    // A restart keeps it: the record is in the database, and without a current HCG Payments answer nothing authorises.
    expect(salesPauseOf(h!.db, { ...reg(), release: undefined, releaseView: undefined }, "hcg-lifeos", h!.clock.now())).toMatchObject({ reason: "release_authorization_withdrawn" });
    // Existing orders, their terms, the refund right and the campaign are untouched.
    expect(terms(pre.orderId)).toEqual(kept);
    expect(await endOf()).toBe(end);
    const cancel = await c.post(`/api/v1/orders/${pre.orderId}/cancel-preorder`, { confirm: true });
    expect(cancel.status, JSON.stringify(await cancel.clone().json())).toBe(202);
    expect(row(pre.orderId)).toMatchObject({ status: "refunded" });
    // Time alone never reopens: two intervals later HCG Payments still reports it withdrawn, so it stays paused.
    h!.clock.advance(2 * I + 1);
    await refresh();
    expect(pause()).toMatchObject({ reason: "release_authorization_withdrawn" });
    // HCG Payments unavailable: nothing it said earlier authorises anything.
    f.broken();
    h!.clock.advance(60);
    await refresh();
    expect(pause()).toMatchObject({ reason: "release_authorization_withdrawn" });
    // HCG Payments reports R1 again: a current answer, but inside the re-evaluation interval after the last observed
    // withdrawal. Still paused.
    f.write({ state: "released", releasedAt: R1 });
    h!.clock.advance(60);
    await refresh();
    expect(pause()).toMatchObject({ reason: "release_authorization_withdrawn" });
    // After the interval, on a fresh answer (the checkout reads HCG Payments itself): authorised, sold again.
    h!.clock.advance(I);
    refuse = false;
    const sold = await order(h!.anonymous(), IMMEDIATE);
    expect(sold.status, JSON.stringify(await sold.clone().json())).toBe(201);
    const [rec] = refusals();
    expect(rec!.cleared_at).not.toBeNull();
    expect(JSON.parse(rec!.clearing_evidence!)).toMatchObject({ source: "hcg-payments", hold: "closed", release: { state: "released", releasedAt: R1 } });
    expect(await endOf()).toBe(end);
  });

  it("moved release date: seen in HCG Payments' feed before any customer reaches it, kept apart, never reopened by time, reopened at the reported release", async () => {
    let asked = 0;
    const f = feed({ state: "released", releasedAt: R1 }, HOLD_CLOSED);
    await start(f, { guestHooks: { beforeGatewayCreate: () => { asked++; } } });
    expect((await order(h!.anonymous(), IMMEDIATE)).status).toBe(201);
    expect(asked).toBe(1);
    f.write({ state: "released", releasedAt: R2 });
    h!.clock.advance(2);
    await refresh();
    expect(pause()).toMatchObject({ reason: "release_timestamp_changed" });
    expect(refusals().map((x) => [x.kind, x.source, x.refusals])).toEqual([["release_timestamp_changed", "offers_feed", 0]]);
    expect(await commerce(h!.anonymous())).toMatchObject({ state: "paused", reason: "release_date_changed" });
    expect((await order(h!.anonymous(), IMMEDIATE)).status).toBe(409);
    expect(asked).toBe(1);
    // Time alone: still the moved date, still paused.
    h!.clock.advance(2 * I);
    await refresh();
    expect(pause()).toMatchObject({ reason: "release_timestamp_changed" });
    // Withdrawn after being moved: the record follows HCG Payments' latest answer.
    f.write({ state: "not_released", releasedAt: null });
    h!.clock.advance(2);
    await refresh();
    expect(pause()).toMatchObject({ reason: "release_authorization_withdrawn" });
    // The reported release again, observed after the interval: sold.
    f.write({ state: "released", releasedAt: R1 });
    h!.clock.advance(I + 1);
    expect((await order(h!.anonymous(), IMMEDIATE)).status).toBe(201);
    expect(refusals().map((x) => [x.kind, !!x.cleared_at])).toEqual([["release_withdrawn", true]]);
  });

  it("a release HCG Payments refuses while still reporting it is never taken as its authorisation", async () => {
    let asked = 0;
    const f = feed({ state: "released", releasedAt: R1 }, HOLD_CLOSED);
    await start(f, { guestHooks: { beforeGatewayCreate: () => { asked++; throw withdrawn(); } } });
    // HCG Payments first reported another time than the one this Store saw; it refuses while its feed says R1.
    expect((await order(h!.anonymous(), IMMEDIATE)).status).toBe(409);
    expect(refusals().map((x) => [x.kind, x.released_at_seen])).toEqual([["release_timestamp_changed", R1]]);
    h!.clock.advance(3 * I);
    await refresh();
    expect(pause()).toMatchObject({ reason: "release_timestamp_changed" });
    expect((await order(h!.anonymous(), IMMEDIATE)).status).toBe(409);
    expect(asked).toBe(1);
  });

  it("repeated refusals: after a quick reopen on HCG Payments' answer, the next refusal waits the re-evaluation interval", async () => {
    let refuse = true;
    let asked = 0;
    await start(feed(undefined, HOLD_CLOSED), { guestHooks: { beforeGatewayCreate: () => { asked++; if (refuse) throw holdErr(); } } });
    expect((await order(h!.anonymous())).status).toBe(409);
    expect(pause()).toMatchObject({ reason: "payments_release_hold" });
    // HCG Payments' feed (read after the refusal) says its hold is closed: a first hold reopens on that answer at once,
    h!.clock.advance(2);
    expect((await order(h!.anonymous())).status).toBe(409);
    expect(asked).toBe(2);
    // but HCG Payments refused again. From now on its answer counts only after the interval.
    h!.clock.advance(2);
    expect((await order(h!.anonymous())).status).toBe(409);
    expect(asked).toBe(2);
    h!.clock.advance(I - 10);
    expect((await order(h!.anonymous())).status).toBe(409);
    expect(asked).toBe(2);
    refuse = false;
    h!.clock.advance(20);
    expect((await order(h!.anonymous())).status).toBe(201);
    expect(refusals().map((x) => [x.kind, x.repeated, !!x.cleared_at])).toEqual([["release_hold", 0, true], ["release_hold", 1, true]]);
  });

  it("concurrent checkouts refused by HCG Payments: no link, every order cancelled, one record", async () => {
    let asked = 0;
    await start(feed({ state: "released", releasedAt: R1 }, HOLD_CLOSED), { guestHooks: { beforeGatewayCreate: () => { asked++; throw withdrawn(); } } });
    const rs = await Promise.all([0, 1, 2, 3].map(() => order(h!.anonymous(), IMMEDIATE)));
    expect(rs.map((r) => r.status)).toEqual([409, 409, 409, 409]);
    expect((h!.db.prepare("SELECT COUNT(*) AS n FROM orders WHERE status IN ('awaiting_payment', 'payment_processing', 'payment_confirmed')").get() as { n: number }).n).toBe(0);
    const open = refusals().filter((x) => x.cleared_at === null);
    expect(open).toHaveLength(1);
    expect(open[0]!.refusals).toBe(asked);
  });

  it("HCG Payments' feed reporting its hold open pauses the product as a hold, with no checkout attempt", async () => {
    let asked = 0;
    const f = feed(undefined, { open: true, openedAt: "2026-12-20T11:55:00Z" });
    await start(f, { guestHooks: { beforeGatewayCreate: () => { asked++; } } });
    expect(pause()).toMatchObject({ reason: "payments_release_hold" });
    expect(await commerce(h!.anonymous())).toMatchObject({ state: "paused", reason: "release_hold" });
    expect((await order(h!.anonymous())).status).toBe(409);
    expect(asked).toBe(0);
    f.write(undefined, undefined, HOLD_CLOSED);
    h!.clock.advance(2);
    expect((await order(h!.anonymous())).status).toBe(201);
  });
});

describe("HCG Payments' release incident reported in its feed (Payments f87bf4c, RELEASE-AUTHORITY-1 §5)", () => {
  const R1 = "2026-12-20T11:00:00.000Z";
  const R2 = "2026-12-20T11:40:00.000Z";
  const I = PAYMENTS_RELEASE_REEVALUATION_MS / 1000;
  const IMMEDIATE = { delivery: { mode: "immediate", consent: true, acknowledgement: true } };
  const NOT: Release = { state: "not_released", releasedAt: null };
  const pause = () => salesPauseOf(h!.db, reg(), "hcg-lifeos", h!.clock.now());
  const incident = (reason: string, state = "open") => ({ state, reason, since: "2026-12-20T12:00:00Z" });

  it("an open incident pauses with its own kind; a gate that agrees again and time reopen nothing; the settlement reopens at once, at the accepted time", async () => {
    let refuse = false;
    let asked = 0;
    const f = feed({ state: "released", releasedAt: R1 }, HOLD_CLOSED);
    f.write({ state: "released", releasedAt: R1 }, undefined, HOLD_CLOSED, null);
    await start(f, { guestHooks: { beforeGatewayCreate: () => { asked++; if (refuse) throw new GatewayError(409, "release_withdrawn", "TEST"); } } });
    expect((await order(h!.anonymous(), IMMEDIATE)).status).toBe(201);
    // A changed release time: HCG Payments' feed says not_released with its incident. Paused before any checkout.
    f.write(NOT, undefined, HOLD_CLOSED, incident("time_changed"));
    h!.clock.advance(2);
    await refresh();
    expect(pause()).toMatchObject({ reason: "release_timestamp_changed" });
    expect(await commerce(h!.anonymous())).toMatchObject({ state: "paused", reason: "release_date_changed" });
    expect((await order(h!.anonymous(), IMMEDIATE)).status).toBe(409);
    expect(asked).toBe(1);
    // "released" with an incident is disagreement: still paused, now as HCG Payments' reason says.
    f.write({ state: "released", releasedAt: R1 }, undefined, HOLD_CLOSED, incident("authorization_changed"));
    h!.clock.advance(2);
    await refresh();
    expect(pause()).toMatchObject({ reason: "release_authorization_withdrawn" });
    // Long after, the gate agrees again but the incident is still open: nothing reopens.
    h!.clock.advance(3 * I);
    await refresh();
    expect(pause()).toMatchObject({ reason: "release_authorization_withdrawn" });
    // A settled withdrawal: still closed.
    f.write(NOT, undefined, HOLD_CLOSED, incident("withdrawn", "withdrawn"));
    h!.clock.advance(2);
    await refresh();
    expect(pause()).toMatchObject({ reason: "release_authorization_withdrawn" });
    // The founder's settlement (accept_current) at ANOTHER time than first reported: released, incident null. The next
    // fresh answer authorises it; no re-evaluation wait, because HCG Payments states the settlement itself.
    f.write({ state: "released", releasedAt: R2 }, undefined, HOLD_CLOSED, null);
    h!.clock.advance(2);
    const sold = await order(h!.anonymous(), IMMEDIATE);
    expect(sold.status, JSON.stringify(await sold.clone().json())).toBe(201);
    const [rec] = listPaymentsRefusals(h!.db, "hcg-lifeos");
    expect(JSON.parse(rec!.clearing_evidence!)).toMatchObject({ incident: null, release: { state: "released", releasedAt: R2 } });
    // A later refusal is classified by the incident HCG Payments then reports.
    f.write(NOT, undefined, HOLD_CLOSED, incident("evidence_invalid"));
    refuse = true;
    expect((await order(h!.anonymous(), IMMEDIATE)).status).toBe(409);
    expect(pause()).toMatchObject({ reason: "release_authorization_withdrawn" });
  });

  it("a 409 release_withdrawn whose read-back shows the incident: kind from its reason; stale or unreachable answers never authorise", async () => {
    let asked = 0;
    const f = feed({ state: "released", releasedAt: R1 }, HOLD_CLOSED);
    f.write({ state: "released", releasedAt: R1 }, undefined, HOLD_CLOSED, null);
    await start(f, { guestHooks: { beforeGatewayCreate: () => { asked++; f.write(NOT, undefined, HOLD_CLOSED, incident("time_changed")); throw new GatewayError(409, "release_withdrawn", "TEST"); } } });
    expect((await order(h!.anonymous(), IMMEDIATE)).status).toBe(409);
    expect(listPaymentsRefusals(h!.db, "hcg-lifeos").map((x) => [x.kind, x.source, x.refusals])).toEqual([["release_timestamp_changed", "offers_feed", 1]]);
    // HCG Payments settles, but the Store's answer is stale (no read since) and then HCG Payments is unreachable.
    f.write({ state: "released", releasedAt: R1 }, undefined, HOLD_CLOSED, null);
    expect(pause()).toMatchObject({ reason: "release_timestamp_changed" });
    f.broken();
    h!.clock.advance(2 * I);
    await refresh();
    expect(pause()).toMatchObject({ reason: "release_timestamp_changed" });
    // Reachable again with the settlement: authorised on that fresh answer.
    f.write({ state: "released", releasedAt: R1 }, undefined, HOLD_CLOSED, null);
    h!.clock.advance(2);
    await refresh();
    expect(pause()).toBeNull();
    expect(asked).toBe(1);
  });

  it("an incident seen in the feed soon after a cleared hold is not a repeated refusal: the settlement reopens at once", async () => {
    let refuse = true;
    const f = feed({ state: "released", releasedAt: R1 }, HOLD_CLOSED);
    f.write({ state: "released", releasedAt: R1 }, undefined, HOLD_CLOSED, null);
    await start(f, { guestHooks: { beforeGatewayCreate: () => { if (refuse) { refuse = false; throw new GatewayError(409, "purchases_closed_for_release", "TEST"); } } } });
    expect((await order(h!.anonymous(), IMMEDIATE)).status).toBe(409);
    h!.clock.advance(2);
    expect((await order(h!.anonymous(), IMMEDIATE)).status).toBe(201); // hold cleared on HCG Payments' answer
    f.write(NOT, undefined, HOLD_CLOSED, incident("withdrawn"));
    h!.clock.advance(30);
    await refresh();
    expect(listPaymentsRefusals(h!.db, "hcg-lifeos").map((x) => [x.kind, x.source, x.repeated])).toEqual([["release_hold", "checkout_refusal", 0], ["release_withdrawn", "offers_feed", 0]]);
    f.write({ state: "released", releasedAt: R1 }, undefined, HOLD_CLOSED, null);
    h!.clock.advance(2);
    expect((await order(h!.anonymous(), IMMEDIATE)).status).toBe(201);
  });

  it("an unpublished pre-order product: a hold refusal ends on incident null and the hold closed", async () => {
    let refuse = true;
    const f = feed(undefined, HOLD_CLOSED);
    f.write(NOT, undefined, HOLD_CLOSED, null);
    await start(f, { guestHooks: { beforeGatewayCreate: () => { if (refuse) { refuse = false; throw new GatewayError(409, "purchases_closed_for_release", "TEST"); } } } });
    expect((await order(h!.anonymous())).status).toBe(409);
    expect(pause()).toMatchObject({ reason: "payments_release_hold" });
    h!.clock.advance(2);
    expect((await order(h!.anonymous())).status).toBe(201);
  });
});

describe("HCG Payments' affirmative, current answer (unit: paymentsRefusalEvidence)", () => {
  it("a stale, old, unreported or contradicting answer never authorises; nor does time alone", async () => {
    const R1 = "2026-12-20T11:00:00.000Z";
    await start(feed({ state: "released", releasedAt: R1 }, HOLD_CLOSED));
    const T = h!.clock.now();
    const I = PAYMENTS_RELEASE_REEVALUATION_MS;
    const base: PaymentsRefusalRow = { id: "prr_test", product_id: "hcg-lifeos", kind: "release_withdrawn", source: "checkout_refusal", opened_at: T, last_seen_at: T, refusals: 1, released_at_seen: null, repeated: 0, cleared_at: null, clearing_evidence: null };
    const ok: Omit<PaymentsReleaseView, "readAt"> = { release: { state: "released", releasedAt: R1 }, hold: "closed" };
    const at = T + I + 1_000;
    const ev = (row: Partial<PaymentsRefusalRow>, view: Partial<typeof ok> & { readAt?: number | null } | null, now = at) =>
      paymentsRefusalEvidence(h!.db, { ...base, ...row }, view === null ? null : { ...ok, readAt: at - 1, ...view }, now);
    expect(ev({}, {})).not.toBeNull();
    expect(ev({}, null)).toBeNull(); // no HCG Payments answer
    expect(ev({}, { readAt: T - 1 })).toBeNull(); // read before the refusal: stale
    expect(ev({}, { readAt: T })).toBeNull();
    expect(ev({}, { readAt: at - PAYMENTS_RELEASE_EVIDENCE_MAX_AGE_MS - 1 })).toBeNull(); // too old
    expect(ev({}, { hold: "unknown" })).toBeNull(); // hold not reported
    expect(ev({}, { hold: "open" })).toBeNull();
    expect(ev({}, { release: { state: "not_released", releasedAt: null } })).toBeNull();
    expect(ev({}, { release: { state: "unknown", releasedAt: null } })).toBeNull();
    expect(ev({}, { release: { state: "released", releasedAt: "2026-12-20T11:30:00.000Z" } })).toBeNull(); // moved
    expect(ev({ released_at_seen: R1 }, {})).toBeNull(); // the time HCG Payments refused
    expect(ev({}, { readAt: T + 10_000 }, T + 20_000)).toBeNull(); // inside the re-evaluation interval
    expect(ev({ kind: "release_timestamp_changed" }, {})).not.toBeNull();
    // A first hold: HCG Payments' current answer that its hold is closed is enough, at once; a repeated one waits.
    expect(ev({ kind: "release_hold" }, { readAt: T + 1_000, release: { state: "not_released", releasedAt: null } as never }, T + 2_000)).not.toBeNull();
    expect(ev({ kind: "release_hold", repeated: 1 }, { readAt: T + 1_000 }, T + 2_000)).toBeNull();
    expect(ev({ kind: "release_hold", repeated: 1 }, {})).not.toBeNull();
    expect(openPaymentsRefusalOf(h!.db, "hcg-lifeos")).toBeNull();
    // Kept forever: a record cannot be deleted, and a closed one cannot be changed.
    h!.db.prepare("INSERT INTO payments_release_refusals (id, product_id, kind, source, opened_at, last_seen_at, refusals, cleared_at, clearing_evidence) VALUES ('prr_x', 'hcg-lifeos', 'release_hold', 'offers_feed', 1, 1, 0, 2, '{}')").run();
    expect(() => h!.db.prepare("DELETE FROM payments_release_refusals").run()).toThrow(/kept/);
    expect(() => h!.db.prepare("UPDATE payments_release_refusals SET cleared_at = NULL, clearing_evidence = NULL").run()).toThrow(/never changed/);
    expect(() => h!.db.prepare("UPDATE payments_release_first_reports SET released_at = 'x'").run()).toThrow(/never changed/);
  });
});

// ------------------------------------------------------------------ fail closed

describe("fail closed", () => {
  it("an error reading the release state pauses sales instead of opening them", async () => {
    await start(feed());
    const r = reg();
    const original = r.release;
    r.release = () => { throw new Error("TEST: unreadable"); };
    storeRelease();
    expect(salesPauseOf(h!.db, r, "hcg-lifeos", h!.clock.now())).toEqual({ reason: "release_state_unavailable" });
    r.release = original;
  });
  it("a signed HCG Payments event cannot open or close a window", async () => {
    await start(feed({ state: "released", releasedAt: "2026-12-20T11:00:00Z" }));
    openWindow();
    const raw = JSON.stringify({ contract: STORE_PAYMENTS_CONTRACT, event_id: "evt_release_signed", type: "fulfilment.released", occurred_at: new Date(h!.clock.now()).toISOString(), mode: "test", store_order_id: "ord_unknownunknown00", payment_request_id: "spr_unknownunknown0" });
    const headers = { "content-type": "application/json", ...signServiceRequest(h!.cfg.guestCommerce.eventsSecret!, "hcg-payments", "POST", "/api/s2s/v1/payments/events", raw, h!.clock.now()) };
    await fetch(h!.origin + "/api/s2s/v1/payments/events", { method: "POST", headers, body: raw });
    expect(listReleaseWindows(h!.db, "hcg-lifeos")).toMatchObject([{ closed_at: null }]);
    expect((await order(h!.anonymous())).status).toBe(409);
  });
});
