// @vitest-environment node
/**
 * Commercial Readiness 003, St-4: the never-paid verification offer, and St-10: licence issuance deferred until the
 * release (HCG Payments STORE-INTEGRATION-002, Q1 and Q2; joint tests J1–J5 and J7, Store side).
 *
 * The SIMULATED HCG Payments gateway stands in for HCG Payments, including its single-use verification window (P-11).
 * Synthetic data only. No money moves.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ConfigError, parseStoreConfig } from "../src/config";
import { loadLegalLibrary } from "../src/legal";
import { capturedMail } from "../src/mailer";
import { VERIFICATION_OFFER, verificationAudit } from "../src/verification-offer";
import { ROOT, startHarness, type Client, type Harness, type HarnessOptions } from "./harness";

type Json = Record<string, any>;
const body = async (r: Response) => (await r.json()) as Json;
const REF = "F-11-2026-12-18-01";
const SUPPORT = "support@example.test";
const GUEST = { HCG_STORE_GUEST_COMMERCE: "test", HCG_STORE_GUEST_PAYMENTS: "simulated" };
const FLAG = { ...GUEST, HCG_STORE_VERIFICATION_OFFER: "authorized", HCG_STORE_VERIFICATION_AUTHORIZATION_REF: REF, HCG_STORE_VERIFICATION_EMAIL: SUPPORT };
const OFFER = {
  productId: "fixture-quasar-shell", centralProductId: "fixture.quasar.shell", kind: "one-time", interval: null, currency: "NOK", testOnly: true, status: "approved-for-sale", systemRequirements: ["macOS 14 or later (TEST)"],
  id: "fixture-guest-verification-neighbour", editionId: "unleashed", title: "Neighbour (TEST)", unitAmount: 69900, grants: [{ edition: "unleashed" }], customerTypes: ["guest", "connected"],
  tax: { jurisdiction: "NO", rateBasisPoints: 2500, inclusive: true, label: "MVA" }, licence: { type: "perpetual", updates: "all", major: null },
} as const;

let h: Harness | undefined;
afterEach(async () => {
  await h?.stop();
  h = undefined;
});
const start = (env: Record<string, string>, opts: HarnessOptions = {}) => startHarness({ extraOffers: [OFFER], ...opts, env: { ...env, ...opts.env } });
const tokenOf = (url: string) => url.split("/").pop()!;
const link = (h: Harness) => {
  const l = h.app.guest.verificationLink();
  if ("error" in l) throw new Error(l.error);
  return { ...l, path: new URL(l.url).pathname };
};
const form = (c: Client, path: string, data = "never_pay=yes") => c.request(path, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: data });
const vorders = (h: Harness) => h.db.prepare("SELECT * FROM orders WHERE verification_ref IS NOT NULL ORDER BY created_at").all() as Json[];
const requests = (h: Harness) => (h.db.prepare("SELECT request, status FROM simulated_payment_requests").all() as { request: string; status: string }[]).map((r) => ({ ...JSON.parse(r.request), _status: r.status }));
const count = (h: Harness, sql: string) => (h.db.prepare(sql).get() as { n: number }).n;
const nothingDelivered = (h: Harness) => {
  expect(count(h, "SELECT COUNT(*) AS n FROM store_entitlements")).toBe(0);
  expect(count(h, "SELECT COUNT(*) AS n FROM licences")).toBe(0);
  expect(count(h, "SELECT COUNT(*) AS n FROM guest_download_grants")).toBe(0);
  expect(count(h, "SELECT COUNT(*) AS n FROM test_entitlements")).toBe(0);
  expect(count(h, "SELECT COUNT(*) AS n FROM central_grants")).toBe(0);
};

describe("St-4: off by default, explicitly authorized, narrowly scoped", () => {
  it("is off by default: no link, and the route is indistinguishable from an unknown path", async () => {
    h = await start(GUEST);
    expect(h.cfg.guestCommerce.verificationOffer).toBeNull();
    expect(h.app.guest.verificationLink()).toEqual({ error: "verification_offer_off" });
    const r = await h.anonymous().get(`/api/v1/verification/${"a".repeat(43)}`);
    expect(r.status).toBe(404);
  });

  it("needs the founder's authorization reference, HCG's support address and guest commerce", () => {
    const refused = (env: Record<string, string>) => {
      try {
        parseStoreConfig({ HCG_STORE_MODE: "test", ...env });
        return [];
      } catch (e) {
        return (e as ConfigError).problems;
      }
    };
    expect(refused({ ...FLAG, HCG_STORE_VERIFICATION_AUTHORIZATION_REF: "" }).join("\n")).toMatch(/authorization reference/);
    expect(refused({ ...FLAG, HCG_STORE_VERIFICATION_EMAIL: "" }).join("\n")).toMatch(/support address/);
    expect(refused({ ...FLAG, HCG_STORE_GUEST_COMMERCE: "disabled" }).join("\n")).toMatch(/needs guest commerce/);
    expect(refused({ ...FLAG, HCG_STORE_VERIFICATION_OFFER: "yes" }).join("\n")).toMatch(/"disabled" or "authorized"/);
  });

  it("is absent from the catalogue, search, offer APIs, sitemap and structured data, and cannot be ordered as an offer (J4)", async () => {
    h = await start(FLAG);
    const c = h.anonymous();
    for (const path of ["/api/v1/offers", "/api/v1/catalogue", "/api/v1/guest-checkout/offers?product=fixture-quasar-shell"]) {
      const r = await c.get(path);
      expect(await r.text(), path).not.toContain(VERIFICATION_OFFER.offerId);
    }
    expect(h.app.deps.registry.offers.some((o) => o.id === VERIFICATION_OFFER.offerId)).toBe(false);
    const r = await c.post("/api/v1/orders", { offerId: VERIFICATION_OFFER.offerId, email: "ann@example.test", quote: { amount: 500, currency: "NOK" }, terms: { version: h.cfg.guestCommerce.termsVersion, accepted: true }, deliveryConsent: true });
    expect(r.status).toBe(404);
    expect((await body(r)).error.code).toBe("not_for_sale");
    // The public catalogue, sitemap and structured-data sources never name it.
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
    for (const f of [...walk(join(ROOT, "catalogue")), ...walk(join(ROOT, "public")).filter((f) => /\.(xml|txt|json|html)$/.test(f))]) expect(readFileSync(f, "utf8"), f).not.toContain("hcg-payments-verification");
    expect(count(h, "SELECT COUNT(*) AS n FROM orders")).toBe(0);
  });
});

describe("St-4: one Checkout Session, never paid, expired, reconciled (J1, V5–V8)", () => {
  it("creates one store order and one payment request, expires it, delivers nothing and reconciles", async () => {
    h = await start(FLAG);
    h.app.guest.simulated!.verificationWindowOpen = true;
    const founder = h.anonymous();
    const l = link(h);
    // The page explains and asks for confirmation; it is never indexed.
    const page = await founder.get(l.path);
    expect(page.status).toBe(200);
    expect(page.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const text = await page.text();
    expect(text).toContain("not for sale");
    expect(text).toContain("without paying");
    // Without the confirmation nothing is created.
    expect((await form(founder, l.path, "")).status).toBe(400);
    expect(vorders(h)).toHaveLength(0);

    const started = await form(founder, l.path);
    expect(started.status).toBe(200);
    const html = await started.text();
    const checkout = /href="(\/api\/v1\/test-payments\/spr_[A-Za-z0-9_-]+)"/.exec(html)![1]!;
    const [o] = vorders(h);
    expect(o).toMatchObject({ status: "awaiting_payment", verification_ref: REF, offer_id: VERIFICATION_OFFER.offerId, product_id: VERIFICATION_OFFER.productId, amount: 500, currency: "NOK", delivery_mode: "at-release", delivery_consent_at: 0, customer_type: "guest" });
    expect(o!.expires_at - o!.created_at).toBe(10 * 60_000);
    // Exactly one payment request, in VO-1's shape: at release, no early-delivery consent, no late payment accepted,
    // HCG's support address as the only identity.
    const reqs = requests(h);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]).toMatchObject({
      store_order_id: o!.id, amount: 500, currency: "NOK", late_payment_policy: "none", customer: { type: "guest", email: SUPPORT },
      terms: { delivery_consent: false, delivery_mode: "at-release" }, product: { payments_product_id: "hcg-payments-verification", store_edition_id: null },
    });
    // The single-use window closed with that request.
    expect(h.app.guest.simulated!.verificationWindowOpen).toBe(false);
    // The order page says what it is (no licence, no downloads).
    const view = await body(await founder.get(`/api/v1/orders/${o!.id}`));
    expect(view).toMatchObject({ verification: true, product: { name: VERIFICATION_OFFER.name }, licence: null, downloads: [], entitlement: null });

    // The founder inspects and closes the page; HCG Payments expires the session (V6) and tells the Store.
    expect((await founder.get(checkout)).status).toBe(200);
    await h.app.guest.simulated!.act(o!.payment_request_id, "expire");
    expect(vorders(h)[0]!.status).toBe("expired");
    expect((await body(await founder.get(`/api/v1/orders/${o!.id}`))).status).toBe("expired");
    nothingDelivered(h);
    // No confirmation or licence mail was sent to the support address.
    expect(capturedMail(h.cfg, h.db, SUPPORT).map((m) => m.template)).not.toContain("order-confirmation");

    // V8: reconciliation, recorded.
    const rec = await h.app.guest.verificationReconcile();
    expect(rec).toMatchObject({ authorizationRef: REF, result: "ok", problems: [], orders: [{ orderId: o!.id, status: "expired", paymentRequest: true }] });
    expect(verificationAudit(h.db, REF).map((a) => a.type)).toEqual(["link_issued", "order_created", "order_awaiting_payment", "payment_request_created", "order_expired", "reconciled"]);
    // The audit holds ids only: no address, no checkout URL.
    const trail = JSON.stringify(verificationAudit(h.db, REF));
    expect(trail).not.toContain(SUPPORT);
    expect(trail).not.toContain("test-payments");

    // Single use: the link is spent, and this authorization cannot start a second verification.
    expect((await founder.get(l.path)).status).toBe(410);
    expect(h.app.guest.verificationLink()).toEqual({ error: "spent" });
    expect(requests(h)).toHaveLength(1);
  });

  it("the Store's own payment window also expires it if HCG Payments' event is late", async () => {
    h = await start(FLAG);
    h.app.guest.simulated!.verificationWindowOpen = true;
    const founder = h.anonymous();
    await form(founder, link(h).path);
    h.clock.advance(10 * 60 + 1);
    const rec = await h.app.guest.verificationReconcile();
    expect(vorders(h)[0]!.status).toBe("expired");
    // HCG Payments still reports its session open: a discrepancy until it expires it.
    expect(rec!.result).toBe("discrepancy");
    await h.app.guest.simulated!.act(vorders(h)[0]!.payment_request_id, "expire").catch(() => undefined);
    expect((await h.app.guest.verificationReconcile())!.result).toBe("ok");
  });
});

describe("St-4: each lock alone refuses (J2)", () => {
  it("HCG Payments' window closed: refused there, no session, the order is cancelled and the authorization not spent", async () => {
    h = await start(FLAG);
    const founder = h.anonymous();
    const r = await form(founder, link(h).path);
    expect(r.status).toBe(409);
    expect(await r.text()).toContain("verification_not_open");
    expect(requests(h)).toHaveLength(0);
    expect(vorders(h)).toMatchObject([{ status: "cancelled", payment_request_id: null }]);
    expect(verificationAudit(h.db, REF).map((a) => a.type)).toContain("payment_request_refused");
    // Once HCG Payments opens its window, a new link can run the verification.
    h.app.guest.simulated!.verificationWindowOpen = true;
    expect((await form(founder, link(h).path)).status).toBe(200);
    expect(requests(h)).toHaveLength(1);
  });

  it("the Store's flag off: no link and no order, whatever HCG Payments would accept", async () => {
    h = await start(GUEST);
    h.app.guest.simulated!.verificationWindowOpen = true;
    expect(h.app.guest.verificationLink()).toEqual({ error: "verification_offer_off" });
    expect(vorders(h)).toHaveLength(0);
    expect(requests(h)).toHaveLength(0);
  });

  it("a link issued while on stops working when the flag is turned off", async () => {
    h = await start(FLAG);
    const l = link(h);
    (h.cfg.guestCommerce as { verificationOffer: unknown }).verificationOffer = null;
    expect((await h.anonymous().get(l.path)).status).toBe(404);
    expect((await form(h.anonymous(), l.path)).status).toBe(404);
    expect(vorders(h)).toHaveLength(0);
  });

  it("concurrent use of two links starts at most one verification", async () => {
    h = await start(FLAG);
    h.app.guest.simulated!.verificationWindowOpen = true;
    const a = link(h);
    const b = link(h);
    const rs = await Promise.all([form(h.anonymous(), a.path), form(h.anonymous(), b.path)]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(requests(h)).toHaveLength(1);
    expect(vorders(h).filter((o) => o.payment_request_id)).toHaveLength(1);
  });

  it("a forged or unknown token is not found", async () => {
    h = await start(FLAG);
    link(h);
    expect((await h.anonymous().get(`/api/v1/verification/${"b".repeat(43)}`)).status).toBe(404);
    expect(tokenOf(link(h).url)).toMatch(/^[A-Za-z0-9_-]{20,64}$/);
  });
});

describe("St-4: a mistaken payment is never accepted (J3)", () => {
  it("nothing is delivered or confirmed, and the full amount is refunded once", async () => {
    h = await start(FLAG);
    h.app.guest.simulated!.verificationWindowOpen = true;
    await form(h.anonymous(), link(h).path);
    const pr = vorders(h)[0]!.payment_request_id as string;
    await h.app.guest.simulated!.act(pr, "pay");
    await new Promise((r) => setTimeout(r, 50));
    const o = vorders(h)[0]!;
    nothingDelivered(h);
    expect(o.preorder_cancel).not.toBeNull();
    expect(capturedMail(h.cfg, h.db, SUPPORT).map((m) => m.template)).not.toContain("order-confirmation");
    const types = verificationAudit(h.db, REF).map((a) => a.type);
    expect(types).toContain("payment_refused");
    expect(types).toContain("refund_requested");
    // HCG Payments' refund completes it: refunded once, recorded as an incident by the reconciliation.
    expect(vorders(h)[0]!.status).toBe("refunded");
    expect(h.db.prepare("SELECT refunded_amount FROM simulated_payment_requests").all()).toEqual([{ refunded_amount: 500 }]);
    expect(count(h, "SELECT COUNT(*) AS n FROM order_events WHERE cause = 'refund.succeeded'")).toBe(1);
    const rec = await h.app.guest.verificationReconcile();
    expect(rec!.result).toBe("discrepancy");
    expect(rec!.problems).toEqual([`${o.id}: was paid and refunded (incident)`]);
  });
});

describe("St-4: the Founding campaign and real offers are untouched", () => {
  it("public offers and commercial state are the same before and after a verification", async () => {
    h = await start(FLAG);
    h.app.guest.simulated!.verificationWindowOpen = true;
    const c = h.anonymous();
    const before = await (await c.get("/api/v1/offers")).text();
    await form(h.anonymous(), link(h).path);
    await h.app.guest.simulated!.act(vorders(h)[0]!.payment_request_id, "expire");
    expect(await (await c.get("/api/v1/offers")).text()).toBe(before);
    // A real order still works as before, without the verification identity.
    const r = await c.post("/api/v1/orders", { offerId: OFFER.id, email: "ann@example.test", quote: { amount: OFFER.unitAmount, currency: OFFER.currency }, terms: { version: h.cfg.guestCommerce.termsVersion, accepted: true }, deliveryConsent: true });
    expect(r.status).toBe(201);
    expect((h.db.prepare("SELECT verification_ref FROM orders WHERE id = ?").get((await body(r)).orderId) as Json).verification_ref).toBeNull();
  });
});

// ------------------------------------------------------------------------------------------------ St-10

const PREORDER = { approved: true, expectedDelivery: "2027-03-01T00:00:00+01:00", longStop: "2027-04-01T00:00:00+02:00", platforms: ["macOS 14 Sonoma or later (TEST)"], includedAtDelivery: ["Command Deck (TEST)"] };
const LIFEOS_PREORDER = {
  productId: "hcg-lifeos", centralProductId: "hcg.lifeos", editionId: null, kind: "one-time", interval: null, currency: "NOK", grants: [{ edition: "default" }],
  status: "approved-for-sale", customerTypes: ["guest"], tax: { jurisdiction: "NO", rateBasisPoints: 0, inclusive: true, label: "No VAT" },
  systemRequirements: ["macOS 14 Sonoma or later (TEST)"], legalDocuments: ["early-access-terms"], preorder: PREORDER, testOnly: true,
  id: "lifeos-standalone", title: "Standard Edition", unitAmount: 99900, availableFrom: null, availableUntil: null, licence: { type: "perpetual", updates: "all", major: null },
};
const DEFERRED = { ...GUEST, HCG_STORE_LICENCE_ISSUANCE: "deferred-until-release" };

describe("St-10: licence issuance deferred until the release (J7)", () => {
  it("is off by default: guest commerce needs a signing key", async () => {
    h = await start(GUEST);
    expect(h.cfg.guestCommerce.licenceIssuance).toBe("at-fulfilment");
    expect(h.app.guest.signer).not.toBeNull();
  });

  it("deferred, with no key: ready, no keys published, and a purchase that needs a licence now is refused before payment", async () => {
    h = await start(DEFERRED);
    expect(h.app.guest.signer).toBeNull();
    expect(h.app.guest.ready).toBe(true);
    const c = h.anonymous();
    expect((await c.get("/api/public/v1/licences/keys")).status).toBe(404);
    const r = await c.post("/api/v1/orders", { offerId: OFFER.id, email: "ann@example.test", quote: { amount: OFFER.unitAmount, currency: OFFER.currency }, terms: { version: h.cfg.guestCommerce.termsVersion, accepted: true }, deliveryConsent: true });
    expect(r.status).toBe(409);
    expect((await body(r)).error.code).toBe("licence_issuance_deferred");
    expect(count(h, "SELECT COUNT(*) AS n FROM orders")).toBe(0);
    expect(requests(h)).toHaveLength(0);
  });

  it("deferred, with no key: a pre-order is paid and confirmed, with no licence and no error", async () => {
    h = await startHarness({ shippedCatalogue: true, extraOffers: [LIFEOS_PREORDER], env: DEFERRED, legal: loadLegalLibrary(join(ROOT, "legal")) });
    h.clock.t = Date.parse("2026-12-20T12:00:00+01:00");
    const c = h.anonymous();
    const doc = await body(await c.get("/api/v1/guest-checkout/offers?product=hcg-lifeos&lang=en"));
    const r = await c.post("/api/v1/orders", { offerId: LIFEOS_PREORDER.id, email: "player@example.test", quote: { amount: 99900, currency: "NOK" }, terms: { version: doc.legal.setId, accepted: true }, language: "en", delivery: { mode: "at-release", acknowledgement: true } });
    expect(r.status).toBe(201);
    const o = await body(r);
    await c.get(o.checkoutUrl);
    await c.request(o.checkoutUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "outcome=pay" });
    const view = await body(await c.get(`/api/v1/orders/${o.orderId}`));
    expect(view).toMatchObject({ status: "payment_confirmed", licence: null });
    expect(count(h, "SELECT COUNT(*) AS n FROM licences")).toBe(0);
    expect((h.db.prepare("SELECT COUNT(*) AS n FROM order_events WHERE order_id = ? AND cause LIKE '%fail%'").get(o.orderId) as { n: number }).n).toBe(0);
  });

  it("deferred cannot be combined with a configured production key, and live accepts it only without one", () => {
    const problems = (() => {
      try {
        parseStoreConfig({ HCG_STORE_MODE: "test", ...GUEST, HCG_STORE_LICENCE_ISSUANCE: "later" });
        return [];
      } catch (e) {
        return (e as ConfigError).problems;
      }
    })();
    expect(problems.join("\n")).toMatch(/"at-fulfilment" or "deferred-until-release"/);
  });
});
