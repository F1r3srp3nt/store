/**
 * The Store ⇄ HCG Payments contract, version hcg.store-payments/1 (docs/contracts/hcg-store-payments-v1.md).
 *
 * HCG Store owns the order, the customer, fulfilment and access. HCG Payments owns Stripe: payment sessions, provider
 * credentials, provider webhooks, reconciliation, refunds and disputes. The Store never talks to Stripe and holds no
 * Stripe credential.
 *
 *   Store → Payments   POST /v1/store-orders/payment-requests        (Idempotency-Key: store-order:<order id>)
 *                      GET  /v1/store-orders/payment-requests/:id
 *   Payments → Store   POST /api/s2s/v1/payments/events               (signed, single-use nonce, ±300 s, event_id dedupe)
 *
 * Both directions use the HCG service signature already used by the Store's HCG Payments client (hcg-payments.ts):
 * HMAC-SHA256 over "ts\nnonce\nMETHOD\npath\nsha256hex(body)\n", with a SEPARATE secret per direction.
 *
 * An event only says "something changed". Before fulfilling, the Store re-reads the payment request from HCG Payments
 * and checks the amount, currency, order and mode itself; a success page, a redirect or a client flag never fulfils.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { z } from "zod";
import type { HcgPaymentsSettings } from "./config";
import { randomToken, safeEqual } from "./crypto";
import type { Db } from "./db";
import { withdrawalWire } from "./withdrawal-period";

export const STORE_PAYMENTS_CONTRACT = "hcg.store-payments/1";
export const EVENT_SKEW_SECONDS = 300;

/** Approved return destinations. The Store never sends a URL; HCG Payments maps these to its registered return URLs. */
export const RETURN_DESTINATIONS = { success: "store.purchase-complete", cancel: "store.checkout-cancelled" } as const;

export interface PaymentRequestInput {
  contract: typeof STORE_PAYMENTS_CONTRACT;
  store_order_id: string;
  order_reference: string;
  correlation_id: string;
  product: { store_product_id: string; store_edition_id: string | null; offer_id: string; payments_product_id: string | null; payments_price_id: string | null };
  /** Guests are identified by an opaque Store reference plus the receipt email; connected customers by their HCG sub. */
  customer: { type: "guest"; ref: string; email: string } | { type: "connected"; sub: string };
  currency: string;
  /** Integer minor units, tax included. */
  amount: number;
  tax: { amount: number; rate_basis_points: number; inclusive: true; jurisdiction: string };
  expires_at: string;
  return_destinations: typeof RETURN_DESTINATIONS;
  /**
   * PROPOSED additive field (docs/contracts/hcg-store-payments-v1.md, Founding Player reservation): "refund" asks HCG
   * Payments to refund automatically, in full and once, a payment that succeeds after `expires_at`. Sent only for orders
   * whose offer carries licence entitlements (the Founding Player offer). Absent: a late payment is confirmed as today.
   */
  late_payment_policy?: "refund";
  /**
   * delivery_consent=false (deferred delivery after the withdrawal period) is a PROPOSED amendment
   * (docs/contracts/hcg-store-payments-v1.md): the Store sends it to HCG Payments only once it is agreed.
   */
  terms: { version: string; delivery_consent: boolean; delivery_mode?: "immediate" | "after-withdrawal-period" | "at-release" };
}
/*
 * Pre-orders (HCG Payments docs/STORE-ORDERS.md "Pre-orders", additive within /1, built and tested in test mode,
 * 15 Dec 2026): a pre-order is flagged ONLY by terms { delivery_consent: false, delivery_mode: "at-release" }. HCG
 * Payments' own catalogue decides which products are pre-orders (product.preorder {released_at, long_stop_at}) and
 * answers 422 delivery_model_mismatch (with `expected`) when the Store's flag disagrees. The long-stop date is locked on
 * each order by HCG Payments, which refunds in full, by rule, at long-stop (reason preorder_long_stop); the Store never
 * initiates that refund. The only Store-initiated money movement is the customer's cancellation before delivery
 * (PaymentGateway.cancelPreorder), off by default at HCG Payments (403 preorder_cancellation_not_enabled).
 */

export const PaymentRequestViewSchema = z.object({
  contract: z.literal(STORE_PAYMENTS_CONTRACT),
  id: z.string().min(1).max(100),
  store_order_id: z.string(),
  status: z.enum(["requires_payment", "processing", "succeeded", "failed", "expired", "cancelled"]),
  amount: z.number().int(),
  currency: z.string(),
  tax_amount: z.number().int(),
  checkout_url: z.string().nullable(),
  expires_at: z.string(),
  mode: z.enum(["test", "live"]),
  /**
   * Additive within /1 (agreed with HCG Payments, docs/handoffs/LIFEOS-FOUNDING-CONTRACT-AGREEMENT.md): when the provider confirmed the money, by
   * the provider's clock, set once. `charge`: the succeeded Charge's creation time; `async_event`: a delayed method's
   * async-payment-succeeded event. Older HCG Payments versions omit it.
   */
  succeeded_at: z.string().nullable().optional(),
  succeeded_at_source: z.enum(["charge", "async_event"]).nullable().optional(),
  /**
   * Additive within /1 (proposed by HCG Payments, FOUNDING-RESERVATION.md): the refunds of this payment request. The
   * Store reads a refund's state only from this signed read-back, never from an event. `key` is HCG Payments'
   * idempotency key (`founding-late:<payment request id>` for the automatic late-payment refund).
   */
  refunds: z.array(z.object({
    id: z.string().max(100), key: z.string().max(200).nullable().optional(), status: z.enum(["requested", "succeeded", "failed"]),
    amount: z.number().int().min(0), currency: z.string(), reason: z.string().max(100).nullable().optional(),
    requested_at: z.string().nullable().optional(), succeeded_at: z.string().nullable().optional(), failed_at: z.string().nullable().optional(),
    failure_code: z.string().max(100).nullable().optional(),
  })).optional(),
  refunded_amount: z.number().int().min(0),
  dispute_status: z.enum(["none", "open", "won", "lost"]),
  /** Additive within /1 (pre-orders): HCG Payments' delivery decision for this order. Deliver only while true. */
  may_deliver: z.boolean().optional(),
  delivery: z.object({
    mode: z.string().max(40).optional(), consent_to_immediate_delivery: z.boolean().optional(),
    state: z.string().max(40).optional(), long_stop_at: z.string().nullable().optional(), released_at: z.string().nullable().optional(),
    /**
     * hcg.withdrawal-period/1 (HCG Payments docs/contracts/WITHDRAWAL-PERIOD-1.md; founder direction of 16 Dec 2026):
     * the AUTHORITATIVE withdrawal period of this order. Kept as received here and validated field by field by
     * checkWithdrawalRecord (withdrawal-period.ts), so a malformed record holds delivery with a recorded reason instead
     * of failing the whole read-back (which would also block refunds and disputes).
     */
    withdrawal: z.unknown().optional(),
    /** The product's release, separate from this order's eligibility. */
    release: z.object({ state: z.string().max(40), released_at: z.string().nullable().optional() }).nullable().optional(),
    /** This order's delivery eligibility; `may_deliver` equals the top-level `may_deliver`. */
    eligibility: z.object({ may_deliver: z.boolean(), blocked_by: z.array(z.string().max(40)).max(20), deliverable_from: z.string().nullable().optional() }).nullable().optional(),
  }).nullable().optional(),
});
export type PaymentRequestView = z.infer<typeof PaymentRequestViewSchema>;

/** Fields may be added within /1 (additive only), so unknown fields are ignored, never trusted. */
export const PaymentEventSchema = z.object({
  contract: z.literal(STORE_PAYMENTS_CONTRACT),
  event_id: z.string().min(8).max(100),
  type: z.enum([
    "payment.processing", "payment.confirmed", "payment.failed", "payment_request.expired", "payment_request.cancelled",
    "refund.succeeded", "refund.failed", "dispute.opened", "dispute.won", "dispute.lost",
    // Pre-orders (additive within /1): HCG Payments released the product for an "at-release" order. Read back before delivering.
    "fulfilment.released",
    // A1 (additive within /1): a delivery held for the customer's withdrawal period may now be made. Read back first.
    "fulfilment.due",
  ]),
  occurred_at: z.string(),
  mode: z.enum(["test", "live"]),
  store_order_id: z.string().min(1).max(100),
  payment_request_id: z.string().min(1).max(100),
  correlation_id: z.string().max(100).optional(),
  /** refund.*: cumulative refunded amount (minor units). */
  refunded_amount: z.number().int().min(0).optional(),
  /** refund.*: HCG Payments' refund reference (additive within /1; recorded for staff, never trusted for amounts). */
  refund_id: z.string().max(100).optional(),
  /** Diagnostics only (HCG Payments review): the read-back of the payment request remains the confirmation. */
  amount: z.number().int().optional(),
  currency: z.string().optional(),
  payment_request_status: z.string().optional(),
});
export type PaymentEvent = z.infer<typeof PaymentEventSchema>;

export class GatewayError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

/**
 * rf-s1/1 (HCG Payments `docs/contracts/RF-S1-REFUND-NOTICES-1.md` §2, Gate A subset; founder approval D-9, 22 Dec
 * 2026): the customer's notice relayed in the body of `/cancellation`. HCG Payments takes the deadline from
 * `notice_received_at` (the Store's server clock when the customer submitted it), never from the relay time. It stores
 * no customer free text: only ids, times, the channel, the hash of the notice as the Store keeps it, and the terms.
 */
export const REFUND_NOTICE_CONTRACT = "rf-s1/1";
export interface CancellationNoticeBody {
  notice_contract: typeof REFUND_NOTICE_CONTRACT;
  notice_id: string;
  source: "store";
  category: "cancel";
  notice_received_at: string;
  dispatched_at: string;
  dispatch_basis: "web-form";
  channel: "store-order-page" | "recovery-page";
  content_sha256: string;
  terms_version: string;
}

/** Field order is fixed, so a relay and every retry of it send the same bytes. */
export function cancellationNoticeBody(n: { id: string; receivedAt: number; channel: CancellationNoticeBody["channel"]; contentSha256: string; termsVersion: string }): CancellationNoticeBody {
  const at = new Date(n.receivedAt).toISOString();
  // A web form: the customer's dispatch is its receipt (rf-s1/1 §2, dispatch_basis web-form).
  return { notice_contract: REFUND_NOTICE_CONTRACT, notice_id: n.id, source: "store", category: "cancel", notice_received_at: at, dispatched_at: at, dispatch_basis: "web-form", channel: n.channel, content_sha256: n.contentSha256, terms_version: n.termsVersion };
}

/**
 * HCG Payments' own check of the body (its `cancellationNotice`, Payments `f87bf4c`), played by the simulated gateway
 * so that TEST runs refuse what HCG Payments would: 400 invalid_notice, 422 notice_time_invalid.
 */
export function checkCancellationNotice(b: unknown, orderCreatedAt: number, now: number): void {
  const bad = (m: string): never => { throw new GatewayError(400, "invalid_notice", m); };
  if (typeof b !== "object" || b === null || Array.isArray(b)) bad("The cancellation body must be an object.");
  const x = b as Record<string, unknown>;
  if (x.notice_contract !== REFUND_NOTICE_CONTRACT) bad('notice_contract must be "rf-s1/1".');
  if (x.source !== "store") bad('source must be "store".');
  if (x.category !== "cancel") bad('category must be "cancel" on /cancellation.');
  if (typeof x.notice_id !== "string" || !/^[A-Za-z0-9_-]{3,100}$/.test(x.notice_id)) bad("notice_id is required.");
  const ts = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/;
  if (typeof x.notice_received_at !== "string" || !ts.test(x.notice_received_at)) bad("notice_received_at must be RFC 3339 with an offset.");
  const at = Date.parse(x.notice_received_at as string);
  if (!Number.isFinite(at) || at > now + 5 * 60_000) throw new GatewayError(422, "notice_time_invalid", "notice_received_at is in the future.");
  if (at < orderCreatedAt) throw new GatewayError(422, "notice_time_invalid", "notice_received_at is before the order was placed.");
  if (!["web-form", "email-header", "postmark", "not-evidenced"].includes(String(x.dispatch_basis))) bad("dispatch_basis is invalid.");
  if (x.dispatched_at !== undefined && x.dispatched_at !== null && (typeof x.dispatched_at !== "string" || !ts.test(x.dispatched_at))) bad("dispatched_at is invalid.");
  if (!["store-order-page", "recovery-page"].includes(String(x.channel))) bad("channel must be store-order-page or recovery-page.");
  if (typeof x.content_sha256 !== "string" || !/^[0-9a-f]{64}$/.test(x.content_sha256)) bad("content_sha256 must be a lower-case SHA-256 hex digest.");
  if (typeof x.terms_version !== "string" || !x.terms_version.trim() || x.terms_version.length > 100) bad("terms_version is required.");
}

export interface PaymentGateway {
  readonly kind: "simulated" | "hcg-payments";
  create(input: PaymentRequestInput, idempotencyKey: string): Promise<PaymentRequestView>;
  get(id: string): Promise<PaymentRequestView>;
  /**
   * The customer's cancellation of a paid, unreleased pre-order: HCG Payments refunds the full remainder, once
   * (Idempotency-Key preorder-cancel:<store order id>), with the customer's rf-s1/1 notice as the body (empty only for
   * an order cancelled before the notice was recorded). Its answer is never the outcome: that arrives as a signed refund
   * event and is read back from refunds[] (reason preorder_cancelled).
   */
  cancelPreorder(id: string, storeOrderId: string, notice?: CancellationNoticeBody): Promise<PaymentRequestView>;
}

// ------------------------------------------------------------------ signatures

const bodyHash = (raw: string) => createHash("sha256").update(raw).digest("hex");

export function signServiceRequest(secret: Buffer | string, client: string, method: string, path: string, raw: string, nowMs: number) {
  const ts = String(Math.floor(nowMs / 1000));
  const nonce = randomBytes(18).toString("base64url");
  const sig = createHmac("sha256", secret).update(`${ts}\n${nonce}\n${method}\n${path}\n${bodyHash(raw)}\n`).digest("hex");
  return { "x-hcg-client": client, "x-hcg-timestamp": ts, "x-hcg-nonce": nonce, "x-hcg-signature": sig };
}

export type SignatureCheck = { ok: true } | { ok: false; code: "missing_signature" | "unknown_client" | "stale" | "bad_signature" | "replayed" };

/** Verifies a signed service request and consumes its nonce (single use). */
export function verifyServiceRequest(db: Db, secret: Buffer, expectedClient: string, headers: IncomingMessage["headers"], method: string, path: string, raw: string, nowMs: number): SignatureCheck {
  const h = (k: string) => {
    const v = headers[k];
    return Array.isArray(v) ? v[0] : v;
  };
  const client = h("x-hcg-client");
  const ts = h("x-hcg-timestamp");
  const nonce = h("x-hcg-nonce");
  const sig = h("x-hcg-signature");
  if (!client || !ts || !nonce || !sig) return { ok: false, code: "missing_signature" };
  if (client !== expectedClient) return { ok: false, code: "unknown_client" };
  if (!/^\d{9,11}$/.test(ts) || Math.abs(Number(ts) - nowMs / 1000) > EVENT_SKEW_SECONDS) return { ok: false, code: "stale" };
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(nonce)) return { ok: false, code: "bad_signature" };
  const expected = createHmac("sha256", secret).update(`${ts}\n${nonce}\n${method}\n${path}\n${bodyHash(raw)}\n`).digest("hex");
  if (!safeEqual(sig, expected)) return { ok: false, code: "bad_signature" };
  db.prepare("DELETE FROM s2s_nonces WHERE seen_at < ?").run(nowMs - 2 * EVENT_SKEW_SECONDS * 1000);
  const fresh = db.prepare("INSERT OR IGNORE INTO s2s_nonces (client, nonce, seen_at) VALUES (?, ?, ?)").run(client, nonce, nowMs);
  if (fresh.changes === 0) return { ok: false, code: "replayed" };
  return { ok: true };
}

// ------------------------------------------------------------------ HCG Payments (store-orders API)

/** Client for HCG Payments' store-orders API. HCG Payments must implement it (docs/contracts/hcg-store-payments-v1.md). */
export class HcgPaymentsStoreOrders implements PaymentGateway {
  readonly kind = "hcg-payments" as const;
  constructor(
    private readonly s: HcgPaymentsSettings,
    private readonly now: () => number,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async call(method: "GET" | "POST", path: string, body?: unknown, extra: Record<string, string> = {}): Promise<PaymentRequestView> {
    const raw = body === undefined ? "" : JSON.stringify(body);
    let res: Response;
    try {
      res = await this.fetchImpl(this.s.url + path, {
        method,
        headers: { accept: "application/json", ...(raw ? { "content-type": "application/json" } : {}), "x-hcg-contract": STORE_PAYMENTS_CONTRACT, ...signServiceRequest(this.s.secret, this.s.clientId, method, path, raw, this.now()), ...extra },
        body: raw || undefined,
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new GatewayError(503, "payments_unreachable", "HCG Payments could not be reached. Nothing was charged.");
    }
    const json = (await res.json().catch(() => ({}))) as Record<string, any>;
    if (!res.ok) throw new GatewayError(res.status, String(json.error?.code ?? "payments_error"), String(json.error?.message ?? `HCG Payments answered ${res.status}.`));
    const parsed = PaymentRequestViewSchema.safeParse(json);
    if (!parsed.success) throw new GatewayError(502, "payments_contract_mismatch", "HCG Payments answered in an unexpected form.");
    return parsed.data;
  }

  create(input: PaymentRequestInput, idempotencyKey: string) {
    return this.call("POST", "/v1/store-orders/payment-requests", input, { "idempotency-key": idempotencyKey });
  }

  get(id: string) {
    return this.call("GET", `/v1/store-orders/payment-requests/${encodeURIComponent(id)}`);
  }

  /**
   * HCG Payments' authoritative offer windows (campaign timing and availability), signed like every call. Returned
   * unparsed: offer-windows.ts validates it and fails closed.
   */
  async offers(): Promise<unknown> {
    const path = "/v1/store-orders/offers";
    let res: Response;
    try {
      res = await this.fetchImpl(this.s.url + path, {
        method: "GET", headers: { accept: "application/json", "x-hcg-contract": STORE_PAYMENTS_CONTRACT, ...signServiceRequest(this.s.secret, this.s.clientId, "GET", path, "", this.now()) },
        redirect: "error", signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new GatewayError(503, "payments_unreachable", "HCG Payments could not be reached.");
    }
    if (!res.ok) throw new GatewayError(res.status, "payments_error", `HCG Payments answered ${res.status}.`);
    return res.json();
  }

  /** HCG Payments docs/STORE-ORDERS.md "Pre-orders" §5: 202 first, 200 on repeat; 409/422/403 as GatewayError. */
  cancelPreorder(id: string, storeOrderId: string, notice?: CancellationNoticeBody) {
    return this.call("POST", `/v1/store-orders/payment-requests/${encodeURIComponent(id)}/cancellation`, notice, { "idempotency-key": `preorder-cancel:${storeOrderId}` });
  }
}

// ------------------------------------------------------------------ simulated HCG Payments (TEST MODE ONLY)

/**
 * Stands in for HCG Payments in test mode: it keeps payment requests in the Store's database and lets a test page or a
 * test drive "pay", "fail", "refund" or "dispute", which it reports as SIGNED events delivered through the real
 * /api/s2s/v1/payments/events verification path. It never moves money. Like HCG Payments, it refuses an amount that is
 * not the offer's price.
 */
/** The never-paid verification offer (VO-1): HCG Payments knows it by its store product and offer id. */
export const isVerificationRequest = (r: PaymentRequestInput) => r.product.offer_id === "hcg-payments-verification";

export class SimulatedPayments implements PaymentGateway {
  readonly kind = "simulated" as const;
  constructor(
    private readonly db: Db,
    private readonly now: () => number,
    private readonly priceOf: (offerId: string) => { amount: number; currency: string } | null,
    private readonly deliver: (raw: string, headers: Record<string, string>) => Promise<void>,
    private readonly eventsSecret: Buffer,
  ) {}

  private view(row: { id: string; request: string; status: string; refunded_amount: number; dispute_status: string; succeeded_at?: number | null; refunds?: string }): PaymentRequestView {
    const r = JSON.parse(row.request) as PaymentRequestInput;
    return {
      contract: STORE_PAYMENTS_CONTRACT, id: row.id, store_order_id: r.store_order_id, status: row.status as PaymentRequestView["status"], amount: r.amount, currency: r.currency,
      tax_amount: r.tax.amount, checkout_url: row.status === "requires_payment" && !isVerificationRequest(r) ? `/api/v1/test-payments/${row.id}` : null, expires_at: r.expires_at, mode: "test",
      refunded_amount: row.refunded_amount, dispute_status: row.dispute_status as PaymentRequestView["dispute_status"],
      ...(row.succeeded_at ? { succeeded_at: new Date(row.succeeded_at).toISOString(), succeeded_at_source: "charge" as const } : {}),
      refunds: JSON.parse(row.refunds ?? "[]") as NonNullable<PaymentRequestView["refunds"]>,
      ...this.deliveryOf(r, row),
    };
  }

  /**
   * HCG Payments' delivery decision as the simulator stands in for it: the hcg.withdrawal-period/1 record (contract time
   * = the provider payment time, default rule, 60-minute margin), the eligibility blocks and `may_deliver`. The
   * simulator knows no release of its own: in test mode the Store's approved release decides, so "awaiting_release"
   * is never a block here. `withdrawalOverride` (tests) replaces the record to exercise the Store's holds.
   */
  /** Tests: HCG Payments' operator command `verification open` (one payment request, then closed again). */
  verificationWindowOpen = false;
  /** Tests: "unreachable" stands for a provider outage at creation (expiry retried by HCG Payments' job). */
  verificationExpiry: "at-creation" | "unreachable" = "at-creation";
  withdrawalOverride: ((storeOrderId: string, wire: ReturnType<typeof withdrawalWire>) => unknown) | null = null;
  private deliveryOf(r: PaymentRequestInput, row: { status: string; refunded_amount: number; dispute_status: string; succeeded_at?: number | null; refunds?: string }) {
    const mode = r.terms.delivery_mode ?? "immediate";
    const held = !r.terms.delivery_consent;
    const t = this.now();
    const paidAt = row.status === "succeeded" ? (row.succeeded_at ?? null) : null;
    const wire = withdrawalWire(paidAt, { held, now: t });
    const withdrawal = this.withdrawalOverride ? this.withdrawalOverride(r.store_order_id, wire) : wire;
    const blocked: string[] = [];
    if (row.status !== "succeeded") blocked.push("not_paid");
    if (r.late_payment_policy === "refund" && paidAt !== null && paidAt > Date.parse(r.expires_at)) blocked.push("reservation");
    if (held && (wire.deliver_after === null || t < Date.parse(wire.deliver_after))) blocked.push("withdrawal_period");
    if (row.dispute_status === "open" || row.dispute_status === "lost") blocked.push("dispute");
    if (isVerificationRequest(r)) blocked.push("verification_offer");
    const refunds = JSON.parse(row.refunds ?? "[]") as { status: string; reason?: string | null }[];
    if (row.refunded_amount >= r.amount || refunds.some((x) => x.status !== "failed" && ["founding_late", "preorder_cancelled", "preorder_long_stop"].includes(x.reason ?? ""))) blocked.push("ended_by_refund");
    const mayDeliver = blocked.length === 0;
    return {
      may_deliver: mayDeliver,
      delivery: {
        mode, consent_to_immediate_delivery: !held,
        state: mode === "immediate" ? "immediate" : mode === "after-withdrawal-period" ? (blocked.includes("withdrawal_period") ? "awaiting_withdrawal_period" : "after_withdrawal_period") : "awaiting_release",
        long_stop_at: null, released_at: null, withdrawal,
        release: { state: mode === "at-release" ? "not_released" : "not_applicable", released_at: null },
        eligibility: { may_deliver: mayDeliver, blocked_by: blocked, deliverable_from: blocked.length === 1 && blocked[0] === "withdrawal_period" ? wire.deliver_after : null },
      },
    };
  }

  /** The current read-back, synchronously (the simulator lives in the Store's database). */
  peek(id: string): PaymentRequestView | null {
    const r = this.row(id);
    return r ? this.view(r) : null;
  }

  private row(id: string) {
    return this.db.prepare("SELECT * FROM simulated_payment_requests WHERE id = ?").get(id) as { id: string; request: string; status: string; refunded_amount: number; dispute_status: string; succeeded_at: number | null; refunds: string; created_at: number } | undefined;
  }

  async create(input: PaymentRequestInput, idempotencyKey: string) {
    const existing = this.db.prepare("SELECT * FROM simulated_payment_requests WHERE idempotency_key = ?").get(idempotencyKey) as Parameters<SimulatedPayments["view"]>[0] | undefined;
    if (existing) {
      if (JSON.stringify(JSON.parse(existing.request)) !== JSON.stringify(input)) throw new GatewayError(409, "idempotency_conflict", "This idempotency key was used with a different request.");
      return this.view(existing);
    }
    const price = this.priceOf(input.product.offer_id);
    if (!price || price.amount !== input.amount || price.currency !== input.currency) throw new GatewayError(422, "price_mismatch", "The amount is not this product's price.");
    // HCG Payments' verification offer (P-11, VO-1), as the simulator stands in for it: refused unless a single-use window
    // is open; the one session is expired before the answer (or, provider unreachable, its URL is withheld).
    const verification = isVerificationRequest(input);
    if (verification) {
      if (!this.verificationWindowOpen) throw new GatewayError(409, "verification_not_open", "No verification window is open for this offer.");
      this.verificationWindowOpen = false;
    }
    const id = `spr_${randomToken(12)}`;
    const t = this.now();
    const status = verification && this.verificationExpiry === "at-creation" ? "expired" : "requires_payment";
    this.db.prepare("INSERT INTO simulated_payment_requests (id, idempotency_key, request, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)").run(id, idempotencyKey, JSON.stringify(input), status, t, t);
    return this.view(this.row(id)!);
  }

  async get(id: string) {
    const r = this.row(id);
    if (!r) throw new GatewayError(404, "not_found", "No such payment request.");
    return this.view(r);
  }

  /** Drives the simulated provider and reports the change as a signed event. Returns the event it sent. */
  /**
   * `succeededAt` (pay): the provider's confirmation time, if not now (e.g. a success just before the deadline whose
   * event arrives later). `lateRefund` (pay): how HCG Payments' automatic late-payment refund ends, for requests with
   * `late_payment_policy: "refund"` that succeed after `expires_at` (default "succeed").
   */
  async act(id: string, action: "pay" | "processing" | "fail" | "cancel" | "expire" | "refund" | "partial-refund" | "dispute" | "dispute-won" | "dispute-lost", opts: { send?: boolean; succeededAt?: number; lateRefund?: "succeed" | "fail" } = {}) {
    const r = this.row(id);
    if (!r) throw new GatewayError(404, "not_found", "No such payment request.");
    const req = JSON.parse(r.request) as PaymentRequestInput;
    const set = (status: string, refunded = r.refunded_amount, dispute = r.dispute_status) =>
      this.db.prepare("UPDATE simulated_payment_requests SET status = ?, refunded_amount = ?, dispute_status = ?, updated_at = ? WHERE id = ?").run(status, refunded, dispute, this.now(), id);
    let type: PaymentEvent["type"];
    let refunded: number | undefined;
    switch (action) {
      case "pay":
        set("succeeded");
        this.db.prepare("UPDATE simulated_payment_requests SET succeeded_at = COALESCE(succeeded_at, ?) WHERE id = ?").run(opts.succeededAt ?? this.now(), id);
        type = "payment.confirmed";
        break;
      case "processing": set("processing"); type = "payment.processing"; break;
      case "fail": set("failed"); type = "payment.failed"; break;
      case "cancel": set("cancelled"); type = "payment_request.cancelled"; break;
      case "expire": set("expired"); type = "payment_request.expired"; break;
      case "refund":
        refunded = req.amount;
        set(r.status, refunded);
        this.addRefund(id, { id: `sre_${randomToken(8)}`, key: null, status: "succeeded", amount: req.amount - r.refunded_amount, currency: req.currency, reason: "erp", requested_at: new Date(this.now()).toISOString(), succeeded_at: new Date(this.now()).toISOString() });
        type = "refund.succeeded";
        break;
      case "partial-refund": refunded = Math.min(req.amount, r.refunded_amount + Math.floor(req.amount / 2)); set(r.status, refunded); type = "refund.succeeded"; break;
      case "dispute": set(r.status, r.refunded_amount, "open"); type = "dispute.opened"; break;
      case "dispute-won": set(r.status, r.refunded_amount, "won"); type = "dispute.won"; break;
      case "dispute-lost": set(r.status, r.refunded_amount, "lost"); type = "dispute.lost"; break;
    }
    const event: PaymentEvent = {
      contract: STORE_PAYMENTS_CONTRACT, event_id: `sevt_${randomToken(12)}`, type, occurred_at: new Date(this.now()).toISOString(), mode: "test",
      store_order_id: req.store_order_id, payment_request_id: id, correlation_id: req.correlation_id, ...(refunded !== undefined ? { refunded_amount: refunded } : {}),
      amount: req.amount, currency: req.currency, payment_request_status: this.row(id)!.status,
    };
    if (opts.send !== false) await this.send(event);
    // HCG Payments' automatic late-payment refund (proposed policy): once, in full, keyed to the payment request.
    // Only on the payment's first success (HCG Payments keys this refund `founding-late:<payment request id>`).
    if (action === "pay" && r.status !== "succeeded" && req.late_payment_policy === "refund") {
      const cur = this.row(id)!;
      if (cur.succeeded_at !== null && cur.succeeded_at > Date.parse(req.expires_at) && cur.refunded_amount < req.amount) {
        const ok = (opts.lateRefund ?? "succeed") === "succeed";
        if (ok) set(cur.status, req.amount);
        const at = new Date(this.now()).toISOString();
        this.addRefund(id, {
          id: `sre_${id.slice(-12)}`, key: `founding-late:${id}`, status: ok ? "succeeded" : "failed", amount: req.amount, currency: req.currency, reason: "founding_late",
          requested_at: at, ...(ok ? { succeeded_at: at } : { failed_at: at, failure_code: "simulated_failure" }),
        });
        const refundEvent: PaymentEvent = {
          contract: STORE_PAYMENTS_CONTRACT, event_id: `sevt_${randomToken(12)}`, type: ok ? "refund.succeeded" : "refund.failed", occurred_at: new Date(this.now()).toISOString(), mode: "test",
          store_order_id: req.store_order_id, payment_request_id: id, correlation_id: req.correlation_id, ...(ok ? { refunded_amount: req.amount } : {}), refund_id: `sre_${id.slice(-12)}`,
          amount: req.amount, currency: req.currency, payment_request_status: this.row(id)!.status,
        };
        if (opts.send !== false) await this.send(refundEvent);
      }
    }
    // HCG Payments' rule for the verification offer: a payment confirmed anyway is refunded in full, at once.
    if (action === "pay" && r.status !== "succeeded" && isVerificationRequest(req) && opts.send !== false) {
      const cur = this.row(id)!;
      if (cur.refunded_amount < req.amount) {
        this.db.prepare("UPDATE simulated_payment_requests SET refunded_amount = ?, updated_at = ? WHERE id = ?").run(req.amount, this.now(), id);
        this.addRefund(id, { id: `sre_${randomToken(8)}`, key: `verification:${id}`, status: "succeeded", amount: req.amount - cur.refunded_amount, currency: req.currency, reason: "verification_offer_never_sold", requested_at: new Date(this.now()).toISOString(), succeeded_at: new Date(this.now()).toISOString() });
        await this.send({
          contract: STORE_PAYMENTS_CONTRACT, event_id: `sevt_${randomToken(12)}`, type: "refund.succeeded", occurred_at: new Date(this.now()).toISOString(), mode: "test",
          store_order_id: req.store_order_id, payment_request_id: id, correlation_id: req.correlation_id, refunded_amount: req.amount, refund_id: `sre_v${id.slice(-11)}`,
        } as PaymentEvent);
      }
    }
    return event;
  }

  /**
   * TEST: HCG Payments' pre-order refunds: the customer's cancellation (`cancelPreorder`) and its own long-stop rule
   * (`longStopRefund`). Once per key; refused unless the payment succeeded and the request was made "at-release". The
   * outcome is reported as a signed refund event. `simulateRefund` lets tests make the next one fail.
   */
  simulateRefund: "succeed" | "fail" | "pending" = "succeed";
  /** TEST: errors the next cancellation calls throw, in order (before HCG Payments would act). */
  failCancellations: GatewayError[] = [];
  /** TEST: every cancellation body received, exactly as sent (null: empty body). */
  readonly cancellationBodies: (CancellationNoticeBody | null)[] = [];
  cancelPreorder(id: string, storeOrderId: string, notice?: CancellationNoticeBody) {
    this.cancellationBodies.push(notice ? JSON.parse(JSON.stringify(notice)) : null);
    const fail = this.failCancellations.shift();
    if (fail) return Promise.reject(fail);
    const r = this.row(id);
    try {
      if (notice && r) checkCancellationNotice(notice, r.created_at, this.now());
    } catch (e) {
      return Promise.reject(e);
    }
    return this.preorderRefund(id, { key: `preorder-cancel:${storeOrderId}`, reason: "preorder_cancelled", storeOrderId });
  }
  /** TEST: what HCG Payments does by itself at an order's locked long-stop date. */
  longStopRefund(id: string) {
    return this.preorderRefund(id, { key: `preorder-long-stop:${id}`, reason: "preorder_long_stop", storeOrderId: null });
  }
  private async preorderRefund(id: string, input: { key: string; reason: "preorder_cancelled" | "preorder_long_stop"; storeOrderId: string | null }) {
    const r = this.row(id);
    if (!r) throw new GatewayError(404, "not_found", "No such payment request.");
    const req = JSON.parse(r.request) as PaymentRequestInput;
    if (input.storeOrderId !== null && input.storeOrderId !== req.store_order_id) throw new GatewayError(404, "not_found", "No such payment request.");
    if (req.terms.delivery_mode !== "at-release") throw new GatewayError(422, "not_a_preorder", "This payment is not a pre-order.");
    const list = JSON.parse(r.refunds) as NonNullable<PaymentRequestView["refunds"]>;
    if (list.some((x) => x.key === input.key)) return this.view(r);
    if (r.status !== "succeeded") throw new GatewayError(409, "not_paid", "This pre-order is not paid.");
    if (r.refunded_amount >= req.amount) throw new GatewayError(409, "already_refunded", "This payment is already refunded.");
    const at = new Date(this.now()).toISOString();
    if (this.simulateRefund === "pending") {
      // Accepted, not yet completed at the provider: no event, nothing refunded.
      this.addRefund(id, { id: `sre_${randomToken(8)}`, key: input.key, status: "requested", amount: req.amount, currency: req.currency, reason: input.reason, requested_at: at });
      return this.view(this.row(id)!);
    }
    const ok = this.simulateRefund === "succeed";
    if (ok) this.db.prepare("UPDATE simulated_payment_requests SET refunded_amount = ?, updated_at = ? WHERE id = ?").run(req.amount, this.now(), id);
    const refundId = `sre_${randomToken(8)}`;
    this.addRefund(id, { id: refundId, key: input.key, status: ok ? "succeeded" : "failed", amount: req.amount, currency: req.currency, reason: input.reason, requested_at: at, ...(ok ? { succeeded_at: at } : { failed_at: at, failure_code: "simulated_failure" }) });
    const view = this.view(this.row(id)!);
    const event: PaymentEvent = {
      contract: STORE_PAYMENTS_CONTRACT, event_id: `sevt_${randomToken(12)}`, type: ok ? "refund.succeeded" : "refund.failed", occurred_at: at, mode: "test",
      store_order_id: req.store_order_id, payment_request_id: id, correlation_id: req.correlation_id, ...(ok ? { refunded_amount: req.amount } : {}), refund_id: refundId,
      amount: req.amount, currency: req.currency, payment_request_status: r.status,
    };
    // The Store records its request before calling, so the outcome event may arrive before this answer.
    await this.send(event).catch(() => undefined);
    return view;
  }

  private addRefund(id: string, refund: NonNullable<PaymentRequestView["refunds"]>[number]) {
    const list = JSON.parse(this.row(id)!.refunds) as NonNullable<PaymentRequestView["refunds"]>;
    this.db.prepare("UPDATE simulated_payment_requests SET refunds = ? WHERE id = ?").run(JSON.stringify([...list, refund]), id);
  }

  /** Signs and delivers an event exactly as HCG Payments would. */
  async send(event: unknown) {
    const raw = JSON.stringify(event);
    await this.deliver(raw, signServiceRequest(this.eventsSecret, "hcg-payments", "POST", "/api/s2s/v1/payments/events", raw, this.now()));
  }
}
