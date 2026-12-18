/**
 * Guest purchases (docs/GUEST-COMMERCE.md). Same-origin calls to the HCG Store server. The browser holds only HttpOnly
 * cookies (a purchase session and, after email verification, a short recovery session); every price, tax amount,
 * order state, licence and download decision is the server's. Nothing here grants access.
 */
import { StoreApiError, StoreServerUnavailable } from "./api";

export interface GuestOffer {
  id: string; title: string; productId: string; productName: string; editionId: string | null; editionName: string | null;
  currency: string; amount: number; taxAmount: number | null; taxRateBasisPoints: number | null; taxLabel: string | null; taxJurisdiction: string | null;
  licence: { type: "perpetual"; updates: "all" | "same-major"; major: number | null } | null;
  availableUntil: string | null; window: "upcoming" | "open" | "ended"; purchasable: boolean;
  summary?: string | null; systemRequirements?: string[]; compatibility?: string[];
  /** A paid pre-order (LIFEOS-PREORDER-001): the approved delivery commitment, shown before payment. */
  preorder?: PreorderTerms & { available: boolean } | null;
  /** Recognition keys the signed licence will carry (e.g. the Founding Player keys). */
  licenceEntitlements?: string[];
}
export interface PreorderTerms { expectedDelivery: string | null; longStop: string | null; platforms: string[]; includedAtDelivery: string[] }
export interface LegalSetDocument { id: string; language: "en" | "nb"; title: string; version: string; sha256: string; status: "draft" | "approved" | "active" | "archived"; role: "accepted" | "informed"; href: string }
export type ConsentId = "terms-acceptance" | "immediate-delivery" | "withdrawal-acknowledgement" | "deferred-delivery" | "preorder-acknowledgement" | "preorder-early-delivery";
export interface GuestLegal {
  language: "en" | "nb"; mode: "test" | "live"; setId: string | null; documents: LegalSetDocument[]; missing: string[];
  consents: Record<ConsentId, { id: ConsentId; version: string; text: string; sha256: string }>;
  deferredDeliveryAvailable: boolean; withdrawalPeriodDays: number; preordersAvailable?: boolean;
  seller: { lines: string[]; vat: string; vatRegistered: boolean } | null;
}
export interface GuestOffersDoc { available: boolean; termsVersion: string; recoveryAvailable: boolean; offers: GuestOffer[]; legal?: GuestLegal | null; testCheckoutOrigins?: string[] }
export type DeliveryChoice = { mode: "immediate"; consent: true; acknowledgement: true } | { mode: "after-withdrawal-period" } | { mode: "at-release"; acknowledgement: true; consent?: true; withdrawalAcknowledgement?: true };

export type OrderStatus =
  | "created" | "awaiting_payment" | "payment_processing" | "payment_confirmed" | "fulfillment_pending" | "fulfilled"
  | "payment_failed" | "expired" | "cancelled" | "refunded" | "disputed";

export interface OrderView {
  orderId: string; reference: string; status: OrderStatus; customerType: "guest" | "connected";
  product: { id: string; name: string }; edition: { id: string; name: string } | null;
  currency: string; amount: number; taxAmount: number; taxRateBasisPoints: number; taxJurisdiction: string; createdAt: string; latePayment: boolean;
  refund: { status: "none" | "partial" | "full"; amount: number }; dispute: "none" | "open" | "won" | "lost";
  entitlement: "active" | "suspended" | "revoked" | null;
  licence: { id: string; format: string; keyId: string; token: string; issuedAt: string } | null;
  downloads: { artifactId: string; fileName: string; sha256: string }[];
  downloadsAvailable: boolean; access: "purchase" | "recovery" | "claimed"; claimed: boolean; /** St-7: whether account linking is switched on (absent from older servers: treated as off). */ claimAvailable?: boolean; recoveryAvailable: boolean;
  /**
   * The withdrawal period is HCG Payments' (hcg.withdrawal-period/1): `withdrawalUntil` is its statutory end (last
   * instant), `withdrawalLastDay` its last day, `deliverAfter` when a held delivery can happen. All null until HCG
   * Payments has given them. `deliveryConfirming`: the delivery is held while the Store confirms it with HCG Payments.
   */
  delivery?: { mode: "immediate" | "after-withdrawal-period" | "at-release"; deliverAfter: string | null; withdrawalUntil: string | null; withdrawalRequested: string | null; withdrawalLastDay?: string | null; deliveryConfirming?: boolean };
  seller?: { lines: string[] } | null;
  documents?: { id: string; language: string; version: string; sha256: string; status: string; role: string; href: string }[];
  confirmationAvailable?: boolean;
  reservedUntil?: string; foundingLateRefund?: string | null; paymentTimingHeld?: boolean;
  preorder?: {
    expectedDelivery: string | null; longStop: string | null; released: boolean; cancellable: boolean;
    earlyDeliveryConsent?: boolean; releasedAt?: string | null;
    cancellation: "requested" | "completed" | "failed" | null; cancellationReason: "customer" | "long_stop" | null; cancellationRequestedAt: string | null;
  } | null;
  licenceEntitlements?: string[];
}

export class GuestApiError extends StoreApiError {
  constructor(status: number, code: string, message: string, readonly body: Record<string, unknown>) {
    super(status, code, message);
  }
}

const base = () => (import.meta.env.BASE_URL ?? "/").replace(/\/$/, "");

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(base() + path, {
      credentials: "same-origin",
      ...init,
      headers: { accept: "application/json", ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers },
    });
  } catch {
    throw new StoreServerUnavailable("HCG Store's purchase service could not be reached.");
  }
  if (!(res.headers.get("content-type") ?? "").includes("application/json")) throw new StoreServerUnavailable("This site has no HCG Store purchase service.");
  const body = (await res.json()) as T & { error?: { code: string; message: string } };
  if (!res.ok) throw new GuestApiError(res.status, body.error?.code ?? "error", body.error?.message ?? "Request failed.", body as Record<string, unknown>);
  return body;
}
const post = <T,>(path: string, body: unknown) => call<T>(path, { method: "POST", body: JSON.stringify(body) });

export const CLAIM_CONSENT_VERSION = "claim-consent-2026-12-13";

export const guestApi = {
  offers: (productId: string, lang: "en" | "nb" = "en") => call<GuestOffersDoc>(`/api/v1/guest-checkout/offers?product=${encodeURIComponent(productId)}&lang=${lang}`),
  createOrder: (b: { offerId: string; email: string; quote: { amount: number; currency: string }; terms: { version: string; accepted: true }; deliveryConsent?: true; language?: "en" | "nb"; delivery?: DeliveryChoice; confirmAdditional?: true }) =>
    post<{ orderId: string; reference: string; status: OrderStatus; checkoutUrl: string; reused?: boolean }>("/api/v1/orders", b),
  cancelPreorder: (orderId: string) => post<{ orderId: string; cancellation: string; status: OrderStatus }>(`/api/v1/orders/${encodeURIComponent(orderId)}/cancel-preorder`, { confirm: true }),
  /** Free interest registration (double opt-in). The answer is the same whether or not the address was known. */
  registerInterest: (b: { productId: string; email: string; consent: true; consentVersion: string; language: "en" | "nb" }) => post<{ status: string; message?: string }>("/api/v1/interest", b),
  interestToken: (action: "confirm" | "remove", token: string) => post<{ status: "confirmed" | "removed"; product: string }>(`/api/v1/interest/${action}`, { token }),
  withdraw: (orderId: string) => post<{ orderId: string; withdrawalRequested: string; rightStatus: string; deliveryHeld: boolean }>(`/api/v1/orders/${encodeURIComponent(orderId)}/withdrawal`, { confirm: true }),
  confirmationUrl: (orderId: string) => `${base()}/api/v1/orders/${encodeURIComponent(orderId)}/confirmation`,
  legalDocument: (id: string, lang: string, version?: string) =>
    call<{ id: string; language: string; title: string; version: string; status: string; sha256: string; content: string; effectiveDate: string | null }>(`/api/public/v1/legal/documents/${encodeURIComponent(id)}/${encodeURIComponent(lang)}${version ? `/${encodeURIComponent(version)}` : ""}`),
  order: (id: string) => call<OrderView>(`/api/v1/orders/${encodeURIComponent(id)}`),
  downloadGrant: (orderId: string, artifactId: string) => post<{ url: string; expiresAt: string; sha256: string; fileName: string }>(`/api/v1/orders/${encodeURIComponent(orderId)}/downloads`, { artifactId }),
  recoveryStart: (email: string) => post<{ challengeId: string; expiresAt: string; message: string }>("/api/v1/recovery/start", { email }),
  recoveryVerify: (b: { challengeId: string; code?: string; token?: string }) => post<{ verified: true; expiresAt: string }>("/api/v1/recovery/verify", b),
  recoveryPurchases: () => call<{ purchases: { orderId: string; reference: string; status: OrderStatus; productName: string; editionName: string | null; createdAt: string }[]; claimed: boolean }>("/api/v1/recovery/purchases"),
  recoveryEnd: () => post<{ ended: true }>("/api/v1/recovery/end", {}),
  claimStatus: () => call<{ available?: boolean; signedIn: boolean; claimed: boolean; claimedByYou: boolean; consentVersion: string }>("/api/v1/claims/status"),
  claim: () => post<{ status: string; references: string[] }>("/api/v1/claims", { consent: true, consentVersion: CLAIM_CONSENT_VERSION }),
};

export function money(minor: number, currency: string): string {
  try {
    return new Intl.NumberFormat("nb-NO", { style: "currency", currency }).format(minor / 100);
  } catch {
    return `${(minor / 100).toFixed(2)} ${currency}`;
  }
}
