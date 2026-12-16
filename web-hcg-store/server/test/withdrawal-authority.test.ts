// @vitest-environment node
/**
 * hcg.withdrawal-period/1: HCG Payments is authoritative for the withdrawal period (founder direction "Shared
 * Commercial Contracts & Gate Consolidation", 16 Dec 2026). The Store records HCG Payments' `delivery.withdrawal` once,
 * never computes a period of its own, delivers a held order only with HCG Payments' authorization AND its clock past the
 * recorded deliver_after, and holds safely, with a recorded reason, whenever the record is missing, invalid,
 * inconsistent, changed or unavailable.
 */
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadLegalLibrary } from "../src/legal";
import { signServiceRequest, STORE_PAYMENTS_CONTRACT } from "../src/payments-contract";
import { checkWithdrawalRecord, withdrawalPeriod, withdrawalWire, WITHDRAWAL_CALCULATION } from "../src/withdrawal-period";
import { ROOT, startHarness, type Harness } from "./harness";

type Json = Record<string, any>;
let h: Harness | undefined;
afterEach(async () => {
  await h?.stop();
  h = undefined;
});

// ------------------------------------------------------------------ the record check (pure)

describe("checkWithdrawalRecord (the Store's validation of HCG Payments' record)", () => {
  const contractAt = Date.parse("2027-10-16T22:30:10Z"); // 00:30 CEST on Sunday 17 October
  const ctx: { held: boolean; succeededAt: number | null; orderCreatedAt: number; receivedAt: number } = { held: true, succeededAt: contractAt, orderCreatedAt: contractAt - 60_000, receivedAt: contractAt + 10_000 };
  const good = () => withdrawalWire(contractAt, { held: true, now: contractAt }) as Json;

  it("accepts HCG Payments' record and keeps its values (the last day moved off a Sunday; DST change inside)", () => {
    const c = checkWithdrawalRecord(good(), ctx);
    expect(c).toMatchObject({ ok: true, record: { calculation: WITHDRAWAL_CALCULATION, rule: "next-working-day", contractDate: "2027-10-17", lastDay: "2027-11-01", extendedFrom: "2027-10-31", marginMinutes: 60 } });
    if (!c.ok) throw new Error("unreachable");
    expect(c.record.endsAt).toBe(Date.parse("2027-11-01T23:00:00Z"));
    expect(c.record.deliverAfter).toBe(Date.parse("2027-11-02T00:00:00Z"));
  });

  it("accepts the calendar-days rule (no move off a weekend) when HCG Payments' version uses it", () => {
    const w = withdrawalWire(contractAt, { held: true, rule: "calendar-days", now: contractAt });
    expect(w).toMatchObject({ rule: "calendar-days", last_day: "2027-10-31", extended_from: null });
    expect(checkWithdrawalRecord(w, ctx).ok).toBe(true);
  });

  it("holds, with the reason, for every missing, invalid or inconsistent record", () => {
    const reason = (raw: unknown, c = ctx) => { const r = checkWithdrawalRecord(raw, c); return r.ok ? "ok" : r.reason; };
    expect(reason(undefined)).toBe("withdrawal_record_missing");
    expect(reason(null)).toBe("withdrawal_record_missing");
    expect(reason("2027-11-01")).toBe("withdrawal_record_invalid");
    expect(reason({ ...good(), calculation: "hcg.withdrawal-period/2" })).toBe("withdrawal_contract_unsupported");
    expect(reason(withdrawalWire(null, { held: true, now: 0 }))).toBe("withdrawal_dates_pending");
    expect(reason({ ...good(), delivery_held: false })).toBe("withdrawal_hold_mismatch");
    expect(reason(good(), { ...ctx, held: false })).toBe("withdrawal_hold_mismatch");
    expect(reason({ ...good(), contract_at_source: "store_receipt" })).toBe("withdrawal_record_invalid");
    expect(reason({ ...good(), rule: "fourteen-days" })).toBe("withdrawal_record_invalid");
    expect(reason({ ...good(), ends_at: "soon" })).toBe("withdrawal_record_invalid");
    expect(reason({ ...good(), last_day: "1 Nov" })).toBe("withdrawal_record_invalid");
    expect(reason({ ...good(), margin_minutes: -5 })).toBe("withdrawal_record_invalid");
    expect(reason({ ...good(), margin_minutes: 1.5 })).toBe("withdrawal_record_invalid");
    // deliver_after must be ends_at + the margin; the margin is never part of the statutory end.
    expect(reason({ ...good(), deliver_after: good().ends_at })).toBe("withdrawal_record_inconsistent");
    // The plausibility floor: never less than 14 days after the contract time.
    const short = { ...good(), ends_at: new Date(contractAt + 13 * 86_400_000).toISOString(), deliver_after: new Date(contractAt + 13 * 86_400_000 + 3_600_000).toISOString() };
    expect(reason(short)).toBe("withdrawal_record_inconsistent");
    // HCG Payments' floor for a held order: deliver_after ≥ contract_at + 14 × 24 h (here ends_at is 14 d − 30 min,
    // which the ends_at floor tolerates for a DST change, with no margin).
    const e = contractAt + 14 * 86_400_000 - 1_800_000;
    expect(reason({ ...good(), ends_at: new Date(e).toISOString(), margin_minutes: 0, deliver_after: new Date(e).toISOString() })).toBe("withdrawal_record_inconsistent");
    // contract_at is the provider's payment time: it must be the read-back's succeeded_at, inside the order's lifetime.
    expect(reason(good(), { ...ctx, succeededAt: contractAt + 60_000 })).toBe("withdrawal_record_inconsistent");
    expect(reason(good(), { ...ctx, succeededAt: null, orderCreatedAt: contractAt + 3_600_000, receivedAt: contractAt + 3_700_000 })).toBe("withdrawal_record_inconsistent");
  });

  it("detects a discrepancy with the Store's defensive calculation (it never replaces HCG Payments' value)", () => {
    // A record one day longer than the rule gives, internally consistent: HCG Payments' value is not adopted silently.
    const g = good();
    const plus = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString();
    const r = checkWithdrawalRecord({ ...g, last_day: "2027-11-02", ends_at: plus(g.ends_at, 86_400_000), deliver_after: plus(g.deliver_after, 86_400_000) }, ctx);
    expect(r).toMatchObject({ ok: false, reason: "withdrawal_calculation_discrepancy" });
    if (r.ok) throw new Error("unreachable");
    expect(r.detail).toContain("2027-11-02");
  });
});

// ------------------------------------------------------------------ the delivery gate (HCG Payments stub)

const PR = "pr_withdrawal_test";
/** HCG Payments' store-orders API, stubbed: create + signed read-back; the test sets the read-back's state. */
function storeOrders() {
  const s = {
    view: null as Json | null, terms: null as Json | null, unreachable: false,
    /** "auto": HCG Payments' record from succeeded_at; "omit": none; anything else is served as is. */
    withdrawal: "auto" as unknown,
  };
  const served = () => {
    const v = s.view!;
    if (s.withdrawal === "omit") return v;
    const paid = v.status === "succeeded" && v.succeeded_at ? Date.parse(v.succeeded_at) : null;
    const withdrawal = s.withdrawal === "auto" ? withdrawalWire(paid, { held: !s.terms!.delivery_consent, now: Date.now() }) : s.withdrawal;
    return { ...v, delivery: { ...(v.delivery ?? {}), withdrawal } };
  };
  const fetchImpl: typeof fetch = async (input, init) => {
    const u = new URL(String(input));
    const method = init?.method ?? "GET";
    if (method === "POST" && u.pathname === "/v1/store-orders/payment-requests") {
      const b = JSON.parse(String(init!.body)) as Json;
      s.terms = b.terms;
      const mode = b.terms.delivery_mode ?? "immediate";
      s.view = {
        contract: b.contract, id: PR, store_order_id: b.store_order_id, status: "requires_payment", amount: b.amount, currency: b.currency, tax_amount: 0,
        checkout_url: "https://checkout.stripe.com/c/pay/cs_test_withdrawal", expires_at: b.expires_at, mode: "test", refunds: [], refunded_amount: 0, dispute_status: "none",
        may_deliver: false, delivery: { mode, consent_to_immediate_delivery: !!b.terms.delivery_consent, state: mode === "immediate" ? "immediate" : "awaiting_withdrawal_period" },
      };
      return Response.json(s.view, { status: 201 });
    }
    if (method === "GET" && u.pathname === `/v1/store-orders/payment-requests/${PR}` && s.view) {
      if (s.unreachable) throw new TypeError("fetch failed");
      return Response.json(served());
    }
    return Response.json({ error: { code: "not_found", message: "not found" } }, { status: 404 });
  };
  return { s, fetchImpl };
}

const ORDINARY = {
  id: "fixture-deferred-test", productId: "fixture-quasar-shell", centralProductId: "fixture.quasar.shell", editionId: "unleashed", title: "Lifetime (TEST)",
  kind: "one-time", interval: null, currency: "NOK", unitAmount: 49900, grants: [{ edition: "unleashed" }], status: "approved-for-sale", customerTypes: ["guest"],
  tax: { jurisdiction: "NO", rateBasisPoints: 0, inclusive: true, label: "No VAT" }, licence: { type: "perpetual", updates: "all", major: null }, testOnly: true,
  systemRequirements: ["macOS 14 or later (TEST)"], payments: { productId: "pay-ordinary", priceId: "price_ordinary" },
};
const ENV = {
  HCG_STORE_PAYMENT_PROVIDER: "hcg-payments", HCG_STORE_GUEST_COMMERCE: "test", HCG_STORE_GUEST_PAYMENTS: "hcg-payments", HCG_STORE_PAYMENTS_PREORDERS: "agreed",
  HCG_STORE_PAYMENTS_DEFERRED_DELIVERY: "agreed",
  HCG_STORE_PAYMENTS_URL: "http://127.0.0.1:8790", HCG_STORE_PAYMENTS_CLIENT_ID: "hcg-store", HCG_STORE_PAYMENTS_CLIENT_SECRET: "store-payments-client-secret-0123456789",
};
const noOrgs: typeof fetch = async (input) =>
  String(input).endsWith("/me") ? Response.json({ api_version: "v1", user: { id: "nobody" }, organisations: [] }) : Response.json({ api_version: "v1", items: [] });
const body = async (r: Response) => (await r.json()) as Json;
const at = (hh: Harness, iso: string) => (hh.clock.t = Date.parse(iso));
const row = (hh: Harness, id: string) => hh.db.prepare("SELECT * FROM orders WHERE id = ?").get(id) as Json;
const licences = (id: string) => (h!.db.prepare("SELECT COUNT(*) AS n FROM licences WHERE order_id = ?").get(id) as { n: number }).n;
const events = (id: string, cause: string) => (h!.db.prepare("SELECT detail FROM order_events WHERE order_id = ? AND cause = ? ORDER BY id").all(id, cause) as { detail: string }[]).map((e) => JSON.parse(e.detail) as Json);

async function send(hh: Harness, type: string, orderId: string, eventId: string) {
  const raw = JSON.stringify({ contract: STORE_PAYMENTS_CONTRACT, event_id: eventId, type, occurred_at: new Date(hh.clock.now()).toISOString(), mode: "test", store_order_id: orderId, payment_request_id: PR });
  const headers = { "content-type": "application/json", ...signServiceRequest(hh.cfg.guestCommerce.eventsSecret!, "hcg-payments", "POST", "/api/s2s/v1/payments/events", raw, hh.clock.now()) };
  return fetch(hh.origin + "/api/s2s/v1/payments/events", { method: "POST", headers, body: raw });
}

/** A paid order (deferred by default) confirmed at 00:30 CEST on 17 Oct 2027; HCG Payments' period ends 24:00 CET on 1 Nov. */
async function paidOrder(stub: ReturnType<typeof storeOrders>, delivery: Json = { mode: "after-withdrawal-period" }) {
  h = await startHarness({ offers: [ORDINARY], env: ENV, legal: loadLegalLibrary(join(ROOT, "legal")), paymentsFetch: stub.fetchImpl, authority: "hcg-ecosystem", ecosystemFetch: noOrgs });
  at(h, "2027-10-16T22:30:00Z");
  const c = h.anonymous();
  const d = await body(await c.get("/api/v1/guest-checkout/offers?product=fixture-quasar-shell&lang=en"));
  const r = await c.post("/api/v1/orders", { offerId: ORDINARY.id, email: "buyer@example.test", quote: { amount: ORDINARY.unitAmount, currency: "NOK" }, terms: { version: d.legal.setId, accepted: true }, language: "en", delivery });
  expect(r.status).toBe(201);
  const id = ((await body(r)) as { orderId: string }).orderId;
  stub.s.view = { ...stub.s.view!, status: "succeeded", succeeded_at: "2027-10-16T22:30:10Z", succeeded_at_source: "charge" };
  at(h, "2027-10-16T22:30:20Z");
  expect((await send(h, "payment.confirmed", id, `evt_confirm_${id.slice(-8)}`)).status).toBe(200);
  expect(row(h, id).status).toBe("payment_confirmed");
  return { id, c };
}
const ENDS = Date.parse("2027-11-01T23:00:00Z");
const DELIVER_AFTER = Date.parse("2027-11-02T00:00:00Z");

describe("the delivery gate: HCG Payments' authorization AND its recorded deliver_after", () => {
  it("records HCG Payments' period once, shows only its last day, and delivers only when both conditions hold", async () => {
    const stub = storeOrders();
    const { id, c } = await paidOrder(stub);
    expect(row(h!, id)).toMatchObject({ withdrawal_last_day: "2027-11-01", withdrawal_ends_at: ENDS, withdrawal_deliver_after: DELIVER_AFTER, deliver_after: DELIVER_AFTER, delivery_hold_reason: null });
    expect(JSON.parse(row(h!, id).withdrawal_record)).toMatchObject({ calculation: WITHDRAWAL_CALCULATION, contract_at: "2027-10-16T22:30:10.000Z", last_day: "2027-11-01", margin_minutes: 60 });
    expect(events(id, "withdrawal_recorded")).toHaveLength(1);
    // S-6: the customer sees HCG Payments' last day; withdrawalUntil is the statutory end, never the margin.
    const view = await body(await c.get(`/api/v1/orders/${id}`));
    expect(view.delivery).toMatchObject({ withdrawalLastDay: "2027-11-01", withdrawalUntil: new Date(ENDS - 1).toISOString(), deliverAfter: new Date(DELIVER_AFTER).toISOString(), deliveryConfirming: false });
    const receipt = (h!.db.prepare("SELECT 1 FROM order_events WHERE order_id = ? AND cause = 'notice'").all(id) as Json[]).length;
    expect(receipt).toBeGreaterThan(0);
    // Authorized by HCG Payments but before its deliver_after on the Store's clock: nothing.
    stub.s.view = { ...stub.s.view!, may_deliver: true };
    at(h!, "2027-11-01T23:59:59Z");
    expect(await h!.app.guest.preorderRelease()).toBe(0);
    expect(await body(await send(h!, "fulfilment.due", id, "evt_due_early_0001"))).toMatchObject({ outcome: "ignored" });
    // Past it but not authorized: nothing, and the reason is recorded.
    stub.s.view = { ...stub.s.view!, may_deliver: false, delivery: { ...stub.s.view!.delivery, eligibility: { may_deliver: false, blocked_by: ["dispute"], deliverable_from: null } } };
    at(h!, "2027-11-02T00:00:00Z");
    expect(await h!.app.guest.preorderRelease()).toBe(0);
    expect(row(h!, id).delivery_hold_reason).toBe("payments_not_authorized");
    expect(events(id, "delivery_held").at(-1)).toMatchObject({ reason: "payments_not_authorized", blockedBy: ["dispute"] });
    // Both: delivered once, and the diagnostic hold is cleared.
    stub.s.view = { ...stub.s.view!, may_deliver: true, delivery: { ...stub.s.view!.delivery, eligibility: { may_deliver: true, blocked_by: [], deliverable_from: null } } };
    expect(await h!.app.guest.preorderRelease()).toBe(1);
    expect(row(h!, id)).toMatchObject({ status: "fulfilled", delivery_hold_reason: null });
    expect(licences(id)).toBe(1);
    expect(await h!.app.guest.preorderRelease()).toBe(0);
    // Never rewritten: the database refuses.
    expect(() => h!.db.prepare("UPDATE orders SET withdrawal_ends_at = withdrawal_ends_at + 1 WHERE id = ?").run(id)).toThrow(/never rewritten/);
  });

  it("missing record: held with the reason, never delivered by the Store's own date; adopted and delivered once HCG Payments gives it", async () => {
    const stub = storeOrders();
    stub.s.withdrawal = "omit";
    const { id, c } = await paidOrder(stub);
    expect(row(h!, id)).toMatchObject({ withdrawal_record: null, deliver_after: null, delivery_hold_reason: "withdrawal_record_missing" });
    const view = await body(await c.get(`/api/v1/orders/${id}`));
    // No competing deadline: nothing the Store computed is shown.
    expect(view.delivery).toMatchObject({ withdrawalUntil: null, withdrawalLastDay: null, deliverAfter: null, deliveryConfirming: true });
    stub.s.view = { ...stub.s.view!, may_deliver: true };
    at(h!, "2027-11-10T12:00:00Z");
    expect(await h!.app.guest.preorderRelease()).toBe(0);
    expect(licences(id)).toBe(0);
    // HCG Payments now serves its record: adopted on the next read-back, the hold cleared, delivered (past deliver_after).
    stub.s.withdrawal = "auto";
    expect(await h!.app.guest.preorderRelease()).toBe(1);
    expect(row(h!, id)).toMatchObject({ status: "fulfilled", withdrawal_ends_at: ENDS, delivery_hold_reason: null });
    expect(events(id, "delivery_hold_cleared")).toHaveLength(1);
  });

  it("dates pending (payment time not known to HCG Payments yet): held, then adopted when known", async () => {
    const stub = storeOrders();
    stub.s.withdrawal = withdrawalWire(null, { held: true, now: 0 });
    const { id } = await paidOrder(stub);
    expect(row(h!, id).delivery_hold_reason).toBe("withdrawal_dates_pending");
    stub.s.withdrawal = "auto";
    at(h!, "2027-10-17T08:00:00Z");
    expect(await h!.app.guest.preorderRelease()).toBe(0);
    expect(row(h!, id)).toMatchObject({ status: "payment_confirmed", withdrawal_deliver_after: DELIVER_AFTER, delivery_hold_reason: null });
  });

  it.each([
    ["withdrawal_record_inconsistent", (w: Json) => ({ ...w, deliver_after: w.ends_at })],
    ["withdrawal_calculation_discrepancy", (w: Json) => ({ ...w, last_day: "2027-10-31", extended_from: null, ends_at: "2027-10-31T23:00:00.000Z", deliver_after: "2027-11-01T00:00:00.000Z" })],
    ["withdrawal_hold_mismatch", (w: Json) => ({ ...w, delivery_held: false })],
    ["withdrawal_contract_unsupported", (w: Json) => ({ ...w, calculation: "hcg.withdrawal-period/2" })],
  ])("%s: held, never delivered, the reason recorded for staff", async (reason, mutate) => {
    const stub = storeOrders();
    stub.s.withdrawal = mutate(withdrawalWire(Date.parse("2027-10-16T22:30:10Z"), { held: true, now: 0 }) as Json);
    const { id, c } = await paidOrder(stub);
    expect(row(h!, id)).toMatchObject({ delivery_hold_reason: reason, withdrawal_record: null });
    expect(events(id, "delivery_held")[0]).toMatchObject({ reason, via: "payment.confirmed" });
    expect((await body(await c.get(`/api/v1/orders/${id}`))).delivery.deliveryConfirming).toBe(true);
    stub.s.view = { ...stub.s.view!, may_deliver: true };
    at(h!, "2027-12-01T12:00:00Z");
    expect(await h!.app.guest.preorderRelease()).toBe(0);
    expect(await body(await send(h!, "fulfilment.due", id, "evt_due_bad_0001"))).toMatchObject({ outcome: "ignored" });
    expect(h!.app.guest.retryFulfilment(id)!.status).toBe("payment_confirmed");
    expect(licences(id)).toBe(0);
  });

  it("a later read-back that differs from the fixed record: held as withdrawal_record_changed; the recorded period is kept", async () => {
    const stub = storeOrders();
    const { id } = await paidOrder(stub);
    // Same contract time, a different margin: a valid record, but not the one fixed for this order.
    stub.s.withdrawal = withdrawalWire(Date.parse("2027-10-16T22:30:10Z"), { held: true, marginMinutes: 120, now: 0 });
    stub.s.view = { ...stub.s.view!, may_deliver: true };
    at(h!, "2027-11-05T12:00:00Z");
    expect(await h!.app.guest.preorderRelease()).toBe(0);
    expect(row(h!, id)).toMatchObject({ status: "payment_confirmed", delivery_hold_reason: "withdrawal_record_changed", withdrawal_ends_at: ENDS, withdrawal_deliver_after: DELIVER_AFTER });
    expect(events(id, "delivery_held").at(-1)).toMatchObject({ reason: "withdrawal_record_changed", recorded: { deliverAfter: "2027-11-02T00:00:00.000Z" }, received: { deliverAfter: "2027-11-02T01:00:00.000Z" } });
    // A malformed later read-back is a change too.
    stub.s.withdrawal = "omit";
    expect(await h!.app.guest.preorderRelease()).toBe(0);
    // It stays held even when the original record comes back (staff resolve it): a changed authority is never trusted silently.
    stub.s.withdrawal = "auto";
    expect(await h!.app.guest.preorderRelease()).toBe(0);
    expect(row(h!, id).delivery_hold_reason).toBe("withdrawal_record_changed");
    expect(licences(id)).toBe(0);
  });

  it("two authorisations that disagree (may_deliver vs eligibility.may_deliver) authorise nothing: held as payments_inconsistent", async () => {
    const stub = storeOrders();
    const { id } = await paidOrder(stub);
    at(h!, "2027-11-03T09:00:00Z");
    stub.s.view = { ...stub.s.view!, may_deliver: true, delivery: { ...stub.s.view!.delivery, eligibility: { may_deliver: false, blocked_by: ["withdrawal_period"], deliverable_from: null } } };
    expect(await h!.app.guest.preorderRelease()).toBe(0);
    expect(row(h!, id)).toMatchObject({ status: "payment_confirmed", delivery_hold_reason: "payments_inconsistent" });
    expect(licences(id)).toBe(0);
    stub.s.view = { ...stub.s.view!, may_deliver: true, delivery: { ...stub.s.view!.delivery, eligibility: { may_deliver: true, blocked_by: [], deliverable_from: null } } };
    expect(await h!.app.guest.preorderRelease()).toBe(1);
    expect(row(h!, id)).toMatchObject({ status: "fulfilled", delivery_hold_reason: null });
  });

  it("HCG Payments unreachable at delivery time: held as payments_unavailable, delivered on the next good read-back", async () => {
    const stub = storeOrders();
    const { id } = await paidOrder(stub);
    stub.s.view = { ...stub.s.view!, may_deliver: true };
    stub.s.unreachable = true;
    at(h!, "2027-11-03T09:00:00Z");
    expect(await h!.app.guest.preorderRelease()).toBe(0);
    expect(row(h!, id).delivery_hold_reason).toBe("payments_unavailable");
    expect(await h!.app.guest.preorderRelease()).toBe(0); // still unreachable: no second notice
    stub.s.unreachable = false;
    expect(await h!.app.guest.preorderRelease()).toBe(1);
    expect(row(h!, id)).toMatchObject({ status: "fulfilled", delivery_hold_reason: null });
    // The customer was told once that delivery takes longer, then once that it was delivered (docs/EMAIL.md).
    const notices = (h!.db.prepare("SELECT json_extract(detail, '$.template') AS t FROM order_events WHERE order_id = ? AND cause = 'notice' ORDER BY id").all(id) as { t: string }[]).map((n) => n.t);
    expect(notices.filter((t) => t === "delivery-pending")).toHaveLength(1);
    expect(notices.slice(-1)).toEqual(["licence-delivered"]);
  });

  it("an order confirmed before the contract keeps its recorded Store date as a floor (never rewritten, never earlier)", async () => {
    const stub = storeOrders();
    stub.s.withdrawal = "omit";
    const { id } = await paidOrder(stub);
    // As an older Store left it: its own deliver_after, no record, no hold reason.
    const older = DELIVER_AFTER + 2 * 3_600_000;
    h!.db.prepare("UPDATE orders SET deliver_after = ?, delivery_hold_reason = NULL WHERE id = ?").run(older, id);
    stub.s.withdrawal = "auto";
    stub.s.view = { ...stub.s.view!, may_deliver: true };
    at(h!, "2027-11-02T00:30:00Z"); // past HCG Payments' deliver_after, before the Store's older date
    expect(await h!.app.guest.preorderRelease()).toBe(0);
    expect(row(h!, id)).toMatchObject({ withdrawal_deliver_after: DELIVER_AFTER, deliver_after: older, status: "payment_confirmed" });
    expect(events(id, "withdrawal_recorded")[0]).toMatchObject({ keptStoreDeliverAfter: new Date(older).toISOString() });
    h!.clock.t = older;
    expect(await h!.app.guest.preorderRelease()).toBe(1);
  });

  it("S-1: a withdrawal notice is within the period until HCG Payments' ends_at (exclusive)", async () => {
    for (const [t, status] of [[ENDS - 1, "within_period"], [ENDS, "period_ended"]] as const) {
      const stub = storeOrders();
      const { id, c } = await paidOrder(stub);
      // (The 14-day purchase session would have ended by then; the customer would come back through email recovery.)
      h!.db.prepare("UPDATE purchase_sessions SET expires_at = ?").run(t + 86_400_000);
      h!.clock.t = t;
      expect((await c.post(`/api/v1/orders/${id}/withdrawal`, { confirm: true })).status).toBeLessThan(300);
      expect(h!.db.prepare("SELECT right_status FROM withdrawal_requests WHERE order_id = ?").get(id)).toEqual({ right_status: status });
      expect(events(id, "withdrawal_requested")[0]).toMatchObject({ basis: "hcg-payments" });
      await h!.stop();
      h = undefined;
    }
  });

  it("an immediate delivery also needs HCG Payments' authorization: held when may_deliver is false, delivered by the poll when true", async () => {
    const stub = storeOrders();
    const { id } = await paidOrder(stub, { mode: "immediate", consent: true, acknowledgement: true });
    expect(row(h!, id)).toMatchObject({ status: "payment_confirmed", delivery_hold_reason: "payments_not_authorized" });
    expect(licences(id)).toBe(0);
    // The withdrawal period is still recorded: it is the deadline for a withdrawal before delivery.
    expect(row(h!, id)).toMatchObject({ withdrawal_ends_at: ENDS, deliver_after: null });
    stub.s.view = { ...stub.s.view!, may_deliver: true };
    expect(await h!.app.guest.preorderRelease()).toBe(1);
    expect(row(h!, id)).toMatchObject({ status: "fulfilled", delivery_hold_reason: null });
  });
});

describe("the simulated HCG Payments serves the same record (test mode)", () => {
  it("contract time = payment time, default rule, 60-minute margin", () => {
    const paid = Date.parse("2026-12-15T12:01:00Z");
    const w = withdrawalWire(paid, { held: true, now: paid });
    expect(w).toMatchObject({ calculation: WITHDRAWAL_CALCULATION, rule: "next-working-day", last_day: "2026-12-29", ends_at: "2026-12-29T23:00:00.000Z", deliver_after: "2026-12-30T00:00:00.000Z", margin_minutes: 60, passed: false });
    expect(Date.parse(w.ends_at!)).toBe(withdrawalPeriod(paid).endsAt);
  });
});
