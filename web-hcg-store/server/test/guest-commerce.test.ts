// @vitest-environment node
/**
 * Guest commerce, secure fulfilment and the HCG Payments contract (docs/GUEST-COMMERCE.md,
 * docs/contracts/hcg-store-payments-v1.md, docs/contracts/hcg-license-v1.md). Mission STORE-COMMERCE-002 §15.
 *
 * Synthetic data only. Payments go through the SIMULATED HCG Payments gateway, whose events are signed and delivered
 * through the same verification path real HCG Payments events use. No money moves; no live provider is contacted.
 */
import { createHash, createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseStoreConfig } from "../src/config";
import { verifyLicense, type LicensePayload } from "../src/licensing";
import { capturedMail } from "../src/mailer";
import { signServiceRequest, STORE_PAYMENTS_CONTRACT } from "../src/payments-contract";
import { buy, Client, FILES, ROOT, startHarness, type Harness, type HarnessOptions } from "./harness";

// These suites exercise account linking, so it is switched on here (St-7: off by default).
const GUEST_ENV = { HCG_STORE_GUEST_COMMERCE: "test", HCG_STORE_GUEST_PAYMENTS: "simulated", HCG_STORE_GUEST_CLAIMS: "enabled" };
// 1 January 2027 00:00 Europe/Oslo (the Founding Player boundary).
const BOUNDARY = "2027-01-01T00:00:00+01:00";
const BOUNDARY_MS = Date.parse(BOUNDARY);
const base = { productId: "fixture-quasar-shell", centralProductId: "fixture.quasar.shell", kind: "one-time", interval: null, currency: "NOK", testOnly: true, status: "approved-for-sale", systemRequirements: ["macOS 14 or later (TEST)"] } as const;
const tax = { jurisdiction: "NO", rateBasisPoints: 2500, inclusive: true, label: "MVA" };
const licence = { type: "perpetual", updates: "all", major: null };
const FOUNDING = { ...base, id: "fixture-guest-founding-test", editionId: "unleashed", title: "Founding (TEST)", unitAmount: 69900, grants: [{ edition: "unleashed" }], availableUntil: BOUNDARY, customerTypes: ["guest", "connected"], tax, licence };
const REGULAR = { ...base, id: "fixture-guest-regular-test", editionId: "unleashed", title: "Regular (TEST)", unitAmount: 99900, grants: [{ edition: "unleashed" }], availableFrom: BOUNDARY, customerTypes: ["guest", "connected"], tax, licence };
const STANDARD = { ...base, id: "fixture-guest-standard-test", editionId: "standard", title: "Standard (TEST)", unitAmount: 29900, grants: [{ edition: "standard" }], customerTypes: ["guest"], tax, licence };
const UNLEASHED_FILE = "fixture-quasar-unleashed-1-0-0-arm64";
const STANDARD_FILE = "fixture-quasar-standard-1-0-0";

let h: Harness | undefined;
afterEach(async () => {
  await h?.stop();
  h = undefined;
});

const start = (opts: HarnessOptions = {}) => startHarness({ extraOffers: [FOUNDING, REGULAR, STANDARD], ...opts, env: { ...GUEST_ENV, ...opts.env } });
const terms = (h: Harness) => ({ version: h.cfg.guestCommerce.termsVersion, accepted: true });
type Json = Record<string, any>;
const body = async (r: Response) => (await r.json()) as Json;

async function order(h: Harness, c: Client, offer: { id: string; unitAmount: number; currency: string }, email = "guest@example.test") {
  return c.post("/api/v1/orders", { offerId: offer.id, email, quote: { amount: offer.unitAmount, currency: offer.currency }, terms: terms(h), deliveryConsent: true });
}

/** Creates an order and pays it on the simulated HCG Payments page, as a browser would. */
async function purchase(h: Harness, c: Client, offer = FOUNDING, email = "guest@example.test", outcome: "pay" | "fail" | "cancel" = "pay") {
  const r = await order(h, c, offer, email);
  expect(r.status).toBe(201);
  const o = await body(r);
  expect((await c.get(o.checkoutUrl)).status).toBe(200);
  const done = await c.request(o.checkoutUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: `outcome=${outcome}` });
  expect(done.status).toBe(302);
  expect(done.headers.get("location")).toContain(`/purchase/complete?order=${o.orderId}`);
  return o as { orderId: string; reference: string; checkoutUrl: string };
}

const paymentRequestOf = (h: Harness, orderId: string) => (h.db.prepare("SELECT payment_request_id FROM orders WHERE id = ?").get(orderId) as { payment_request_id: string }).payment_request_id;
const count = (h: Harness, table: string, orderId: string) => (h.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE order_id = ?`).get(orderId) as { n: number }).n;

async function keys(c: Client) {
  const k = await body(await c.get("/api/public/v1/licences/keys"));
  return Object.fromEntries((k.keys as Json[]).map((j) => [j.kid, createPublicKey({ key: j as any, format: "jwk" })]));
}

async function signedEvent(h: Harness, event: Json, secret: Buffer = h.cfg.guestCommerce.eventsSecret!) {
  const raw = JSON.stringify(event);
  const headers = { "content-type": "application/json", ...signServiceRequest(secret, "hcg-payments", "POST", "/api/s2s/v1/payments/events", raw, h.clock.now()) };
  return { raw, headers, send: () => fetch(h!.origin + "/api/s2s/v1/payments/events", { method: "POST", headers, body: raw }) };
}

describe("guest checkout", () => {
  it("is off unless enabled, and cannot be enabled outside test mode", async () => {
    h = await startHarness({ extraOffers: [FOUNDING] });
    const r = await order(h, h.anonymous(), FOUNDING);
    expect(r.status).toBe(403);
    expect((await body(r)).error.code).toBe("guest_checkout_not_available");
    expect((await body(await h.anonymous().get("/api/v1/health"))).guestCommerce).toBe("disabled");
    expect(() => parseStoreConfig({ ...process.env, HCG_STORE_MODE: "production", HCG_STORE_GUEST_COMMERCE: "test" } as Record<string, string>)).toThrow();
  });

  it("sells to a guest with an email address only: no HCG account, no sign-in, verified fulfilment, offline licence", async () => {
    h = await start();
    const guest = h.anonymous();
    const o = await purchase(h, guest);
    const view = await body(await guest.get(`/api/v1/orders/${o.orderId}`));
    expect(view).toMatchObject({ status: "fulfilled", reference: o.reference, customerType: "guest", amount: 69900, currency: "NOK", taxAmount: 13980, entitlement: "active", access: "purchase", claimed: false });
    expect(view.downloads.map((d: Json) => d.artifactId)).toEqual([UNLEASHED_FILE]);
    // No HCG Connect session, account or central grant was created.
    expect((h.db.prepare("SELECT COUNT(*) AS n FROM sessions").get() as { n: number }).n).toBe(0);
    expect((h.db.prepare("SELECT COUNT(*) AS n FROM test_entitlements").get() as { n: number }).n).toBe(0);
    // The licence verifies offline with the published key, for exactly this product and edition.
    const check = verifyLicense(view.licence.token, { keys: await keys(guest), now: h.clock.now(), product: "fixture-quasar-shell", edition: "unleashed", acceptTest: true });
    expect(check.valid).toBe(true);
    const payload = (check as { payload: LicensePayload }).payload;
    expect(payload).toMatchObject({ typ: "perpetual", pref: o.reference, exp: null, mode: "test" });
    expect(JSON.stringify(payload)).not.toContain("guest@example.test");
    // The download: a short-lived grant for this browser, then the file itself.
    const g = await body(await guest.post(`/api/v1/orders/${o.orderId}/downloads`, { artifactId: UNLEASHED_FILE }));
    const file = await guest.get(g.url);
    expect(file.status).toBe(200);
    expect(file.headers.get("referrer-policy")).toBe("no-referrer");
    expect(file.headers.get("cache-control")).toContain("no-store");
    expect(Buffer.from(await file.arrayBuffer()).equals(FILES["quasar/unleashed-1.0.0-arm64.deb"])).toBe(true);
    // Resume: a byte range of the same grant.
    const part = await guest.get(g.url, { headers: { range: "bytes=0-9" } });
    expect(part.status).toBe(206);
    // The email is sealed at rest.
    const row = h.db.prepare("SELECT email_sealed, email_hash FROM guest_customers").get() as { email_sealed: string; email_hash: string };
    expect(row.email_sealed).not.toContain("guest@example.test");
    expect(row.email_hash).not.toContain("guest");
  });

  it("without a legal document set (test only), the receipt says so instead of an empty document list or a missing consent time", async () => {
    h = await start();
    const o = await purchase(h, h.anonymous(), FOUNDING, "rita@example.test");
    const receipt = capturedMail(h.cfg, h.db, "rita@example.test").find((m) => m.template === "receipt")!;
    expect(receipt.body).toContain(`No legal document set is configured (test only). Terms version: ${h.cfg.guestCommerce.termsVersion}`);
    expect(receipt.body).not.toContain("(—)");
    expect(receipt.body).toContain(o.reference);
  });

  it("refuses a client-supplied price, unknown fields, unaccepted terms and missing delivery consent", async () => {
    h = await start();
    const c = h.anonymous();
    const cheap = await c.post("/api/v1/orders", { offerId: FOUNDING.id, email: "a@example.test", quote: { amount: 100, currency: "NOK" }, terms: terms(h), deliveryConsent: true });
    expect(cheap.status).toBe(409);
    const cheapBody = await body(cheap);
    expect(cheapBody.error.code).toBe("price_changed");
    expect(cheapBody.offer.amount).toBe(69900);
    const extra = await c.post("/api/v1/orders", { offerId: FOUNDING.id, email: "a@example.test", quote: { amount: 69900, currency: "NOK" }, terms: terms(h), deliveryConsent: true, amount: 1, taxAmount: 0, edition: "*" });
    expect(extra.status).toBe(400);
    const currency = await c.post("/api/v1/orders", { offerId: FOUNDING.id, email: "a@example.test", quote: { amount: 69900, currency: "EUR" }, terms: terms(h), deliveryConsent: true });
    expect(currency.status).toBe(409);
    const noTerms = await c.post("/api/v1/orders", { offerId: FOUNDING.id, email: "a@example.test", quote: { amount: 69900, currency: "NOK" }, terms: { version: "old", accepted: true }, deliveryConsent: true });
    expect((await body(noTerms)).error.code).toBe("terms_changed");
    const noConsent = await c.post("/api/v1/orders", { offerId: FOUNDING.id, email: "a@example.test", quote: { amount: 69900, currency: "NOK" }, terms: terms(h), deliveryConsent: false });
    expect(noConsent.status).toBe(400);
    const badEmail = await c.post("/api/v1/orders", { offerId: FOUNDING.id, email: "not-an-email", quote: { amount: 69900, currency: "NOK" }, terms: terms(h), deliveryConsent: true });
    expect(badEmail.status).toBe(400);
    const crossSite = await c.post("/api/v1/orders", { offerId: FOUNDING.id, email: "a@example.test", quote: { amount: 69900, currency: "NOK" }, terms: terms(h), deliveryConsent: true }, { sameOrigin: false, headers: { origin: "https://evil.example" } });
    expect(crossSite.status).toBe(403);
    expect((h.db.prepare("SELECT COUNT(*) AS n FROM orders").get() as { n: number }).n).toBe(0);
  });

  it("never sells an offer for connected customers only, or announced offers, to guests", async () => {
    h = await start({ extraOffers: [FOUNDING, { ...STANDARD, id: "fixture-connected-only-test", customerTypes: ["connected"] }] });
    const r = await h.anonymous().post("/api/v1/orders", { offerId: "fixture-connected-only-test", email: "a@example.test", quote: { amount: 29900, currency: "NOK" }, terms: terms(h), deliveryConsent: true });
    expect(r.status).toBe(404);
  });

  it("keeps the shipped LifeOS offers non-purchasable (announced, tax and licence undecided)", async () => {
    const shipped = JSON.parse(readFileSync(join(ROOT, "server/data/offers.json"), "utf8")).offers as object[];
    h = await startHarness({ shippedCatalogue: true, offers: shipped, env: GUEST_ENV });
    const listed = await body(await h.anonymous().get("/api/v1/guest-checkout/offers?product=hcg-lifeos"));
    expect(listed.offers.length).toBeGreaterThan(0);
    expect(listed.offers.every((o: Json) => o.purchasable === false)).toBe(true);
    const r = await h.anonymous().post("/api/v1/orders", { offerId: "lifeos-founding-player", email: "a@example.test", quote: { amount: 69900, currency: "NOK" }, terms: terms(h), deliveryConsent: true });
    expect(r.status).toBe(404);
  });
});

describe("Founding Player boundary (server clock, 1 January 2027 00:00 Europe/Oslo)", () => {
  const to = (h: Harness, deltaMs: number) => h.clock.advance((BOUNDARY_MS + deltaMs - h.clock.now()) / 1000);

  it("refuses the introductory offer from the boundary and sells the regular price instead", async () => {
    h = await start();
    to(h, 0);
    const ended = await order(h, h.anonymous(), FOUNDING);
    expect(ended.status).toBe(410);
    expect((await body(ended)).error.code).toBe("offer_ended");
    expect((await order(h, h.anonymous(), REGULAR)).status).toBe(201);
  });

  it("honours the locked price of a checkout started before the boundary and paid after it", async () => {
    h = await start();
    to(h, -10 * 60_000);
    const c = h.anonymous();
    const o = await body(await order(h, c, FOUNDING));
    to(h, 10 * 60_000); // 00:10, inside the order's 30-minute payment window
    await h.app.guest.simulated!.act(paymentRequestOf(h, o.orderId), "pay");
    const view = await body(await c.get(`/api/v1/orders/${o.orderId}`));
    expect(view).toMatchObject({ status: "fulfilled", amount: 69900, latePayment: false });
  });

  it("expires an unpaid order after its window, and still fulfils (flagged) a verified payment that arrives late", async () => {
    h = await start();
    to(h, -10 * 60_000);
    const c = h.anonymous();
    const o = await body(await order(h, c, FOUNDING));
    // The reservation is 30 minutes (agreed with HCG Payments, docs/handoffs/LIFEOS-FOUNDING-CONTRACT-AGREEMENT.md). This offer carries no licence
    // entitlements, so a late payment is honoured and flagged (only founding entitlement offers are refunded, B6).
    to(h, 19 * 60_000);
    expect((await body(await c.get(`/api/v1/orders/${o.orderId}`))).status).toBe("awaiting_payment");
    to(h, 20 * 60_000);
    expect((await body(await c.get(`/api/v1/orders/${o.orderId}`))).status).toBe("expired");
    to(h, 21 * 60_000); // the money is confirmed a minute after the reservation ended
    await h.app.guest.simulated!.act(paymentRequestOf(h, o.orderId), "pay");
    const view = await body(await c.get(`/api/v1/orders/${o.orderId}`));
    expect(view).toMatchObject({ status: "fulfilled", amount: 69900, latePayment: true });
  });
});

describe("completion page and ownership", () => {
  it("a copied completion URL or order ID grants nothing in another browser", async () => {
    h = await start();
    const alice = h.anonymous();
    const o = await purchase(h, alice);
    const other = h.anonymous();
    const r = await other.get(`/api/v1/orders/${o.orderId}`);
    expect(r.status).toBe(404);
    expect(JSON.stringify(await body(r))).not.toContain(o.reference);
    expect((await other.post(`/api/v1/orders/${o.orderId}/downloads`, { artifactId: UNLEASHED_FILE })).status).toBe(404);
    // Another guest's purchase cookie does not open Alice's order either (cross-customer).
    const bob = h.anonymous();
    await purchase(h, bob, FOUNDING, "bob@example.test");
    expect((await bob.get(`/api/v1/orders/${o.orderId}`)).status).toBe(404);
    // A guessed order ID looks exactly like an unknown one.
    expect((await alice.get("/api/v1/orders/ord_AAAAAAAAAAAAAAAAAAAAAA")).status).toBe(404);
  });

  it("returning from checkout is not payment: nothing is fulfilled until HCG Payments confirms", async () => {
    h = await start();
    const c = h.anonymous();
    const o = await body(await order(h, c, FOUNDING));
    // The browser lands on the success destination without paying.
    const view = await body(await c.get(`/api/v1/orders/${o.orderId}`));
    expect(view.status).toBe("awaiting_payment");
    expect(view.licence).toBeNull();
    expect(view.downloads).toEqual([]);
    expect((await c.post(`/api/v1/orders/${o.orderId}/downloads`, { artifactId: UNLEASHED_FILE })).status).toBe(403);
  });

  it("a declined payment is not fulfilled", async () => {
    h = await start();
    const c = h.anonymous();
    const o = await purchase(h, c, FOUNDING, "x@example.test", "fail");
    expect(await body(await c.get(`/api/v1/orders/${o.orderId}`))).toMatchObject({ status: "payment_failed", licence: null });
  });
});

describe("protected downloads", () => {
  it("refuses another product edition's file", async () => {
    h = await start();
    const c = h.anonymous();
    const o = await purchase(h, c);
    const r = await c.post(`/api/v1/orders/${o.orderId}/downloads`, { artifactId: STANDARD_FILE });
    expect(r.status).toBe(403);
    expect((await c.post(`/api/v1/orders/${o.orderId}/downloads`, { artifactId: "../../etc/passwd" })).status).toBe(403);
  });

  it("a download grant is bound to the browser, expires after 10 minutes and has limited uses", async () => {
    h = await start();
    const c = h.anonymous();
    const o = await purchase(h, c);
    const g = await body(await c.post(`/api/v1/orders/${o.orderId}/downloads`, { artifactId: UNLEASHED_FILE }));
    // Copied to another browser: refused, and indistinguishable from a wrong link.
    expect((await h.anonymous().get(g.url)).status).toBe(404);
    for (let i = 0; i < 8; i++) expect((await c.get(g.url, { headers: { range: "bytes=0-0" } })).status).toBe(206);
    expect((await c.get(g.url)).status).toBe(410);
    const g2 = await body(await c.post(`/api/v1/orders/${o.orderId}/downloads`, { artifactId: UNLEASHED_FILE }));
    h.clock.advance(10 * 60 + 1);
    const expired = await c.get(g2.url);
    expect(expired.status).toBe(410);
    expect((await body(expired)).error.code).toBe("download_expired");
    // Only hashes of grants are stored.
    const tokenPart = g2.url.split("/").pop();
    expect(JSON.stringify(h.db.prepare("SELECT * FROM guest_download_grants").all())).not.toContain(tokenPart);
  });

  it("RA-S3: records each grant and each file served (grant id, time, SHA-256), durably and without the token", async () => {
    h = await start();
    const c = h.anonymous();
    const o = await purchase(h, c);
    const g = await body(await c.post(`/api/v1/orders/${o.orderId}/downloads`, { artifactId: UNLEASHED_FILE }));
    expect((await c.get(g.url)).status).toBe(200);
    expect((await c.get(g.url, { headers: { range: "bytes=0-0" } })).status).toBe(206);
    const events = () => (h!.db.prepare("SELECT at, cause, detail FROM order_events WHERE order_id = ? AND cause IN ('download_granted', 'download_served') ORDER BY id").all(o.orderId) as { at: number; cause: string; detail: string }[]).map((e) => ({ ...e, detail: JSON.parse(e.detail) }));
    const ev = events();
    expect(ev.map((e) => e.cause)).toEqual(["download_granted", "download_served", "download_served"]);
    const grant = ev[0]!.detail.grant;
    expect(grant).toMatch(/^dlg_[0-9a-f]{24}$/);
    for (const e of ev) expect(e.detail).toMatchObject({ grant, artifact: UNLEASHED_FILE, sha256: g.sha256 });
    expect(ev.slice(1).map((e) => [e.detail.redemption, e.detail.range])).toEqual([[1, false], [2, true]]);
    expect(g.sha256).toMatch(/^[0-9a-f]{64}$/);
    // The grant row is cleaned up a day after it expires; the record stays, and never holds the token.
    h.clock.advance(2 * 24 * 3600);
    await c.post(`/api/v1/orders/${o.orderId}/downloads`, { artifactId: UNLEASHED_FILE });
    expect(h.db.prepare("SELECT 1 FROM guest_download_grants WHERE token_hash = ?").get(createHash("sha256").update(g.url.split("/").pop()).digest("hex"))).toBeUndefined();
    expect(events().filter((e) => e.detail.grant === grant)).toHaveLength(3);
    expect(JSON.stringify(events())).not.toContain(g.url.split("/").pop());
  });
});

describe("HCG Payments events (hcg.store-payments/1)", () => {
  async function awaiting(h: Harness) {
    const c = h.anonymous();
    const o = await body(await order(h, c, FOUNDING));
    return { c, orderId: o.orderId as string, pr: paymentRequestOf(h, o.orderId) };
  }
  const confirmed = (orderId: string, pr: string, id = "evt_forged_000001") => ({
    contract: STORE_PAYMENTS_CONTRACT, event_id: id, type: "payment.confirmed", occurred_at: "2026-11-15T12:00:00Z", mode: "test", store_order_id: orderId, payment_request_id: pr,
  });

  it("refuses forged confirmations: unsigned, wrongly signed, stale, from another client, or not confirmed by HCG Payments", async () => {
    h = await start();
    const { c, orderId, pr } = await awaiting(h);
    const ev = confirmed(orderId, pr);
    const unsigned = await fetch(h.origin + "/api/s2s/v1/payments/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(ev) });
    expect(unsigned.status).toBe(401);
    expect((await (await signedEvent(h, ev, Buffer.alloc(32, 7))).send()).status).toBe(401);
    const stale = await signedEvent(h, ev);
    h.clock.advance(301);
    expect((await stale.send()).status).toBe(401);
    h.clock.advance(-301);
    const raw = JSON.stringify(ev);
    const otherClient = await fetch(h.origin + "/api/s2s/v1/payments/events", { method: "POST", headers: { "content-type": "application/json", ...signServiceRequest(h.cfg.guestCommerce.eventsSecret!, "someone-else", "POST", "/api/s2s/v1/payments/events", raw, h.clock.now()) }, body: raw });
    expect(otherClient.status).toBe(401);
    // Correctly signed, but HCG Payments does not report the payment as succeeded: nothing is fulfilled.
    const notPaid = await (await signedEvent(h, ev)).send();
    expect(notPaid.status).toBe(409);
    expect((await body(notPaid)).error.code).toBe("not_confirmed");
    // Another contract version is refused; additive fields within /1 are accepted but never trusted.
    const v2 = await (await signedEvent(h, { ...ev, event_id: "evt_v2_000000001", contract: "hcg.store-payments/2" })).send();
    expect(v2.status).toBe(400);
    expect((await body(v2)).error.code).toBe("unsupported_contract");
    const additive = await (await signedEvent(h, { ...ev, event_id: "evt_add_00000001", amount: 1, payment_request_status: "succeeded", future_field: true })).send();
    expect((await body(additive)).error.code).toBe("not_confirmed");
    // A live-mode event is refused by a test-mode Store.
    expect((await (await signedEvent(h, { ...ev, event_id: "evt_live_00000001", mode: "live" })).send()).status).toBe(422);
    // An event for another order's payment request is refused.
    expect((await (await signedEvent(h, { ...ev, event_id: "evt_other_0000001", payment_request_id: "spr_AAAAAAAAAAAAAAAA" })).send()).status).toBe(404);
    expect((await body(await c.get(`/api/v1/orders/${orderId}`))).status).toBe("awaiting_payment");
    expect(count(h, "licences", orderId)).toBe(0);
  });

  it("replayed and duplicate payment notifications issue one entitlement and one licence", async () => {
    h = await start();
    const { c, orderId, pr } = await awaiting(h);
    const sent = await h.app.guest.simulated!.act(pr, "pay", { send: false });
    const first = await signedEvent(h, sent);
    expect((await first.send()).status).toBe(200);
    // The identical request again (same nonce): a replay.
    const replay = await fetch(h.origin + "/api/s2s/v1/payments/events", { method: "POST", headers: first.headers, body: first.raw });
    expect(replay.status).toBe(401);
    expect((await body(replay)).error.code).toBe("replayed");
    // The same event redelivered with a new signature: recognised as a duplicate.
    const again = await (await signedEvent(h, sent)).send();
    expect(await body(again)).toEqual({ outcome: "duplicate" });
    // A second, distinct confirmation for the same order (duplicate notification from the provider).
    const second = await (await signedEvent(h, { ...sent, event_id: "evt_second_confirm" })).send();
    expect((await body(second)).outcome).toBe("already_confirmed");
    expect(count(h, "store_entitlements", orderId)).toBe(1);
    expect(count(h, "licences", orderId)).toBe(1);
    expect((await body(await c.get(`/api/v1/orders/${orderId}`))).status).toBe("fulfilled");
  });

  it("payment success with fulfilment failure: the payment is kept, fulfilment is retried, nothing is charged twice", async () => {
    let fail = true;
    h = await start({ guestHooks: { beforeFulfil: () => { if (fail) throw new Error("simulated_fulfilment_outage"); } } });
    const { c, orderId, pr } = await awaiting(h);
    await h.app.guest.simulated!.act(pr, "pay");
    const row = h.db.prepare("SELECT status, verified_payment_event_id, fulfilment_error FROM orders WHERE id = ?").get(orderId) as Json;
    expect(row).toMatchObject({ status: "fulfillment_pending", fulfilment_error: "simulated_fulfilment_outage" });
    expect(row.verified_payment_event_id).toBeTruthy();
    fail = false;
    // The completion page retries fulfilment safely.
    expect((await body(await c.get(`/api/v1/orders/${orderId}`))).status).toBe("fulfilled");
    expect(count(h, "licences", orderId)).toBe(1);
    expect((h.db.prepare("SELECT COUNT(*) AS n FROM simulated_payment_requests").get() as { n: number }).n).toBe(1);
    const history = (h.db.prepare("SELECT to_status, cause FROM order_events WHERE order_id = ? AND cause != 'notice' ORDER BY id").all(orderId) as Json[]).map((e) => `${e.to_status}:${e.cause}`);
    expect(history).toEqual(["created:guest_checkout", "awaiting_payment:payment_request_created", "payment_confirmed:payment.confirmed", "payment_confirmed:withdrawal_recorded", "fulfillment_pending:payment_confirmed", "fulfillment_pending:fulfilment_failed", "fulfilled:fulfilment_succeeded"]);
    // The customer got the order confirmation, one delivery-failure notice, and then the separate delivery notice.
    const notices = (h.db.prepare("SELECT json_extract(detail, '$.template') AS t FROM order_events WHERE order_id = ? AND cause = 'notice' ORDER BY id").all(orderId) as Json[]).map((e) => e.t);
    expect(notices).toEqual(["receipt", "delivery-failed", "licence-delivered"]);
    // Order history is append-only.
    expect(() => h!.db.prepare("UPDATE order_events SET cause = 'x'").run()).toThrow();
  });

  it("a full refund revokes access and lists the licence as revoked; a partial refund keeps the purchase", async () => {
    h = await start();
    const c = h.anonymous();
    const o = await purchase(h, c);
    const pr = paymentRequestOf(h, o.orderId);
    await h.app.guest.simulated!.act(pr, "partial-refund");
    expect(await body(await c.get(`/api/v1/orders/${o.orderId}`))).toMatchObject({ status: "fulfilled", refund: { status: "partial", amount: 34950 }, entitlement: "active" });
    const g = await body(await c.post(`/api/v1/orders/${o.orderId}/downloads`, { artifactId: UNLEASHED_FILE }));
    await h.app.guest.simulated!.act(pr, "refund");
    const view = await body(await c.get(`/api/v1/orders/${o.orderId}`));
    expect(view).toMatchObject({ status: "refunded", refund: { status: "full", amount: 69900 }, entitlement: "revoked", licence: null, downloads: [] });
    expect((await c.get(g.url)).status).toBe(404);
    expect((await c.post(`/api/v1/orders/${o.orderId}/downloads`, { artifactId: UNLEASHED_FILE })).status).toBe(403);
    // The signed revocation list names the licence, and verifies with the published key.
    const list = await body(await c.get("/api/public/v1/licences/revocations"));
    const lic = (h.db.prepare("SELECT id FROM licences WHERE order_id = ?").get(o.orderId) as { id: string }).id;
    expect(list.revoked).toContain(lic);
    const { signature, ...unsigned } = list;
    expect(verify(null, Buffer.from(JSON.stringify(unsigned)), (await keys(c))[list.kid]!, Buffer.from(signature, "base64url"))).toBe(true);
    // The purchase record and the customer's data are kept.
    expect((h.db.prepare("SELECT COUNT(*) AS n FROM orders WHERE id = ?").get(o.orderId) as { n: number }).n).toBe(1);
  });

  it("a dispute suspends downloads; won restores them; lost revokes them", async () => {
    h = await start();
    const c = h.anonymous();
    const o = await purchase(h, c);
    const pr = paymentRequestOf(h, o.orderId);
    await h.app.guest.simulated!.act(pr, "dispute");
    expect(await body(await c.get(`/api/v1/orders/${o.orderId}`))).toMatchObject({ status: "disputed", entitlement: "suspended", downloads: [] });
    expect((await c.post(`/api/v1/orders/${o.orderId}/downloads`, { artifactId: UNLEASHED_FILE })).status).toBe(403);
    await h.app.guest.simulated!.act(pr, "dispute-won");
    expect(await body(await c.get(`/api/v1/orders/${o.orderId}`))).toMatchObject({ status: "fulfilled", entitlement: "active", dispute: "won" });
    await h.app.guest.simulated!.act(pr, "dispute");
    await h.app.guest.simulated!.act(pr, "dispute-lost");
    expect(await body(await c.get(`/api/v1/orders/${o.orderId}`))).toMatchObject({ status: "disputed", entitlement: "revoked", dispute: "lost", licence: null });
  });
});

describe("guest purchase recovery", () => {
  const codeIn = (b: string) => /\n {4}(\d{8})\n/.exec(b)![1]!;

  it("answers identically for unknown addresses, and sends a single-use, expiring code to known ones", async () => {
    h = await start();
    await purchase(h, h.anonymous(), FOUNDING, "known@example.test");
    const c = h.anonymous();
    const unknown = await c.post("/api/v1/recovery/start", { email: "nobody@example.test" });
    const known = await c.post("/api/v1/recovery/start", { email: "Known@Example.test" });
    expect(unknown.status).toBe(202);
    expect(known.status).toBe(202);
    const [u, k] = [await body(unknown), await body(known)];
    expect(Object.keys(u).sort()).toEqual(Object.keys(k).sort());
    expect(u.message).toBe(k.message);
    expect(capturedMail(h.cfg, h.db, "nobody@example.test")).toEqual([]);
    const all = capturedMail(h.cfg, h.db, "known@example.test");
    expect(all.map((m) => m.template).sort()).toEqual(["licence-delivered", "receipt", "recovery-code"]);
    const mail = all.filter((m) => m.template === "recovery-code");
    // Receipts and recovery mail carry no download link or lasting credential.
    for (const m of all) expect(m.body).not.toContain("/api/v1/guest-downloads/");
    // The unknown address's challenge can never succeed.
    expect((await c.post("/api/v1/recovery/verify", { challengeId: u.challengeId, code: "00000000" })).status).toBe(400);
    const code = codeIn(mail[0]!.body);
    const ok = await c.post("/api/v1/recovery/verify", { challengeId: k.challengeId, code });
    expect(ok.status).toBe(200);
    // Single use.
    expect((await h.anonymous().post("/api/v1/recovery/verify", { challengeId: k.challengeId, code })).status).toBe(400);
    const list = await body(await c.get("/api/v1/recovery/purchases"));
    expect(list.purchases).toHaveLength(1);
    // A fresh download from the recovered browser.
    const view = await body(await c.get(`/api/v1/orders/${list.purchases[0].orderId}`));
    expect(view).toMatchObject({ status: "fulfilled", access: "recovery" });
    expect(view.licence.token).toMatch(/^HCGL1\./);
    const g = await body(await c.post(`/api/v1/orders/${view.orderId}/downloads`, { artifactId: UNLEASHED_FILE }));
    expect((await c.get(g.url)).status).toBe(200);
  });

  it("refuses wrong codes after five attempts, expired codes, and recovery without verification; rate-limits requests", async () => {
    h = await start();
    await purchase(h, h.anonymous(), FOUNDING, "known@example.test");
    const c = h.anonymous();
    expect((await c.get("/api/v1/recovery/purchases")).status).toBe(401);
    const k = await body(await c.post("/api/v1/recovery/start", { email: "known@example.test" }));
    const code = codeIn(capturedMail(h.cfg, h.db, "known@example.test")[0]!.body);
    for (let i = 0; i < 5; i++) expect((await c.post("/api/v1/recovery/verify", { challengeId: k.challengeId, code: code === "11111111" ? "22222222" : "11111111" })).status).toBe(400);
    expect((await c.post("/api/v1/recovery/verify", { challengeId: k.challengeId, code })).status).toBe(400);
    const k2 = await body(await c.post("/api/v1/recovery/start", { email: "known@example.test" }));
    const code2 = codeIn(capturedMail(h.cfg, h.db, "known@example.test")[0]!.body);
    h.clock.advance(15 * 60 + 1);
    expect((await c.post("/api/v1/recovery/verify", { challengeId: k2.challengeId, code: code2 })).status).toBe(400);
    await c.post("/api/v1/recovery/start", { email: "known@example.test" });
    await c.post("/api/v1/recovery/start", { email: "known@example.test" });
    await c.post("/api/v1/recovery/start", { email: "known@example.test" });
    expect((await c.post("/api/v1/recovery/start", { email: "known@example.test" })).status).toBe(429);
  });
});

describe("claiming guest purchases into HCG Connect", () => {
  async function recovered(h: Harness, c: Client, email: string) {
    const k = await body(await c.post("/api/v1/recovery/start", { email }));
    const code = /\n {4}(\d{8})\n/.exec(capturedMail(h.cfg, h.db, email)[0]!.body)![1]!;
    expect((await c.post("/api/v1/recovery/verify", { challengeId: k.challengeId, code })).status).toBe(200);
  }
  const consent = { consent: true, consentVersion: "claim-consent-2026-12-13" };

  it("needs verified email ownership AND an HCG Connect session AND explicit consent; never matches by email alone", async () => {
    h = await start();
    const g = h.anonymous();
    const o = await purchase(h, g, FOUNDING, "carol@example.test");
    // Signed in with an account whose email matches: nothing is attached.
    const carol = await h.signIn({ sub: "user-carol", email: "carol@example.test" });
    let lib = await body(await carol.get("/api/v1/library"));
    expect(lib.owned.some((e: Json) => e.productId === "fixture-quasar-shell")).toBe(false);
    expect((await carol.post("/api/v1/claims", consent)).status).toBe(401); // no recovery
    const anonRecovered = h.anonymous();
    await recovered(h, anonRecovered, "carol@example.test");
    expect((await anonRecovered.post("/api/v1/claims", consent)).status).toBe(401); // not signed in
    await recovered(h, carol, "carol@example.test");
    expect((await carol.post("/api/v1/claims", { consent: false })).status).toBe(400);
    const done = await carol.post("/api/v1/claims", consent);
    expect(done.status).toBe(200);
    expect((await body(done)).references).toEqual([o.reference]);
    lib = await body(await carol.get("/api/v1/library"));
    expect(lib.owned.some((e: Json) => e.productId === "fixture-quasar-shell" && e.editionId === "unleashed")).toBe(true);
    // Idempotent, audited, and the original order is kept as a guest order.
    expect((await body(await carol.post("/api/v1/claims", consent))).status).toBe("already_claimed_by_you");
    expect((h.db.prepare("SELECT COUNT(*) AS n FROM guest_claims").get() as { n: number }).n).toBe(1);
    expect((h.db.prepare("SELECT customer_type FROM orders WHERE id = ?").get(o.orderId) as Json).customer_type).toBe("guest");
    // The claimed purchase is visible to the account in any browser.
    const elsewhere = await h.signIn({ sub: "user-carol", email: "carol@example.test" });
    expect((await body(await elsewhere.get(`/api/v1/orders/${o.orderId}`))).access).toBe("claimed");
  });

  it("refuses a takeover: purchases claimed by one account cannot be claimed by another", async () => {
    h = await start();
    await purchase(h, h.anonymous(), FOUNDING, "dave@example.test");
    const dave = await h.signIn({ sub: "user-dave", email: "dave@example.test" });
    await recovered(h, dave, "dave@example.test");
    expect((await dave.post("/api/v1/claims", consent)).status).toBe(200);
    const mallory = await h.signIn({ sub: "user-mallory", email: "mallory@example.test" });
    await recovered(h, mallory, "dave@example.test");
    const r = await mallory.post("/api/v1/claims", consent);
    expect(r.status).toBe(409);
    const lib = await body(await mallory.get("/api/v1/library"));
    expect(lib.owned.some((e: Json) => e.productId === "fixture-quasar-shell")).toBe(false);
  });

  it("revokes the claimed account's grant when a dispute is lost", async () => {
    h = await start();
    const o = await purchase(h, h.anonymous(), FOUNDING, "frank@example.test");
    const frank = await h.signIn({ sub: "user-frank", email: "frank@example.test" });
    await recovered(h, frank, "frank@example.test");
    await frank.post("/api/v1/claims", consent);
    expect((await body(await frank.get("/api/v1/library"))).owned.some((e: Json) => e.productId === "fixture-quasar-shell")).toBe(true);
    const pr = paymentRequestOf(h, o.orderId);
    await h.app.guest.simulated!.act(pr, "dispute");
    await h.app.guest.simulated!.act(pr, "dispute-lost");
    expect((await body(await frank.get("/api/v1/library"))).owned.some((e: Json) => e.productId === "fixture-quasar-shell")).toBe(false);
  });

  it("revokes the claimed account's grant on a full refund", async () => {
    h = await start();
    const g = h.anonymous();
    const o = await purchase(h, g, FOUNDING, "erin@example.test");
    const erin = await h.signIn({ sub: "user-erin", email: "erin@example.test" });
    await recovered(h, erin, "erin@example.test");
    await erin.post("/api/v1/claims", consent);
    await h.app.guest.simulated!.act(paymentRequestOf(h, o.orderId), "refund");
    const lib = await body(await erin.get("/api/v1/library"));
    expect(lib.owned.some((e: Json) => e.productId === "fixture-quasar-shell")).toBe(false);
  });
});

describe("licences (hcg.license/1)", () => {
  it("rejects tampering, the wrong product or edition, unknown keys and test licences in production builds", async () => {
    h = await start();
    const c = h.anonymous();
    const o = await purchase(h, c);
    const token = (await body(await c.get(`/api/v1/orders/${o.orderId}`))).licence.token as string;
    const k = await keys(c);
    const opts = { keys: k, now: h.clock.now(), product: "fixture-quasar-shell", edition: "unleashed" as string | null, acceptTest: true };
    const [, payload, sig] = token.split(".");
    const forged = JSON.parse(Buffer.from(payload!, "base64url").toString());
    forged.ed = "standard";
    const tampered = `HCGL1.${Buffer.from(JSON.stringify(forged)).toString("base64url")}.${sig}`;
    expect(verifyLicense(tampered, { ...opts, edition: "standard" })).toEqual({ valid: false, reason: "bad_signature" });
    expect(verifyLicense(token, { ...opts, edition: "standard" })).toEqual({ valid: false, reason: "wrong_edition" });
    expect(verifyLicense(token, { ...opts, product: "hcg-lifeos", edition: null })).toEqual({ valid: false, reason: "wrong_product" });
    expect(verifyLicense(token, { ...opts, keys: {} })).toEqual({ valid: false, reason: "unknown_key" });
    expect(verifyLicense(token, { ...opts, acceptTest: false })).toEqual({ valid: false, reason: "test_licence" });
    expect(verifyLicense(token.slice(0, -4) + "AAAA", opts).valid).toBe(false);
    expect(verifyLicense("HCGL1.garbage", opts)).toEqual({ valid: false, reason: "malformed" });
  });
});

describe("HCG Connect customers (regression)", () => {
  it("still buy through the existing checkout, and a guest-only offer is not sold there", async () => {
    h = await start();
    const alice = await h.signIn({ sub: "user-alice", email: "alice@example.test" });
    const { start: s } = await buy(alice, "fixture-quasar-unleashed-test");
    expect(s.status).toBe(201);
    const lib = await body(await alice.get("/api/v1/library"));
    expect(lib.owned.some((e: Json) => e.productId === "fixture-quasar-shell" && e.editionId === "unleashed")).toBe(true);
    expect((await alice.post("/api/v1/checkout", { offerId: STANDARD.id })).status).toBe(404);
  });
});

describe("HCG Payments store-orders client (contract hcg.store-payments/1)", () => {
  it("signs requests, sends integer minor units, an idempotency key and destination IDs (never URLs), and rejects off-contract answers", async () => {
    const { HcgPaymentsStoreOrders, verifyServiceRequest } = await import("../src/payments-contract");
    const { openDatabase } = await import("../src/db");
    const db = openDatabase(":memory:");
    const secret = "s".repeat(40);
    const seen: { headers: Headers; body: Json; path: string }[] = [];
    let answer: Json = {};
    const fetchImpl = (async (url: string, init: RequestInit) => {
      const u = new URL(url);
      const headers = new Headers(init.headers);
      const raw = String(init.body ?? "");
      const check = verifyServiceRequest(db, Buffer.from(secret), "hcg-store", Object.fromEntries(headers), String(init.method), u.pathname, raw, Date.parse("2026-11-15T12:00:00Z"));
      expect(check).toEqual({ ok: true });
      seen.push({ headers, body: raw ? JSON.parse(raw) : {}, path: u.pathname });
      return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const client = new HcgPaymentsStoreOrders({ url: "https://payments.example.test", clientId: "hcg-store", secret }, () => Date.parse("2026-11-15T12:00:00Z"), fetchImpl);
    const input = {
      contract: STORE_PAYMENTS_CONTRACT, store_order_id: "ord_x", order_reference: "HCG-AAAA-BBBB", correlation_id: "cor_x",
      product: { store_product_id: "hcg-lifeos", store_edition_id: null, offer_id: "lifeos-founding-player", payments_product_id: null, payments_price_id: null },
      customer: { type: "guest", ref: "gst_x", email: "a@example.test" }, currency: "NOK", amount: 69900, tax: { amount: 13980, rate_basis_points: 2500, inclusive: true, jurisdiction: "NO" },
      expires_at: "2026-11-15T12:30:00.000Z", return_destinations: { success: "store.purchase-complete", cancel: "store.checkout-cancelled" }, terms: { version: "draft", delivery_consent: true },
    } as const;
    answer = { contract: STORE_PAYMENTS_CONTRACT, id: "pr_1", store_order_id: "ord_x", status: "requires_payment", amount: 69900, currency: "NOK", tax_amount: 13980, checkout_url: "https://checkout.stripe.com/c/pay/cs_test_x", expires_at: input.expires_at, mode: "test", refunded_amount: 0, dispute_status: "none" };
    const view = await client.create(input as any, "store-order:ord_x");
    expect(view.id).toBe("pr_1");
    expect(seen[0]!.path).toBe("/v1/store-orders/payment-requests");
    expect(seen[0]!.headers.get("idempotency-key")).toBe("store-order:ord_x");
    expect(seen[0]!.headers.get("x-hcg-contract")).toBe(STORE_PAYMENTS_CONTRACT);
    expect(Number.isInteger(seen[0]!.body.amount)).toBe(true);
    expect(JSON.stringify(seen[0]!.body.return_destinations)).not.toMatch(/https?:/);
    answer = { ...answer, amount: "699.00" };
    await expect(client.get("pr_1")).rejects.toMatchObject({ code: "payments_contract_mismatch" });
    db.close();
  });
});

describe("checkout redirect allow-list", () => {
  it("accepts HCG Payments' local simulated Stripe page only when its exact origin is listed, in test mode", async () => {
    const { checkoutUrlAllowed } = await import("../src/guest-commerce");
    const local = ["http://127.0.0.1:8793"];
    expect(checkoutUrlAllowed("https://checkout.stripe.com/c/pay/cs_test_x", "production", [])).toBe(true);
    expect(checkoutUrlAllowed("http://127.0.0.1:8793/c/pay/cs_test_local", "test", local)).toBe(true);
    expect(checkoutUrlAllowed("http://127.0.0.1:8793/c/pay/cs_test_local", "production", local)).toBe(false);
    expect(checkoutUrlAllowed("http://127.0.0.1:9999/c/pay/cs_test_local", "test", local)).toBe(false);
    expect(checkoutUrlAllowed("http://localhost:8793/c/pay/cs_test_local", "test", local)).toBe(false);
    expect(checkoutUrlAllowed("http://user:pw@127.0.0.1:8793/c/pay/x", "test", local)).toBe(false);
    expect(checkoutUrlAllowed("http://checkout.stripe.com/c/pay/x", "test", local)).toBe(false);
    expect(checkoutUrlAllowed("https://checkout.stripe.com.evil.example/c/pay/x", "test", local)).toBe(false);
    expect(checkoutUrlAllowed("javascript:alert(1)", "test", local)).toBe(false);
  });

  it("refuses the setting outside test mode, and anything that is not an exact origin", async () => {
    const { parseStoreConfig } = await import("../src/config");
    const base = { ...process.env, HCG_STORE_MODE: "test" } as NodeJS.ProcessEnv;
    for (const bad of ["http://127.0.0.1:8793/c/pay", "http://*.example.test", "127.0.0.1:8793", "ftp://127.0.0.1"]) {
      expect(() => parseStoreConfig({ ...base, HCG_STORE_TEST_CHECKOUT_ORIGINS: bad })).toThrow(/HCG_STORE_TEST_CHECKOUT_ORIGINS/);
    }
    expect(() => parseStoreConfig({ ...process.env, HCG_STORE_MODE: "production", HCG_STORE_TEST_CHECKOUT_ORIGINS: "http://127.0.0.1:8793" })).toThrow(/only allowed in test mode/);
  });
});
