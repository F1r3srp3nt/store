import { useId } from "react";
import { Link } from "react-router-dom";
import type { ShowcaseOffers } from "../../commerce/useShowcaseOffers";
import type { Product } from "../../domain/schema";
import { formatAmount, type CommerceStateId, type ShowcaseOffer } from "../../domain/showcase-offers";
import { IconArrowRight, IconLock } from "../Icons";

/**
 * The reusable, state-driven purchase button (STORE-UX-003). One component for the homepage flagship and the product
 * page, so both always say the same thing.
 *
 * The state comes only from HCG Store's commercial decision (`commerce`, which follows HCG Payments), never from a date
 * on this page, a presentation setting or a client flag:
 *
 *   commerce "coming-soon"           → "Pre-order (Soon)"      disabled, nothing can start
 *   commerce "preorder-open"         → "Pre-order Now"         link to HCG Store's checkout page for the server's offer
 *   commerce "available"             → "Purchase"              link to HCG Store's checkout page for the server's offer
 *   commerce "preorder-unavailable"  → "Currently Unavailable" disabled
 *   commerce "founding-expired"      → "Founding Edition ended" disabled, expired-offer presentation
 *
 * It fails closed: while loading, without a server, with an unknown state, or when the server's open decision names an
 * offer it did not list as purchasable, the button is disabled. Even an enabled button only links to /buy, whose
 * server re-checks everything before any payment session exists; this component never creates an order or a checkout.
 */

export type PurchaseKind = "soon" | "preorder" | "purchase" | "unavailable" | "ended";

export interface PurchaseAction {
  kind: PurchaseKind;
  /** The commercial state this came from ("loading" before HCG Store answered). */
  state: CommerceStateId | "loading";
  label: string;
  /** Only for "preorder" and "purchase": HCG Store's checkout page for the server's offer. */
  href: string | null;
  offer: ShowcaseOffer | null;
  /** Why nothing can be bought, for disabled states. */
  note: string | null;
}

export const PURCHASE_LABELS: Record<PurchaseKind, string> = {
  soon: "Pre-order (Soon)",
  preorder: "Pre-order Now",
  purchase: "Purchase",
  unavailable: "Currently Unavailable",
  ended: "Founding Edition ended",
};

/** Why the button is disabled, by the server's reason code. */
export const REASON_TEXT: Record<string, string> = {
  payments_unavailable: "The payment service is not responding right now. No order is created and nothing is charged. Try again later.",
  checkout_not_available: "Pre-orders are paused while checkout is being prepared. Nothing can be charged.",
  preorders_not_supported_by_payments: "Pre-orders are paused while the payment service is being prepared for them. Nothing can be charged.",
  delivery_commitment_not_approved: "Pre-orders open once the delivery commitment and launch terms are confirmed. Nothing can be bought yet.",
  commercial_activation_pending: "Pre-orders open once HCG approves the commercial launch. Nothing can be bought yet.",
  campaign_authority_unavailable: "The offer could not be confirmed right now, so nothing can be bought. Try again later.",
  no_server: "Pre-orders open once HCG approves the commercial launch. Nothing can be bought or charged yet.",
};
const NOTE_FALLBACK = "Nothing can be bought or charged yet.";
const NOTE_UNVERIFIED = "Availability could not be confirmed, so nothing can be bought right now. Try again later.";
const NOTE_ENDED = "The Founding Edition offer has ended. The Standard Edition opens later; nothing can be bought yet.";

/** The button's state from HCG Store's decision. Pure, so every state can be tested in isolation. */
export function purchaseAction(product: Pick<Product, "id">, offers: ShowcaseOffers): PurchaseAction {
  const closed = (kind: PurchaseKind, state: PurchaseAction["state"], note: string | null): PurchaseAction => ({ kind, state, label: PURCHASE_LABELS[kind], href: null, offer: null, note });
  if (offers.status !== "ready") return closed("soon", "loading", null);
  const c = offers.commerce;
  switch (c.state) {
    case "preorder-open":
    case "available": {
      // Only an offer HCG Store's own server listed as purchasable may be linked; the registry never is.
      const offer = offers.source === "live" && c.offerId ? offers.offers.find((o) => o.id === c.offerId && o.purchasable) ?? null : null;
      if (!offer) return closed("unavailable", c.state, NOTE_UNVERIFIED);
      const kind = c.state === "preorder-open" ? "preorder" : "purchase";
      return { kind, state: c.state, label: PURCHASE_LABELS[kind], href: `/buy/${encodeURIComponent(product.id)}?offer=${encodeURIComponent(offer.id)}`, offer, note: null };
    }
    case "preorder-unavailable":
      return closed("unavailable", c.state, REASON_TEXT[c.reason ?? ""] ?? NOTE_UNVERIFIED);
    case "founding-expired":
      return closed("ended", c.state, NOTE_ENDED);
    case "coming-soon":
      return closed("soon", c.state, REASON_TEXT[c.reason ?? ""] ?? NOTE_FALLBACK);
    default:
      // A state this page does not know is never treated as open.
      return closed("unavailable", "preorder-unavailable", NOTE_UNVERIFIED);
  }
}

/**
 * The button and, when disabled, the reason beneath it. `showNote` false hides the reason visually only where the
 * surrounding panel already says it (it stays the button's description for assistive technology).
 */
export function PurchaseButton({ product, offers, className, showNote = true }: { product: Product; offers: ShowcaseOffers; className?: string; showNote?: boolean }) {
  const a = purchaseAction(product, offers);
  const noteId = useId();
  const common = { "data-testid": "preorder-button", "data-purchase-state": a.kind } as const;
  if (a.href && a.offer) {
    return (
      <Link className={`button button--primary purchase-button purchase-button--${a.kind}${className ? ` ${className}` : ""}`} to={a.href} {...common}>
        <span className="purchase-button__label">{a.label}</span>
        <span className="purchase-button__offer">
          {a.offer.title} · {formatAmount(a.offer)}
        </span>
        <IconArrowRight />
      </Link>
    );
  }
  return (
    <span className="purchase-button__wrap">
      <button
        type="button"
        className={`button purchase-button purchase-button--${a.kind}${className ? ` ${className}` : ""}`}
        disabled
        aria-describedby={a.note ? noteId : undefined}
        {...common}
      >
        {a.kind === "soon" ? (
          <>
            <span className="purchase-button__label">Pre-order</span> <span className="purchase-button__soon">(Soon)</span>
          </>
        ) : (
          <>
            <IconLock /> <span className="purchase-button__label">{a.label}</span>
          </>
        )}
      </button>
      {a.note && (
        <span id={noteId} className={`purchase-button__note${showNote ? "" : " visually-hidden"}`} role={a.kind === "unavailable" ? "status" : undefined}>
          {a.note}
        </span>
      )}
    </span>
  );
}
