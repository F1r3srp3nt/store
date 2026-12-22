// @vitest-environment node
/**
 * D-9 (founder approval, 22 Dec 2026): the Store's part of rf-s1/1 (HCG Payments
 * `docs/contracts/RF-S1-REFUND-NOTICES-1.md`, Gate A subset): the customer's pre-order cancellation notice is recorded
 * with the cancellation, and relayed in the body of `/cancellation`. SIMULATED HCG Payments only (TEST); nothing here
 * moves money.
 */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadLegalLibrary } from "../src/legal";
import { capturedMail } from "../src/mailer";
import { preorderRefunds } from "../src/founding-late-refunds";
import { cancellationNoticeBody, checkCancellationNotice, GatewayError, HcgPaymentsStoreOrders, type CancellationNoticeBody } from "../src/payments-contract";
import { ROOT, startHarness, type Client, type Harness } from "./harness";

type Json = Record<string, any>;
const GUEST_ENV = { HCG_STORE_GUEST_COMMERCE: "test", HCG_STORE_GUEST_PAYMENTS: "simulated", HCG_STORE_GUEST_CLAIMS: "enabled" };
const PREORDER = {
  approved: true, expectedDelivery: "2027-03-01T00:00:00+01:00", longStop: "2027-04-01T00:00:00+02:00",
  platforms: ["macOS 14 Sonoma or later (TEST)"], includedAtDelivery: ["Command Deck (TEST)"],
};
const FOUNDING = {
  productId: "hcg-lifeos", centralProductId: "hcg.lifeos", editionId: null, kind: "one-time", interval: null, currency: "NOK", grants: [{ edition: "default" }],
  status: "approved-for-sale", customerTypes: ["guest"], tax: { jurisdiction: "NO", rateBasisPoints: 0, inclusive: true, label: "No VAT" },
  systemRequirements: ["macOS 14 Sonoma or later (TEST)"], legalDocuments: ["early-access-terms"], preorder: PREORDER, testOnly: true,
  id: "lifeos-founding-player", title: "Founding Edition", unitAmount: 69900, availableFrom: null, availableUntil: "2027-01-01T00:00:00+01:00",
  licence: { type: "perpetual", updates: "all", major: null, entitlements: ["lifeos.founding-player"] },
};
const EMAIL = "player@example.test";

let h: Harness | undefined;
afterEach(async () => {
  await h?.stop();
  h = undefined;
});
const start = () => startHarness({ shippedCatalogue: true, extraOffers: [FOUNDING], env: GUEST_ENV, legal: loadLegalLibrary(join(ROOT, "legal")) });
const body = async (r: Response) => (await r.json()) as Json;
const sim = () => h!.app.guest.simulated!;
const row = (id: string) => h!.db.prepare("SELECT * FROM orders WHERE id = ?").get(id) as Json;
const notices = (orderId: string) => h!.db.prepare("SELECT * FROM refund_notices WHERE order_id = ?").all(orderId) as Json[];
const relays = (noticeId: string) => h!.db.prepare("SELECT outcome, http_status, code FROM refund_notice_relays WHERE notice_id = ? ORDER BY id").all(noticeId) as Json[];
const refunds = () => JSON.parse((h!.db.prepare("SELECT refunds FROM simulated_payment_requests").get() as Json).refunds) as Json[];
const events = (id: string, cause: string) => h!.db.prepare("SELECT detail FROM order_events WHERE order_id = ? AND cause = ?").all(id, cause) as Json[];
const cancel = (c: Client, id: string) => c.post(`/api/v1/orders/${id}/cancel-preorder`, { confirm: true });

async function preorder(c: Client, email = EMAIL) {
  const d = await body(await c.get("/api/v1/guest-checkout/offers?product=hcg-lifeos&lang=en"));
  const r = await c.post("/api/v1/orders", {
    offerId: FOUNDING.id, email, quote: { amount: FOUNDING.unitAmount, currency: "NOK" },
    terms: { version: d.legal.setId, accepted: true }, language: "en", delivery: { mode: "at-release", acknowledgement: true },
  });
  expect(r.status).toBe(201);
  const o = (await body(r)) as { orderId: string; reference: string; checkoutUrl: string };
  const p = await c.request(o.checkoutUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "outcome=pay" });
  expect(p.status).toBe(302);
  return o;
}

describe("rf-s1/1 notice on the customer's pre-order cancellation (Store, Gate A subset)", () => {
  it("records the notice with the cancellation, at the same server time, and relays it unchanged; the refund completes only on HCG Payments' signed event", async () => {
    h = await start();
    const c = h.anonymous();
    const o = await preorder(c);
    h.clock.advance(3600);
    const r = await cancel(c, o.orderId);
    expect(r.status).toBe(202);
    const ord = row(o.orderId);
    const [n] = notices(o.orderId);
    expect(n).toMatchObject({ notice_contract: "rf-s1/1", category: "cancel", form: "cancel-preorder", channel: "store-order-page", terms_version: ord.terms_version });
    expect(n!.notice_received_at).toBe(ord.preorder_cancel_requested_at);
    expect(n!.content_sha256).toBe(createHash("sha256").update(n!.content).digest("hex"));
    // The notice as the Store keeps it: the form, the order and the confirmation; no customer free text, no email address.
    expect(JSON.parse(n!.content)).toMatchObject({ form: "cancel-preorder", order_id: o.orderId, order_reference: o.reference, confirm: true, channel: "store-order-page" });
    expect(n!.content).not.toContain(EMAIL);
    const at = new Date(ord.preorder_cancel_requested_at).toISOString();
    const expected: CancellationNoticeBody = {
      notice_contract: "rf-s1/1", notice_id: n!.id, source: "store", category: "cancel", notice_received_at: at, dispatched_at: at,
      dispatch_basis: "web-form", channel: "store-order-page", content_sha256: n!.content_sha256, terms_version: ord.terms_version,
    };
    expect(JSON.parse(n!.body)).toEqual(expected);
    // Sent exactly as recorded, and accepted by HCG Payments' own field rules (played by the simulator).
    expect(sim().cancellationBodies).toEqual([expected]);
    expect(relays(n!.id)).toEqual([{ outcome: "accepted", http_status: null, code: null }]);
    expect(events(o.orderId, "preorder_cancel_requested").map((e) => JSON.parse(e.detail))).toEqual([{ reason: "customer", notice: n!.id }]);
    // The simulator's signed refund.succeeded completed it (never the 202 answer).
    expect(ord).toMatchObject({ status: "refunded", preorder_cancel: "completed" });
    expect(refunds()).toEqual([expect.objectContaining({ key: `preorder-cancel:${o.orderId}`, status: "succeeded" })]);
  });

  it("an accepted but pending refund is shown as requested, never as completed, until the provider's success is reported", async () => {
    h = await start();
    const c = h.anonymous();
    const o = await preorder(c);
    sim().simulateRefund = "pending";
    expect(await body(await cancel(c, o.orderId))).toMatchObject({ cancellation: "requested", status: "payment_confirmed" });
    const [n] = notices(o.orderId);
    expect(relays(n!.id)).toEqual([{ outcome: "accepted", http_status: null, code: null }]);
    expect(refunds()).toEqual([expect.objectContaining({ status: "requested" })]);
    // The customer's order page and the staff list both say requested.
    expect((await body(await c.get(`/api/v1/orders/${o.orderId}`))).preorder).toMatchObject({ cancellation: "requested", cancellable: false });
    expect(preorderRefunds(h.db)).toEqual([expect.objectContaining({ orderId: o.orderId, refund: "requested", notice: expect.objectContaining({ id: n!.id, relay: expect.objectContaining({ outcome: "accepted", attempts: 1 }) }) })]);
    // Received, not refunded: the acknowledgement only.
    expect(capturedMail(h.cfg, h.db, EMAIL).map((m) => m.template)).toContain("preorder-cancelled");
    expect(capturedMail(h.cfg, h.db, EMAIL).map((m) => m.template)).not.toContain("refund-confirmed");
    // The provider reports success (signed event): completed.
    await sim().act(row(o.orderId).payment_request_id, "refund");
    expect(row(o.orderId)).toMatchObject({ status: "refunded", preorder_cancel: "completed" });
  });

  it("repeated and concurrent requests are one cancellation: one notice, one relay, one refund", async () => {
    h = await start();
    const c = h.anonymous();
    const o = await preorder(c);
    sim().simulateRefund = "pending";
    const answers = await Promise.all([cancel(c, o.orderId), cancel(c, o.orderId), cancel(c, o.orderId)]);
    expect(answers.map((r) => r.status)).toEqual([202, 202, 202]);
    h.clock.advance(60);
    expect((await cancel(c, o.orderId)).status).toBe(202);
    expect(notices(o.orderId)).toHaveLength(1);
    expect(sim().cancellationBodies).toHaveLength(1);
    expect(refunds()).toHaveLength(1);
    expect(events(o.orderId, "preorder_cancel_requested")).toHaveLength(1);
  });

  it("a transient failure keeps the notice and resends the identical body later under the same key; the receipt time is never re-stamped", async () => {
    h = await start();
    const c = h.anonymous();
    const o = await preorder(c);
    sim().failCancellations.push(new GatewayError(503, "payments_unreachable", "TEST"), new GatewayError(409, "payment_being_verified", "TEST"));
    expect(await body(await cancel(c, o.orderId))).toMatchObject({ cancellation: "requested" });
    const [n] = notices(o.orderId);
    expect(relays(n!.id)).toEqual([{ outcome: "retry", http_status: 503, code: "payments_unreachable" }]);
    expect(events(o.orderId, "preorder_refund_request_failed").map((e) => JSON.parse(e.detail))).toEqual([{ code: "payments_unreachable", notice: n!.id }]);
    // Not before the gap; then the same bytes again, then accepted.
    expect(await h.app.guest.preorderNoticeRelay()).toBe(0);
    h.clock.advance(15 * 60);
    expect(await h.app.guest.preorderNoticeRelay()).toBe(1);
    expect(relays(n!.id).map((x) => x.outcome)).toEqual(["retry", "retry"]);
    h.clock.advance(15 * 60);
    expect(await h.app.guest.preorderNoticeRelay()).toBe(1);
    expect(relays(n!.id).map((x) => x.outcome)).toEqual(["retry", "retry", "accepted"]);
    expect(sim().cancellationBodies).toHaveLength(3);
    expect(new Set(sim().cancellationBodies.map((b) => JSON.stringify(b))).size).toBe(1);
    expect(sim().cancellationBodies[2]!.notice_received_at).toBe(new Date(row(o.orderId).preorder_cancel_requested_at).toISOString());
    expect(row(o.orderId)).toMatchObject({ status: "refunded", preorder_cancel: "completed" });
    expect(refunds()).toHaveLength(1);
    // Nothing left to relay.
    h.clock.advance(15 * 60);
    expect(await h.app.guest.preorderNoticeRelay()).toBe(0);
  });

  it("a refusal is escalated with every notice detail kept: no re-timing, no empty-body fallback, no retry, never shown as refunded", async () => {
    for (const refusal of [new GatewayError(422, "notice_time_invalid", "TEST"), new GatewayError(400, "invalid_notice", "TEST"), new GatewayError(403, "preorder_cancellation_not_enabled", "TEST")]) {
      h = await start();
      const c = h.anonymous();
      const o = await preorder(c);
      sim().failCancellations.push(refusal);
      expect(await body(await cancel(c, o.orderId))).toMatchObject({ cancellation: "requested", status: "payment_confirmed" });
      const [n] = notices(o.orderId);
      expect(relays(n!.id)).toEqual([{ outcome: "refused", http_status: refusal.status, code: refusal.code }]);
      expect(events(o.orderId, "refund_notice_escalated").map((e) => JSON.parse(e.detail))).toEqual([{ notice: n!.id, code: refusal.code, attempts: 1 }]);
      h.clock.advance(3600);
      expect(await h.app.guest.preorderNoticeRelay()).toBe(0);
      // One call only, with the notice: never resent, never sent without it.
      expect(sim().cancellationBodies).toEqual([JSON.parse(n!.body)]);
      expect(refunds()).toEqual([]);
      expect(preorderRefunds(h.db)).toEqual([expect.objectContaining({
        refund: "requested",
        notice: { id: n!.id, receivedAt: new Date(n!.notice_received_at).toISOString(), form: "cancel-preorder", channel: "store-order-page", contentSha256: n!.content_sha256, termsVersion: n!.terms_version, relay: expect.objectContaining({ outcome: "refused", attempts: 1, code: refusal.code }) },
      })]);
      expect((await body(await c.get(`/api/v1/orders/${o.orderId}`))).preorder).toMatchObject({ cancellation: "requested" });
      await h.stop();
      h = undefined;
    }
  });

  it("a transient failure that persists is escalated to HCG staff after the last attempt; an unexpected error counts as transient", async () => {
    h = await start();
    const c = h.anonymous();
    const o = await preorder(c);
    sim().failCancellations.push(new TypeError("TEST") as never, ...Array.from({ length: 10 }, () => new GatewayError(502, "payments_contract_mismatch", "TEST")));
    await cancel(c, o.orderId);
    const [n] = notices(o.orderId);
    for (let i = 0; i < 10; i++) {
      h.clock.advance(15 * 60);
      await h.app.guest.preorderNoticeRelay();
    }
    const out = relays(n!.id);
    expect(out).toHaveLength(8);
    expect(out[0]).toEqual({ outcome: "retry", http_status: null, code: "error" });
    expect(out.slice(1, 7).every((x) => x.outcome === "retry" && x.code === "payments_contract_mismatch")).toBe(true);
    expect(out[7]).toEqual({ outcome: "escalated", http_status: 502, code: "payments_contract_mismatch" });
    expect(events(o.orderId, "refund_notice_escalated")).toHaveLength(1);
    expect(row(o.orderId)).toMatchObject({ preorder_cancel: "requested", status: "payment_confirmed" });
  });

  it("names the channel the customer used: recovery page; a withdrawal on an undelivered pre-order is relayed as its cancellation, with the form kept", async () => {
    h = await start();
    const buyer = h.anonymous();
    const o = await preorder(buyer);
    const c = h.anonymous();
    const k = await body(await c.post("/api/v1/recovery/start", { email: EMAIL }));
    const code = /\n {4}(\d{8})\n/.exec(capturedMail(h.cfg, h.db, EMAIL).filter((m) => m.template === "recovery-code").at(-1)!.body)![1]!;
    expect((await c.post("/api/v1/recovery/verify", { challengeId: k.challengeId, code })).status).toBe(200);
    expect((await c.post(`/api/v1/orders/${o.orderId}/withdrawal`, { confirm: true })).status).toBe(202);
    const [n] = notices(o.orderId);
    expect(n).toMatchObject({ category: "cancel", form: "withdrawal", channel: "recovery-page" });
    expect(JSON.parse(n!.content)).toMatchObject({ form: "withdrawal", channel: "recovery-page" });
    expect(sim().cancellationBodies).toEqual([expect.objectContaining({ channel: "recovery-page", category: "cancel" })]);
  });

  it("the long-stop refund is HCG Payments' own rule: no customer notice is recorded or relayed", async () => {
    h = await start();
    const o = await preorder(h.anonymous());
    h.clock.t = Date.parse("2027-03-31T22:00:00Z");
    expect(await h.app.guest.preorderLongStop()).toBe(1);
    expect(notices(o.orderId)).toEqual([]);
    expect(sim().cancellationBodies).toEqual([]);
  });

  it("keeps notices and relay attempts append-only, one cancellation notice per order", async () => {
    h = await start();
    const c = h.anonymous();
    const o = await preorder(c);
    await cancel(c, o.orderId);
    const [n] = notices(o.orderId);
    expect(() => h!.db.prepare("UPDATE refund_notices SET notice_received_at = notice_received_at + 1 WHERE id = ?").run(n!.id)).toThrow(/never changed/);
    expect(() => h!.db.prepare("DELETE FROM refund_notices WHERE id = ?").run(n!.id)).toThrow(/kept/);
    expect(() => h!.db.prepare("UPDATE refund_notice_relays SET outcome = 'accepted'").run()).toThrow(/never changed/);
    expect(() => h!.db.prepare("DELETE FROM refund_notice_relays").run()).toThrow(/kept/);
    expect(() => h!.db.prepare("INSERT INTO refund_notices (id, order_id, notice_contract, category, form, channel, notice_received_at, content, content_sha256, terms_version, body, created_at) SELECT 'rfn_dup', order_id, notice_contract, category, form, channel, notice_received_at, content, content_sha256, terms_version, body, created_at FROM refund_notices WHERE id = ?").run(n!.id)).toThrow(/UNIQUE/);
  });
});

describe("rf-s1/1 body on the wire to HCG Payments", () => {
  const notice = cancellationNoticeBody({ id: "rfn_test_0001", receivedAt: Date.parse("2026-12-22T10:00:00.123Z"), channel: "store-order-page", contentSha256: "a".repeat(64), termsVersion: "set-2026-12" });

  it("sends the body as JSON, signed, under preorder-cancel:<store order id>; a refusal keeps HCG Payments' code", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    let answer: Response = new Response(JSON.stringify({ error: { code: "notice_time_invalid", message: "TEST" } }), { status: 422 });
    const fetchImpl = (async (url: string, init: RequestInit) => (seen.push({ url, init }), answer)) as unknown as typeof fetch;
    const client = new HcgPaymentsStoreOrders({ url: "https://payments.example.test", clientId: "hcg-store", secret: "store-payments-client-secret-0123456789" } as never, () => Date.parse("2026-12-22T10:00:01Z"), fetchImpl);
    await expect(client.cancelPreorder("pr_1", "ord_1", notice)).rejects.toMatchObject({ status: 422, code: "notice_time_invalid" });
    const { url, init } = seen[0]!;
    expect(url).toBe("https://payments.example.test/v1/store-orders/payment-requests/pr_1/cancellation");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify(notice));
    const headers = init.headers as Record<string, string>;
    expect(headers["idempotency-key"]).toBe("preorder-cancel:ord_1");
    expect(headers["content-type"]).toBe("application/json");
    expect(JSON.parse(init.body as string)).toEqual({
      notice_contract: "rf-s1/1", notice_id: "rfn_test_0001", source: "store", category: "cancel", notice_received_at: "2026-12-22T10:00:00.123Z",
      dispatched_at: "2026-12-22T10:00:00.123Z", dispatch_basis: "web-form", channel: "store-order-page", content_sha256: "a".repeat(64), terms_version: "set-2026-12",
    });
    // An order cancelled before the notice existed: the empty body as before.
    answer = new Response("{}", { status: 503 });
    await expect(client.cancelPreorder("pr_1", "ord_1")).rejects.toBeInstanceOf(GatewayError);
    expect(seen[1]!.init.body).toBeUndefined();
  });

  it("the simulator applies HCG Payments' field rules (f87bf4c cancellationNotice)", () => {
    const created = Date.parse("2026-12-01T00:00:00Z");
    const now = Date.parse("2026-12-22T10:00:01Z");
    expect(() => checkCancellationNotice(notice, created, now)).not.toThrow();
    const refused = (b: object, code: string) => expect(() => checkCancellationNotice({ ...notice, ...b }, created, now)).toThrow(expect.objectContaining({ code }));
    refused({ notice_received_at: "2026-12-22T10:06:00Z" }, "notice_time_invalid");
    refused({ notice_received_at: "2026-11-30T23:59:59Z" }, "notice_time_invalid");
    refused({ notice_received_at: "2026-12-22 10:00:00" }, "invalid_notice");
    refused({ notice_contract: "rf-s1/2" }, "invalid_notice");
    refused({ category: "withdraw" }, "invalid_notice");
    refused({ channel: "email" }, "invalid_notice");
    refused({ content_sha256: "A".repeat(64) }, "invalid_notice");
    refused({ terms_version: " " }, "invalid_notice");
  });
});
