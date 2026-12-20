// @vitest-environment node
/**
 * LIFEOS-PREORDER-001 qualification (docs/PREORDERS.md): paid pre-orders of HCG LifeOS on SIMULATED payments only,
 * against the shipped catalogue (LifeOS has no release) and the real draft legal workspace (test mode shows drafts).
 * The offers here are TEST copies with an approved pre-order policy and test dates; the shipped offers stay announced.
 */
import { withdrawalWire } from "../src/withdrawal-period";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildRegistry } from "../src/registry";
import { loadLegalLibrary } from "../src/legal";
import { capturedMail } from "../src/mailer";
import { preorderRefunds } from "../src/founding-late-refunds";
import { storedLicensePayload } from "../src/licensing";
import { validateCatalogue } from "../../src/domain/catalogue";
import { ROOT, startHarness, type Client, type Harness } from "./harness";
import { signServiceRequest, STORE_PAYMENTS_CONTRACT } from "../src/payments-contract";
import { readFileSync } from "node:fs";
import { withdrawalPeriod } from "../src/withdrawal-period";

type Json = Record<string, any>;
// These suites exercise account linking, so it is switched on here (St-7: off by default).
const GUEST_ENV = { HCG_STORE_GUEST_COMMERCE: "test", HCG_STORE_GUEST_PAYMENTS: "simulated", HCG_STORE_GUEST_CLAIMS: "enabled" };
const FOUNDING_KEYS = ["lifeos.founding-player", "lifeos.founding-generation.2026", "pip.founding-player.2026"];
const PREORDER = {
  approved: true, expectedDelivery: "2027-03-01T00:00:00+01:00", longStop: "2027-04-01T00:00:00+02:00",
  platforms: ["macOS 14 Sonoma or later (TEST)"], includedAtDelivery: ["Command Deck (TEST)", "Daily Missions (TEST)"],
};
const BASE = {
  productId: "hcg-lifeos", centralProductId: "hcg.lifeos", editionId: null, kind: "one-time", interval: null, currency: "NOK", grants: [{ edition: "default" }],
  status: "approved-for-sale", customerTypes: ["guest"], tax: { jurisdiction: "NO", rateBasisPoints: 0, inclusive: true, label: "No VAT" },
  systemRequirements: ["macOS 14 Sonoma or later (TEST)"], legalDocuments: ["early-access-terms"], preorder: PREORDER, testOnly: true,
};
const FOUNDING = {
  ...BASE, id: "lifeos-founding-player", title: "Founding Edition", unitAmount: 69900, availableFrom: null, availableUntil: "2027-01-01T00:00:00+01:00",
  licence: { type: "perpetual", updates: "all", major: null, entitlements: FOUNDING_KEYS },
};
const STANDARD = {
  ...BASE, id: "lifeos-standalone", title: "Standard Edition", unitAmount: 99900, availableFrom: "2027-01-01T00:00:00+01:00", availableUntil: null,
  licence: { type: "perpetual", updates: "all", major: null },
};
const AT_RELEASE = { mode: "at-release", acknowledgement: true };

let h: Harness | undefined;
afterEach(async () => {
  await h?.stop();
  h = undefined;
});
const legal = () => loadLegalLibrary(join(ROOT, "legal"));
const start = (offers: object[] = [FOUNDING, STANDARD], extra: Parameters<typeof startHarness>[0] = {}) =>
  startHarness({ shippedCatalogue: true, extraOffers: offers, env: GUEST_ENV, legal: legal(), ...extra });
const body = async (r: Response) => (await r.json()) as Json;
const at = (h: Harness, iso: string) => (h.clock.t = Date.parse(iso));

async function checkoutDoc(c: Client, lang = "en") {
  return body(await c.get(`/api/v1/guest-checkout/offers?product=hcg-lifeos&lang=${lang}`));
}
async function order(c: Client, opts: { email?: string; delivery?: Json; offer?: { id: string; unitAmount: number }; extra?: Json } = {}) {
  const d = await checkoutDoc(c);
  const offer = opts.offer ?? FOUNDING;
  return c.post("/api/v1/orders", {
    offerId: offer.id, email: opts.email ?? "player@example.test", quote: { amount: offer.unitAmount, currency: "NOK" },
    terms: { version: d.legal.setId, accepted: true }, language: "en", delivery: opts.delivery ?? AT_RELEASE, ...opts.extra,
  });
}
async function payVia(c: Client, checkoutUrl: string, outcome = "pay") {
  const r = await c.request(checkoutUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `outcome=${outcome}` });
  expect(r.status).toBe(302);
}
async function preorder(_h: Harness, c: Client, email = "player@example.test") {
  const r = await order(c, { email });
  expect(r.status).toBe(201);
  const o = await body(r);
  await payVia(c, o.checkoutUrl);
  return o as { orderId: string; reference: string; checkoutUrl: string };
}
const row = (h: Harness, id: string) => h.db.prepare("SELECT * FROM orders WHERE id = ?").get(id) as Json;
const commerce = async (c: Client) => (await body(await c.get("/api/public/v1/offers/hcg-lifeos"))).commerce as Json;
/** Simulates the release: an approved current release of LifeOS (TEST), as Ship to Store approval would provide. */
function release(h: Harness) {
  const reg = h.app.deps.registry;
  const p = reg.catalogue.products.find((x) => x.id === "hcg-lifeos")!;
  reg.catalogue.releases.push({ id: "hcg-lifeos-test-release", productId: "hcg-lifeos", status: "approved", artifacts: [] } as never);
  (p as { currentReleaseId: string | null }).currentReleaseId = "hcg-lifeos-test-release";
}

describe("pre-order policy in the offer registry", () => {
  const catalogue = () => {
    const r = validateCatalogue(JSON.parse(readFileSync(join(ROOT, "catalogue/products.json"), "utf8")), JSON.parse(readFileSync(join(ROOT, "catalogue/releases.json"), "utf8")));
    if (!r.ok) throw new Error(r.errors.join("\n"));
    return r.catalogue;
  };
  const build = (o: object) => () => buildRegistry(catalogue(), [o as never], [], true);
  it("refuses to sell an unreleased product without an approved pre-order policy, dates, platforms and pre-order terms", () => {
    expect(build({ ...FOUNDING, preorder: null })).toThrow(/no approved current release for that edition and no approved pre-order policy/);
    expect(build({ ...FOUNDING, preorder: { ...PREORDER, approved: false } })).toThrow(/no approved pre-order policy/);
    expect(build({ ...FOUNDING, preorder: { ...PREORDER, longStop: null } })).toThrow(/expected delivery and long-stop/);
    expect(build({ ...FOUNDING, preorder: { ...PREORDER, longStop: "2027-02-01T00:00:00+01:00" } })).toThrow(/long-stop must be after/);
    expect(build({ ...FOUNDING, preorder: { ...PREORDER, platforms: [] } })).toThrow(/platforms/);
    expect(build({ ...FOUNDING, legalDocuments: [] })).toThrow(/early-access-terms/);
    expect(build(FOUNDING)).not.toThrow();
  });
  it("keeps the shipped LifeOS offers announced, with the pre-order commitment unapproved and no dates invented", () => {
    const shipped = JSON.parse(readFileSync(join(ROOT, "server/data/offers.json"), "utf8")).offers as Json[];
    for (const o of shipped.filter((x) => x.productId === "hcg-lifeos")) {
      expect(o.status).toBe("announced");
      expect(o.preorder?.approved ?? false).toBe(false);
      expect(o.preorder?.expectedDelivery ?? null).toBeNull();
      expect(o.preorder?.longStop ?? null).toBeNull();
    }
  });
});

describe("commercial state of the product page", () => {
  it("is coming-soon while the offers are only announced (delivery commitment not approved), with interest registration in test mode", async () => {
    const announced = { ...FOUNDING, status: "announced", preorder: { ...PREORDER, approved: false, expectedDelivery: null, longStop: null } };
    h = await start([announced, { ...STANDARD, status: "announced", preorder: null }]);
    const s = await commerce(h.anonymous());
    expect(s).toMatchObject({ state: "coming-soon", offerId: null, interestRegistration: true, reason: "delivery_commitment_not_approved" });
  });
  it("is preorder-open with the disclosure when an approved pre-order can be paid, and founding-expired after 1 January 2027 (Oslo)", async () => {
    h = await start([FOUNDING, { ...STANDARD, status: "announced" }]);
    const c = h.anonymous();
    const s = await commerce(c);
    expect(s).toMatchObject({ state: "preorder-open", offerId: "lifeos-founding-player", interestRegistration: false });
    expect(s.preorder).toMatchObject({ expectedDelivery: PREORDER.expectedDelivery, longStop: PREORDER.longStop, platforms: PREORDER.platforms });
    at(h, "2026-12-31T22:59:59Z");
    expect((await commerce(c)).state).toBe("preorder-open");
    at(h, "2026-12-31T23:00:00Z"); // 00:00 on 1 January 2027 in Oslo
    expect(await commerce(c)).toMatchObject({ state: "founding-expired", offerId: null });
  });
  it("moves to the standard pre-order after the founding offer, if that is approved", async () => {
    h = await start();
    at(h, "2027-01-01T08:00:00Z");
    expect(await commerce(h.anonymous())).toMatchObject({ state: "preorder-open", offerId: "lifeos-standalone" });
  });
  it("is never made available by the Store's own release: paused until HCG Payments confirms the commercial release", async () => {
    // Founder directive "Commercial Release Authority" (20 Dec 2026): before it, the Store's release turned the pre-order
    // into an ordinary sale ("available"). Now only HCG Payments' release does (server/test/release-authority.test.ts).
    h = await start();
    release(h);
    expect(await commerce(h.anonymous())).toMatchObject({ state: "paused", reason: "release_verification", offerId: "lifeos-founding-player", preorder: { longStop: PREORDER.longStop } });
  });
  it("never produces a successful-looking order when HCG Payments is unavailable, and shows pre-orders as temporarily unavailable", async () => {
    let down = true;
    h = await start(undefined, { guestHooks: { beforeGatewayCreate: () => { if (down) throw new Error("HCG Payments unreachable (TEST)"); } } });
    const c = h.anonymous();
    const r = await order(c);
    expect(r.status).toBe(503);
    expect((await body(r)).error.message).toMatch(/Nothing was charged/);
    const o = h.db.prepare("SELECT status, payment_request_id FROM orders").get() as Json;
    expect(o).toMatchObject({ status: "cancelled", payment_request_id: null });
    expect(await commerce(c)).toMatchObject({ state: "preorder-unavailable", reason: "payments_unavailable" });
    // It recovers on its own after the cool-down, and the next order starts normally.
    down = false;
    h.clock.advance(6 * 60);
    expect((await commerce(c)).state).toBe("preorder-open");
    expect((await order(c)).status).toBe(201);
  });
});

describe("paid pre-order journey (guest, simulated HCG Payments)", () => {
  it("records the pre-order acknowledgement, charges now, issues nothing before release, and tells HCG Payments it is a pre-order", async () => {
    h = await start();
    const c = h.anonymous();
    const d = await checkoutDoc(c);
    const offer = d.offers.find((o: Json) => o.id === "lifeos-founding-player");
    expect(offer).toMatchObject({ purchasable: true, preorder: { expectedDelivery: PREORDER.expectedDelivery, longStop: PREORDER.longStop, available: true }, licenceEntitlements: FOUNDING_KEYS });
    expect(d.legal.documents.map((x: Json) => x.id)).toContain("early-access-terms");
    expect(d.legal.consents["preorder-acknowledgement"].text).toMatch(/paid pre-order/);
    // Immediate delivery of software that does not exist yet is refused.
    const wrong = await order(c, { delivery: { mode: "immediate", consent: true, acknowledgement: true } });
    expect(wrong.status).toBe(400);
    expect((await body(wrong)).error.code).toBe("preorder_acknowledgement_required");

    const o = await preorder(h, c);
    const r = row(h, o.orderId);
    expect(r).toMatchObject({ status: "payment_confirmed", delivery_mode: "at-release", delivery_consent_at: 0, preorder_cancel: null });
    expect(r.preorder_long_stop).toBe(Date.parse(PREORDER.longStop));
    expect(JSON.parse(r.licence_entitlements)).toEqual(FOUNDING_KEYS);
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM licences WHERE order_id = ?").get(o.orderId)).toEqual({ n: 0 });
    const consents = (h.db.prepare("SELECT consent_id FROM order_consents WHERE order_id = ? ORDER BY consent_id").all(o.orderId) as Json[]).map((x) => x.consent_id);
    expect(consents).toEqual(["preorder-acknowledgement", "terms-acceptance"]);
    const sent = JSON.parse((h.db.prepare("SELECT request FROM simulated_payment_requests").get() as Json).request);
    expect(sent.terms).toMatchObject({ delivery_consent: false, delivery_mode: "at-release" });
    // HCG Payments' contract: the flag is terms only; its own catalogue holds the dates (no `preorder` block).
    expect(sent.preorder).toBeUndefined();
    expect(sent.late_payment_policy).toBe("refund");

    const view = await body(await c.get(`/api/v1/orders/${o.orderId}`));
    expect(view).toMatchObject({ status: "payment_confirmed", licence: null, downloadsAvailable: false, preorder: { released: false, cancellable: true, cancellation: null } });
    const receipt = capturedMail(h.cfg, h.db, "player@example.test").find((m) => m.template === "receipt")!;
    expect(receipt.body).toContain("PRE-ORDER: the software is not available yet.");
    expect(receipt.body).toContain("lifeos.founding-player");
    // The withdrawal period runs from the contract date (payment confirmed), never from the release.
    expect(receipt.body).toContain("Right of withdrawal: 14 days from the contract date");
    expect(receipt.body).toContain("You kept your right of withdrawal.");
    const r0 = row(h, o.orderId);
    // The simulated HCG Payments' hcg.withdrawal-period/1 record (contract time = payment time), recorded once:
    // deliver_after = the statutory end + its 60-minute margin.
    expect(r0.withdrawal_ends_at).toBe(withdrawalPeriod(r0.paid_at).endsAt);
    expect(r0.deliver_after).toBe(withdrawalPeriod(r0.paid_at).endsAt + 3_600_000);
    expect(r0.withdrawal_deliver_after).toBe(r0.deliver_after);
    // A release inside the withdrawal period without the optional consent: held until HCG Payments' deliver_after (A1).
    release(h);
    expect(h.app.guest.releaseDue()).toBe(0);
    expect(row(h, o.orderId)).toMatchObject({ status: "payment_confirmed", preorder_released_at: h.clock.now() });
    expect((await body(await c.get(`/api/v1/orders/${o.orderId}`))).preorder).toMatchObject({ earlyDeliveryConsent: false, cancellable: true });
    h.clock.t = r0.deliver_after;
    // Release: the licence is delivered, carrying the Founding entitlements decided at payment.
    expect(h.app.guest.releaseDue()).toBe(1);
    // (The 14-day purchase session has ended by now; the customer recovers the purchase by email.)
    expect(row(h, o.orderId).status).toBe("fulfilled");
    const token = (h.db.prepare("SELECT token FROM licences WHERE order_id = ?").get(o.orderId) as Json).token;
    expect(storedLicensePayload(token).ent).toEqual(FOUNDING_KEYS);
    expect(capturedMail(h.cfg, h.db, "player@example.test").map((m) => m.template)).toContain("licence-delivered");
    expect(h.app.guest.releaseDue()).toBe(0);
  });

  it("handles a declined and a cancelled payment: nothing charged, nothing reserved beyond the order", async () => {
    h = await start();
    const c = h.anonymous();
    const a = await body(await order(c, { email: "declined@example.test" }));
    await payVia(c, a.checkoutUrl, "fail");
    expect(row(h, a.orderId).status).toBe("payment_failed");
    const b = await body(await order(h.anonymous(), { email: "cancel@example.test" }));
    await payVia(c, b.checkoutUrl, "cancel");
    expect(row(h, b.orderId).status).toBe("cancelled");
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM licences").get()).toEqual({ n: 0 });
  });

  it("prevents duplicates in the same browser: reuses the unpaid checkout, never starts a second payment while one is processing, and asks before a second licence", async () => {
    h = await start();
    const c = h.anonymous();
    const first = await body(await order(c));
    const again = await order(c);
    expect(again.status).toBe(200);
    expect(await body(again)).toMatchObject({ orderId: first.orderId, checkoutUrl: first.checkoutUrl, reused: true });
    // Delayed confirmation: HCG Payments reports processing; a new attempt is refused, not charged twice.
    const pr = row(h, first.orderId).payment_request_id;
    await h.app.guest.simulated!.act(pr, "processing");
    const busy = await order(c);
    expect(busy.status).toBe(409);
    expect((await body(busy)).error.code).toBe("payment_in_progress");
    await h.app.guest.simulated!.act(pr, "pay");
    expect(row(h, first.orderId).status).toBe("payment_confirmed");
    const twice = await order(c);
    expect(twice.status).toBe(409);
    expect(await body(twice)).toMatchObject({ error: { code: "already_purchased" }, orderId: first.orderId });
    expect((await order(c, { extra: { confirmAdditional: true } })).status).toBe(201);
    // Another browser (or another email) is a separate purchase and learns nothing about this one.
    expect((await order(h.anonymous())).status).toBe(201);
    expect((h.db.prepare("SELECT COUNT(*) AS n FROM simulated_payment_requests").get() as Json).n).toBe(3);
  });

  it("lets the customer cancel before delivery for a full refund; the licence is never delivered, even after release", async () => {
    h = await start();
    const c = h.anonymous();
    const o = await preorder(h, c);
    expect((await c.post(`/api/v1/orders/${o.orderId}/cancel-preorder`, { confirm: false })).status).toBe(400);
    expect((await h.anonymous().post(`/api/v1/orders/${o.orderId}/cancel-preorder`, { confirm: true })).status).toBe(404); // not the owner
    const r = await c.post(`/api/v1/orders/${o.orderId}/cancel-preorder`, { confirm: true });
    expect(r.status).toBe(202);
    expect(row(h, o.orderId)).toMatchObject({ status: "refunded", preorder_cancel: "completed", preorder_cancel_reason: "customer", refunded_amount: 69900 });
    const refund = JSON.parse((h.db.prepare("SELECT refunds FROM simulated_payment_requests").get() as Json).refunds);
    expect(refund).toEqual([expect.objectContaining({ key: `preorder-cancel:${o.orderId}`, status: "succeeded", reason: "preorder_cancelled", amount: 69900 })]);
    expect(capturedMail(h.cfg, h.db, "player@example.test").map((m) => m.template)).toEqual(expect.arrayContaining(["preorder-cancelled", "refund-confirmed"]));
    release(h);
    expect(h.app.guest.releaseDue()).toBe(0);
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM licences").get()).toEqual({ n: 0 });
    // Asking again changes nothing (one refund per order).
    expect(await body(await c.post(`/api/v1/orders/${o.orderId}/cancel-preorder`, { confirm: true }))).toMatchObject({ cancellation: "completed", status: "refunded" });
    expect(JSON.parse((h.db.prepare("SELECT refunds FROM simulated_payment_requests").get() as Json).refunds)).toHaveLength(1);
  });

  it("keeps a failed cancellation refund open for HCG staff and still never delivers", async () => {
    h = await start();
    const c = h.anonymous();
    const o = await preorder(h, c);
    h.app.guest.simulated!.simulateRefund = "fail";
    await c.post(`/api/v1/orders/${o.orderId}/cancel-preorder`, { confirm: true });
    expect(row(h, o.orderId)).toMatchObject({ status: "payment_confirmed", preorder_cancel: "failed" });
    expect(preorderRefunds(h.db)).toEqual([expect.objectContaining({ orderId: o.orderId, refund: "failed", reason: "customer" })]);
    release(h);
    expect(h.app.guest.releaseDue()).toBe(0);
    // Completed later in HCG ERP: the verified refund event completes it.
    await h.app.guest.simulated!.act(row(h, o.orderId).payment_request_id, "refund");
    expect(row(h, o.orderId)).toMatchObject({ status: "refunded", preorder_cancel: "completed" });
    expect(preorderRefunds(h.db)).toEqual([]);
  });

  it("refunds automatically at the long-stop if the release has not been delivered", async () => {
    h = await start();
    const c = h.anonymous();
    const o = await preorder(h, c);
    at(h, "2027-03-31T21:59:59Z");
    expect(await h.app.guest.preorderLongStop()).toBe(0);
    at(h, "2027-03-31T22:00:00Z"); // 00:00 on 1 April 2027 in Oslo (the end of 31 March)
    expect(await h.app.guest.preorderLongStop()).toBe(1);
    expect(row(h, o.orderId)).toMatchObject({ status: "refunded", preorder_cancel: "completed", preorder_cancel_reason: "long_stop" });
    // A release that arrives after the long-stop delivers nothing to a refunded order.
    release(h);
    expect(h.app.guest.releaseDue()).toBe(0);
  });

  it("applies the founding reservation: an order started before 00:00 Oslo and paid in time keeps the Founding entitlements; a new one is refused", async () => {
    h = await start([FOUNDING, { ...STANDARD, status: "announced" }]);
    const c = h.anonymous();
    at(h, "2026-12-31T22:50:00Z");
    const o = await body(await order(c));
    at(h, "2026-12-31T23:05:00Z");
    await payVia(c, o.checkoutUrl);
    expect(JSON.parse(row(h, o.orderId).licence_entitlements)).toEqual(FOUNDING_KEYS);
    const late = await order(h.anonymous(), { email: "late@example.test" });
    expect(late.status).toBe(410);
    expect((await body(late)).error.code).toBe("offer_ended");
  });

  it("lets a guest claim the pre-order into an HCG Connect account; the account receives it when the licence is delivered", async () => {
    h = await start();
    const o = await preorder(h, h.anonymous(), "claire@example.test");
    const claire = await h.signIn({ sub: "user-claire", email: "claire@example.test" });
    const k = await body(await claire.post("/api/v1/recovery/start", { email: "claire@example.test" }));
    const code = /\n {4}(\d{8})\n/.exec(capturedMail(h.cfg, h.db, "claire@example.test").find((m) => m.template === "recovery-code")!.body)![1]!;
    expect((await claire.post("/api/v1/recovery/verify", { challengeId: k.challengeId, code })).status).toBe(200);
    const claimed = await claire.post("/api/v1/claims", { consent: true, consentVersion: "claim-consent-2026-12-13" });
    expect(await body(claimed)).toMatchObject({ status: "claimed", references: [o.reference] });
    expect((await body(await claire.get("/api/v1/library"))).owned.some((e: Json) => e.productId === "hcg-lifeos")).toBe(false);
    release(h);
    h.clock.t = row(h, o.orderId).deliver_after; // the customer kept the withdrawal period (no consent to early delivery)
    expect(h.app.guest.releaseDue()).toBe(1);
    const claire2 = await h.signIn({ sub: "user-claire", email: "claire@example.test" });
    expect((await body(await claire2.get("/api/v1/library"))).owned.some((e: Json) => e.productId === "hcg-lifeos")).toBe(true);
  });
});

describe("interest registration (free, test mode only)", () => {
  const interest = (c: Client, email = "fan@example.test", consent: unknown = true) =>
    c.post("/api/v1/interest", { productId: "hcg-lifeos", email, consent, consentVersion: h!.app.guest.interestConsent.version, language: "en" });
  it("needs consent, confirms by email (double opt-in), answers the same for known addresses, and removes on request", async () => {
    h = await start([{ ...FOUNDING, status: "announced", preorder: { ...PREORDER, approved: false, expectedDelivery: null, longStop: null } }]);
    const c = h.anonymous();
    expect((await interest(c, "fan@example.test", false)).status).toBe(400);
    const r = await interest(c);
    expect(r.status).toBe(202);
    const mail = capturedMail(h.cfg, h.db, "fan@example.test");
    expect(mail).toHaveLength(1);
    expect(mail[0]!.body).toContain("This is not a purchase or a reservation.");
    const confirm = /interest\/confirm\?token=([A-Za-z0-9_-]{43})/.exec(mail[0]!.body)![1]!;
    const remove = /interest\/remove\?token=([A-Za-z0-9_-]{43})/.exec(mail[0]!.body)![1]!;
    expect((await c.post("/api/v1/interest/confirm", { token: confirm })).status).toBe(200);
    const stored = h.db.prepare("SELECT * FROM interest_registrations").get() as Json;
    expect(stored.confirmed_at).not.toBeNull();
    expect(JSON.stringify(stored)).not.toContain("fan@example.test"); // sealed at rest
    // Registering again answers the same and sends nothing more.
    expect(await body(await interest(c))).toEqual(await body(await interest(h.anonymous(), "other@example.test")));
    expect(capturedMail(h.cfg, h.db, "fan@example.test")).toHaveLength(1);
    expect((await c.post("/api/v1/interest/remove", { token: remove })).status).toBe(200);
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM interest_registrations WHERE confirmed_at IS NOT NULL").get()).toEqual({ n: 0 });
    expect((await c.post("/api/v1/interest/remove", { token: remove })).status).toBe(404);
  });
  it("is off when guest commerce is off (production today: no mail service)", async () => {
    h = await startHarness({ shippedCatalogue: true, extraOffers: [], legal: legal() });
    const r = await h.anonymous().post("/api/v1/interest", { productId: "hcg-lifeos", email: "fan@example.test", consent: true, consentVersion: "2026-12-15.1" });
    expect(r.status).toBe(403);
    expect((await commerce(h.anonymous())).interestRegistration).toBe(false);
  });
});

describe("HCG Payments store-orders client: pre-order calls (contract of 15 Dec 2026, STORE-ORDERS.md \"Pre-orders\")", () => {
  it("cancels through /cancellation with Idempotency-Key preorder-cancel:<store order id> and an empty, signed body; reads may_deliver", async () => {
    const { HcgPaymentsStoreOrders, PaymentEventSchema } = await import("../src/payments-contract");
    const calls: { method: string; url: string; headers: Headers; body: unknown }[] = [];
    const view = {
      contract: "hcg.store-payments/1", id: "pr_1", store_order_id: "ord_x", status: "succeeded", amount: 69900, currency: "NOK", tax_amount: 0, checkout_url: null,
      expires_at: "2026-12-15T12:30:00Z", mode: "test", refunded_amount: 0, dispute_status: "none",
      may_deliver: false, delivery: { mode: "at-release", consent_to_immediate_delivery: false, state: "awaiting_release", long_stop_at: "2027-03-31T22:00:00Z", released_at: null },
    };
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push({ method: init?.method ?? "GET", url: String(input), headers: new Headers(init?.headers), body: init?.body ?? null });
      return Response.json(view, { status: init?.method === "POST" ? 202 : 200 });
    };
    const client = new HcgPaymentsStoreOrders({ url: "http://127.0.0.1:8790", clientId: "hcg-store", secret: "store-payments-client-secret-0123456789" } as never, () => Date.now(), fetchImpl);
    const v = await client.cancelPreorder("pr_1", "ord_x");
    expect(calls[0]).toMatchObject({ method: "POST", url: "http://127.0.0.1:8790/v1/store-orders/payment-requests/pr_1/cancellation", body: null });
    expect(calls[0]!.headers.get("idempotency-key")).toBe("preorder-cancel:ord_x");
    expect(calls[0]!.headers.get("content-type")).toBeNull();
    expect(v.may_deliver).toBe(false);
    expect(v.delivery?.state).toBe("awaiting_release");
    expect(PaymentEventSchema.shape.type.options).toContain("fulfilment.released");
    expect(client).not.toHaveProperty("refund"); // the Store has no general refund call
  });
});

describe("pre-order release through HCG Payments (stubbed store-orders API; joint qualification findings of 15 Dec 2026)", () => {
  const PR = "pr_preorder_test1";
  /** A minimal HCG Payments store-orders stub: create + read-back, with the read-back state set by the test. */
  function storeOrders() {
    // `withdrawal`: "auto" serves HCG Payments' hcg.withdrawal-period/1 record (from succeeded_at, as HCG Payments does);
    // "omit" leaves it out; any other value is served as is (to exercise the Store's holds).
    const s: { view: Json | null; calls: { method: string; path: string }[]; terms: Json | null; withdrawal: unknown } = { view: null, calls: [], terms: null, withdrawal: "auto" };
    const served = () => {
      const v = s.view!;
      if (!v.delivery || s.withdrawal === "omit") return v;
      const paid = v.status === "succeeded" && v.succeeded_at ? Date.parse(v.succeeded_at as string) : null;
      const withdrawal = s.withdrawal === "auto" ? withdrawalWire(paid, { held: !(s.terms?.delivery_consent as boolean), now: Date.now() }) : s.withdrawal;
      return { ...v, delivery: { ...(v.delivery as Json), withdrawal } };
    };
    const fetchImpl: typeof fetch = async (input, init) => {
      const u = new URL(String(input));
      const method = init?.method ?? "GET";
      s.calls.push({ method, path: u.pathname });
      if (method === "POST" && u.pathname === "/v1/store-orders/payment-requests") {
        const b = JSON.parse(String(init!.body)) as Json;
        s.terms = b.terms as Json;
        s.view = {
          contract: b.contract, id: PR, store_order_id: b.store_order_id, status: "requires_payment", amount: b.amount, currency: b.currency, tax_amount: 0,
          checkout_url: "https://checkout.stripe.com/c/pay/cs_test_preorder", expires_at: b.expires_at, mode: "test", refunds: [], refunded_amount: 0, dispute_status: "none",
          may_deliver: false, delivery: { mode: "at-release", consent_to_immediate_delivery: false, state: "awaiting_release", long_stop_at: PREORDER.longStop, released_at: null },
        };
        return Response.json(s.view, { status: 201 });
      }
      if (method === "GET" && u.pathname === `/v1/store-orders/payment-requests/${PR}` && s.view) return Response.json(served());
      return Response.json({ error: { code: "not_found", message: "not found" } }, { status: 404 });
    };
    return { s, fetchImpl };
  }
  const PAYMENTS_ENV = {
    HCG_STORE_PAYMENT_PROVIDER: "hcg-payments", HCG_STORE_GUEST_COMMERCE: "test", HCG_STORE_GUEST_PAYMENTS: "hcg-payments", HCG_STORE_PAYMENTS_PREORDERS: "agreed",
    HCG_STORE_PAYMENTS_URL: "http://127.0.0.1:8790", HCG_STORE_PAYMENTS_CLIENT_ID: "hcg-store", HCG_STORE_PAYMENTS_CLIENT_SECRET: "store-payments-client-secret-0123456789",
  };
  /** HCG ecosystem stub (central licensing, required with HCG Payments): no organisations, owns nothing. */
  const noOrgs: typeof fetch = async (input) =>
    String(input).endsWith("/me") ? Response.json({ api_version: "v1", user: { id: "nobody" }, organisations: [] }) : Response.json({ api_version: "v1", items: [] });
  async function paidPreorder(stub: ReturnType<typeof storeOrders>) {
    h = await startHarness({ shippedCatalogue: true, extraOffers: [FOUNDING, STANDARD].map((o) => ({ ...o, payments: { productId: `pay-${o.id}`, priceId: `price_${o.id.replace(/-/g, "_")}` } })), env: PAYMENTS_ENV, legal: legal(), paymentsFetch: stub.fetchImpl, authority: "hcg-ecosystem", ecosystemFetch: noOrgs });
    at(h, "2026-12-15T12:00:00Z");
    const r = await order(h.anonymous());
    expect(r.status).toBe(201);
    const o = (await body(r)) as { orderId: string };
    stub.s.view = { ...stub.s.view!, status: "succeeded", succeeded_at: "2026-12-15T12:01:00Z", succeeded_at_source: "charge" };
    at(h, "2026-12-15T12:01:30Z");
    expect((await send(h, "payment.confirmed", o.orderId, "evt_confirm_0001")).status).toBe(200);
    expect(row(h, o.orderId)).toMatchObject({ status: "payment_confirmed", delivery_mode: "at-release" });
    return o.orderId;
  }
  async function send(hh: Harness, type: string, orderId: string, eventId: string) {
    const raw = JSON.stringify({ contract: STORE_PAYMENTS_CONTRACT, event_id: eventId, type, occurred_at: new Date(hh.clock.now()).toISOString(), mode: "test", store_order_id: orderId, payment_request_id: PR });
    const headers = { "content-type": "application/json", ...signServiceRequest(hh.cfg.guestCommerce.eventsSecret!, "hcg-payments", "POST", "/api/s2s/v1/payments/events", raw, hh.clock.now()) };
    return fetch(hh.origin + "/api/s2s/v1/payments/events", { method: "POST", headers, body: raw });
  }
  const released = (stub: ReturnType<typeof storeOrders>, at: string) =>
    (stub.s.view = { ...stub.s.view!, may_deliver: true, delivery: { ...stub.s.view!.delivery, state: "released", released_at: at } });
  const licences = (orderId: string) => (h!.db.prepare("SELECT COUNT(*) AS n FROM licences WHERE order_id = ?").get(orderId) as { n: number }).n;

  it("delivers on a signed fulfilment.released event (no nested transaction: HTTP 200, not 500), once", async () => {
    const stub = storeOrders();
    const id = await paidPreorder(stub);
    // Paid is not deliverable: payment.confirmed issued nothing.
    expect(licences(id)).toBe(0);
    release(h!);
    // Released by the Store but not by HCG Payments: no new purchase (Option A), and nothing delivered.
    expect((await commerce(h!.anonymous())).state).toBe("paused");
    // Released by the Store but not by HCG Payments: noted, nothing delivered.
    expect(await body(await send(h!, "fulfilment.released", id, "evt_release_early1"))).toMatchObject({ outcome: "release_noted" });
    expect(licences(id)).toBe(0);
    released(stub, "2027-03-01T08:00:00Z");
    at(h!, "2027-03-01T08:00:05Z");
    const r = await send(h!, "fulfilment.released", id, "evt_release_0001");
    expect(r.status).toBe(200);
    expect(await body(r)).toMatchObject({ outcome: "delivered" });
    expect(row(h!, id).status).toBe("fulfilled");
    expect(licences(id)).toBe(1);
    expect((h!.db.prepare("SELECT outcome FROM payment_event_receipts WHERE event_id = 'evt_release_0001'").get() as Json).outcome).toBe("delivered");
    // A redelivery changes nothing.
    expect((await send(h!, "fulfilment.released", id, "evt_release_0001")).status).toBe(200);
    expect(licences(id)).toBe(1);
  });

  it("released by HCG Payments on or before the long-stop: delivered even when the Store delivers after it, never left undelivered and unrefunded", async () => {
    const stub = storeOrders();
    const id = await paidPreorder(stub);
    release(h!);
    released(stub, "2027-03-31T20:00:00Z"); // before the long-stop (2027-03-31T22:00Z)
    at(h!, "2027-04-01T06:00:00Z"); // the Store was down over the long-stop
    expect(await h!.app.guest.preorderLongStop()).toBe(0); // not marked for refund
    expect(row(h!, id)).toMatchObject({ status: "fulfilled", preorder_cancel: null });
    expect(licences(id)).toBe(1);
    // The Store never asked HCG Payments for a refund or a cancellation.
    expect(stub.s.calls.filter((c) => c.method === "POST" && c.path !== "/v1/store-orders/payment-requests")).toEqual([]);
  });

  it("the release poll also delivers after the long-stop when HCG Payments released in time; not when it released late", async () => {
    const stub = storeOrders();
    const id = await paidPreorder(stub);
    release(h!);
    released(stub, "2027-03-31T23:00:00Z"); // after the long-stop: HCG Payments would not release; the Store must not deliver
    at(h!, "2027-04-01T06:00:00Z");
    expect(await h!.app.guest.preorderRelease()).toBe(0);
    expect(licences(id)).toBe(0);
    released(stub, "2027-03-31T21:59:59Z");
    expect(await h!.app.guest.preorderRelease()).toBe(1);
    expect(licences(id)).toBe(1);
  });

  it("not released by HCG Payments at the long-stop: the Store records the long-stop (no request of its own) and never delivers", async () => {
    const stub = storeOrders();
    const id = await paidPreorder(stub);
    release(h!);
    at(h!, "2027-04-01T06:00:00Z");
    expect(await h!.app.guest.preorderLongStop()).toBe(1);
    expect(row(h!, id)).toMatchObject({ status: "payment_confirmed", preorder_cancel: "requested", preorder_cancel_reason: "long_stop" });
    expect(await h!.app.guest.preorderRelease()).toBe(0);
    expect(licences(id)).toBe(0);
    expect(stub.s.calls.filter((c) => c.method === "POST" && c.path !== "/v1/store-orders/payment-requests")).toEqual([]);
  });

  // HCG Payments' findings on 93082b3 (S-1 … S-5): calendar withdrawal period, may_deliver gating, release time when held.
  it("S-4: a release HCG Payments holds for the withdrawal period records the release time; never refunded at the long-stop; delivered once may_deliver", async () => {
    const stub = storeOrders();
    const id = await paidPreorder(stub);
    const r0 = row(h!, id);
    // HCG Payments' record: contract 15 Dec 2026 → last day Tuesday 29 Dec → ends 24:00 Oslo (23:00Z); deliver_after adds
    // its 60-minute operational margin. The Store shows the last day, never the margin.
    expect(r0).toMatchObject({ withdrawal_last_day: "2026-12-29", withdrawal_ends_at: Date.parse("2026-12-29T23:00:00Z"), deliver_after: Date.parse("2026-12-30T00:00:00Z"), withdrawal_deliver_after: Date.parse("2026-12-30T00:00:00Z") });
    release(h!);
    at(h!, "2026-12-20T10:00:05Z");
    stub.s.view = { ...stub.s.view!, may_deliver: false, delivery: { ...(stub.s.view!.delivery as Json), state: "released", released_at: "2026-12-20T10:00:00Z" } };
    expect(await body(await send(h!, "fulfilment.released", id, "evt_release_held1"))).toMatchObject({ outcome: "release_noted_withdrawal_period" });
    expect(row(h!, id)).toMatchObject({ status: "payment_confirmed", preorder_released_at: Date.parse("2026-12-20T10:00:00Z") });
    // HCG Payments still holds it after its deliver_after: the Store waits for its authorization.
    at(h!, "2026-12-30T00:00:00Z");
    expect(await h!.app.guest.preorderRelease()).toBe(0);
    // Even past the long-stop: released in time, so no refund, and no delivery until may_deliver.
    at(h!, "2027-04-01T06:00:00Z");
    expect(await h!.app.guest.preorderLongStop()).toBe(0);
    expect(row(h!, id)).toMatchObject({ status: "payment_confirmed", preorder_cancel: null });
    expect(licences(id)).toBe(0);
    stub.s.view = { ...stub.s.view!, may_deliver: true };
    expect(await body(await send(h!, "fulfilment.due", id, "evt_due_0001"))).toMatchObject({ outcome: "delivered" });
    expect(licences(id)).toBe(1);
    expect(stub.s.calls.filter((c) => c.method === "POST" && c.path !== "/v1/store-orders/payment-requests")).toEqual([]);
  });

  it("S-3/S-5: an ordinary deferred order through HCG Payments is delivered only once its read-back says may_deliver (poll or fulfilment.due), never by the Store's date alone", async () => {
    const stub = storeOrders();
    // The fixture catalogue's released product (the shipped catalogue has no approved release to sell outright).
    const ORDINARY = {
      id: "fixture-deferred-test", productId: "fixture-quasar-shell", centralProductId: "fixture.quasar.shell", editionId: "unleashed", title: "Lifetime (TEST)",
      kind: "one-time", interval: null, currency: "NOK", unitAmount: 49900, grants: [{ edition: "unleashed" }], status: "approved-for-sale", customerTypes: ["guest"],
      tax: { jurisdiction: "NO", rateBasisPoints: 0, inclusive: true, label: "No VAT" }, licence: { type: "perpetual", updates: "all", major: null }, testOnly: true,
      systemRequirements: ["macOS 14 or later (TEST)"],
    };
    h = await startHarness({ offers: [{ ...ORDINARY, payments: { productId: "pay-ordinary", priceId: "price_ordinary" } }], env: { ...PAYMENTS_ENV, HCG_STORE_PAYMENTS_DEFERRED_DELIVERY: "agreed" }, legal: legal(), paymentsFetch: stub.fetchImpl, authority: "hcg-ecosystem", ecosystemFetch: noOrgs });
    at(h, "2027-10-16T22:30:00Z"); // 00:30 CEST on 17 October; the period's last day (31 Oct, a Sunday) moves to 1 Nov
    const c = h.anonymous();
    const d = await body(await c.get("/api/v1/guest-checkout/offers?product=fixture-quasar-shell&lang=en"));
    const r = await c.post("/api/v1/orders", {
      offerId: ORDINARY.id, email: "buyer@example.test", quote: { amount: ORDINARY.unitAmount, currency: "NOK" },
      terms: { version: d.legal.setId, accepted: true }, language: "en", delivery: { mode: "after-withdrawal-period" },
    });
    expect(r.status).toBe(201);
    const id = ((await body(r)) as { orderId: string }).orderId;
    stub.s.view = { ...stub.s.view!, status: "succeeded", succeeded_at: "2027-10-16T22:30:10Z", succeeded_at_source: "charge", delivery: { mode: "after-withdrawal-period", consent_to_immediate_delivery: false, state: "held" } };
    at(h, "2027-10-16T22:30:20Z");
    expect((await send(h, "payment.confirmed", id, "evt_confirm_ord1")).status).toBe(200);
    // S-1/S-2: HCG Payments' record: ends 24:00 CET on Monday 1 November (not 15 × 24 h, which would end 1 h early across
    // the DST change, on a Sunday); deliver_after = ends_at + its 60-minute margin.
    expect(row(h, id)).toMatchObject({ status: "payment_confirmed", withdrawal_last_day: "2027-11-01", withdrawal_ends_at: Date.parse("2027-11-01T23:00:00Z"), deliver_after: Date.parse("2027-11-02T00:00:00Z") });
    at(h, "2027-11-01T23:30:00Z");
    expect(await h.app.guest.preorderRelease()).toBe(0); // the statutory end has passed, the margin has not
    at(h, "2027-11-02T00:00:00Z");
    expect(h.app.guest.releaseDue()).toBe(0); // S-3: not by the Store's date alone
    expect(await h.app.guest.preorderRelease()).toBe(0); // may_deliver still false
    expect(row(h, id).delivery_hold_reason).toBe("payments_not_authorized"); // recorded: HCG Payments does not authorize yet
    expect(await body(await send(h, "fulfilment.due", id, "evt_due_ord_early"))).toMatchObject({ outcome: "ignored" });
    expect(licences(id)).toBe(0);
    stub.s.view = { ...stub.s.view!, may_deliver: true };
    expect(await body(await send(h, "fulfilment.due", id, "evt_due_ord1"))).toMatchObject({ outcome: "delivered" });
    expect(row(h, id).status).toBe("fulfilled");
    expect(licences(id)).toBe(1);
    expect(await h.app.guest.preorderRelease()).toBe(0); // once
  });
});

describe("founder decisions of 15 Dec 2026: A1 for pre-orders and customer self-service cancellation (simulated HCG Payments)", () => {
  const code = (hh: Harness, email: string) =>
    /\n {4}(\d{8})\n/.exec(capturedMail(hh.cfg, hh.db, email).filter((m) => m.template === "recovery-code").at(-1)!.body)![1]!;
  async function recover(hh: Harness, c: Client, email: string) {
    const k = await body(await c.post("/api/v1/recovery/start", { email }));
    expect((await c.post("/api/v1/recovery/verify", { challengeId: k.challengeId, code: code(hh, email) })).status).toBe(200);
  }

  it("the consent to delivery at release inside the withdrawal period is optional, both-or-neither, recorded, and then the right lapses on delivery", async () => {
    h = await start();
    const c = h.anonymous();
    const half = await order(c, { delivery: { ...AT_RELEASE, consent: true } });
    expect(half.status).toBe(400);
    expect((await body(half)).error.code).toBe("consent_incomplete");
    const r = await order(c, { delivery: { ...AT_RELEASE, consent: true, withdrawalAcknowledgement: true } });
    expect(r.status).toBe(201);
    const o = await body(r);
    await payVia(c, o.checkoutUrl);
    const consents = (h.db.prepare("SELECT consent_id FROM order_consents WHERE order_id = ? ORDER BY consent_id").all(o.orderId) as Json[]).map((x) => x.consent_id);
    expect(consents).toEqual(["preorder-acknowledgement", "preorder-early-delivery", "terms-acceptance", "withdrawal-acknowledgement"]);
    const sent = JSON.parse((h.db.prepare("SELECT request FROM simulated_payment_requests").get() as Json).request);
    expect(sent.terms).toMatchObject({ delivery_consent: true, delivery_mode: "at-release" });
    expect(row(h, o.orderId)).toMatchObject({ deliver_after: null, status: "payment_confirmed" });
    const receipt = capturedMail(h.cfg, h.db, "player@example.test").find((m) => m.template === "receipt")!;
    expect(receipt.body).toContain("You expressly asked for delivery at release");
    // Released inside the withdrawal period: delivered at once, at the customer's express request.
    release(h);
    expect(h.app.guest.releaseDue()).toBe(1);
    const w = await body(await c.post(`/api/v1/orders/${o.orderId}/withdrawal`, { confirm: true }));
    expect(w.rightStatus).toBe("lapsed_on_delivery_with_consent");
  });

  it("a delivery held for the withdrawal period may end after the long-stop: released in time, so delivered and never refunded", async () => {
    h = await start();
    at(h, "2027-03-20T10:00:00Z"); // the regular offer; long-stop 2027-03-31T22:00Z
    const c = h.anonymous();
    const r = await order(c, { email: "late-buyer@example.test", offer: STANDARD });
    expect(r.status).toBe(201);
    const o = (await body(r)) as { orderId: string; checkoutUrl: string };
    await payVia(c, o.checkoutUrl);
    at(h, "2027-03-25T10:00:00Z");
    release(h);
    expect(h.app.guest.releaseDue()).toBe(0); // held: inside the customer's withdrawal period
    at(h, "2027-04-01T06:00:00Z");
    expect(await h.app.guest.preorderLongStop()).toBe(0); // released before the long-stop: not refunded
    expect(row(h, o.orderId)).toMatchObject({ preorder_cancel: null, status: "payment_confirmed" });
    h.clock.t = row(h, o.orderId).deliver_after;
    expect(h.app.guest.releaseDue()).toBe(1);
    expect(row(h, o.orderId).status).toBe("fulfilled");
  });

  it("cancellation needs proof of ownership: another browser gets nothing; email recovery (no account) and the claimed HCG Connect account can cancel; never twice", async () => {
    h = await start();
    const buyer = h.anonymous();
    const o = await preorder(h, buyer, "owner@example.test");
    // An order ID alone authorises nothing.
    const stranger = h.anonymous();
    expect((await stranger.post(`/api/v1/orders/${o.orderId}/cancel-preorder`, { confirm: true })).status).toBe(404);
    const mallory = await h.signIn({ sub: "user-mallory", email: "mallory@example.test" });
    expect((await mallory.post(`/api/v1/orders/${o.orderId}/cancel-preorder`, { confirm: true })).status).toBe(404);
    // A guest on a new device proves ownership with the emailed code; no HCG Connect account is needed.
    const phone = h.anonymous();
    await recover(h, phone, "owner@example.test");
    expect((await phone.post(`/api/v1/orders/${o.orderId}/cancel-preorder`, {})).status).toBe(400); // explicit confirmation
    const first = await phone.post(`/api/v1/orders/${o.orderId}/cancel-preorder`, { confirm: true });
    expect(first.status).toBe(202);
    expect((await phone.post(`/api/v1/orders/${o.orderId}/cancel-preorder`, { confirm: true })).status).toBe(202);
    // Exactly one refund at HCG Payments (keyed preorder-cancel:<store order id>).
    const refunds = JSON.parse((h.db.prepare("SELECT refunds FROM simulated_payment_requests").get() as Json).refunds) as Json[];
    expect(refunds.map((x) => x.key)).toEqual([`preorder-cancel:${o.orderId}`]);
    expect(row(h, o.orderId)).toMatchObject({ status: "refunded", preorder_cancel: "completed", preorder_cancel_reason: "customer" });
    const mails = capturedMail(h.cfg, h.db, "owner@example.test").map((m) => m.template);
    expect(mails).toContain("preorder-cancelled");
    expect(mails).toContain("refund-confirmed");
    const view = await body(await phone.get(`/api/v1/orders/${o.orderId}`));
    expect(view).toMatchObject({ status: "refunded", refund: { status: "full", amount: 69900 }, preorder: { cancellation: "completed", cancellable: false } });

    // An HCG Connect account holder who claimed a pre-order cancels it from their signed-in session.
    const o2 = await preorder(h, h.anonymous(), "dana@example.test");
    const dana = await h.signIn({ sub: "user-dana", email: "dana@example.test" });
    await recover(h, dana, "dana@example.test");
    expect(await body(await dana.post("/api/v1/claims", { consent: true, consentVersion: "claim-consent-2026-12-13" }))).toMatchObject({ status: "claimed" });
    const danaElsewhere = await h.signIn({ sub: "user-dana", email: "dana@example.test" }); // no purchase or recovery cookie
    expect((await danaElsewhere.post(`/api/v1/orders/${o2.orderId}/cancel-preorder`, { confirm: true })).status).toBe(202);
    expect(row(h, o2.orderId).preorder_cancel).not.toBeNull();
  });

  it("a withdrawal notice on an undelivered pre-order cancels it with a full refund (nothing left pending)", async () => {
    h = await start();
    const c = h.anonymous();
    const o = await preorder(h, c);
    const r = await c.post(`/api/v1/orders/${o.orderId}/withdrawal`, { confirm: true });
    expect(r.status).toBe(202);
    expect(await body(r)).toMatchObject({ cancellation: "completed" });
    expect(row(h, o.orderId)).toMatchObject({ status: "refunded", withdrawal_requested_at: null });
  });

  it("an unpaid checkout is never reused with a different consent choice", async () => {
    h = await start();
    const c = h.anonymous();
    const first = await order(c);
    expect(first.status).toBe(201);
    const again = await order(c, { delivery: { ...AT_RELEASE, consent: true, withdrawalAcknowledgement: true } });
    expect(again.status).toBe(409);
    expect((await body(again)).error.code).toBe("open_checkout_other_choice");
    const same = await order(c);
    expect(await body(same)).toMatchObject({ reused: true });
  });
});
