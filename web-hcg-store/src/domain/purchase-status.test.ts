import { describe, expect, it } from "vitest";
import type { OrderView } from "../account/guest-api";
import { PURCHASE_STATUSES, PURCHASE_STATUS_LABELS, purchaseStatus } from "./purchase-status";

const LICENCE = { id: "lic_1", format: "hcg-licence/1", keyId: "k1", token: "t", issuedAt: "2027-03-01T08:00:00Z" };
const base = (o: Partial<OrderView> = {}): OrderView => ({
  orderId: "ord_1", reference: "HCG-1", status: "payment_confirmed", customerType: "guest", product: { id: "hcg-lifeos", name: "LifeOS" }, edition: null,
  currency: "NOK", amount: 69900, taxAmount: 0, taxRateBasisPoints: 0, taxJurisdiction: "NO", createdAt: "2026-12-15T12:00:00Z", latePayment: false,
  refund: { status: "none", amount: 0 }, dispute: "none", entitlement: null, licence: null, downloads: [], downloadsAvailable: false, access: "purchase",
  claimed: false, recoveryAvailable: true, ...o,
});
const preorder = (p: Partial<NonNullable<OrderView["preorder"]>> = {}) => ({
  expectedDelivery: null, longStop: "2027-04-01T00:00:00+02:00", released: false, cancellable: true, cancellation: null, cancellationReason: null, cancellationRequestedAt: null, ...p,
});
const atRelease = { mode: "at-release" as const, deliverAfter: null, withdrawalUntil: "2026-12-29T22:59:59.999Z", withdrawalRequested: null };

describe("purchase status (docs/PURCHASE-STATUS.md)", () => {
  it("has an English and a Norwegian label for every status", () => {
    for (const s of PURCHASE_STATUSES) expect(PURCHASE_STATUS_LABELS[s].en && PURCHASE_STATUS_LABELS[s].nb, s).toBeTruthy();
    expect(Object.keys(PURCHASE_STATUS_LABELS).sort()).toEqual([...PURCHASE_STATUSES].sort());
  });

  it("the five main states of a pre-order (the fifth is the application's)", () => {
    expect(purchaseStatus(base({ status: "awaiting_payment" }))).toBe("payment-pending");
    expect(purchaseStatus(base({ delivery: atRelease, preorder: preorder() }))).toBe("awaiting-release");
    // Released, but held for the withdrawal period (or HCG Payments has not released it yet).
    expect(purchaseStatus(base({ delivery: { ...atRelease, deliverAfter: "2026-12-29T23:00:00Z" }, preorder: preorder({ released: true }) }))).toBe("awaiting-delivery");
    expect(purchaseStatus(base({ status: "fulfilled", licence: LICENCE, entitlement: "active", delivery: atRelease, preorder: preorder({ released: true, cancellable: false }) }))).toBe("licence-available");
    expect(PURCHASE_STATUSES).toContain("licence-activated");
  });

  it("ordinary purchases: confirmed while being prepared, awaiting delivery when held, then licence available", () => {
    expect(purchaseStatus(base({ status: "fulfillment_pending", delivery: { mode: "immediate", deliverAfter: null, withdrawalUntil: null, withdrawalRequested: null } }))).toBe("purchase-confirmed");
    expect(purchaseStatus(base({ delivery: { mode: "after-withdrawal-period", deliverAfter: "2027-11-01T23:00:00Z", withdrawalUntil: "2027-11-01T22:59:59.999Z", withdrawalRequested: null } }))).toBe("awaiting-delivery");
    expect(purchaseStatus(base({ status: "fulfilled", licence: LICENCE, entitlement: "active" }))).toBe("licence-available");
  });

  it("ended or paused purchases, by cause", () => {
    expect(purchaseStatus(base({ status: "expired" }))).toBe("payment-not-completed");
    expect(purchaseStatus(base({ delivery: atRelease, preorder: preorder({ cancellation: "requested", cancellationReason: "customer" }) }))).toBe("cancelled-refund-in-progress");
    expect(purchaseStatus(base({ status: "refunded", delivery: atRelease, preorder: preorder({ cancellation: "completed", cancellationReason: "customer" }) }))).toBe("cancelled-refunded");
    expect(purchaseStatus(base({ delivery: atRelease, preorder: preorder({ cancellation: "requested", cancellationReason: "long_stop" }) }))).toBe("long-stop-refund-in-progress");
    expect(purchaseStatus(base({ status: "refunded", delivery: atRelease, preorder: preorder({ cancellation: "completed", cancellationReason: "long_stop" }) }))).toBe("long-stop-refunded");
    expect(purchaseStatus(base({ foundingLateRefund: "requested", delivery: atRelease, preorder: preorder() }))).toBe("founding-late-refund-in-progress");
    expect(purchaseStatus(base({ status: "refunded", foundingLateRefund: "completed" }))).toBe("founding-late-refunded");
    expect(purchaseStatus(base({ foundingLateRefund: "failed" }))).toBe("refund-handled-by-hcg");
    expect(purchaseStatus(base({ delivery: atRelease, preorder: preorder({ cancellation: "failed", cancellationReason: "customer" }) }))).toBe("refund-handled-by-hcg");
    expect(purchaseStatus(base({ status: "refunded", refund: { status: "full", amount: 69900 } }))).toBe("refunded");
    expect(purchaseStatus(base({ status: "disputed", licence: LICENCE, entitlement: "suspended" }))).toBe("licence-suspended");
    expect(purchaseStatus(base({ status: "refunded", licence: LICENCE, entitlement: "revoked" }))).toBe("licence-revoked");
  });
});
