/**
 * St-4: the never-paid verification offer (docs/COMMERCIAL-READINESS-003.md §St-4; HCG Payments
 * STORE-INTEGRATION-002.md Q1, amendment VO-1 to hcg.store-payments/1).
 *
 * One live Checkout Session that nobody can pay: HCG Payments creates it and expires it in the same request, before
 * answering (VO-1 as revised with HCG Payments, 18 Dec 2026), and returns no checkout URL. The session's settings are
 * checked by reading it back from Stripe, on HCG Payments' side. The ownership is the approved one: the Store creates
 * the store order, HCG Payments creates the financial order and the only Checkout Session (POST
 * /v1/store-orders/payment-requests) and alone expires it. The Store never calls Stripe.
 *
 * The offer is not in the registry, so it is in no catalogue, search, sitemap, structured data or offer API. It is
 * reached only through a one-time operator link, while the server flag is on (HCG_STORE_VERIFICATION_OFFER=authorized
 * with the founder's authorization reference). It is a pre-order that is never released and has no licence: it never
 * delivers, licenses or grants anything, whatever an event says; a payment confirmed anyway is refused here and
 * refunded in full by HCG Payments' rule. Its identity is HCG's own support
 * address, never a customer's. Every step is recorded in verification_audit, with ids only.
 */
import { randomToken, sha256Hex } from "./crypto";
import { transaction, type Db } from "./db";
import { GatewayError, RETURN_DESTINATIONS, STORE_PAYMENTS_CONTRACT, type PaymentGateway, type PaymentRequestInput, type PaymentRequestView } from "./payments-contract";

/** HCG Payments registers the product as `verification_only` (P-11) and ERP as internal, never sellable (L-5). */
export const VERIFICATION_OFFER = {
  offerId: "hcg-payments-verification",
  productId: "hcg-payments-verification",
  /** HCG Payments identifies it by the store product and offer id (VO-1); no Payments product or price id is sent. */
  paymentsProductId: null,
  name: "HCG Payments verification (not for sale)",
  currency: "NOK",
  /** NOK 5.00, above Stripe's NOK minimum. Never charged by design. */
  amount: 500,
  tax: { jurisdiction: "NO", rateBasisPoints: 0 },
} as const;

/** The store order's payment window (HCG Payments extends the provider's to Stripe's 30-minute minimum). */
export const VERIFICATION_ORDER_WINDOW_MS = 10 * 60_000;
/** The long-stop: a mistaken payment that nobody cancels is refunded by then. */
export const VERIFICATION_LONG_STOP_MS = 7 * 24 * 3600_000;
/** One-time operator links are short-lived. */
export const VERIFICATION_LINK_MS = 30 * 60_000;

export const VERIFICATION_REF = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,63}$/;

const FINAL = ["expired", "cancelled", "refunded"];

export function audit(db: Db, at: number, ref: string, type: string, orderId: string | null = null, detail: Record<string, unknown> | null = null) {
  db.prepare("INSERT INTO verification_audit (at, authorization_ref, order_id, type, detail) VALUES (?, ?, ?, ?, ?)").run(at, ref, orderId, type, detail ? JSON.stringify(detail) : null);
}

interface VOrder { id: string; status: string; payment_request_id: string | null; verification_ref: string }

/**
 * Verification orders whose payment request has an unknown outcome: HCG Payments may or may not have created the
 * Checkout Session (no answer, a timeout, a 5xx or an unreadable answer; or the Store stopped before recording one).
 * They stay unresolved until `resolve` replays the identical request under the same idempotency key and learns the
 * answer. While one is unresolved, nothing else can start for that authorization, and reconciliation is never "ok".
 */
export function unresolvedVerificationOrders(db: Db, ref: string): string[] {
  return (db.prepare(
    `SELECT DISTINCT a.order_id FROM verification_audit a WHERE a.authorization_ref = ? AND a.type = 'payment_request_unresolved' AND a.order_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM verification_audit b WHERE b.authorization_ref = a.authorization_ref AND b.order_id = a.order_id AND b.type = 'payment_request_resolved' AND b.id > a.id)`,
  ).all(ref) as { order_id: string }[]).map((r) => r.order_id);
}

/**
 * Whether this authorization reference may still start its one verification: refused once an order for it got a
 * payment request (the single Checkout Session), while one is being started, or while the outcome of a request is
 * unknown. An order HCG Payments refused (no session) does not spend it.
 */
export function verificationState(db: Db, ref: string): "open" | "in_progress" | "unresolved" | "spent" {
  const orders = db.prepare("SELECT id, status, payment_request_id, verification_ref FROM orders WHERE verification_ref = ?").all(ref) as unknown as VOrder[];
  if (orders.some((o) => o.payment_request_id !== null)) return "spent";
  if (unresolvedVerificationOrders(db, ref).length) return "unresolved";
  if (orders.some((o) => !FINAL.includes(o.status))) return "in_progress";
  return "open";
}

/**
 * Whether a failed payment request proves that HCG Payments created nothing. Only an answer it gave on purpose does
 * (a 4xx with a reason, such as verification_not_open). No answer, a timeout, a 5xx, an unreadable answer or an
 * idempotency conflict leaves the outcome unknown.
 */
export const definiteRefusal = (e: unknown) => e instanceof GatewayError && e.status < 500 && e.code !== "idempotency_conflict" && e.code !== "payments_unreachable" && e.code !== "payments_contract_mismatch";

/** VO-1: the only acceptable answer to a verification payment request. */
export function verificationViewOk(view: PaymentRequestView, o: { id: string; amount: number; currency: string }, storeMode: string): boolean {
  return view.store_order_id === o.id && view.amount === o.amount && view.currency === o.currency && view.checkout_url === null
    && (view.status === "expired" || view.status === "requires_payment") && view.may_deliver !== true
    && (storeMode === "test" ? view.mode === "test" : view.mode === "live");
}

interface VInputOrder {
  id: string; reference: string; correlation_id: string; product_id: string; offer_id: string; guest_customer_id: string | null;
  currency: string; amount: number; tax_amount: number; tax_rate_bp: number; tax_jurisdiction: string; expires_at: number; terms_version: string;
}

/** The verification payment request, built only from the stored order, so a replay is byte-identical to the first. */
export function verificationInput(o: VInputOrder, email: string): PaymentRequestInput {
  return {
    contract: STORE_PAYMENTS_CONTRACT, store_order_id: o.id, order_reference: o.reference, correlation_id: o.correlation_id,
    product: { store_product_id: o.product_id, store_edition_id: null, offer_id: o.offer_id, payments_product_id: VERIFICATION_OFFER.paymentsProductId, payments_price_id: null },
    customer: { type: "guest", ref: o.guest_customer_id!, email }, currency: o.currency, amount: o.amount,
    tax: { amount: o.tax_amount, rate_basis_points: o.tax_rate_bp, inclusive: true, jurisdiction: o.tax_jurisdiction },
    expires_at: new Date(o.expires_at).toISOString(), return_destinations: RETURN_DESTINATIONS,
    // VO-1: never released, no consent to early delivery.
    terms: { version: o.terms_version, delivery_consent: false, delivery_mode: "at-release" },
  };
}

export const verificationIdempotencyKey = (orderId: string) => `store-order:${orderId}`;

/**
 * Resolves unresolved verification orders by replaying the identical payment request under the same idempotency key.
 * HCG Payments answers a replay with its original answer, whatever its window says now, so:
 * - a payment request comes back: it is attached to the order (the authorization is spent) and the reconciliation
 *   reads it back; an answer outside VO-1 is also recorded as a mismatch (a discrepancy);
 * - verification_not_open: no request exists under that key, so nothing was created;
 * - anything else: still unknown; the order stays unresolved.
 * The order's own status is never changed here (it stays cancelled or expired: it is never paid or delivered).
 */
export async function resolveVerification(db: Db, gateway: PaymentGateway, ref: string, email: string, storeMode: string, now: () => number) {
  const out: { orderId: string; outcome: "created" | "mismatch" | "none" | "unknown"; paymentRequest?: string; status?: string; code?: string }[] = [];
  for (const id of unresolvedVerificationOrders(db, ref)) {
    const o = db.prepare("SELECT * FROM orders WHERE id = ?").get(id) as unknown as VInputOrder & VOrder & { payment_request_id: string | null };
    let view: PaymentRequestView;
    try {
      view = await gateway.create(verificationInput(o, email), verificationIdempotencyKey(o.id));
    } catch (e) {
      const code = e instanceof GatewayError ? e.code : "error";
      if (e instanceof GatewayError && e.code === "verification_not_open") {
        audit(db, now(), ref, "payment_request_resolved", o.id, { outcome: "none", code });
        out.push({ orderId: o.id, outcome: "none", code });
      } else {
        audit(db, now(), ref, "payment_request_resolve_failed", o.id, { code });
        out.push({ orderId: o.id, outcome: "unknown", code });
      }
      continue;
    }
    if (view.store_order_id !== o.id) {
      audit(db, now(), ref, "payment_request_resolve_failed", o.id, { code: "wrong_store_order" });
      out.push({ orderId: o.id, outcome: "unknown", code: "wrong_store_order" });
      continue;
    }
    const ok = verificationViewOk(view, o, storeMode);
    transaction(db, () => {
      db.prepare("UPDATE orders SET payment_request_id = ?, payment_mode = ? WHERE id = ? AND payment_request_id IS NULL").run(view.id, view.mode, o.id);
      if (!ok) audit(db, now(), ref, "payment_request_mismatch", o.id, { paymentRequest: view.id, via: "resolve" });
      audit(db, now(), ref, "payment_request_resolved", o.id, { outcome: ok ? "created" : "mismatch", paymentRequest: view.id, status: view.status });
    });
    out.push({ orderId: o.id, outcome: ok ? "created" : "mismatch", paymentRequest: view.id, status: view.status });
  }
  return out;
}

/** Issues a one-time link token (the operator command prints it once; only its hash is stored). */
export function issueVerificationLink(db: Db, ref: string, now: number): { token: string; expiresAt: number } | { error: "spent" | "in_progress" | "unresolved" } {
  return transaction(db, () => {
    const s = verificationState(db, ref);
    if (s !== "open") {
      audit(db, now, ref, "link_refused", null, { reason: s });
      return { error: s };
    }
    const token = randomToken(32);
    db.prepare("INSERT INTO verification_links (token_hash, authorization_ref, created_at, expires_at) VALUES (?, ?, ?, ?)").run(sha256Hex(token), ref, now, now + VERIFICATION_LINK_MS);
    audit(db, now, ref, "link_issued", null, { expiresAt: new Date(now + VERIFICATION_LINK_MS).toISOString() });
    return { token, expiresAt: now + VERIFICATION_LINK_MS };
  });
}

export function linkOf(db: Db, token: string): { token_hash: string; authorization_ref: string; expires_at: number; used_at: number | null } | undefined {
  return db.prepare("SELECT token_hash, authorization_ref, expires_at, used_at FROM verification_links WHERE token_hash = ?").get(sha256Hex(token)) as never;
}

export interface VerificationReconciliation {
  authorizationRef: string;
  result: "ok" | "discrepancy" | "pending";
  orders: { orderId: string; status: string; paymentRequest: boolean }[];
  problems: string[];
}

/**
 * Reconciliation (V8): every verification order reached a final state without payment, and nothing was delivered,
 * licensed or granted for it. `paymentsStatus` is HCG Payments' read-back of the payment request when available.
 * Recorded in the audit; returns the result.
 */
export function reconcileVerification(db: Db, ref: string, now: number, paymentsStatus: Record<string, string | null> = {}): VerificationReconciliation {
  const orders = db.prepare("SELECT id, status, payment_request_id, verification_ref FROM orders WHERE verification_ref = ? ORDER BY created_at").all(ref) as unknown as VOrder[];
  // `waiting`: not settled yet, so "pending" (run again, or `resolve`). `problems`: a real gap, so "discrepancy".
  // Neither is ever reported as "ok": a session counts as expired only on HCG Payments' read-back.
  const waiting: string[] = [];
  const problems: string[] = [];
  const count = (sql: string, id: string) => (db.prepare(sql).get(id) as { n: number }).n;
  const unresolved = new Set(unresolvedVerificationOrders(db, ref));
  const mismatched = new Set((db.prepare("SELECT DISTINCT order_id FROM verification_audit WHERE authorization_ref = ? AND type = 'payment_request_mismatch' AND order_id IS NOT NULL").all(ref) as { order_id: string }[]).map((r) => r.order_id));
  for (const o of orders) {
    if (!FINAL.includes(o.status)) waiting.push(`${o.id}: not final (${o.status})`);
    if (unresolved.has(o.id)) waiting.push(`${o.id}: outcome of the payment request unknown (run \`verification.mjs resolve\`)`);
    if (mismatched.has(o.id)) problems.push(`${o.id}: HCG Payments' answer was outside the verification contract`);
    if (o.status === "refunded") problems.push(`${o.id}: was paid and refunded (incident)`);
    if (count("SELECT COUNT(*) AS n FROM store_entitlements WHERE order_id = ?", o.id)) problems.push(`${o.id}: has a store entitlement`);
    if (count("SELECT COUNT(*) AS n FROM licences WHERE order_id = ?", o.id)) problems.push(`${o.id}: has a licence`);
    if (count("SELECT COUNT(*) AS n FROM guest_download_grants WHERE order_id = ?", o.id)) problems.push(`${o.id}: has a download grant`);
    if (count("SELECT COUNT(*) AS n FROM central_grants WHERE purchase_key LIKE 'guest:' || ? || '%'", o.id)) problems.push(`${o.id}: has a central grant`);
    if (count("SELECT COUNT(*) AS n FROM test_entitlements WHERE source LIKE 'guest:' || ? || '%'", o.id)) problems.push(`${o.id}: has an entitlement`);
    if (o.payment_request_id) {
      const remote = paymentsStatus[o.payment_request_id];
      // Without HCG Payments' read-back the session's state is not known: never "ok" on the Store's word alone.
      if (remote === undefined || remote === null) waiting.push(`${o.id}: no read-back from HCG Payments for its payment request`);
      // A refunded mistaken payment stays "succeeded" in HCG Payments' read-back (with its refunded amount).
      // Still waiting on both sides (HCG Payments retrying its expiry) is pending, not a discrepancy.
      else if (FINAL.includes(o.status) && remote !== "expired" && remote !== "cancelled" && !(o.status === "refunded" && remote === "succeeded")) problems.push(`${o.id}: HCG Payments reports ${remote}`);
    }
  }
  if (orders.filter((o) => o.payment_request_id !== null).length > 1) problems.push("more than one payment request for one authorization");
  const result: VerificationReconciliation["result"] = problems.length ? "discrepancy" : waiting.length ? "pending" : "ok";
  const all = [...problems, ...waiting];
  const r: VerificationReconciliation = { authorizationRef: ref, result, orders: orders.map((o) => ({ orderId: o.id, status: o.status, paymentRequest: o.payment_request_id !== null })), problems: all };
  audit(db, now, ref, "reconciled", null, { result, orders: r.orders.length, problems: all });
  return r;
}

/** The audit trail for one authorization reference, oldest first. */
export function verificationAudit(db: Db, ref: string) {
  return (db.prepare("SELECT at, order_id, type, detail FROM verification_audit WHERE authorization_ref = ? ORDER BY id").all(ref) as { at: number; order_id: string | null; type: string; detail: string | null }[])
    .map((a) => ({ at: new Date(a.at).toISOString(), orderId: a.order_id, type: a.type, detail: a.detail ? JSON.parse(a.detail) : null }));
}
