import type { DatabaseSync } from "node:sqlite";

export interface FoundingLateRefund {
  orderId: string; reference: string; offerId: string; paymentRequestId: string | null; amount: number; currency: string;
  reservedUntil: string; paidAt: string | null; paidAtSource: string | null;
  refund: "requested" | "completed" | "failed"; requestedAt: string | null; updatedAt: string | null; refundRef: string | null;
}

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

/** Founding payments confirmed after their reservation (B6), oldest first; open ones (requested or failed) unless `all`. */
export function foundingLateRefunds(db: DatabaseSync, opts: { all?: boolean } = {}): FoundingLateRefund[] {
  const rows = db.prepare(`SELECT id, reference, offer_id, payment_request_id, amount, currency, expires_at, paid_at, paid_at_source,
      founding_late_refund, founding_late_refund_requested_at, founding_late_refund_updated_at, founding_late_refund_ref
    FROM orders WHERE founding_late_refund IS NOT NULL ${opts.all ? "" : "AND founding_late_refund != 'completed'"}
    ORDER BY founding_late_refund_requested_at, id`).all() as {
      id: string; reference: string; offer_id: string; payment_request_id: string | null; amount: number; currency: string; expires_at: number;
      paid_at: number | null; paid_at_source: string | null; founding_late_refund: FoundingLateRefund["refund"];
      founding_late_refund_requested_at: number | null; founding_late_refund_updated_at: number | null; founding_late_refund_ref: string | null;
    }[];
  return rows.map((r) => ({
    orderId: r.id, reference: r.reference, offerId: r.offer_id, paymentRequestId: r.payment_request_id, amount: r.amount, currency: r.currency,
    reservedUntil: iso(r.expires_at)!, paidAt: iso(r.paid_at), paidAtSource: r.paid_at_source, refund: r.founding_late_refund,
    requestedAt: iso(r.founding_late_refund_requested_at), updatedAt: iso(r.founding_late_refund_updated_at), refundRef: r.founding_late_refund_ref,
  }));
}

export interface PaymentTimingHeld { orderId: string; reference: string; offerId: string; paymentRequestId: string | null; reservedUntil: string; receivedAt: string | null }

/** Founding payments held because their payment time was not established, still unreconciled (oldest first). */
export function paymentTimingHeld(db: DatabaseSync): PaymentTimingHeld[] {
  const rows = db.prepare(`SELECT id, reference, offer_id, payment_request_id, expires_at, confirmed_at FROM orders
    WHERE payment_timing_hold = 'held' AND status != 'refunded' ORDER BY confirmed_at, id`).all() as {
      id: string; reference: string; offer_id: string; payment_request_id: string | null; expires_at: number; confirmed_at: number | null;
    }[];
  return rows.map((r) => ({ orderId: r.id, reference: r.reference, offerId: r.offer_id, paymentRequestId: r.payment_request_id, reservedUntil: iso(r.expires_at)!, receivedAt: iso(r.confirmed_at) }));
}

export interface PreorderRefund {
  orderId: string; reference: string; offerId: string; paymentRequestId: string | null; amount: number; currency: string;
  reason: "customer" | "long_stop" | null; refund: "requested" | "completed" | "failed"; requestedAt: string | null; updatedAt: string | null; refundRef: string | null;
  longStop: string | null;
  /** The customer's rf-s1/1 notice (null: long-stop, or a cancellation recorded before the notice existed) and its relay. */
  notice: { id: string; receivedAt: string; form: string; channel: string; contentSha256: string; termsVersion: string; relay: { outcome: string | null; attempts: number; lastAt: string | null; code: string | null } } | null;
}

/** Pre-orders cancelled before delivery or at their long-stop (LIFEOS-PREORDER-001); open ones (requested or failed) unless `all`. */
export function preorderRefunds(db: DatabaseSync, opts: { all?: boolean } = {}): PreorderRefund[] {
  const rows = db.prepare(`SELECT id, reference, offer_id, payment_request_id, amount, currency, preorder_cancel, preorder_cancel_reason,
      preorder_cancel_requested_at, preorder_cancel_updated_at, preorder_cancel_ref, preorder_long_stop
    FROM orders WHERE preorder_cancel IS NOT NULL ${opts.all ? "" : "AND preorder_cancel != 'completed'"}
    ORDER BY preorder_cancel_requested_at, id`).all() as {
      id: string; reference: string; offer_id: string; payment_request_id: string | null; amount: number; currency: string; preorder_cancel: PreorderRefund["refund"];
      preorder_cancel_reason: PreorderRefund["reason"]; preorder_cancel_requested_at: number | null; preorder_cancel_updated_at: number | null; preorder_cancel_ref: string | null; preorder_long_stop: number | null;
    }[];
  return rows.map((r) => ({
    orderId: r.id, reference: r.reference, offerId: r.offer_id, paymentRequestId: r.payment_request_id, amount: r.amount, currency: r.currency,
    reason: r.preorder_cancel_reason, refund: r.preorder_cancel, requestedAt: iso(r.preorder_cancel_requested_at), updatedAt: iso(r.preorder_cancel_updated_at),
    refundRef: r.preorder_cancel_ref, longStop: iso(r.preorder_long_stop),
    notice: noticeOf(db, r.id),
  }));
}

function noticeOf(db: DatabaseSync, orderId: string): PreorderRefund["notice"] {
  const n = db.prepare("SELECT id, notice_received_at, form, channel, content_sha256, terms_version FROM refund_notices WHERE order_id = ? AND category = 'cancel'").get(orderId) as
    { id: string; notice_received_at: number; form: string; channel: string; content_sha256: string; terms_version: string } | undefined;
  if (!n) return null;
  const last = db.prepare("SELECT outcome, at, code FROM refund_notice_relays WHERE notice_id = ? ORDER BY id DESC LIMIT 1").get(n.id) as { outcome: string; at: number; code: string | null } | undefined;
  const attempts = (db.prepare("SELECT COUNT(*) AS c FROM refund_notice_relays WHERE notice_id = ?").get(n.id) as { c: number }).c;
  return {
    id: n.id, receivedAt: iso(n.notice_received_at)!, form: n.form, channel: n.channel, contentSha256: n.content_sha256, termsVersion: n.terms_version,
    relay: { outcome: last?.outcome ?? null, attempts, lastAt: iso(last?.at ?? null), code: last?.code ?? null },
  };
}
