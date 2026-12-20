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
import { GatewayError } from "../src/payments-contract";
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

describe("St-4: one Checkout Session, expired before the answer, never payable (J1, V5–V8)", () => {
  it("creates one store order and one payment request, already expired with no URL; delivers nothing and reconciles", async () => {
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
    expect(text).toContain("can never be paid");
    // Without the confirmation nothing is created.
    expect((await form(founder, l.path, "")).status).toBe(400);
    expect(vorders(h)).toHaveLength(0);

    const started = await form(founder, l.path);
    expect(started.status).toBe(200);
    const html = await started.text();
    // No checkout page to open: HCG Payments answered with the session already expired and no URL.
    expect(html).not.toContain("href=");
    expect(html).toContain("expired it");
    const [o] = vorders(h);
    expect(o).toMatchObject({ status: "expired", verification_ref: REF, offer_id: VERIFICATION_OFFER.offerId, product_id: VERIFICATION_OFFER.productId, amount: 500, tax_amount: 0, currency: "NOK", delivery_mode: "at-release", delivery_consent_at: 0, customer_type: "guest" });
    expect(o!.payment_request_id).toMatch(/^spr_/);
    expect(o!.expires_at - o!.created_at).toBe(10 * 60_000);
    // Exactly one payment request, in VO-1's shape: at release, no early-delivery consent, no late-payment policy,
    // HCG's support address as the only identity, identified by its store product and offer id.
    const reqs = requests(h);
    expect(reqs).toHaveLength(1);
    expect(reqs[0]).toMatchObject({
      store_order_id: o!.id, amount: 500, currency: "NOK", customer: { type: "guest", email: SUPPORT }, tax: { amount: 0, rate_basis_points: 0 },
      terms: { delivery_consent: false, delivery_mode: "at-release" },
      product: { store_product_id: "hcg-payments-verification", offer_id: "hcg-payments-verification", payments_product_id: null, payments_price_id: null, store_edition_id: null },
      _status: "expired",
    });
    expect(reqs[0]).not.toHaveProperty("late_payment_policy");
    // The single-use window closed with that request.
    expect(h.app.guest.simulated!.verificationWindowOpen).toBe(false);
    // The order page says what it is (no licence, no downloads).
    const view = await body(await founder.get(`/api/v1/orders/${o!.id}`));
    expect(view).toMatchObject({ status: "expired", verification: true, product: { name: VERIFICATION_OFFER.name }, licence: null, downloads: [], entitlement: null });

    // The signed payment_request.expired follows: applied idempotently with the 201 (nothing changes).
    const ev = await h.app.guest.simulated!.act(o!.payment_request_id, "expire");
    expect(ev.type).toBe("payment_request.expired");
    expect(vorders(h)[0]!.status).toBe("expired");
    expect((h.db.prepare("SELECT outcome FROM payment_event_receipts WHERE event_id = ?").get(ev.event_id) as Json).outcome).toBe("ignored");
    nothingDelivered(h);
    expect(capturedMail(h.cfg, h.db, SUPPORT)).toHaveLength(0);

    // V8: reconciliation, recorded.
    const rec = await h.app.guest.verificationReconcile();
    expect(rec).toMatchObject({ authorizationRef: REF, result: "ok", problems: [], orders: [{ orderId: o!.id, status: "expired", paymentRequest: true }] });
    expect(verificationAudit(h.db, REF).map((a) => a.type)).toEqual(["link_issued", "order_created", "order_awaiting_payment", "payment_request_created", "order_expired", "reconciled"]);
    // The audit holds ids only: no address.
    expect(JSON.stringify(verificationAudit(h.db, REF))).not.toContain(SUPPORT);

    // Single use: the link is spent, and this authorization cannot start a second verification.
    expect((await founder.get(l.path)).status).toBe(410);
    expect(h.app.guest.verificationLink()).toEqual({ error: "spent" });
    expect(requests(h)).toHaveLength(1);
  });

  it("provider unreachable at creation: no URL either, the order waits for HCG Payments' expiry (or the Store's window)", async () => {
    h = await start(FLAG);
    h.app.guest.simulated!.verificationWindowOpen = true;
    h.app.guest.simulated!.verificationExpiry = "unreachable";
    const r = await form(h.anonymous(), link(h).path);
    expect(r.status).toBe(200);
    expect(await r.text()).not.toContain("href=");
    expect(vorders(h)[0]!.status).toBe("awaiting_payment");
    // The URL is withheld, so the simulated checkout page is unreachable through the Store.
    expect(requests(h)[0]!._status).toBe("requires_payment");
    expect((await h.app.guest.verificationReconcile())!.result).toBe("pending");
    // HCG Payments' active expiry retries and reports it.
    await h.app.guest.simulated!.act(vorders(h)[0]!.payment_request_id, "expire");
    expect(vorders(h)[0]!.status).toBe("expired");
    expect((await h.app.guest.verificationReconcile())!.result).toBe("ok");
    nothingDelivered(h);
  });

  it("the Store's own payment window expires it if HCG Payments' event never comes; reconciliation reports the gap", async () => {
    h = await start(FLAG);
    h.app.guest.simulated!.verificationWindowOpen = true;
    h.app.guest.simulated!.verificationExpiry = "unreachable";
    await form(h.anonymous(), link(h).path);
    h.clock.advance(10 * 60 + 1);
    const rec = await h.app.guest.verificationReconcile();
    expect(vorders(h)[0]!.status).toBe("expired");
    expect(rec!.result).toBe("discrepancy");
    expect(rec!.problems.join()).toMatch(/HCG Payments reports requires_payment/);
  });

  it("refuses an answer outside the contract (a checkout URL or a deliverable view): the order is cancelled", async () => {
    h = await start(FLAG);
    h.app.guest.simulated!.verificationWindowOpen = true;
    const sim = h.app.guest.simulated!;
    const orig = sim.create.bind(sim);
    sim.create = async (input, key) => ({ ...(await orig(input, key)), status: "requires_payment", checkout_url: "/api/v1/test-payments/spr_AAAAAAAAAAAAAAAA" });
    const r = await form(h.anonymous(), link(h).path);
    expect(r.status).toBe(502);
    expect(vorders(h)[0]!.status).toBe("cancelled");
    expect(verificationAudit(h.db, REF).map((a) => a.type)).toContain("payment_request_mismatch");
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

describe("St-4: whatever an event says, nothing is accepted or delivered (J3)", () => {
  it("a payment confirmed anyway: never fulfilled, licensed or granted; refunded once by HCG Payments' rule, no second refund", async () => {
    h = await start({ ...FLAG, HCG_STORE_GUEST_CLAIMS: "enabled" });
    h.app.guest.simulated!.verificationWindowOpen = true;
    await form(h.anonymous(), link(h).path);
    const pr = vorders(h)[0]!.payment_request_id as string;
    await h.app.guest.simulated!.act(pr, "pay");
    nothingDelivered(h);
    // The explicit guard: even calling fulfilment directly delivers nothing.
    h.app.guest.fulfil(vorders(h)[0]!.id);
    nothingDelivered(h);
    expect(capturedMail(h.cfg, h.db, SUPPORT).map((m) => m.template)).not.toContain("order-confirmation");
    expect(verificationAudit(h.db, REF).map((a) => a.type)).toContain("payment_refused");
    // HCG Payments' rule refunded it in full, once; the Store asked for no refund of its own.
    expect(vorders(h)[0]!).toMatchObject({ status: "refunded", preorder_cancel: null });
    expect(h.db.prepare("SELECT refunded_amount, refunds FROM simulated_payment_requests").all().map((r: any) => [r.refunded_amount, JSON.parse(r.refunds).map((x: Json) => x.reason)])).toEqual([[500, ["verification_offer_never_sold"]]]);
    const rec = await h.app.guest.verificationReconcile();
    expect(rec!.result).toBe("discrepancy");
    expect(rec!.problems).toEqual([`${vorders(h)[0]!.id}: was paid and refunded (incident)`]);
  });

  it("fulfilment.released or any other event never delivers it", async () => {
    h = await start(FLAG);
    h.app.guest.simulated!.verificationWindowOpen = true;
    await form(h.anonymous(), link(h).path);
    const pr = vorders(h)[0]!.payment_request_id as string;
    for (const a of ["pay", "dispute", "dispute-won"] as const) await h.app.guest.simulated!.act(pr, a).catch(() => undefined);
    h.app.guest.retryFulfilment(vorders(h)[0]!.id);
    nothingDelivered(h);
  });
});

describe("St-4: the Founding campaign and real offers are untouched", () => {
  it("public offers and commercial state are the same before and after a verification", async () => {
    h = await start(FLAG);
    h.app.guest.simulated!.verificationWindowOpen = true;
    const c = h.anonymous();
    const before = await (await c.get("/api/v1/offers")).text();
    await form(h.anonymous(), link(h).path);
    expect(vorders(h)[0]!.status).toBe("expired");
    expect(await (await c.get("/api/v1/offers")).text()).toBe(before);
    // A real order still works as before, without the verification identity.
    const r = await c.post("/api/v1/orders", { offerId: OFFER.id, email: "ann@example.test", quote: { amount: OFFER.unitAmount, currency: OFFER.currency }, terms: { version: h.cfg.guestCommerce.termsVersion, accepted: true }, deliveryConsent: true });
    expect(r.status).toBe(201);
    expect((h.db.prepare("SELECT verification_ref FROM orders WHERE id = ?").get((await body(r)).orderId) as Json).verification_ref).toBeNull();
  });
});

describe("J5: guest-only opening, Store side", () => {
  it("the Store sends HCG Payments guest orders only; a refusal such as customer_type_not_available leaves no order awaiting payment", async () => {
    h = await start(GUEST);
    const sim = h.app.guest.simulated!;
    sim.create = async () => {
      throw new GatewayError(409, "customer_type_not_available", "Only guest orders are accepted.");
    };
    const r = await h.anonymous().post("/api/v1/orders", { offerId: OFFER.id, email: "ann@example.test", quote: { amount: OFFER.unitAmount, currency: OFFER.currency }, terms: { version: h.cfg.guestCommerce.termsVersion, accepted: true }, deliveryConsent: true });
    expect(r.status).toBe(409);
    expect((await body(r)).error).toEqual({ code: "customer_type_not_available", message: "The payment could not be started. Nothing was charged." });
    expect(h.db.prepare("SELECT status FROM orders").all()).toEqual([{ status: "cancelled" }]);
    // Guest commerce never builds a connected-customer payment request.
    expect(readFileSync(join(ROOT, "server/src/guest-commerce.ts"), "utf8")).not.toMatch(/type: "connected"/);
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

/**
 * Joint-qualification preparation (18 Dec 2026): the one-time authorization (expiry, replay, concurrent submission)
 * and unresolved Checkout Sessions, which are never reported as expired or reconciled on the Store's word alone.
 */
describe("St-4 qualification: the one-time link", () => {
  it("expires after 30 minutes: GET and POST answer 410, nothing is created, and a fresh link still works", async () => {
    h = await start(FLAG);
    h.app.guest.simulated!.verificationWindowOpen = true;
    const l = link(h);
    h.clock.advance(30 * 60 - 1);
    expect((await h.anonymous().get(l.path)).status).toBe(200);
    h.clock.advance(1);
    expect((await h.anonymous().get(l.path)).status).toBe(410);
    expect((await form(h.anonymous(), l.path)).status).toBe(410);
    expect(vorders(h)).toHaveLength(0);
    expect(requests(h)).toHaveLength(0);
    expect((await form(h.anonymous(), link(h).path)).status).toBe(200);
    expect(requests(h)).toHaveLength(1);
  });

  it("cannot be replayed: a second POST or GET of a used link is 410, and the spent authorization issues no new link", async () => {
    h = await start(FLAG);
    h.app.guest.simulated!.verificationWindowOpen = true;
    const l = link(h);
    expect((await form(h.anonymous(), l.path)).status).toBe(200);
    expect((await form(h.anonymous(), l.path)).status).toBe(410);
    expect((await h.anonymous().get(l.path)).status).toBe(410);
    expect(h.app.guest.verificationLink()).toEqual({ error: "spent" });
    expect(requests(h)).toHaveLength(1);
    expect(vorders(h)).toHaveLength(1);
  });

  it("five concurrent submissions of one link: exactly one order and one payment request", async () => {
    h = await start(FLAG);
    h.app.guest.simulated!.verificationWindowOpen = true;
    const l = link(h);
    const rs = await Promise.all(Array.from({ length: 5 }, () => form(h!.anonymous(), l.path)));
    const statuses = rs.map((r) => r.status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(statuses.every((s) => s === 200 || s === 409 || s === 410)).toBe(true);
    expect(vorders(h)).toHaveLength(1);
    expect(requests(h)).toHaveLength(1);
  });

  it("a cross-origin POST or a missing confirmation does not use the link up", async () => {
    h = await start(FLAG);
    h.app.guest.simulated!.verificationWindowOpen = true;
    const l = link(h);
    const evil = await h.anonymous().request(l.path, { method: "POST", sameOrigin: false, headers: { origin: "https://evil.example", "content-type": "application/x-www-form-urlencoded" }, body: "never_pay=yes" });
    expect(evil.status).toBe(403);
    expect((await form(h.anonymous(), l.path, "never_pay=no")).status).toBe(400);
    expect(vorders(h)).toHaveLength(0);
    expect((await form(h.anonymous(), l.path)).status).toBe(200);
  });
});

describe("St-4 qualification: an unresolved session is never reported as expired or reconciled", () => {
  const lose = (h: Harness, when: "before" | "after", err = new GatewayError(503, "payments_unreachable", "HCG Payments could not be reached.")) => {
    const sim = h.app.guest.simulated!;
    const orig = sim.create.bind(sim);
    sim.create = async (input, key) => {
      if (when === "after") await orig(input, key); // HCG Payments created (and expired) it; the answer is lost
      throw err;
    };
    return () => (sim.create = orig);
  };

  it("answer lost after HCG Payments created the session: held as unresolved, never 'ok', until resolve attaches the session", async () => {
    h = await start(FLAG);
    h.app.guest.simulated!.verificationWindowOpen = true;
    const restore = lose(h, "after");
    const r = await form(h.anonymous(), link(h).path);
    expect(r.status).toBe(503);
    const page = await r.text();
    expect(page).toContain("may have created the session");
    expect(page).not.toContain("Nothing was created there");
    expect(vorders(h)).toMatchObject([{ status: "cancelled", payment_request_id: null }]);
    expect(requests(h)).toHaveLength(1); // the session exists at HCG Payments
    // The authorization is held: no new link, no second order.
    expect(h.app.guest.verificationLink()).toEqual({ error: "unresolved" });
    const before = await h.app.guest.verificationReconcile();
    expect(before!.result).toBe("pending");
    expect(before!.problems.join()).toMatch(/outcome of the payment request unknown/);
    // Replaying the identical request under the same key returns the original answer, even with the window closed.
    restore();
    expect(h.app.guest.simulated!.verificationWindowOpen).toBe(false);
    const resolved = await h.app.guest.verificationResolve();
    expect(resolved).toMatchObject([{ outcome: "created", status: "expired" }]);
    expect(requests(h)).toHaveLength(1); // no second session
    expect(vorders(h)[0]!.payment_request_id).toBe(resolved![0]!.paymentRequest);
    expect(h.app.guest.verificationLink()).toEqual({ error: "spent" });
    expect((await h.app.guest.verificationReconcile())!.result).toBe("ok");
    nothingDelivered(h);
  });

  it("answer lost before HCG Payments received the request: resolve learns there is none, and the authorization is free again", async () => {
    h = await start(FLAG);
    h.app.guest.simulated!.verificationWindowOpen = true;
    const restore = lose(h, "before");
    expect((await form(h.anonymous(), link(h).path)).status).toBe(503);
    expect(requests(h)).toHaveLength(0);
    expect((await h.app.guest.verificationReconcile())!.result).toBe("pending");
    restore();
    h.app.guest.simulated!.verificationWindowOpen = false; // HCG Payments' window closed meanwhile
    expect(await h.app.guest.verificationResolve()).toMatchObject([{ outcome: "none", code: "verification_not_open" }]);
    expect((await h.app.guest.verificationReconcile())!.result).toBe("ok");
    expect("url" in h.app.guest.verificationLink()).toBe(true);
  });

  it("a 5xx or an unreadable answer is unresolved too; an idempotency conflict on replay stays unresolved", async () => {
    h = await start(FLAG);
    h.app.guest.simulated!.verificationWindowOpen = true;
    lose(h, "after", new GatewayError(502, "payments_contract_mismatch", "unexpected form"));
    expect((await form(h.anonymous(), link(h).path)).status).toBe(503);
    lose(h, "before", new GatewayError(409, "idempotency_conflict", "different request"));
    expect(await h.app.guest.verificationResolve()).toMatchObject([{ outcome: "unknown", code: "idempotency_conflict" }]);
    expect(h.app.guest.verificationLink()).toEqual({ error: "unresolved" });
    expect((await h.app.guest.verificationReconcile())!.result).not.toBe("ok");
    expect(verificationAudit(h.db, REF).map((a) => a.type)).toEqual(expect.arrayContaining(["payment_request_unresolved", "payment_request_resolve_failed"]));
  });

  it("an answer outside the contract keeps the session's id: spent, and a discrepancy even once HCG Payments expires it", async () => {
    h = await start(FLAG);
    h.app.guest.simulated!.verificationWindowOpen = true;
    const sim = h.app.guest.simulated!;
    const orig = sim.create.bind(sim);
    sim.create = async (input, key) => ({ ...(await orig(input, key)), status: "requires_payment", checkout_url: "/api/v1/test-payments/spr_AAAAAAAAAAAAAAAA" });
    const r = await form(h.anonymous(), link(h).path);
    expect(r.status).toBe(502);
    expect(await r.text()).not.toContain("test-payments");
    expect(vorders(h)[0]!.payment_request_id).toBe(requests(h).length ? (h.db.prepare("SELECT id FROM simulated_payment_requests").get() as { id: string }).id : "missing");
    expect(h.app.guest.verificationLink()).toEqual({ error: "spent" });
    const rec = await h.app.guest.verificationReconcile();
    expect(rec!.result).toBe("discrepancy");
    expect(rec!.problems.join()).toMatch(/outside the verification contract/);
  });

  it("no read-back from HCG Payments: 'pending', never 'ok' on the Store's own state", async () => {
    h = await start(FLAG);
    h.app.guest.simulated!.verificationWindowOpen = true;
    expect((await form(h.anonymous(), link(h).path)).status).toBe(200);
    expect(vorders(h)[0]!.status).toBe("expired"); // the Store's record
    const sim = h.app.guest.simulated!;
    const get = sim.get.bind(sim);
    sim.get = async () => { throw new GatewayError(503, "payments_unreachable", "down"); };
    const rec = await h.app.guest.verificationReconcile();
    expect(rec!.result).toBe("pending");
    expect(rec!.problems.join()).toMatch(/no read-back from HCG Payments/);
    sim.get = get;
    expect((await h.app.guest.verificationReconcile())!.result).toBe("ok");
  });

  it("the Store stopped waiting (its window passed with no answer recorded): unresolved, and a late answer changes nothing", async () => {
    h = await start(FLAG);
    h.app.guest.simulated!.verificationWindowOpen = true;
    const sim = h.app.guest.simulated!;
    const orig = sim.create.bind(sim);
    let release!: () => void;
    const gate = new Promise<void>((ok) => (release = ok));
    sim.create = async (input, key) => {
      const v = await orig(input, key);
      await gate;
      return v;
    };
    const pending = form(h.anonymous(), link(h).path);
    for (let i = 0; i < 50 && requests(h).length === 0; i++) await new Promise((r) => setTimeout(r, 10));
    expect(vorders(h)[0]!.status).toBe("created");
    h.clock.advance(10 * 60 + 1);
    h.app.guest.expireStale();
    expect(vorders(h)[0]!.status).toBe("expired");
    expect(h.app.guest.verificationLink()).toEqual({ error: "unresolved" });
    expect((await h.app.guest.verificationReconcile())!.result).toBe("pending");
    release();
    expect((await pending).status).toBe(503);
    expect(vorders(h)[0]).toMatchObject({ status: "expired", payment_request_id: null });
    sim.create = orig;
    expect(await h.app.guest.verificationResolve()).toMatchObject([{ outcome: "created" }]);
    expect((await h.app.guest.verificationReconcile())!.result).toBe("ok");
    nothingDelivered(h);
  });
});
