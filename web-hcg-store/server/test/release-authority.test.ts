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
 *   - HCG Payments' release hold as an independent layer (P-CR4-1, Store side; LC-F30 409 purchases_closed_for_release).
 * The offers are TEST copies with an approved pre-order policy; the shipped offers stay announced.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadLegalLibrary } from "../src/legal";
import { OfferWindows, type PaymentsOffer } from "../src/offer-windows";
import { GatewayError, signServiceRequest, STORE_PAYMENTS_CONTRACT } from "../src/payments-contract";
import { closeReleaseWindow, listReleaseWindows, openReleaseWindow, PAYMENTS_RELEASE_HOLD_PAUSE_MS, publicationGuard, ReleaseWindowError, releaseStages, salesPauseOf } from "../src/release-authority";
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
/** The simulated HCG Payments offers feed (re-read on every refresh). `release` is what HCG Payments reports. */
function feed(release: Release | [Release, Release] = undefined) {
  const dir = mkdtempSync(join(tmpdir(), "hcg-store-release-authority-"));
  const path = join(dir, "offers.json");
  const write = (r: Release | [Release, Release], founding = { validUntil: END }) => {
    const [rf, rs] = Array.isArray(r) ? r : [r, r];
    writeFileSync(path, JSON.stringify({ offers: [
      { offerId: FOUNDING.id, priceId: "price_founding", validFrom: null, validUntil: founding.validUntil, campaign: null, afterCampaign: null, ...(rf ? { release: rf } : {}) },
      { offerId: STANDARD.id, priceId: "price_standard", validFrom: founding.validUntil, validUntil: null, campaign: null, afterCampaign: null, ...(rs ? { release: rs } : {}) },
    ] }));
  };
  write(release);
  return { path, dir, write, broken: () => writeFileSync(path, "{ not json") };
}

let h: Harness | undefined;
let feedDir: string | undefined;
afterEach(async () => {
  await h?.stop();
  h = undefined;
  if (feedDir) rmSync(feedDir, { recursive: true, force: true });
  feedDir = undefined;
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
    await start(feed(), { guestHooks: { beforeGatewayCreate: () => { if (refuse) { asked++; throw hold(); } } } });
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
    // After the pause the Store asks HCG Payments again: still held, still refused; once its hold has ended, sold.
    h!.clock.advance(PAYMENTS_RELEASE_HOLD_PAUSE_MS / 1000 + 1);
    expect((await order(h!.anonymous())).status).toBe(409);
    expect(asked).toBe(2);
    h!.clock.advance(PAYMENTS_RELEASE_HOLD_PAUSE_MS / 1000 + 1);
    refuse = false;
    expect((await order(h!.anonymous())).status).toBe(201);
  });

  it("HCG Payments' confirmed release ends the Store's hold pause at once (its hold ends by itself at that release)", async () => {
    let refuse = true;
    const f = feed();
    await start(f, { guestHooks: { beforeGatewayCreate: () => { if (refuse) { refuse = false; throw hold(); } } } });
    expect((await order(h!.anonymous())).status).toBe(409);
    expect(salesPauseOf(h!.db, reg(), "hcg-lifeos", h!.clock.now())).toMatchObject({ reason: "payments_release_hold" });
    storeRelease();
    f.write({ state: "released", releasedAt: "2026-12-20T11:59:00Z" });
    // The checkout re-reads HCG Payments itself (its snapshot is older than a second): no wait for the page refresh.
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
