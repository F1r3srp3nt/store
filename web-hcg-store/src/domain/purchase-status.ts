/**
 * The customer-facing purchase status (LIFEOS-PREORDER-001): one authoritative definition, derived only from the
 * Store's order view, which the server decides. Customer-facing labels in English and Norwegian Bokmål. Other HCG
 * applications that show a purchase state reuse these ids and labels verbatim (docs/PURCHASE-STATUS.md).
 *
 * The five main states of a purchase, in order:
 *   purchase-confirmed → awaiting-release → awaiting-delivery → licence-available → (licence-activated)
 * The last one, licence-activated, is local to each device and is owned by the application. The Store never learns it.
 */
/** The fields of the Store's order view (GET /api/v1/orders/:id) that decide the status. */
export interface PurchaseStatusInput {
  status: string;
  entitlement?: "active" | "suspended" | "revoked" | null;
  licence?: unknown;
  foundingLateRefund?: string | null;
  delivery?: { mode: "immediate" | "after-withdrawal-period" | "at-release" } | null;
  preorder?: { released: boolean; cancellation: "requested" | "completed" | "failed" | null; cancellationReason: "customer" | "long_stop" | null } | null;
}

export const PURCHASE_STATUSES = [
  // Before a purchase exists
  "payment-pending", "payment-not-completed",
  // The five main states (licence-activated is the application's, never the Store's)
  "purchase-confirmed", "awaiting-release", "awaiting-delivery", "licence-available", "licence-activated",
  // Ended or paused
  "cancelled-refund-in-progress", "cancelled-refunded",
  "long-stop-refund-in-progress", "long-stop-refunded",
  "founding-late-refund-in-progress", "founding-late-refunded",
  "refund-handled-by-hcg", "refunded", "licence-suspended", "licence-revoked",
] as const;
export type PurchaseStatus = (typeof PURCHASE_STATUSES)[number];

export const PURCHASE_STATUS_LABELS: Record<PurchaseStatus, { en: string; nb: string }> = {
  "payment-pending": { en: "Waiting for payment confirmation", nb: "Venter på bekreftet betaling" },
  "payment-not-completed": { en: "Payment not completed", nb: "Betalingen ble ikke fullført" },
  "purchase-confirmed": { en: "Purchase confirmed", nb: "Kjøpet er bekreftet" },
  "awaiting-release": { en: "Awaiting product release", nb: "Venter på utgivelse" },
  "awaiting-delivery": { en: "Awaiting licence delivery", nb: "Venter på levering av lisensen" },
  "licence-available": { en: "Licence available", nb: "Lisensen er tilgjengelig" },
  "licence-activated": { en: "Licence activated", nb: "Lisensen er aktivert" },
  "cancelled-refund-in-progress": { en: "Cancelled · full refund in progress", nb: "Avbestilt · full refusjon pågår" },
  "cancelled-refunded": { en: "Cancelled and refunded in full", nb: "Avbestilt og refundert i sin helhet" },
  "long-stop-refund-in-progress": { en: "Not released in time · automatic full refund in progress", nb: "Ikke utgitt i tide · automatisk full refusjon pågår" },
  "long-stop-refunded": { en: "Not released in time · refunded in full", nb: "Ikke utgitt i tide · refundert i sin helhet" },
  "founding-late-refund-in-progress": { en: "Payment arrived after the Founding offer ended · automatic full refund in progress", nb: "Betalingen kom etter at Founding-tilbudet var over · automatisk full refusjon pågår" },
  "founding-late-refunded": { en: "Payment arrived after the Founding offer ended · refunded in full", nb: "Betalingen kom etter at Founding-tilbudet var over · refundert i sin helhet" },
  "refund-handled-by-hcg": { en: "Refund being completed by HCG · no action needed", nb: "HCG fullfører refusjonen · du trenger ikke gjøre noe" },
  "refunded": { en: "Refunded", nb: "Refundert" },
  "licence-suspended": { en: "Licence paused while a payment dispute is resolved", nb: "Lisensen er satt på pause mens en betalingstvist avklares" },
  "licence-revoked": { en: "Licence revoked", nb: "Lisensen er trukket tilbake" },
};

const UNPAID = new Set(["created", "awaiting_payment", "payment_processing"]);
const NOT_COMPLETED = new Set(["payment_failed", "expired", "cancelled"]);

/**
 * The Store's status of a purchase. Never "licence-activated": only the application on the customer's device knows that.
 * `now` is only used to tell a held delivery from one that is due.
 */
export function purchaseStatus(o: PurchaseStatusInput): Exclude<PurchaseStatus, "licence-activated"> {
  if (UNPAID.has(o.status)) return "payment-pending";
  if (NOT_COMPLETED.has(o.status)) return "payment-not-completed";
  // A delivered licence that was taken back (refund after delivery, chargeback) or paused (open dispute).
  if (o.entitlement === "revoked") return "licence-revoked";
  if (o.status === "disputed" || o.entitlement === "suspended") return "licence-suspended";
  // Refunds before delivery, by cause. "failed" means HCG completes the refund manually.
  const late = o.foundingLateRefund ?? null;
  if (late === "requested") return "founding-late-refund-in-progress";
  if (late === "completed") return "founding-late-refunded";
  if (late === "failed") return "refund-handled-by-hcg";
  const cancel = o.preorder?.cancellation ?? null;
  if (cancel) {
    const longStop = o.preorder?.cancellationReason === "long_stop";
    if (cancel === "failed") return "refund-handled-by-hcg";
    if (cancel === "completed" || o.status === "refunded") return longStop ? "long-stop-refunded" : "cancelled-refunded";
    return longStop ? "long-stop-refund-in-progress" : "cancelled-refund-in-progress";
  }
  if (o.status === "refunded") return "refunded";
  if (o.status === "fulfilled") return o.licence ? "licence-available" : "purchase-confirmed";
  // Paid, not delivered yet (payment_confirmed, fulfillment_pending).
  if (o.delivery?.mode === "at-release" && o.preorder && !o.preorder.released) return "awaiting-release";
  if (o.delivery?.mode === "at-release" || o.delivery?.mode === "after-withdrawal-period") return "awaiting-delivery";
  return "purchase-confirmed";
}

export const purchaseStatusLabel = (s: PurchaseStatus, lang: "en" | "nb") => PURCHASE_STATUS_LABELS[s][lang];
