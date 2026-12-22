/**
 * Guest commerce (TEST MODE ONLY until the launch conditions in docs/GUEST-COMMERCE.md are met and the founder approves).
 *
 * A guest buys an eligible standalone product with an email address only. HCG Connect stays optional: a guest is never
 * given an account, and a purchase is never attached to an account because an email address matches. Ownership is held
 * by the Store (orders, store_entitlements, signed offline licences). A guest who later proves they own the email address
 * AND is signed in with HCG Connect may explicitly claim their purchases into their HCG Library.
 *
 *   GET  /api/v1/guest-checkout/offers?product=   guest-purchasable offers with the server's price and tax
 *   POST /api/v1/orders                            { offerId, email, quote, terms, language, delivery } → order + checkout
 *   GET  /api/v1/orders/:id                        status for the completion page (owner only; never grants by itself)
 *   GET  /api/v1/orders/:id/confirmation           the durable purchase confirmation (owner only; plain text)
 *   POST /api/v1/orders/:id/withdrawal             records a withdrawal notice (owner only; refunds happen in HCG ERP)
 *   GET  /api/public/v1/legal/documents[/:id/:lang/:version]   legal texts by exact version (STORE-LEGAL-001)
 *   POST /api/v1/orders/:id/downloads              { artifactId } → short-lived, browser-bound download grant
 *   GET  /api/v1/guest-downloads/:token            redeems a grant (same browser, limited uses, range support)
 *   POST /api/s2s/v1/payments/events               HCG Payments events (hcg.store-payments/1, signed)
 *   POST /api/v1/recovery/start | /verify | /end   email verification for purchase recovery (no enumeration)
 *   GET  /api/v1/recovery/purchases                the verified guest's purchases
 *   GET  /api/v1/claims/status · POST /api/v1/claims   explicit claiming into an HCG Connect account
 *   GET  /api/public/v1/licences/keys | /revocations   licence verification keys and the signed revocation list
 *   GET|POST /api/v1/test-payments/:id             the simulated HCG Payments checkout page (test mode only)
 */
import { randomInt } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { deliverableArtifacts } from "./access";
import type { StoreConfig } from "./config";
import { downloadGrantId, randomToken, seal, sha256Hex, unseal } from "./crypto";
import { transaction, type Db } from "./db";
import { WITHDRAWAL_PERIOD_DAYS, checkWithdrawalRecord, withdrawalPeriod } from "./withdrawal-period";
import { revokedCanaryIds, revokedVerificationLicenceIds } from "./licence-ceremony";
import type { EntitlementAuthority } from "./entitlements";
import type { CentralGrantOutbox } from "./grants";
import { CONSENT_TEXTS, consentHash, consentTexts, sellerLines, vatLine, type LegalLanguage, type LegalLibrary, type SetDocument } from "./legal";
import { assertSameOrigin, errorJson, escapeHtml, html, json, parseCookies, readBody, readJson, redirect, send } from "./http";
import { keyDocument, licenseSigner, reissueLicense, signLicense, signRevocations, storedLicensePayload, LICENSE_FORMAT, type LicenseSigner } from "./licensing";
import { createMailer, type Mailer } from "./mailer";
import { deliveryFailedText, deliveryPendingText } from "./mail-templates";
import {
  GatewayError, HcgPaymentsStoreOrders, PaymentEventSchema, RETURN_DESTINATIONS, SimulatedPayments, STORE_PAYMENTS_CONTRACT, verifyServiceRequest,
  type PaymentEvent, type PaymentGateway, type PaymentRequestInput, type PaymentRequestView,
  cancellationNoticeBody, type CancellationNoticeBody,
} from "./payments-contract";
import { findArtifact, findEdition, findProduct, includedTax, offerDates, offerSellable, offerWindow, productReleased, type Offer, type Registry } from "./registry";
import { customerPauseReason, notePaymentsRefusal, observePaymentsRelease } from "./release-authority";
import { existsSync, readFileSync } from "node:fs";
import { OfferWindows, SimulatedOffersFileSchema, simulatedOffersWire } from "./offer-windows";
import type { Product } from "../../src/domain/schema";
import type { Session } from "./sessions";
import {
  VERIFICATION_LONG_STOP_MS, VERIFICATION_OFFER, VERIFICATION_ORDER_WINDOW_MS, audit as verificationAudit, definiteRefusal, issueVerificationLink, linkOf, reconcileVerification,
  resolveVerification, verificationIdempotencyKey, verificationInput, verificationState, verificationViewOk,
} from "./verification-offer";

export const ORDER_STATUSES = [
  "created", "awaiting_payment", "payment_processing", "payment_confirmed", "fulfillment_pending", "fulfilled",
  "payment_failed", "expired", "cancelled", "refunded", "disputed",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/**
 * Allowed transitions. Payment confirmation is accepted even after an order expired or was cancelled: money that was
 * really taken is never lost, the order is fulfilled and flagged as a late payment for review (docs/GUEST-COMMERCE.md).
 */
export const TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  created: ["awaiting_payment", "cancelled", "expired"],
  awaiting_payment: ["payment_processing", "payment_confirmed", "payment_failed", "expired", "cancelled"],
  payment_processing: ["payment_confirmed", "payment_failed", "cancelled", "expired"],
  payment_failed: ["payment_processing", "payment_confirmed", "expired", "cancelled"],
  expired: ["payment_confirmed"],
  cancelled: ["payment_confirmed"],
  payment_confirmed: ["fulfillment_pending", "refunded", "disputed"],
  fulfillment_pending: ["fulfilled", "refunded", "disputed"],
  fulfilled: ["refunded", "disputed"],
  disputed: ["fulfilled", "fulfillment_pending", "refunded"],
  refunded: [],
};

/** Statuses in which money was taken (the purchase exists for the customer, whatever happens next). */
const PAID: readonly OrderStatus[] = ["payment_confirmed", "fulfillment_pending", "fulfilled", "refunded", "disputed"];

/**
 * 30 minutes: the order's reservation (agreed with HCG Payments, docs/handoffs/LIFEOS-FOUNDING-CONTRACT-AGREEMENT.md). HCG Payments
 * creates the Stripe Checkout session at once with `expires_at` as its expiry (Stripe's minimum is 30 minutes after
 * creation) and actively expires it at `expires_at`, so no new payment can start after it.
 */
export const ORDER_PAYMENT_WINDOW_MS = 30 * 60 * 1000;
/** How far HCG Payments' confirmation time may be after the Store received it before it is distrusted (clock skew). */
const SUCCEEDED_AT_MAX_AHEAD_MS = 2 * 60 * 1000;
/**
 * How far HCG Payments' confirmation time may be before the order's creation: Stripe's `created` is whole seconds
 * (truncated), so a charge in the same second as the order reads up to 999 ms earlier, plus clock skew under NTP.
 */
const SUCCEEDED_AT_MAX_BEHIND_ORDER_MS = 5 * 1000;
const PURCHASE_SESSION_MS = 14 * 24 * 3600 * 1000;
const RECOVERY_SESSION_MS = 30 * 60 * 1000;
const RECOVERY_CHALLENGE_MS = 15 * 60 * 1000;
const RECOVERY_MAX_ATTEMPTS = 5;
const DOWNLOAD_GRANT_MS = 10 * 60 * 1000;
const DOWNLOAD_GRANT_USES = 8;
const MAX_FULFILMENT_ATTEMPTS = 10;
export const CLAIM_CONSENT_VERSION = "claim-consent-2026-12-13";

/** Hosts a real HCG Payments checkout may send the browser to (Stripe Checkout). The Store never redirects anywhere else. */
const CHECKOUT_HOSTS = new Set(["checkout.stripe.com"]);

interface OrderRow {
  id: string; reference: string; customer_type: "guest" | "connected"; guest_customer_id: string | null; sub: string | null;
  offer_id: string; product_id: string; edition_id: string | null; currency: string; amount: number; tax_amount: number; tax_rate_bp: number;
  tax_jurisdiction: string; terms_version: string; delivery_consent_at: number; status: OrderStatus; payment_request_id: string | null;
  payment_mode: string | null; verified_payment_event_id: string | null; refunded_amount: number; refund_status: string; dispute_status: string;
  late_payment: number; fulfilment_attempts: number; fulfilment_error: string | null; correlation_id: string; purchase_session_hash: string;
  created_at: number; expires_at: number; updated_at: number;
  delivery_mode: "immediate" | "after-withdrawal-period" | "at-release"; deliver_after: number | null; language: string | null; legal_set: string | null;
  confirmed_at: number | null; withdrawal_requested_at: number | null;
  withdrawal_record: string | null; withdrawal_recorded_at: number | null; withdrawal_ends_at: number | null; withdrawal_last_day: string | null;
  withdrawal_deliver_after: number | null; delivery_hold_reason: string | null;
  paid_at: number | null; paid_at_source: string | null; licence_entitlements: string | null;
  founding_late_refund: "requested" | "completed" | "failed" | null; founding_late_refund_requested_at: number | null;
  founding_late_refund_updated_at: number | null; founding_late_refund_ref: string | null;
  payment_timing_hold: "held" | "resolved" | null;
  preorder_expected_delivery: number | null; preorder_long_stop: number | null;
  preorder_cancel: "requested" | "completed" | "failed" | null; preorder_cancel_reason: "customer" | "long_stop" | null;
  /** St-4: the founder's authorization reference of a verification order; null for every real order. */
  verification_ref: string | null;
  preorder_cancel_requested_at: number | null; preorder_cancel_updated_at: number | null; preorder_cancel_ref: string | null;
  preorder_released_at: number | null;
}
type OrderMailTemplate = "receipt" | "licence-revoked" | "licence-delivered" | "delivery-pending" | "delivery-failed" | "withdrawal-received" | "refund-confirmed" | "founding-late-refund" | "preorder-cancelled" | "interest-confirm";
/** Notices an order gets at most once (docs/EMAIL.md, idempotency). */
const ONCE_PER_ORDER: ReadonlySet<OrderMailTemplate> = new Set(["receipt", "licence-delivered", "delivery-pending", "delivery-failed", "withdrawal-received", "founding-late-refund", "preorder-cancelled"]);

/**
 * The licence entitlements an order receives (claim `ent`). Since migration 22 they are decided once, when the payment
 * is confirmed, and recorded on the order (`licence_entitlements`): the offer's entitlements, because a founding order
 * paid after its reservation is never fulfilled at all (foundingLate). An order confirmed before migration 22 has no
 * recorded decision and keeps the earlier rule: the offer's entitlements, unless the payment was late.
 *
 * The offer is locked when the order is created, and an order can only be created while the offer is on sale, so an
 * order started before an offer ends and paid within its reservation keeps the offer's entitlements.
 */
export function licenceEntitlements(order: { late_payment: number; licence_entitlements?: string | null }, offer: Pick<Offer, "licence">): string[] {
  if (order.licence_entitlements != null) return JSON.parse(order.licence_entitlements) as string[];
  if (order.late_payment) return [];
  return [...(offer.licence?.entitlements ?? [])];
}

/**
 * When the money was confirmed, for the reservation decision and the licence's purchase time `pat`: HCG Payments'
 * `succeeded_at` (the provider's clock, whole seconds), if it is no more than 5 seconds before the order was created and no
 * more than two minutes after the Store received the confirmation; otherwise the Store's receipt time, with the reason
 * (a founding order is then held for reconciliation instead).
 */
export function paidAt(order: { created_at: number }, view: Pick<PaymentRequestView, "succeeded_at" | "succeeded_at_source">, receivedAt: number): { at: number; source: string } {
  if (!view.succeeded_at) return { at: receivedAt, source: "receipt" };
  const at = Date.parse(view.succeeded_at);
  if (!Number.isFinite(at)) return { at: receivedAt, source: "receipt:unparseable" };
  if (at < order.created_at - SUCCEEDED_AT_MAX_BEHIND_ORDER_MS) return { at: receivedAt, source: "receipt:before_order" };
  if (at > receivedAt + SUCCEEDED_AT_MAX_AHEAD_MS) return { at: receivedAt, source: "receipt:ahead_of_receipt" };
  return { at, source: view.succeeded_at_source ?? "charge" };
}

/**
 * Founder decision B6 (relayed by LifeOS, 14 Dec 2026; legal/READINESS.md F-15): a payment for an offer that carries
 * licence entitlements (the Founding Player offer) confirmed after the order's reservation ended receives no licence of
 * any kind; HCG Payments refunds it in full. Standard offers are unaffected: a late payment is honoured and flagged.
 */
export function foundingLate(order: { expires_at: number }, offer: Pick<Offer, "licence"> | undefined, paid: number): boolean {
  return !!offer?.licence?.entitlements?.length && paid > order.expires_at;
}

interface CustomerRow { id: string; email_hash: string; email_sealed: string; created_at: number; claimed_sub: string | null; claimed_at: number | null }
interface EntitlementRow { id: string; order_id: string; product_id: string; edition_id: string | null; status: "active" | "suspended" | "revoked"; reason: string | null }

export interface GuestCommerceDeps {
  cfg: StoreConfig;
  db: Db;
  registry: Registry;
  now: () => number;
  authority: EntitlementAuthority;
  outbox: CentralGrantOutbox | null;
  freshSession: (req: IncomingMessage) => Promise<{ session: Session | null; unavailable: boolean; ended: boolean }>;
  streamArtifact: (res: ServerResponse, storageKey: string, fileName: string, contentType: string, opts?: { range?: string }) => void;
  paymentsFetch?: typeof fetch;
  /**
   * TEST ONLY: `beforeFulfil` is called inside fulfilment, so tests can make it fail; `beforeGatewayCreate` before a
   * payment request is created, so tests can make HCG Payments unavailable.
   */
  hooks?: { beforeFulfil?: (orderId: string) => void; beforeGatewayCreate?: () => void };
  /** Pinned legal documents (legal/registry.json). Null: the legacy single terms version (tests without legal texts). */
  legal?: LegalLibrary | null;
}

/** 14-day withdrawal period (angrerettloven § 21) on the Oslo calendar: see withdrawal-period.ts. */
export { WITHDRAWAL_PERIOD_DAYS };

const EmailSchema = z.string().trim().toLowerCase().max(254).regex(/^[^\s@<>()",;:]{1,64}@[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)+$/);

const OrderRequestSchema = z.strictObject({
  offerId: z.string().min(1).max(100),
  email: EmailSchema,
  /** The price the customer saw and confirmed. Never used as the price: a mismatch is refused. */
  quote: z.strictObject({ amount: z.number().int(), currency: z.string() }),
  terms: z.strictObject({ version: z.string().min(1).max(60), accepted: z.literal(true) }),
  /** Legacy (no legal registry): consent to immediate delivery, required. */
  deliveryConsent: z.literal(true).optional(),
  /** The language the documents and consent texts were shown in. */
  language: z.enum(["en", "nb"]).optional(),
  /**
   * The customer's delivery choice, never preselected: immediate delivery needs BOTH the express request and the
   * acknowledgement that the right of withdrawal is lost; otherwise the licence is delivered after the withdrawal period.
   */
  delivery: z.discriminatedUnion("mode", [
    z.strictObject({ mode: z.literal("immediate"), consent: z.literal(true), acknowledgement: z.literal(true) }),
    z.strictObject({ mode: z.literal("after-withdrawal-period") }),
    // A paid pre-order (LIFEOS-PREORDER-001): the customer acknowledges it is not yet available and how cancellation works.
    // Optional, never preselected, and only both together (A1, founder decision of 15 Dec 2026): the express request to
    // deliver at release even inside the 14-day withdrawal period (counted from the contract date), plus the
    // acknowledgement that the right of withdrawal is then lost. Without them delivery waits until the period has ended.
    z.strictObject({ mode: z.literal("at-release"), acknowledgement: z.literal(true), consent: z.literal(true).optional(), withdrawalAcknowledgement: z.literal(true).optional() }),
  ]).optional(),
  /** The customer confirmed they want another licence although this browser already bought this offer. */
  confirmAdditional: z.literal(true).optional(),
});

/** Interest registration (LIFEOS-PREORDER-001): a free notice when pre-orders open. Never a purchase or a reservation. */
export const INTEREST_CONSENT = {
  version: "2026-12-15.1",
  en: "Email me once when pre-orders for this product open, and about changes to its launch. I can remove my registration at any time.",
  nb: "Send meg én e-post når forhåndsbestilling av dette produktet åpner, og om endringer i lanseringen. Jeg kan fjerne registreringen når som helst.",
} as const;

/** How long the Store treats HCG Payments as unavailable after it could not start a payment. */
const PAYMENTS_DEGRADED_MS = 5 * 60 * 1000;

/**
 * Where the Store may send the browser to pay: Stripe Checkout over https, or (test mode only) a local simulated Stripe
 * page whose exact origin is listed in HCG_STORE_TEST_CHECKOUT_ORIGINS. Never a URL with credentials.
 */
export function checkoutUrlAllowed(u: string, mode: string, testOrigins: readonly string[]): boolean {
  try {
    const x = new URL(u);
    if (x.username || x.password) return false;
    if (mode === "test" && testOrigins.includes(x.origin)) return true;
    return x.protocol === "https:" && CHECKOUT_HOSTS.has(x.hostname);
  } catch {
    return false;
  }
}

/**
 * St-9: conditions for live guest commerce that can only be checked when the server starts. The approved legal texts
 * (with a seller support contact) must be present, and the database must hold no trace of test purchases: no test-mode
 * payment, no licence signed with a "test-" key, no simulated payment request.
 */
export function liveStartupProblems(db: Db, legal: LegalLibrary | null, legalReady: boolean): string[] {
  const p: string[] = [];
  if (!legal) p.push("the approved legal documents could not be loaded (HCG_STORE_LEGAL_DIR).");
  else if (!legalReady) p.push(`the legal documents are not ready for live sales: ${legal.problems.length ? legal.problems.slice(0, 3).join("; ") : "no seller support contact"}.`);
  const n = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  if (n("SELECT COUNT(*) AS n FROM orders WHERE payment_mode = 'test'") > 0) p.push("the database contains test-mode payments; live sales need a separate production database.");
  if (n("SELECT COUNT(*) AS n FROM licences WHERE kid LIKE 'test-%'") > 0) p.push("the database contains licences signed with a test key; live sales need a separate production database.");
  if (n("SELECT COUNT(*) AS n FROM simulated_payment_requests") > 0) p.push("the database contains simulated payments; live sales need a separate production database.");
  return p;
}

export function createGuestCommerce(deps: GuestCommerceDeps) {
  const { cfg, db, registry, now } = deps;
  const g = cfg.guestCommerce;
  const secure = cfg.publicOrigin.startsWith("https://");
  const purchaseCookie = secure ? "__Host-hcg_purchase" : "hcg_purchase";
  const recoveryCookie = secure ? "__Host-hcg_recovery" : "hcg_recovery";
  const cookie = (name: string, value: string, maxAgeMs: number) => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(maxAgeMs / 1000)}${secure ? "; Secure" : ""}`;
  /**
   * The configured signing key. `publicSigner` publishes the public keys and the signed revocation list whenever a key
   * is configured (the key ceremony publishes current + next before any sale); `signer` issues licences, only with guest
   * commerce on.
   */
  const publicSigner: LicenseSigner | null = g.licenseKey ? licenseSigner(g.licenseKey.kid, g.licenseKey.privateKeyPem) : null;
  const signer: LicenseSigner | null = g.enabled ? publicSigner : null;
  const mailer: Mailer = createMailer(cfg, db, now);
  const emailHash = (email: string) => sha256Hex(`guest-email\n${cfg.secretKey.toString("base64")}\n${email}`);
  const priceOf = (offerId: string) => {
    if (offerId === VERIFICATION_OFFER.offerId && g.verificationOffer) return { amount: VERIFICATION_OFFER.amount, currency: VERIFICATION_OFFER.currency };
    const o = registry.offers.find((x) => x.id === offerId);
    return o ? { amount: o.unitAmount, currency: o.currency } : null;
  };

  let simulated: SimulatedPayments | null = null;
  let gateway: PaymentGateway | null = null;
  if (g.enabled && g.eventsSecret) {
    if (g.gateway === "simulated") {
      simulated = new SimulatedPayments(db, now, priceOf, async (raw, headers) => {
        const r = await receiveEvent(headers, "POST", raw);
        if (r.status >= 300) throw new GatewayError(r.status, String((r.body as { error?: { code?: string } }).error?.code ?? "event_refused"), "The Store refused the simulated event.");
      }, g.eventsSecret);
      gateway = simulated;
    } else if (cfg.hcgPayments) gateway = new HcgPaymentsStoreOrders(cfg.hcgPayments, now, deps.paymentsFetch);
  }
  // Campaign authority (offer-windows.ts): HCG Payments' offer windows, or (test mode, simulated gateway) its stand-in.
  let offerWindows: OfferWindows | null = null;
  if (gateway instanceof HcgPaymentsStoreOrders) {
    const payments = gateway;
    offerWindows = new OfferWindows(() => payments.offers(), now);
  } else if (simulated && cfg.mode === "test") {
    const f = cfg.simulatedPaymentsOffersFile;
    // Read on every refresh (test mode only), so a test can change what the simulated HCG Payments reports.
    const load = () => (existsSync(f) ? SimulatedOffersFileSchema.parse(JSON.parse(readFileSync(f, "utf8"))) : { offers: [] });
    load();
    offerWindows = new OfferWindows(async () => simulatedOffersWire(load(), registry.offers, now()), now);
  }
  if (offerWindows) {
    registry.windows = offerWindows.windowOf;
    // Commercial release authority (release-authority.ts): HCG Payments' release of the product, never the Store's.
    registry.release = offerWindows.releaseOf;
    // HCG Payments' hold, withdrawn or moved release (release-authority.ts): observed on every read of its offers.
    registry.releaseView = offerWindows.releaseViewOf;
    offerWindows.onSnapshot = (at) => observePaymentsRelease(db, registry, at);
    void offerWindows.refresh();
  }
  /** Before reading offer windows for a page or a checkout: HCG Payments' view no older than `maxAge`. */
  const freshWindows = (maxAge?: number) => offerWindows?.ensureFresh(maxAge) ?? Promise.resolve();

  const legal = deps.legal ?? null;
  const legalMode: "test" | "live" = cfg.mode === "test" ? "test" : "live";
  const seller = legal?.seller ?? null;
  // Live checkout needs a verified seller with a customer-support contact (ehandelsloven § 8) and intact legal texts.
  const legalReady = !legal || (legal.problems.length === 0 && (legalMode === "test" || !!seller?.supportContact));
  // St-9: live guest commerce refuses to start unless the legal texts are approved and the database was never used for
  // test purchases (production credentials and data are kept apart from test ones).
  if (g.live) {
    const startup = liveStartupProblems(db, legal, legalReady);
    if (startup.length) throw new Error(`HCG Store refused to start live guest commerce:\n- ${startup.join("\n- ")}`);
  }
  // St-10: without a signing key, guest commerce is ready only with licence issuance explicitly deferred until the
  // release; then only pre-orders of unreleased products can be bought (createOrder).
  const issuanceDeferred = g.licenceIssuance === "deferred-until-release" && !signer;
  const ready = !!(g.enabled && gateway && (signer || issuanceDeferred) && g.eventsSecret) && legalReady;
  /** St-7: claiming into an HCG Connect account is its own switch, off by default (HCG_STORE_GUEST_CLAIMS). */
  const claimsAvailable = ready && g.claimsEnabled;
  const deferredAvailable = !!legal && g.paymentsAcceptDeferredDelivery;
  /** Paid pre-orders need the legal documents, HCG Payments' agreed pre-order support and the system refund call. */
  const preordersAvailable = !!legal && g.paymentsAcceptPreorders;
  /** Until when HCG Payments is treated as unavailable (it could not start a payment); 0 = not degraded. */
  let paymentsDegradedUntil = 0;
  const paymentsDegraded = () => now() < paymentsDegradedUntil;
  /** Interest registration: test mode only until a production mail service and the notice text are approved. */
  const interestAvailable = () => g.enabled && cfg.mode === "test" && !!legal && mailer.transport !== "none";
  /**
   * True when the offer is sold as a pre-order now: an approved pre-order policy and its product not commercially
   * released by HCG Payments (release-authority.ts). Publishing an artefact, or the catalogue naming a current release,
   * never turns a pre-order into an ordinary sale: only HCG Payments' confirmed release does (founder, 20 Dec 2026).
   */
  const isPreorder = (o: Offer) => {
    const product = findProduct(registry, o.productId);
    return !!o.preorder?.approved && !!product && registry.release?.(o.productId, now()).state !== "released";
  };
  const pauseOf = (productId: string) => registry.salesPause?.(productId, now()) ?? null;
  const pausedRefusal = (res: ServerResponse, extra: Record<string, string> = {}) =>
    errorJson(res, 409, "release_verification", "This product cannot be bought while its release is being verified. Existing orders are not affected. Nothing was charged.", extra);
  const legalSetFor = (o: Offer, lang: LegalLanguage) => (legal ? legal.checkoutSet(o.centralProductId, o.legalDocuments, lang, legalMode) : null);
  /** A seller that is not VAT registered may not charge or show VAT: such an offer must carry a 0 % tax block. */
  const taxConsistent = (o: Offer) => !seller || !o.tax || (seller.vatRegistered ? o.tax.rateBasisPoints >= 0 : o.tax.rateBasisPoints === 0);

  // ------------------------------------------------------------ rate limits (per process; the Store runs one instance)

  const windows = new Map<string, { start: number; n: number }>();
  function allow(key: string, max: number, windowMs: number): boolean {
    const t = now();
    const w = windows.get(key);
    if (!w || t - w.start >= windowMs) {
      windows.set(key, { start: t, n: 1 });
      if (windows.size > 20_000) for (const [k, v] of windows) if (t - v.start >= 3600_000) windows.delete(k);
      return true;
    }
    return ++w.n <= max;
  }
  const clientIp = (req: IncomingMessage) => {
    const h = req.headers["fly-client-ip"];
    return (Array.isArray(h) ? h[0] : h) ?? req.socket.remoteAddress ?? "unknown";
  };

  // ------------------------------------------------------------ helpers

  const getOrder = (id: string) => db.prepare("SELECT * FROM orders WHERE id = ?").get(id) as OrderRow | undefined;
  const getCustomer = (id: string) => db.prepare("SELECT * FROM guest_customers WHERE id = ?").get(id) as CustomerRow | undefined;
  const entitlementOf = (orderId: string) => db.prepare("SELECT * FROM store_entitlements WHERE order_id = ?").get(orderId) as EntitlementRow | undefined;
  const offerOf = (o: OrderRow) => registry.offers.find((x) => x.id === o.offer_id);

  function transition(o: OrderRow, to: OrderStatus, cause: string, detail: Record<string, unknown> | null = null, extra: Partial<OrderRow> = {}): OrderRow {
    if (o.status !== to && !TRANSITIONS[o.status].includes(to)) throw new Error(`illegal order transition ${o.status} → ${to}`);
    const t = now();
    const sets = Object.keys(extra).map((k) => `${k} = ?`);
    db.prepare(`UPDATE orders SET status = ?, updated_at = ?${sets.length ? ", " + sets.join(", ") : ""} WHERE id = ?`).run(to, t, ...(Object.values(extra) as (string | number | null)[]), o.id);
    db.prepare("INSERT INTO order_events (order_id, at, from_status, to_status, cause, detail) VALUES (?, ?, ?, ?, ?, ?)").run(o.id, t, o.status, to, cause, detail ? JSON.stringify(detail) : null);
    // St-4: every state change of a verification order is in its audit too (ids and causes only).
    if (o.verification_ref && o.status !== to) verificationAudit(db, t, o.verification_ref, `order_${to}`, o.id, { from: o.status, cause });
    return getOrder(o.id)!;
  }

  /** Orders still waiting for a payment that never came are expired (a late verified payment is still honoured). */
  function expireStale() {
    const stale = db.prepare("SELECT * FROM orders WHERE status IN ('created', 'awaiting_payment', 'payment_failed') AND expires_at <= ?").all(now()) as unknown as OrderRow[];
    for (const o of stale) transaction(db, () => {
      transition(o, "expired", "payment_window_elapsed");
      // A verification order still "created" never recorded HCG Payments' answer (the Store stopped mid-request): the
      // session may exist, so it is unresolved, not freed.
      if (o.verification_ref && o.status === "created") verificationAudit(db, now(), o.verification_ref, "payment_request_unresolved", o.id, { code: "no_answer_recorded" });
    });
  }

  function grantsOf(offer: Offer) {
    const product = findProduct(registry, offer.productId);
    return offer.grants.map((gr) => ({
      edition: gr.edition,
      centralEdition: gr.edition === "*" ? "*" : gr.edition === "default" ? null : (product?.editions.find((e) => e.id === gr.edition)?.centralEditionKey ?? null),
      features: gr.features ?? [],
    }));
  }

  /** Mirrors a claimed guest purchase into HCG's licensing (via the central grant outbox) and the account's Library. */
  function grantCentral(o: OrderRow, sub: string) {
    const offer = offerOf(o);
    if (!offer) return;
    // The central grant carries the entitlement keys of the licence actually issued (never recomputed), so the account
    // and the standalone licence always agree.
    const issued = db.prepare("SELECT token FROM licences WHERE order_id = ? AND revoked_at IS NULL").get(o.id) as { token: string } | undefined;
    const ent = issued ? (storedLicensePayload(issued.token).ent ?? []) : [];
    for (const gr of grantsOf(offer)) {
      if (deps.authority.canGrant) deps.authority.grant(sub, offer.centralProductId, gr.edition, `guest:${o.id}`, null);
      if (deps.outbox?.enabled) deps.outbox.setActive(deps.outbox.key("store-guest", o.id, gr.centralEdition), sub, offer.centralProductId, gr.centralEdition, o.paid_at ?? o.confirmed_at ?? o.created_at, null, gr.features, ent);
    }
  }
  function revokeCentral(o: OrderRow, reason: "refund" | "chargeback") {
    const c = o.guest_customer_id ? getCustomer(o.guest_customer_id) : undefined;
    const offer = offerOf(o);
    if (!c?.claimed_sub || !offer) return;
    for (const gr of grantsOf(offer)) {
      if (deps.authority.canGrant) deps.authority.revoke(c.claimed_sub, offer.centralProductId, gr.edition, `guest:${o.id}`);
      if (deps.outbox?.enabled) deps.outbox.setRevoked(deps.outbox.key("store-guest", o.id, gr.centralEdition), reason);
    }
  }

  /**
   * Issues the entitlement and the signed licence, once. Safe to call any number of times: the order's entitlement and
   * licence are unique per order, and nothing here can charge the customer. A failure leaves the order in
   * fulfillment_pending (payment success is kept apart from fulfilment success) for a later retry.
   */
  function fulfil(orderId: string, releasedAt?: number, authorized = false): OrderRow {
    let o = getOrder(orderId)!;
    // A founding payment confirmed after its reservation is refunded, never fulfilled (B6); one whose payment time is
    // not established is held for reconciliation.
    if (o.founding_late_refund !== null || o.payment_timing_hold === "held") return o;
    // A paid order is delivered only through the delivery gate (authorize: HCG Payments' fresh authorization and the
    // authoritative withdrawal period). A retry of a fulfilment that already passed the gate starts from fulfillment_pending.
    if (o.status === "payment_confirmed" && (!authorized || o.delivery_hold_reason !== null)) return o;
    // Defence in depth: whoever calls, nothing held for the withdrawal period is delivered before HCG Payments' recorded
    // deliver_after, or while a withdrawal notice is pending.
    if (o.status === "payment_confirmed" && withdrawalHeld(o) && (!heldTimeReached(o) || (o.delivery_mode === "after-withdrawal-period" && o.withdrawal_requested_at !== null))) return o;
    // St-4: a verification order never delivers, licenses or grants anything, whatever happens to its payment.
    if (o.verification_ref) return o;
    // Pre-orders: nothing is delivered before the release, or once a cancellation (customer or long-stop) began.
    if (o.status === "payment_confirmed" && o.delivery_mode === "at-release" && !preorderDeliverable(o, releasedAt)) return o;
    if (o.status === "payment_confirmed") o = transaction(db, () => transition(o, "fulfillment_pending", "payment_confirmed"));
    if (o.status !== "fulfillment_pending") return o;
    db.prepare("UPDATE orders SET fulfilment_attempts = fulfilment_attempts + 1, updated_at = ? WHERE id = ?").run(now(), o.id);
    try {
      return transaction(db, () => {
        const cur = getOrder(orderId)!;
        if (cur.status !== "fulfillment_pending" || cur.founding_late_refund !== null || cur.payment_timing_hold === "held" || cur.preorder_cancel !== null) return cur;
        deps.hooks?.beforeFulfil?.(cur.id);
        const offer = offerOf(cur);
        if (!offer || !offer.licence) throw new Error("offer_unavailable_for_fulfilment");
        if (!signer) throw new Error("licence_signing_not_configured");
        const t = now();
        db.prepare("INSERT OR IGNORE INTO store_entitlements (id, order_id, product_id, edition_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'active', ?, ?)").run(`ent_${randomToken(12)}`, cur.id, cur.product_id, cur.edition_id, t, t);
        const lic = `lic_${randomToken(16)}`;
        const ent = licenceEntitlements(cur, offer);
        const token = signLicense(signer, {
          lic, prod: cur.product_id, ed: cur.edition_id, typ: offer.licence.type, pref: cur.reference, iat: Math.floor(t / 1000), nbf: Math.floor(cur.created_at / 1000), exp: null,
          upd: { policy: offer.licence.updates, major: offer.licence.major }, mode: cfg.mode === "test" ? "test" : "live",
          ...((cur.paid_at ?? cur.confirmed_at) !== null ? { pat: Math.floor((cur.paid_at ?? cur.confirmed_at)! / 1000) } : {}),
          ...(ent.length ? { ent } : {}),
        });
        db.prepare("INSERT OR IGNORE INTO licences (id, order_id, kid, token, issued_at) VALUES (?, ?, ?, ?, ?)").run(lic, cur.id, signer.kid, token, t);
        const done = transition(cur, "fulfilled", "fulfilment_succeeded", null, { fulfilment_error: null });
        const c = done.guest_customer_id ? getCustomer(done.guest_customer_id) : undefined;
        if (c?.claimed_sub) grantCentral(done, c.claimed_sub);
        return done;
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message.slice(0, 200) : "fulfilment_failed";
      db.prepare("UPDATE orders SET fulfilment_error = ?, updated_at = ? WHERE id = ?").run(msg, now(), orderId);
      db.prepare("INSERT INTO order_events (order_id, at, from_status, to_status, cause, detail) VALUES (?, ?, 'fulfillment_pending', 'fulfillment_pending', 'fulfilment_failed', ?)").run(orderId, now(), JSON.stringify({ error: msg }));
      const failed = getOrder(orderId)!;
      // At payment confirmation the notice follows the order confirmation (afterDecision); later failures notify here.
      if (db.prepare("SELECT 1 FROM order_events WHERE order_id = ? AND cause = 'notice' AND json_extract(detail, '$.template') = 'receipt'").get(orderId))
        notify(failed, "delivery-failed", deliveryFailedText(langOf(failed), failed.reference));
      return failed;
    }
  }

  /**
   * Re-issues an order's licence with `with` (default: the current signer), for key rotation or a format migration.
   * Only the signing key, the issue time and the signature change; the licence id, purchase reference, purchase time
   * and entitlements are copied, so a revocation by licence id covers every copy. A licence issued before `pat`/`ent`
   * existed gets them from the order (its recorded confirmation time, and its offer under licenceEntitlements). The
   * token it replaces is archived. A revoked licence is not re-issued. Never charges, never mints a purchase time.
   */
  function reissue(orderId: string, cause: string, withSigner: LicenseSigner | null = signer): { id: string; token: string } | null {
    if (!withSigner) throw new Error("licence_signing_not_configured");
    return transaction(db, () => {
      const o = getOrder(orderId);
      const row = db.prepare("SELECT id, kid, token, issued_at, revoked_at FROM licences WHERE order_id = ?").get(orderId) as { id: string; kid: string; token: string; issued_at: number; revoked_at: number | null } | undefined;
      if (!o || !row || row.revoked_at !== null) return null;
      const prior = storedLicensePayload(row.token);
      const offer = offerOf(o);
      const ent = prior.ent ?? (offer ? licenceEntitlements(o, offer) : []);
      const purchased = o.paid_at ?? o.confirmed_at;
      const pat = prior.pat ?? (purchased !== null ? Math.floor(purchased / 1000) : undefined);
      const t = now();
      const { ent: _e, pat: _p, ...rest } = prior;
      const token = reissueLicense(withSigner, { ...rest, ...(pat !== undefined ? { pat } : {}), ...(ent.length ? { ent } : {}) }, Math.floor(t / 1000));
      db.prepare("INSERT INTO licence_reissues (licence_id, kid, token, issued_at, replaced_at, cause) VALUES (?, ?, ?, ?, ?, ?)").run(row.id, row.kid, row.token, row.issued_at, t, cause.slice(0, 60));
      db.prepare("UPDATE licences SET kid = ?, token = ?, issued_at = ? WHERE id = ?").run(withSigner.kid, token, t, row.id);
      return { id: row.id, token };
    });
  }

  /**
   * Issue time of the signed revocation list: the server time, but never earlier than (or equal to) a list already
   * served, so apps that keep only a newer list (rollback protection) always accept the next one.
   */
  function revocationIssuedAt(): number {
    return transaction(db, () => {
      const last = (db.prepare("SELECT last_issued_at FROM licence_revocation_clock WHERE id = 1").get() as { last_issued_at: number } | undefined)?.last_issued_at ?? 0;
      const t = Math.max(now(), last + 1);
      db.prepare("INSERT INTO licence_revocation_clock (id, last_issued_at) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET last_issued_at = excluded.last_issued_at").run(t);
      return t;
    });
  }

  /** A paid pre-order whose product edition is released (by the Store) and on which no cancellation has begun. */
  function preorderReleasable(o: OrderRow): boolean {
    if (o.preorder_cancel !== null || o.withdrawal_requested_at !== null) return false;
    const product = findProduct(registry, o.product_id);
    return !!product && productReleased(registry, product, o.edition_id);
  }

  /**
   * A paid pre-order may be delivered once it is releasable and was released by its long-stop. `releasedAt` is HCG
   * Payments' release time (read-back `delivery.released_at` with `may_deliver`): HCG Payments never refunds an order
   * it released on or before the long-stop, so such an order is delivered even if the delivery itself runs later
   * (poll lag, an outage). Without it (simulator) the release is now, and at or after the long-stop an undelivered
   * pre-order is refunded, never delivered.
   */
  function preorderDeliverable(o: OrderRow, releasedAt?: number): boolean {
    if (!preorderReleasable(o)) return false;
    // Kept withdrawal right (no consent to delivery inside the period): held until HCG Payments' recorded deliver_after.
    if (withdrawalHeld(o) && !heldTimeReached(o)) return false;
    const rel = releasedAt ?? o.preorder_released_at ?? undefined;
    if (o.preorder_long_stop === null) return true;
    return rel !== undefined ? rel <= o.preorder_long_stop : now() < o.preorder_long_stop;
  }

  /**
   * Records, once, when the release became available for this pre-order: HCG Payments' release time, or (simulated
   * gateway) the Store's first observation of its approved release before the long-stop. A delivery held for the
   * withdrawal period then still happens after the long-stop, and the order is never refunded as undelivered.
   */
  function noteRelease(o: OrderRow, at: number | undefined): OrderRow {
    if (at === undefined || o.preorder_released_at !== null || o.delivery_mode !== "at-release" || !preorderReleasable(o)) return o;
    db.prepare("UPDATE orders SET preorder_released_at = ?, updated_at = ? WHERE id = ? AND preorder_released_at IS NULL").run(at, now(), o.id);
    db.prepare("INSERT INTO order_events (order_id, at, from_status, to_status, cause, detail) VALUES (?, ?, ?, ?, 'preorder_released', ?)").run(o.id, now(), o.status, o.status, JSON.stringify({ releasedAt: new Date(at).toISOString() }));
    return getOrder(o.id)!;
  }

  /**
   * HCG Payments' release time for a pre-order, whether or not it may be delivered yet (a release inside the customer's
   * withdrawal period is held: `may_deliver` stays false until the period ends). Deliverability is `may_deliver`.
   */
  function paymentsReleasedAt(view: PaymentRequestView | null | undefined): number | undefined {
    if (!view?.delivery?.released_at) return undefined;
    const t = Date.parse(view.delivery.released_at);
    return Number.isFinite(t) ? t : undefined;
  }

  /** Retries fulfilment of a paid, unfulfilled order (operator, completion page, or event redelivery). Never charges. */
  /** The licence-delivered notice, separate from the order confirmation; at most once per order. */
  function deliveredNotice(done: OrderRow) {
    const nb = langOf(done) === "nb";
    notify(done, "licence-delivered", done.delivery_mode === "immediate"
      ? (nb ? `Lisensen for ordre ${done.reference} er levert. Du finner den med «Finn kjøpene dine» og e-postadressen du kjøpte med.` : `The licence for order ${done.reference} has been delivered. Find it with “Recover purchases” and the email address you bought with.`)
      : done.delivery_mode === "at-release"
      ? (nb ? `${findProduct(registry, done.product_id)?.name ?? done.product_id} er utgitt, og lisensen for forhåndsbestillingen ${done.reference} er levert. Du finner den med «Finn kjøpene dine» og e-postadressen du kjøpte med.`
        : `${findProduct(registry, done.product_id)?.name ?? done.product_id} is released and the licence for pre-order ${done.reference} has been delivered. Find it with “Recover purchases” and the email address you bought with.`)
      : nb
        ? `Angrefristen for ordre ${done.reference} er ute, og lisensen din er levert. Du finner den med «Finn kjøpene dine» og e-postadressen du kjøpte med.`
        : `The withdrawal period for order ${done.reference} has ended and your licence has been delivered. Find it with “Recover purchases” and the email address you bought with.`);
  }

  function retryFulfilment(orderId: string): OrderRow | null {
    const o = getOrder(orderId);
    if (!o) return null;
    if (o.status !== "fulfillment_pending" && o.status !== "payment_confirmed") return o;
    if (o.founding_late_refund !== null || o.payment_timing_hold === "held" || o.preorder_cancel !== null) return o;
    if (o.fulfilment_attempts >= MAX_FULFILMENT_ATTEMPTS) return o;
    // Not yet through the delivery gate: only with a fresh read-back (simulated gateway: synchronous). With HCG Payments
    // the periodic poll (preorderRelease) reads it back and delivers.
    if (o.status === "payment_confirmed") {
      if (o.delivery_mode === "at-release" && !preorderDeliverable(o)) return o;
      const view = simulatedView(o);
      if (!view) return o;
      return deliverDue(o, view, undefined, "retry") ? getOrder(orderId)! : getOrder(orderId)!;
    }
    const done = fulfil(orderId);
    if (done.status === "fulfilled") deliveredNotice(done);
    return done;
  }

  // ------------------------------------------------------------ delivery gate (hcg.withdrawal-period/1)

  /** The customer kept the right of withdrawal at checkout: nothing is delivered before the period has ended. */
  function withdrawalHeld(o: OrderRow): boolean {
    return o.delivery_mode === "after-withdrawal-period" || (o.delivery_mode === "at-release" && o.delivery_consent_at === 0);
  }
  /**
   * HCG Payments' recorded deliver_after is reached on the Store's clock; an order confirmed before the contract also
   * keeps the deliver_after it recorded then (never rewritten, never earlier).
   */
  function heldTimeReached(o: OrderRow): boolean {
    const t = now();
    return o.withdrawal_deliver_after !== null && t >= o.withdrawal_deliver_after && (o.deliver_after === null || t >= o.deliver_after);
  }
  /** The earliest delivery instant to tell a customer whose delivery is held (null until HCG Payments' record exists). */
  function heldDeliverFrom(o: OrderRow): number | null {
    if (!withdrawalHeld(o) || o.withdrawal_deliver_after === null) return null;
    return Math.max(o.withdrawal_deliver_after, o.deliver_after ?? 0);
  }
  /** Record-class holds stay until a valid record is adopted; "withdrawal_record_changed" stays until staff resolve it. */
  const isRecordHold = (r: string | null) => r !== null && r.startsWith("withdrawal_");

  /** Sets (or clears, with null) the order's delivery hold reason, once per change, with an order event. */
  function setHold(o: OrderRow, reason: string | null, via: string, detail?: Record<string, unknown>): OrderRow {
    if (o.delivery_hold_reason === reason) return o;
    // A diagnostic (HCG Payments not authorizing, unreachable) never hides a record problem.
    if (reason !== null && reason.startsWith("payments_") && isRecordHold(o.delivery_hold_reason)) return o;
    const t = now();
    db.prepare("UPDATE orders SET delivery_hold_reason = ?, updated_at = ? WHERE id = ?").run(reason, t, o.id);
    db.prepare("INSERT INTO order_events (order_id, at, from_status, to_status, cause, detail) VALUES (?, ?, ?, ?, ?, ?)").run(
      o.id, t, o.status, o.status, reason === null ? "delivery_hold_cleared" : "delivery_held", JSON.stringify({ reason: reason ?? o.delivery_hold_reason, via, ...(detail ?? {}) }));
    const cur = getOrder(o.id)!;
    // The customer hears once if delivery is held past the moment they were told (never for a dispute or a refund).
    const blockedBy = Array.isArray(detail?.blockedBy) ? (detail.blockedBy as string[]) : [];
    const promised = cur.delivery_mode === "at-release" ? cur.preorder_released_at !== null : !withdrawalHeld(cur) || heldTimeReached(cur);
    if (reason !== null && promised && (cur.status === "payment_confirmed" || cur.status === "fulfillment_pending") && !blockedBy.some((b) => b === "dispute" || b === "ended_by_refund"))
      notify(cur, "delivery-pending", deliveryPendingText(langOf(cur), cur.reference));
    return cur;
  }

  /**
   * Records HCG Payments' authoritative withdrawal period on the order, once (S-2, S-7: the contract time is HCG
   * Payments' `contract_at`, the provider's payment time). Validated by checkWithdrawalRecord, including the Store's
   * defensive calculation, which only detects discrepancies. A held order without a valid record is held with the
   * reason; a later read-back that differs from the fixed record holds it as "withdrawal_record_changed". Never
   * recomputes or rewrites a recorded period.
   */
  function adoptWithdrawal(o: OrderRow, view: PaymentRequestView, via: string): OrderRow {
    const held = withdrawalHeld(o);
    const raw = view.delivery?.withdrawal;
    // An HCG Payments client without deferred delivery gives no period; an immediate delivery needs only may_deliver.
    if ((raw === undefined || raw === null) && !held && o.withdrawal_record === null) return o;
    const succeeded = view.succeeded_at ? Date.parse(view.succeeded_at) : NaN;
    const c = checkWithdrawalRecord(raw, { held, succeededAt: Number.isFinite(succeeded) ? succeeded : null, orderCreatedAt: o.created_at, receivedAt: o.confirmed_at ?? now() });
    if (o.withdrawal_record !== null) {
      const fixed = JSON.parse(o.withdrawal_record) as { contract_at: string };
      if (c.ok && c.record.endsAt === o.withdrawal_ends_at && c.record.deliverAfter === o.withdrawal_deliver_after && c.record.lastDay === o.withdrawal_last_day && c.record.contractAt === Date.parse(fixed.contract_at)) return o;
      return setHold(o, "withdrawal_record_changed", via, c.ok
        ? { recorded: { lastDay: o.withdrawal_last_day, endsAt: new Date(o.withdrawal_ends_at!).toISOString(), deliverAfter: new Date(o.withdrawal_deliver_after!).toISOString() },
            received: { lastDay: c.record.lastDay, endsAt: new Date(c.record.endsAt).toISOString(), deliverAfter: new Date(c.record.deliverAfter).toISOString() } }
        : { received: c.reason });
    }
    if (!c.ok) {
      if (held) return setHold(o, c.reason, via, { detail: c.detail });
      // Not gating delivery: noted once (at confirmation) for staff; the withdrawal-notice deadline then stays unknown.
      if (via === "payment.confirmed") db.prepare("INSERT INTO order_events (order_id, at, from_status, to_status, cause, detail) VALUES (?, ?, ?, ?, 'withdrawal_record_rejected', ?)").run(o.id, now(), o.status, o.status, JSON.stringify({ reason: c.reason, detail: c.detail }));
      return o;
    }
    const r = c.record;
    const wire = {
      calculation: r.calculation, rule: r.rule, delivery_held: r.deliveryHeld, contract_at_source: "provider_payment_time", contract_at: new Date(r.contractAt).toISOString(),
      contract_date: r.contractDate, last_day: r.lastDay, extended_from: r.extendedFrom, ends_at: new Date(r.endsAt).toISOString(), margin_minutes: r.marginMinutes, deliver_after: new Date(r.deliverAfter).toISOString(),
    };
    const t = now();
    db.prepare(`UPDATE orders SET withdrawal_record = ?, withdrawal_recorded_at = ?, withdrawal_ends_at = ?, withdrawal_last_day = ?, withdrawal_deliver_after = ?,
      deliver_after = CASE WHEN ? = 1 AND deliver_after IS NULL THEN ? ELSE deliver_after END, updated_at = ? WHERE id = ? AND withdrawal_record IS NULL`)
      .run(JSON.stringify(wire), t, r.endsAt, r.lastDay, r.deliverAfter, held ? 1 : 0, r.deliverAfter, t, o.id);
    db.prepare("INSERT INTO order_events (order_id, at, from_status, to_status, cause, detail) VALUES (?, ?, ?, ?, 'withdrawal_recorded', ?)").run(o.id, t, o.status, o.status, JSON.stringify({
      via, calculation: r.calculation, rule: r.rule, lastDay: r.lastDay, endsAt: wire.ends_at, deliverAfter: wire.deliver_after, held,
      // Confirmed before the contract: the Store's own earlier date stays as an additional floor (never rewritten).
      ...(held && o.deliver_after !== null && o.deliver_after !== r.deliverAfter ? { keptStoreDeliverAfter: new Date(o.deliver_after).toISOString() } : {}),
    }));
    const cur = getOrder(o.id)!;
    return isRecordHold(cur.delivery_hold_reason) && cur.delivery_hold_reason !== "withdrawal_record_changed" ? setHold(cur, null, via) : cur;
  }

  /**
   * The delivery gate (founder direction, 16 Dec 2026). A delivery needs BOTH HCG Payments' authorization in a fresh
   * read-back (`may_deliver`) AND, when the customer kept the right of withdrawal, the Store's clock at or past HCG
   * Payments' recorded `deliver_after`. Missing, invalid, inconsistent or unavailable → held, with the reason recorded.
   */
  function authorize(o0: OrderRow, view: PaymentRequestView | null, via: string): { ok: boolean; o: OrderRow } {
    if (!view) return { ok: false, o: setHold(o0, "payments_unavailable", via) };
    const o = adoptWithdrawal(o0, view, via);
    if (isRecordHold(o.delivery_hold_reason)) return { ok: false, o };
    if (withdrawalHeld(o) && !heldTimeReached(o)) return { ok: false, o };
    // Two authorisations that disagree authorise nothing (HCG Payments, 16 Dec 2026: eligibility.may_deliver must equal
    // the top-level may_deliver).
    const elig = view.delivery?.eligibility;
    if (elig && elig.may_deliver !== view.may_deliver) {
      return { ok: false, o: setHold(o, "payments_inconsistent", via, { mayDeliver: view.may_deliver ?? null, eligibilityMayDeliver: elig.may_deliver }) };
    }
    if (view.may_deliver !== true) {
      const blocked = view.delivery?.eligibility?.blocked_by ?? [];
      // Awaiting the product's release is the normal state of a pre-order, not a hold.
      if (blocked.length === 1 && blocked[0] === "awaiting_release") return { ok: false, o };
      return { ok: false, o: setHold(o, "payments_not_authorized", via, { blockedBy: blocked, mayDeliver: view.may_deliver ?? null }) };
    }
    return { ok: true, o: o.delivery_hold_reason !== null ? setHold(o, null, via) : o };
  }

  /** The simulated gateway's read-back, synchronously (test mode only). */
  function simulatedView(o: OrderRow): PaymentRequestView | null {
    return simulated && o.payment_request_id ? simulated.peek(o.payment_request_id) : null;
  }

  // ------------------------------------------------------------ ownership

  type Owner = { via: "purchase" | "recovery" | "claimed"; binding: string; customerId: string | null };

  function purchaseSessionOf(req: IncomingMessage, kind: "purchase" | "recovery") {
    const v = parseCookies(req)[kind === "purchase" ? purchaseCookie : recoveryCookie];
    if (!v || !/^[A-Za-z0-9_-]{43}$/.test(v)) return null;
    const hash = sha256Hex(v);
    const row = db.prepare("SELECT * FROM purchase_sessions WHERE id_hash = ? AND kind = ? AND expires_at > ?").get(hash, kind, now()) as { id_hash: string; guest_customer_id: string; created_at: number } | undefined;
    return row ? { hash, customerId: row.guest_customer_id, createdAt: row.created_at } : null;
  }

  /** Who may see this order from this request. An order ID alone never authorizes anything. */
  async function ownerOf(req: IncomingMessage, o: OrderRow): Promise<Owner | null> {
    const p = purchaseSessionOf(req, "purchase");
    if (p && p.hash === o.purchase_session_hash) return { via: "purchase", binding: `p:${p.hash}`, customerId: p.customerId };
    const r = purchaseSessionOf(req, "recovery");
    if (r && o.guest_customer_id && r.customerId === o.guest_customer_id) return { via: "recovery", binding: `r:${r.hash}`, customerId: r.customerId };
    if (o.guest_customer_id) {
      const c = getCustomer(o.guest_customer_id);
      if (c?.claimed_sub) {
        const fresh = await deps.freshSession(req);
        if (fresh.session && fresh.session.sub === c.claimed_sub) return { via: "claimed", binding: `s:${fresh.session.idHash}`, customerId: c.id };
      }
    }
    return null;
  }

  async function bindingOf(req: IncomingMessage): Promise<string[]> {
    const out: string[] = [];
    const p = purchaseSessionOf(req, "purchase");
    if (p) out.push(`p:${p.hash}`);
    const r = purchaseSessionOf(req, "recovery");
    if (r) out.push(`r:${r.hash}`);
    const s = (await deps.freshSession(req)).session;
    if (s) out.push(`s:${s.idHash}`);
    return out;
  }

  // ------------------------------------------------------------ offers

  function guestOffer(o: Offer) {
    const product = findProduct(registry, o.productId);
    const edition = product ? findEdition(product, o.editionId) : null;
    return {
      id: o.id, title: o.title, productId: o.productId, productName: product?.name ?? o.productId, editionId: o.editionId, editionName: edition?.name ?? null,
      currency: o.currency, amount: o.unitAmount, taxAmount: o.tax ? includedTax(o.unitAmount, o.tax.rateBasisPoints) : null, taxRateBasisPoints: o.tax?.rateBasisPoints ?? null,
      taxLabel: o.tax?.label ?? null, taxJurisdiction: o.tax?.jurisdiction ?? null, licence: o.licence, availableUntil: offerDates(o, now(), registry.windows).availableUntil, window: offerWindow(o, now(), registry.windows),
      // The temporary Founding offer (HCG Payments' campaign) is shown apart from the permanent entitlements it grants.
      campaign: o.windowAuthority === "hcg-payments" ? (registry.windows?.(o, now()).campaign ?? null) : null,
      summary: product?.summary ?? null, systemRequirements: o.systemRequirements, compatibility: o.compatibility,
      preorder: isPreorder(o) && o.preorder ? {
        expectedDelivery: o.preorder.expectedDelivery, longStop: o.preorder.longStop, platforms: o.preorder.platforms, includedAtDelivery: o.preorder.includedAtDelivery,
        available: preordersAvailable,
      } : null,
      licenceEntitlements: o.licence?.entitlements ?? [],
      purchasable: ready && guestEligible(o) && offerSellable(registry, o, now()) && (!isPreorder(o) || preordersAvailable),
      /** Release verification (release-authority.ts): listed with its real dates and terms, but cannot be bought. */
      salesPaused: pauseOf(o.productId)?.reason ?? null,
    };
  }
  const guestEligible = (o: Offer) => o.customerTypes.includes("guest") && o.kind === "one-time" && !!o.tax && !!o.licence && taxConsistent(o) && (!legal || o.systemRequirements.length > 0 || legalMode === "test");

  // ------------------------------------------------------------ order creation

  async function createOrder(req: IncomingMessage, res: ServerResponse) {
    assertSameOrigin(req, cfg.publicOrigin);
    if (!ready || !gateway) return errorJson(res, 403, "guest_checkout_not_available", "Buying without an HCG account is not available yet. Nothing was charged.");
    if (!allow(`order:${clientIp(req)}`, 10, 10 * 60_000)) return errorJson(res, 429, "rate_limited", "Too many checkouts from your address. Try again in a few minutes.", { "retry-after": "600" });
    const parsed = OrderRequestSchema.safeParse(await readJson(req));
    if (!parsed.success) return errorJson(res, 400, "invalid_order", "Check the email address, the price confirmation and the terms.");
    const body = parsed.data;
    const t = now();
    const offer = registry.offers.find((o) => o.id === body.offerId);
    if (!offer || offer.status !== "approved-for-sale" || !guestEligible(offer)) return errorJson(res, 404, "not_for_sale", "This product cannot be bought without an HCG account.");
    // The offer window is HCG Payments' for a campaign offer (read again if older than 30 s, so a purchase at a boundary
    // uses a recent view), the offer file's otherwise; the server's clock decides where now lies, whatever the page shows.
    if (offer.windowAuthority === "hcg-payments") await freshWindows();
    const w = offerWindow(offer, t, registry.windows);
    if (w === "unavailable") return errorJson(res, 503, "offer_unavailable", "This offer cannot be bought right now. Try again in a few minutes. Nothing was charged.");
    if (w === "ended") return errorJson(res, 410, "offer_ended", "This offer has ended. Nothing was charged.");
    if (w === "upcoming") return errorJson(res, 409, "offer_not_open", "This offer is not open yet. Nothing was charged.");
    // Option A (release-authority.ts): no new purchase of a product under release verification, by any route, including
    // reusing an unpaid checkout started earlier. Checked again when the order is written and before a checkout link is
    // handed out, so a window opened meanwhile (by another process) still stops it.
    if (offer.windowAuthority !== "hcg-payments") await freshWindows();
    // Paused only because HCG Payments' release is not (yet) confirmed in the Store's view, or because of HCG Payments'
    // hold: ask HCG Payments once more (a release it confirmed moments ago is seen at once). A failed read keeps it.
    const waiting = pauseOf(offer.productId)?.reason;
    if ((waiting === "release_not_confirmed" || waiting === "payments_release_hold" || waiting === "release_authorization_withdrawn" || waiting === "release_timestamp_changed") && (offerWindows?.snapshotAge() ?? 0) > 1000) await offerWindows?.refresh();
    if (pauseOf(offer.productId)) return pausedRefusal(res);
    if (body.quote.amount !== offer.unitAmount || body.quote.currency !== offer.currency) {
      return json(res, 409, { error: { code: "price_changed", message: "The price is not the one you confirmed. Check it and confirm again." }, offer: guestOffer(offer) });
    }
    const pre = isPreorder(offer);
    // St-10: with licence issuance deferred (no signing key yet), only pre-orders delivered at their release can be
    // bought; anything that would need a licence now is refused here, before any payment.
    if (!signer && !pre) return errorJson(res, 409, "licence_issuance_deferred", "This product cannot be bought yet. Nothing was charged.");
    if (pre && !preordersAvailable) return errorJson(res, 409, "preorder_unavailable", "Pre-orders cannot be paid for yet. Nothing was charged.");
    const lang: LegalLanguage = body.language ?? "en";
    let legalDocs: SetDocument[] = [];
    let termsVersion = g.termsVersion;
    if (legal) {
      const set = legalSetFor(offer, lang)!;
      if (!set.ok) return errorJson(res, 503, "legal_documents_unavailable", "The purchase terms for this product are not available. Nothing was charged.");
      if (!body.delivery) return errorJson(res, 400, "delivery_choice_required", "Choose when the licence should be delivered.");
      if (pre && body.delivery.mode !== "at-release") return errorJson(res, 400, "preorder_acknowledgement_required", "Confirm that you understand this is a paid pre-order of software that is not available yet. Nothing was charged.");
      if (!pre && body.delivery.mode === "at-release") return errorJson(res, 409, "not_a_preorder", "This product is not sold as a pre-order. Choose when the licence should be delivered. Nothing was charged.");
      if (body.delivery.mode === "at-release" && (body.delivery.consent === true) !== (body.delivery.withdrawalAcknowledgement === true)) {
        return errorJson(res, 400, "consent_incomplete", "To have the licence delivered at release inside the withdrawal period, give both the request and the acknowledgement, or neither. Nothing was charged.");
      }
      if (body.delivery.mode === "at-release" && body.delivery.consent === true && !deferredAvailable) {
        return errorJson(res, 409, "early_delivery_unavailable", "Delivery at release inside the withdrawal period is not available for this pre-order yet. Order without it. Nothing was charged.");
      }
      if (body.delivery.mode === "after-withdrawal-period" && !deferredAvailable) {
        return errorJson(res, 409, "deferred_delivery_unavailable", "Delivery after the withdrawal period is not available for this purchase yet. Nothing was charged.");
      }
      legalDocs = set.documents;
      termsVersion = set.setId;
    } else if (body.deliveryConsent !== true) {
      return errorJson(res, 400, "invalid_order", "Check the email address, the price confirmation and the terms.");
    }
    if (body.terms.version !== termsVersion) return json(res, 409, { error: { code: "terms_changed", message: "The terms have changed. Read and accept the current terms." }, termsVersion });
    const deferred = body.delivery?.mode === "after-withdrawal-period";
    const atRelease = body.delivery?.mode === "at-release";
    // Pre-order with the optional consent to delivery at release inside the withdrawal period (never preselected).
    const earlyConsent = body.delivery?.mode === "at-release" && body.delivery.consent === true;
    const tax = offer.tax!;
    const hash = emailHash(body.email);

    const existing = purchaseSessionOf(req, "purchase");
    // Duplicate prevention, scoped to THIS browser's purchase session and the same email address (so it reveals nothing
    // about any other customer): an unpaid checkout for the same offer is reused instead of starting a second payment, a
    // payment in progress is never started twice, and a second licence needs the customer's explicit confirmation.
    const known = db.prepare("SELECT id FROM guest_customers WHERE email_hash = ?").get(hash) as { id: string } | undefined;
    if (existing && known && existing.customerId === known.id) {
      expireStale();
      const open = db.prepare("SELECT * FROM orders WHERE purchase_session_hash = ? AND guest_customer_id = ? AND offer_id = ? AND status IN ('awaiting_payment', 'payment_processing') AND expires_at > ? ORDER BY created_at DESC LIMIT 1")
        .get(existing.hash, known.id, offer.id, t) as OrderRow | undefined;
      if (open?.payment_request_id) {
        const inProgress = () => json(res, 409, { error: { code: "payment_in_progress", message: "A payment for this order is already being processed. Wait for it to finish; you will not be charged twice." }, orderId: open.id, reference: open.reference });
        if (open.status === "payment_processing") return inProgress();
        let v: PaymentRequestView;
        try {
          v = await gateway.get(open.payment_request_id);
        } catch {
          paymentsDegradedUntil = now() + PAYMENTS_DEGRADED_MS;
          return errorJson(res, 503, "payments_unreachable", "HCG Payments could not be reached. Nothing was charged.");
        }
        if (v.status === "processing" || v.status === "succeeded") return inProgress();
        // An unpaid checkout is reused only for the same delivery choice: a consent the customer changed is never
        // carried over from the earlier attempt, and a second payment for the same offer is never started meanwhile.
        const sameChoice = open.delivery_mode === (atRelease ? "at-release" : deferred ? "after-withdrawal-period" : "immediate") && (open.delivery_consent_at !== 0) === (atRelease ? earlyConsent : !deferred);
        if (!sameChoice && v.status === "requires_payment") {
          return json(res, 409, { error: { code: "open_checkout_other_choice", message: "You have an unpaid checkout for this offer with a different delivery choice. Open it, or try again when it has expired (at most 30 minutes). Nothing was charged." }, orderId: open.id, reference: open.reference });
        }
        if (v.status === "requires_payment" && v.store_order_id === open.id && v.checkout_url && (gateway.kind === "simulated" ? v.checkout_url.startsWith("/api/v1/test-payments/") : safeCheckoutUrl(v.checkout_url))) {
          return json(res, 200, { orderId: open.id, reference: open.reference, status: "awaiting_payment", checkoutUrl: v.checkout_url, reused: true });
        }
      }
      if (!body.confirmAdditional) {
        const bought = db.prepare("SELECT id, reference FROM orders WHERE purchase_session_hash = ? AND guest_customer_id = ? AND offer_id = ? AND status IN ('payment_confirmed', 'fulfillment_pending', 'fulfilled', 'disputed') ORDER BY created_at DESC LIMIT 1")
          .get(existing.hash, known.id, offer.id) as { id: string; reference: string } | undefined;
        if (bought) return json(res, 409, { error: { code: "already_purchased", message: "You already bought this in this browser with the same email address. Open that purchase, or confirm that you want another licence." }, orderId: bought.id, reference: bought.reference });
      }
    }
    let created: { order: OrderRow; customer: CustomerRow; token: string | null };
    try {
      created = transaction(db, () => {
      if (pauseOf(offer.productId)) throw new PausedError();
      let customer = db.prepare("SELECT * FROM guest_customers WHERE email_hash = ?").get(hash) as CustomerRow | undefined;
      if (!customer) {
        const id = `gst_${randomToken(12)}`;
        db.prepare("INSERT INTO guest_customers (id, email_hash, email_sealed, created_at) VALUES (?, ?, ?, ?)").run(id, hash, seal(cfg.secretKey, body.email, `guest-email:${id}`), t);
        customer = getCustomer(id)!;
      }
      // Reuse this browser's purchase session for the same guest, otherwise start a new one.
      let token: string | null = null;
      let sessionHash: string;
      if (existing && existing.customerId === customer.id) sessionHash = existing.hash;
      else {
        token = randomToken(32);
        sessionHash = sha256Hex(token);
        db.prepare("INSERT INTO purchase_sessions (id_hash, kind, guest_customer_id, created_at, expires_at) VALUES (?, 'purchase', ?, ?, ?)").run(sessionHash, customer.id, t, t + PURCHASE_SESSION_MS);
      }
      const id = `ord_${randomToken(16)}`;
      const reference = `HCG-${randomToken(6).toUpperCase().replace(/[^A-Z0-9]/g, "X").slice(0, 4)}-${randomToken(6).toUpperCase().replace(/[^A-Z0-9]/g, "Y").slice(0, 4)}`;
      db.prepare(
        `INSERT INTO orders (id, reference, customer_type, guest_customer_id, offer_id, product_id, edition_id, currency, amount, tax_amount, tax_rate_bp, tax_jurisdiction,
           terms_version, delivery_consent_at, status, correlation_id, purchase_session_hash, created_at, expires_at, updated_at, delivery_mode, language, legal_set,
           preorder_expected_delivery, preorder_long_stop)
         VALUES (?, ?, 'guest', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'created', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(id, reference, customer.id, offer.id, offer.productId, offer.editionId, offer.currency, offer.unitAmount, includedTax(offer.unitAmount, tax.rateBasisPoints), tax.rateBasisPoints, tax.jurisdiction,
        termsVersion, deferred || (atRelease && !earlyConsent) ? 0 : t, `cor_${randomToken(12)}`, sessionHash, t, t + ORDER_PAYMENT_WINDOW_MS, t, atRelease ? "at-release" : deferred ? "after-withdrawal-period" : "immediate", legal ? lang : null, legal ? termsVersion : null,
        atRelease ? Date.parse(offer.preorder!.expectedDelivery!) : null, atRelease ? Date.parse(offer.preorder!.longStop!) : null);
      db.prepare("INSERT INTO order_events (order_id, at, from_status, to_status, cause) VALUES (?, ?, NULL, 'created', 'guest_checkout')").run(id, t);
      // Evidence: the exact texts this purchase was made under (append-only; never rewritten by later versions).
      for (const d of legalDocs) {
        db.prepare("INSERT INTO order_agreements (order_id, document_id, language, version, sha256, document_status, role, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, d.id, d.language, d.version, d.sha256, d.status, d.role, t);
      }
      if (legal) {
        const given: (keyof typeof CONSENT_TEXTS)[] = atRelease ? ["terms-acceptance", "preorder-acknowledgement", ...(earlyConsent ? (["preorder-early-delivery", "withdrawal-acknowledgement"] as const) : [])] : deferred ? ["terms-acceptance", "deferred-delivery"] : ["terms-acceptance", "immediate-delivery", "withdrawal-acknowledgement"];
        for (const cid of given) db.prepare("INSERT INTO order_consents (order_id, consent_id, text_version, language, text_sha256, at) VALUES (?, ?, ?, ?, ?, ?)").run(id, cid, CONSENT_TEXTS[cid].version, lang, consentHash(cid, lang), t);
      }
      return { order: getOrder(id)!, customer, token };
      });
    } catch (e) {
      if (e instanceof PausedError) return pausedRefusal(res);
      throw e;
    }
    const o = created.order;
    const input: PaymentRequestInput = {
      contract: STORE_PAYMENTS_CONTRACT, store_order_id: o.id, order_reference: o.reference, correlation_id: o.correlation_id,
      product: { store_product_id: o.product_id, store_edition_id: o.edition_id, offer_id: o.offer_id, payments_product_id: offer.payments?.productId ?? null, payments_price_id: offer.payments?.priceId ?? null },
      customer: { type: "guest", ref: created.customer.id, email: body.email }, currency: o.currency, amount: o.amount,
      tax: { amount: o.tax_amount, rate_basis_points: o.tax_rate_bp, inclusive: true, jurisdiction: o.tax_jurisdiction },
      expires_at: new Date(o.expires_at).toISOString(), return_destinations: RETURN_DESTINATIONS,
      // Founding offers only: HCG Payments refunds, in full and once, a payment that succeeds after the reservation (B6).
      ...(offer.licence?.entitlements?.length ? { late_payment_policy: "refund" as const } : {}),
      // delivery_mode is sent only for deferred orders, which HCG Payments receives only once the amendment is agreed.
      terms: atRelease ? { version: o.terms_version, delivery_consent: earlyConsent, delivery_mode: "at-release" }
        : deferred ? { version: o.terms_version, delivery_consent: false, delivery_mode: "after-withdrawal-period" } : { version: o.terms_version, delivery_consent: true },
      // Pre-orders: the flag is terms only (HCG Payments STORE-ORDERS.md "Pre-orders"); HCG Payments' catalogue holds the
      // dates and locks the long-stop on the order. Its long-stop must equal the offer's (docs/PREORDERS.md, activation).
    };
    const setCookie: Record<string, string> = created.token ? { "set-cookie": cookie(purchaseCookie, created.token, PURCHASE_SESSION_MS) } : {};
    let view: PaymentRequestView;
    try {
      deps.hooks?.beforeGatewayCreate?.();
      view = await gateway.create(input, `store-order:${o.id}`);
    } catch (e) {
      // HCG Payments could not start the payment: nothing was charged, and the page shows pre-orders as unavailable for
      // a while instead of letting customers try again and again. Never a successful-looking order.
      if (!(e instanceof GatewayError) || e.status >= 500) paymentsDegradedUntil = now() + PAYMENTS_DEGRADED_MS;
      transaction(db, () => transition(o, "cancelled", "payment_request_failed", { code: e instanceof GatewayError ? e.code : "error" }));
      // HCG Payments' release hold (LC-F30) or a withdrawn or moved release (PR-5): it refused the purchase on its own
      // authority. The Store pauses the product on every path until HCG Payments affirmatively authorises it again
      // (release-authority.ts), and answers as for its own pause. It never retries or falls back.
      if (e instanceof GatewayError && e.status === 409 && (e.code === "purchases_closed_for_release" || e.code === "release_withdrawn")) {
        // One read of HCG Payments' offers (never a new payment request) tells a withdrawn release from a moved one.
        const refusedAt = now();
        await offerWindows?.refresh();
        notePaymentsRefusal(db, registry, o.product_id, e.code, refusedAt, now());
        return pausedRefusal(res, setCookie);
      }
      const status = e instanceof GatewayError && e.status < 500 ? 409 : 503;
      return errorJson(res, status, e instanceof GatewayError ? e.code : "payments_error", "The payment could not be started. Nothing was charged.", setCookie);
    }
    const checkoutOk = view.checkout_url !== null && (gateway.kind === "simulated" ? view.checkout_url.startsWith("/api/v1/test-payments/") : safeCheckoutUrl(view.checkout_url));
    if (view.store_order_id !== o.id || view.amount !== o.amount || view.currency !== o.currency || view.status !== "requires_payment" || !checkoutOk || (cfg.mode === "test" && view.mode !== "test") || (cfg.mode !== "test" && view.mode !== "live")) {
      transaction(db, () => transition(o, "cancelled", "payment_request_mismatch"));
      return errorJson(res, 502, "payments_contract_mismatch", "The payment could not be started safely. Nothing was charged.", setCookie);
    }
    paymentsDegradedUntil = 0;
    // A release-verification window opened while HCG Payments was creating the request: the checkout link is never
    // handed out (HCG Payments' unpaid request expires on its own), and the order is cancelled before any payment.
    if (pauseOf(o.product_id)) {
      transaction(db, () => transition(o, "cancelled", "release_verification", { paymentRequestId: view.id }, { payment_request_id: view.id, payment_mode: view.mode }));
      return pausedRefusal(res, setCookie);
    }
    transaction(db, () => transition(o, "awaiting_payment", "payment_request_created", null, { payment_request_id: view.id, payment_mode: view.mode }));
    return json(res, 201, { orderId: o.id, reference: o.reference, status: "awaiting_payment", checkoutUrl: view.checkout_url }, setCookie);
  }

  const safeCheckoutUrl = (u: string) => checkoutUrlAllowed(u, cfg.mode, g.testCheckoutOrigins);

  // ------------------------------------------------------------ order view

  function orderJson(o: OrderRow, owner: Owner) {
    const product = findProduct(registry, o.product_id);
    const edition = product ? findEdition(product, o.edition_id) : null;
    const ent = entitlementOf(o.id);
    const licence = db.prepare("SELECT id, kid, token, issued_at, revoked_at FROM licences WHERE order_id = ?").get(o.id) as { id: string; kid: string; token: string; issued_at: number; revoked_at: number | null } | undefined;
    const active = ent?.status === "active" && (o.status === "fulfilled");
    const downloads = active && cfg.protectedDownloads && product ? deliverableArtifacts(registry, product, o.edition_id) : [];
    const c = o.guest_customer_id ? getCustomer(o.guest_customer_id) : undefined;
    return {
      orderId: o.id, reference: o.reference, status: o.status, customerType: o.customer_type,
      product: { id: o.product_id, name: product?.name ?? (o.verification_ref ? VERIFICATION_OFFER.name : o.product_id) }, verification: o.verification_ref !== null, edition: o.edition_id ? { id: o.edition_id, name: edition?.name ?? o.edition_id } : null,
      currency: o.currency, amount: o.amount, taxAmount: o.tax_amount, taxRateBasisPoints: o.tax_rate_bp, taxJurisdiction: o.tax_jurisdiction,
      createdAt: new Date(o.created_at).toISOString(), latePayment: !!o.late_payment,
      reservedUntil: new Date(o.expires_at).toISOString(),
      foundingLateRefund: o.founding_late_refund,
      paymentTimingHeld: o.payment_timing_hold === "held",
      refund: { status: o.refund_status, amount: o.refunded_amount }, dispute: o.dispute_status,
      entitlement: ent ? ent.status : null,
      licence: licence && ent && ent.status !== "revoked" ? { id: licence.id, format: LICENSE_FORMAT, keyId: licence.kid, token: licence.token, issuedAt: new Date(licence.issued_at).toISOString() } : null,
      downloads: downloads.map((a) => ({ artifactId: a.id, fileName: a.fileName, sha256: a.sha256 })),
      downloadsAvailable: downloads.length > 0,
      access: owner.via, claimed: !!c?.claimed_sub, claimAvailable: claimsAvailable, recoveryAvailable: mailer.transport !== "none",
      delivery: {
        // S-6: HCG Payments' recorded period only (never a Store date, never the margin as a deadline). The page shows
        // dates; `deliverAfter` is when a held delivery can happen, `withdrawalUntil` the last instant to withdraw.
        mode: o.delivery_mode, deliverAfter: heldDeliverFrom(o) !== null ? new Date(heldDeliverFrom(o)!).toISOString() : null,
        withdrawalUntil: withdrawalDeadline(o) !== null ? new Date(withdrawalDeadline(o)!).toISOString() : null,
        withdrawalLastDay: o.withdrawal_last_day,
        // Held beyond HCG Payments' record (staff see the reason); the customer only sees that delivery is being confirmed.
        deliveryConfirming: o.status === "payment_confirmed" && o.delivery_hold_reason !== null,
        withdrawalRequested: o.withdrawal_requested_at ? new Date(o.withdrawal_requested_at).toISOString() : null,
      },
      preorder: o.delivery_mode === "at-release" ? {
        expectedDelivery: o.preorder_expected_delivery ? new Date(o.preorder_expected_delivery).toISOString() : null,
        longStop: o.preorder_long_stop ? new Date(o.preorder_long_stop).toISOString() : null,
        earlyDeliveryConsent: o.delivery_consent_at !== 0,
        releasedAt: o.preorder_released_at ? new Date(o.preorder_released_at).toISOString() : null,
        // HCG Payments' release (recorded on the order, or reported for the product), never the Store's publication.
        released: o.preorder_released_at !== null || registry.release?.(o.product_id, now()).state === "released",
        cancellable: o.status === "payment_confirmed" && o.preorder_cancel === null && o.founding_late_refund === null && o.payment_timing_hold !== "held",
        cancellation: o.preorder_cancel, cancellationReason: o.preorder_cancel_reason,
        cancellationRequestedAt: o.preorder_cancel_requested_at ? new Date(o.preorder_cancel_requested_at).toISOString() : null,
      } : null,
      licenceEntitlements: o.licence_entitlements ? (JSON.parse(o.licence_entitlements) as string[]) : [],
      seller: seller ? { lines: sellerLines(seller, langOf(o)) } : null,
      documents: agreementsOf(o.id).map((a) => ({ id: a.document_id, language: a.language, version: a.version, sha256: a.sha256, status: a.document_status, role: a.role, href: `/legal/${a.document_id}/${a.language}/${a.version}` })),
      confirmationAvailable: PAID.includes(o.status),
    };
  }

  async function viewConfirmation(req: IncomingMessage, res: ServerResponse, id: string) {
    const o = getOrder(id);
    const owner = o ? await ownerOf(req, o) : null;
    if (!o || !owner || !PAID.includes(o.status)) return errorJson(res, 404, "order_not_found", "This purchase is not available in this browser.");
    send(res, 200, confirmationText(o), {
      "content-type": "text/plain; charset=utf-8", "cache-control": "no-store",
      "content-disposition": `attachment; filename="HCG-Store-${o.reference}.txt"`,
    });
  }

  /**
   * A withdrawal notice from the order page (angrerettloven: an online withdrawal must be acknowledged on a durable
   * medium). It is recorded and acknowledged; deferred delivery is held. The refund itself is made in HCG ERP through
   * HCG Payments (refunds are never initiated by the Store), and its verified event then revokes the licence.
   */
  async function requestWithdrawal(req: IncomingMessage, res: ServerResponse, id: string) {
    assertSameOrigin(req, cfg.publicOrigin);
    const o = getOrder(id);
    const owner = o ? await ownerOf(req, o) : null;
    if (!o || !owner || !PAID.includes(o.status) || o.status === "refunded") return errorJson(res, 404, "order_not_found", "This purchase is not available in this browser.");
    const body = await readJson<{ confirm?: unknown }>(req);
    if (body.confirm !== true) return errorJson(res, 400, "confirmation_required", "Confirm that you want to withdraw from this purchase.");
    // A pre-order not yet delivered: a withdrawal is its cancellation (full refund through HCG Payments), never a notice
    // left for staff while the licence could still be delivered.
    if (o.delivery_mode === "at-release" && o.status === "payment_confirmed") {
      const r = await requestPreorderRefund(o.id, "customer", { channel: channelOf(owner), form: "withdrawal" });
      if (r === "not_cancellable") return errorJson(res, 409, "not_cancellable", "This order cannot be cancelled here. Contact customer support with the order reference.");
      const cur = getOrder(o.id)!;
      return json(res, 202, { orderId: cur.id, cancellation: cur.preorder_cancel, status: cur.status });
    }
    const t = now();
    // S-1: HCG Payments' ends_at (exclusive). Without its record (not yet known), classified in the customer's favour.
    const deadline = withdrawalDeadline(o);
    const within = t <= (deadline ?? withdrawalDeadlineEstimate(o));
    // The right lapses only when delivery began with consent and acknowledgement (immediate mode, or a pre-order whose
    // customer asked for delivery at release inside the period), and the licence was delivered.
    const lapsed = (o.delivery_mode === "immediate" || (o.delivery_mode === "at-release" && o.delivery_consent_at !== 0)) && !!entitlementOf(o.id);
    const rightStatus = lapsed ? "lapsed_on_delivery_with_consent" : within ? "within_period" : "period_ended";
    const first = transaction(db, () => {
      const cur = getOrder(o.id)!;
      if (cur.withdrawal_requested_at !== null) return false;
      db.prepare("INSERT INTO withdrawal_requests (id, order_id, at, within_period, right_status, channel) VALUES (?, ?, ?, ?, ?, 'store-order-page')").run(`wdr_${randomToken(12)}`, o.id, t, within ? 1 : 0, rightStatus);
      db.prepare("UPDATE orders SET withdrawal_requested_at = ?, updated_at = ? WHERE id = ?").run(t, t, o.id);
      db.prepare("INSERT INTO order_events (order_id, at, from_status, to_status, cause, detail) VALUES (?, ?, ?, ?, 'withdrawal_requested', ?)").run(o.id, t, cur.status, cur.status, JSON.stringify({ rightStatus, basis: deadline !== null ? "hcg-payments" : "store-estimate-favouring-customer" }));
      return true;
    });
    const cur = getOrder(o.id)!;
    if (first) {
      const nb = langOf(cur) === "nb";
      notify(cur, "withdrawal-received", [
        nb ? `Vi har mottatt meldingen din om å gå fra kjøpet (ordre ${cur.reference}) ${oslo(t, "nb")}.` : `We received your notice of withdrawal for order ${cur.reference} on ${oslo(t, "en")}.`,
        rightStatus === "within_period"
          ? (nb ? "Meldingen kom innen angrefristen. Du får pengene tilbake senest 14 dager etter at vi mottok den, til samme betalingsmåte." : "It was given within the withdrawal period. You will be refunded no later than 14 days after we received it, to the same payment method.")
          : (nb ? "Vi vurderer meldingen og svarer deg. Rettighetene dine ved mangler gjelder uansett." : "We will review it and reply. Your rights if the product is faulty apply in any case."),
        nb ? "Data du har laget i programmet blir ikke slettet." : "Data you created in the app is not deleted.",
      ].join("\n"));
    }
    return json(res, 202, { orderId: cur.id, withdrawalRequested: new Date(cur.withdrawal_requested_at!).toISOString(), rightStatus, deliveryHeld: cur.delivery_mode === "after-withdrawal-period" && cur.status === "payment_confirmed" });
  }

  /**
   * Asks for a full refund of a pre-order that has not been delivered (the customer's cancellation, or its long-stop).
   * The request is recorded first (forward-only), so the licence is never delivered afterwards; the refund itself is
   * made by HCG Payments (keyed per order and reason, so it is never sent twice) and its signed read-back completes it.
   * Where HCG Payments cannot take the request, it stays "requested" for HCG staff (founding-late-refunds CLI).
   */
  async function requestPreorderRefund(orderId: string, reason: "customer" | "long_stop", notice?: { channel: CancellationNoticeBody["channel"]; form: "cancel-preorder" | "withdrawal" }): Promise<"requested" | "already" | "not_cancellable"> {
    const first = transaction(db, () => {
      const o = getOrder(orderId);
      if (!o || o.delivery_mode !== "at-release") return "not_cancellable" as const;
      if (o.preorder_cancel !== null) return "already" as const;
      if (o.status !== "payment_confirmed" || o.founding_late_refund !== null || o.payment_timing_hold === "held") return "not_cancellable" as const;
      const t = now();
      db.prepare("UPDATE orders SET preorder_cancel = 'requested', preorder_cancel_reason = ?, preorder_cancel_requested_at = ?, preorder_cancel_updated_at = ?, updated_at = ? WHERE id = ?").run(reason, t, t, t, o.id);
      // The customer's notice (rf-s1/1), recorded with the cancellation and at the same server time, before any relay.
      const noticeId = reason === "customer" && notice ? recordCancellationNotice(o, t, notice.channel, notice.form) : null;
      db.prepare("INSERT INTO order_events (order_id, at, from_status, to_status, cause, detail) VALUES (?, ?, ?, ?, ?, ?)").run(o.id, t, o.status, o.status, reason === "customer" ? "preorder_cancel_requested" : "preorder_long_stop_reached", JSON.stringify({ reason, ...(noticeId ? { notice: noticeId } : {}) }));
      return "requested" as const;
    });
    if (first !== "requested") return first;
    const o = getOrder(orderId)!;
    const nb = langOf(o) === "nb";
    notify(o, "preorder-cancelled", reason === "customer"
      ? (nb ? `Vi har mottatt avbestillingen av forhåndsbestillingen ${o.reference} ${oslo(o.preorder_cancel_requested_at!, "nb")}. Ingen lisens blir levert, og hele beløpet (${money(o.amount, o.currency, "nb")}) tilbakebetales til samme betalingsmåte, senest innen 14 dager.`
        : `We received the cancellation of pre-order ${o.reference} on ${oslo(o.preorder_cancel_requested_at!, "en")}. No licence will be delivered, and the full amount (${money(o.amount, o.currency, "en")}) is refunded to the same payment method within 14 days at the latest.`)
      : (nb ? `Forhåndsbestillingen ${o.reference} ble ikke utgitt innen siste leveringsfrist (${o.preorder_long_stop ? oslo(o.preorder_long_stop, "nb") : "—"}). Hele beløpet (${money(o.amount, o.currency, "nb")}) tilbakebetales automatisk til samme betalingsmåte. Du trenger ikke gjøre noe.`
        : `Pre-order ${o.reference} was not released by its long-stop date (${o.preorder_long_stop ? oslo(o.preorder_long_stop, "en") : "—"}). The full amount (${money(o.amount, o.currency, "en")}) is refunded automatically to the same payment method. You do not need to do anything.`));
    if (gateway && o.payment_request_id) {
      try {
        // The customer's cancellation is the only refund the Store asks for. At long-stop HCG Payments refunds by its
        // own rule (the Store has no authority to start it); the simulator plays that rule in test mode.
        if (reason === "customer") {
          const n = cancellationNoticeOf(o.id);
          if (n) {
            await relayCancellationNotice(o, n);
            return "requested";
          }
          await gateway.cancelPreorder(o.payment_request_id, o.id);
        } else if (simulated) await simulated.longStopRefund(o.payment_request_id);
      } catch (e) {
        // Stays requested: HCG staff see it in the refund list and complete it in HCG ERP (e.g. 403
        // preorder_cancellation_not_enabled: cancellations go through HCG ERP). The licence is never delivered.
        db.prepare("INSERT INTO order_events (order_id, at, from_status, to_status, cause, detail) VALUES (?, ?, ?, ?, 'preorder_refund_request_failed', ?)").run(o.id, now(), o.status, o.status, JSON.stringify({ code: e instanceof GatewayError ? e.code : "error" }));
      }
    }
    return "requested";
  }

  const channelOf = (owner: Owner): CancellationNoticeBody["channel"] => (owner.via === "recovery" ? "recovery-page" : "store-order-page");

  interface CancellationNoticeRow { id: string; order_id: string; form: string; channel: string; notice_received_at: number; content_sha256: string; terms_version: string; body: string; created_at: number }
  const cancellationNoticeOf = (orderId: string) =>
    db.prepare("SELECT id, order_id, form, channel, notice_received_at, content_sha256, terms_version, body, created_at FROM refund_notices WHERE order_id = ? AND category = 'cancel'").get(orderId) as CancellationNoticeRow | undefined;

  /**
   * rf-s1/1 §1: the Store receives the notice, records `notice_received_at` from its own clock, keeps the notice and
   * relays it unchanged. `content` is the notice as the Store keeps it: what the customer submitted on which form, for
   * which order, with no free text. Called inside the cancellation's transaction; one notice per order (a repeated
   * request is the same cancellation, answered as before).
   */
  function recordCancellationNotice(o: OrderRow, t: number, channel: CancellationNoticeBody["channel"], form: "cancel-preorder" | "withdrawal"): string {
    const id = `rfn_${randomToken(16)}`;
    const content = JSON.stringify({ notice_contract: "rf-s1/1", form, order_id: o.id, order_reference: o.reference, confirm: true, channel, language: langOf(o), received_at: new Date(t).toISOString() });
    const contentSha256 = sha256Hex(content);
    const body = JSON.stringify(cancellationNoticeBody({ id, receivedAt: t, channel, contentSha256, termsVersion: o.terms_version }));
    db.prepare("INSERT INTO refund_notices (id, order_id, notice_contract, category, form, channel, notice_received_at, content, content_sha256, terms_version, body, created_at) VALUES (?, ?, 'rf-s1/1', 'cancel', ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, o.id, form, channel, t, content, contentSha256, o.terms_version, body, t);
    return id;
  }

  /** Relay attempts before a transient failure is escalated to HCG staff (about two hours at the 15-minute tick). */
  const NOTICE_RELAY_MAX_ATTEMPTS = 8;
  /** Minimum gap between two relays of one notice (the first relay included), so the tick never races a request. */
  const NOTICE_RELAY_GAP_MS = 60_000;
  /** No answer, HCG Payments' own failure, or its "try again later": the same body is sent again later. */
  const transientRelayFailure = (e: unknown) => !(e instanceof GatewayError) || e.status >= 500 || e.code === "payments_unreachable" || e.code === "payment_being_verified";

  /**
   * Sends the recorded notice, byte for byte, under the order's idempotency key (`preorder-cancel:<order>`): HCG
   * Payments answers 202 once and 200 on every repeat, with one refund. Its answer is never the refund's outcome; only
   * the signed refund event and its read-back complete the cancellation. Every attempt is logged. A refusal is never
   * answered by re-timing the notice or by sending the cancellation without it: it is escalated to HCG staff.
   */
  async function relayCancellationNotice(o: OrderRow, n: CancellationNoticeRow): Promise<void> {
    const attempt = (outcome: "accepted" | "retry" | "refused" | "escalated", status: number | null, code: string | null) =>
      db.prepare("INSERT INTO refund_notice_relays (notice_id, at, outcome, http_status, code) VALUES (?, ?, ?, ?, ?)").run(n.id, now(), outcome, status, code);
    try {
      await gateway!.cancelPreorder(o.payment_request_id!, o.id, JSON.parse(n.body) as CancellationNoticeBody);
      attempt("accepted", null, null);
    } catch (e) {
      const status = e instanceof GatewayError ? e.status : null;
      const code = e instanceof GatewayError ? e.code : "error";
      db.prepare("INSERT INTO order_events (order_id, at, from_status, to_status, cause, detail) VALUES (?, ?, ?, ?, 'preorder_refund_request_failed', ?)").run(o.id, now(), o.status, o.status, JSON.stringify({ code, notice: n.id }));
      const tries = (db.prepare("SELECT COUNT(*) AS c FROM refund_notice_relays WHERE notice_id = ?").get(n.id) as { c: number }).c + 1;
      if (transientRelayFailure(e) && tries < NOTICE_RELAY_MAX_ATTEMPTS) return void attempt("retry", status, code);
      attempt(transientRelayFailure(e) ? "escalated" : "refused", status, code);
      db.prepare("INSERT INTO order_events (order_id, at, from_status, to_status, cause, detail) VALUES (?, ?, ?, ?, 'refund_notice_escalated', ?)").run(o.id, now(), o.status, o.status, JSON.stringify({ notice: n.id, code, attempts: tries }));
    }
  }

  /**
   * Resends notices whose relay failed transiently, or whose relay never ran (a stop between the cancellation and its
   * relay), while the cancellation is still open. Same body, same key: never a second refund, never a new time.
   */
  async function preorderNoticeRelay(): Promise<number> {
    if (!gateway) return 0;
    const due = db.prepare(`SELECT n.id, n.order_id, n.form, n.channel, n.notice_received_at, n.content_sha256, n.terms_version, n.body, n.created_at,
        (SELECT outcome FROM refund_notice_relays r WHERE r.notice_id = n.id ORDER BY r.id DESC LIMIT 1) AS last_outcome,
        (SELECT at FROM refund_notice_relays r WHERE r.notice_id = n.id ORDER BY r.id DESC LIMIT 1) AS last_at
      FROM refund_notices n JOIN orders o ON o.id = n.order_id
      WHERE o.preorder_cancel = 'requested' AND o.payment_request_id IS NOT NULL`).all() as unknown as (CancellationNoticeRow & { last_outcome: string | null; last_at: number | null })[];
    let n = 0;
    for (const row of due) {
      if (row.last_outcome !== null && row.last_outcome !== "retry") continue;
      if (now() - (row.last_at ?? row.created_at) < NOTICE_RELAY_GAP_MS) continue;
      const o = getOrder(row.order_id)!;
      await relayCancellationNotice(o, row);
      n++;
    }
    return n;
  }

  async function cancelPreorder(req: IncomingMessage, res: ServerResponse, id: string) {
    assertSameOrigin(req, cfg.publicOrigin);
    const o = getOrder(id);
    const owner = o ? await ownerOf(req, o) : null;
    if (!o || !owner) return errorJson(res, 404, "order_not_found", "This purchase is not available in this browser.");
    const body = await readJson<{ confirm?: unknown }>(req);
    if (body.confirm !== true) return errorJson(res, 400, "confirmation_required", "Confirm that you want to cancel this pre-order.");
    const r = await requestPreorderRefund(o.id, "customer", { channel: channelOf(owner), form: "cancel-preorder" });
    if (r === "not_cancellable") return errorJson(res, 409, "not_cancellable", "This order cannot be cancelled here. If it has been delivered, use the withdrawal form or contact customer support.");
    const cur = getOrder(o.id)!;
    return json(res, 202, { orderId: cur.id, cancellation: cur.preorder_cancel, status: cur.status });
  }

  async function viewOrder(req: IncomingMessage, res: ServerResponse, id: string) {
    expireStale();
    releaseDue();
    let o = getOrder(id);
    const owner = o ? await ownerOf(req, o) : null;
    // Unknown and not-yours look the same: an order reference is not proof of anything.
    if (!o || !owner) return errorJson(res, 404, "order_not_found", "This purchase is not available in this browser. Use purchase recovery with the email address you bought with.");
    if (o.status === "fulfillment_pending") o = retryFulfilment(o.id) ?? o;
    return json(res, 200, orderJson(o, owner));
  }

  // ------------------------------------------------------------ downloads

  async function createDownloadGrant(req: IncomingMessage, res: ServerResponse, id: string) {
    assertSameOrigin(req, cfg.publicOrigin);
    const body = await readJson<{ artifactId?: unknown }>(req);
    const o = getOrder(id);
    const owner = o ? await ownerOf(req, o) : null;
    if (!o || !owner) return errorJson(res, 404, "order_not_found", "This purchase is not available in this browser.");
    if (!cfg.protectedDownloads) return errorJson(res, 403, "downloads_not_available", "Downloads are not available yet.");
    const ent = entitlementOf(o.id);
    if (o.status !== "fulfilled" || ent?.status !== "active") return errorJson(res, 403, "not_entitled", "This purchase does not include downloads right now.");
    const product = findProduct(registry, o.product_id);
    const artifact = typeof body.artifactId === "string" ? findArtifact(registry, body.artifactId) : undefined;
    // Only files of the purchased product AND edition, approved for delivery in its current release.
    const allowed = product ? deliverableArtifacts(registry, product, ent.edition_id) : [];
    if (!artifact || artifact.productId !== ent.product_id || artifact.editionId !== ent.edition_id || !allowed.some((a) => a.id === artifact.id)) {
      return errorJson(res, 403, "not_entitled", "This purchase does not include that file.");
    }
    if (!allow(`grant:${o.id}`, 20, 3600_000)) return errorJson(res, 429, "rate_limited", "Too many download requests for this purchase. Try again later.", { "retry-after": "3600" });
    const token = randomToken(32);
    const t = now();
    db.prepare("DELETE FROM guest_download_grants WHERE expires_at < ?").run(t - 24 * 3600_000);
    const tokenHash = sha256Hex(token);
    transaction(db, () => {
      db.prepare("INSERT INTO guest_download_grants (token_hash, order_id, artifact_id, bound_session_hash, created_at, expires_at, max_redemptions) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
        tokenHash, o.id, artifact.id, owner.binding, t, t + DOWNLOAD_GRANT_MS, DOWNLOAD_GRANT_USES,
      );
      // RA-S3: grants are deleted a day after they expire; the order's append-only events keep the record.
      db.prepare("INSERT INTO order_events (order_id, at, from_status, to_status, cause, detail) VALUES (?, ?, ?, ?, 'download_granted', ?)").run(
        o.id, t, o.status, o.status, JSON.stringify({ grant: downloadGrantId(tokenHash), artifact: artifact.id, sha256: artifact.sha256, expiresAt: new Date(t + DOWNLOAD_GRANT_MS).toISOString() }),
      );
    });
    return json(res, 201, { url: `/api/v1/guest-downloads/${token}`, expiresAt: new Date(t + DOWNLOAD_GRANT_MS).toISOString(), sha256: artifact.sha256, fileName: artifact.fileName });
  }

  async function redeemDownload(req: IncomingMessage, res: ServerResponse, token: string) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return errorJson(res, 404, "not_found", "Not found.");
    if (!allow(`dl:${clientIp(req)}`, 60, 60_000)) return errorJson(res, 429, "rate_limited", "Too many downloads from your address. Try again in a minute.", { "retry-after": "60" });
    const grant = db.prepare("SELECT * FROM guest_download_grants WHERE token_hash = ?").get(sha256Hex(token)) as
      | { token_hash: string; order_id: string; artifact_id: string; bound_session_hash: string; expires_at: number; redemptions: number; max_redemptions: number }
      | undefined;
    if (!grant) return errorJson(res, 404, "not_found", "Not found.");
    // Bound to the browser (purchase, recovery or HCG session) that asked for it. A copied link alone is not enough.
    if (!(await bindingOf(req)).includes(grant.bound_session_hash)) return errorJson(res, 404, "not_found", "Not found.");
    if (grant.expires_at <= now()) return errorJson(res, 410, "download_expired", "This download link has expired. Start the download again from your purchase.");
    const o = getOrder(grant.order_id);
    const ent = o ? entitlementOf(o.id) : undefined;
    if (!o || o.status !== "fulfilled" || ent?.status !== "active" || !cfg.protectedDownloads) return errorJson(res, 403, "not_entitled", "This purchase does not include downloads right now.");
    const a = findArtifact(registry, grant.artifact_id);
    const product = findProduct(registry, o.product_id);
    if (!a || !product || !deliverableArtifacts(registry, product, ent.edition_id).some((x) => x.id === a.id)) return errorJson(res, 403, "not_released", "This file is not approved for delivery.");
    const used = db.prepare("UPDATE guest_download_grants SET redemptions = redemptions + 1 WHERE token_hash = ? AND redemptions < max_redemptions").run(grant.token_hash);
    if (used.changes === 0) return errorJson(res, 410, "download_used", "This download link has been used up. Start the download again from your purchase.");
    // RA-S3: each file served: the grant, the time and the SHA-256 of the stored file (Range requests included).
    db.prepare("INSERT INTO order_events (order_id, at, from_status, to_status, cause, detail) VALUES (?, ?, ?, ?, 'download_served', ?)").run(
      o.id, now(), o.status, o.status, JSON.stringify({ grant: downloadGrantId(grant.token_hash), artifact: a.id, sha256: a.sha256, redemption: grant.redemptions + 1, range: req.headers.range ? true : false }),
    );
    return deps.streamArtifact(res, a.storageKey, a.fileName, a.contentType, { range: req.headers.range });
  }

  // ------------------------------------------------------------ HCG Payments events

  /** Verifies and applies one HCG Payments event. Shared by the HTTP endpoint and the simulated provider. */
  async function receiveEvent(headers: IncomingMessage["headers"], method: string, raw: string): Promise<{ status: number; body: unknown }> {
    const err = (status: number, code: string, message: string) => ({ status, body: { error: { code, message } } });
    if (!ready || !g.eventsSecret || !gateway) return err(404, "not_found", "Not found.");
    const sig = verifyServiceRequest(db, g.eventsSecret, "hcg-payments", headers, method, "/api/s2s/v1/payments/events", raw, now());
    if (!sig.ok) return err(401, sig.code, "The event is not signed by HCG Payments.");
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      return err(400, "bad_event", "The event is not JSON.");
    }
    if ((parsedJson as { contract?: unknown } | null)?.contract !== STORE_PAYMENTS_CONTRACT) return err(400, "unsupported_contract", "This Store speaks hcg.store-payments/1 only.");
    const parsedEvent = PaymentEventSchema.safeParse(parsedJson);
    if (!parsedEvent.success) return err(400, "bad_event", "The event is not a hcg.store-payments/1 event.");
    const event: PaymentEvent = parsedEvent.data;
    if (cfg.mode === "test" && event.mode !== "test") return err(422, "wrong_mode", "This Store accepts test-mode payment events only.");
    // St-9: a production Store never treats a test-mode payment as paid (it would deliver a live licence for free).
    if (cfg.mode !== "test" && event.mode !== "live") return err(422, "wrong_mode", "This Store accepts live-mode payment events only.");
    if (db.prepare("SELECT 1 FROM payment_event_receipts WHERE event_id = ?").get(event.event_id)) return { status: 200, body: { outcome: "duplicate" } };
    const o = getOrder(event.store_order_id);
    if (!o || o.payment_request_id !== event.payment_request_id) return err(404, "order_not_found", "No such order for this payment request.");
    // Never trust the event's content: read the payment request back from HCG Payments and check it ourselves.
    let view: PaymentRequestView;
    try {
      view = await gateway.get(event.payment_request_id);
    } catch {
      return err(503, "payments_unreachable", "HCG Payments could not be reached to confirm the event. Retry later.");
    }
    if (view.store_order_id !== o.id || view.amount !== o.amount || view.currency !== o.currency || view.mode !== (o.payment_mode ?? view.mode)) {
      record(event, o.id, "rejected_mismatch");
      return err(409, "payment_mismatch", "The payment does not match this order.");
    }
    const outcome = apply(event, o, view);
    if (outcome === "retry") return err(409, "not_confirmed", "HCG Payments does not report this state yet. Retry later.");
    return { status: 200, body: { outcome } };
  }

  function record(e: PaymentEvent, orderId: string | null, outcome: string) {
    return db.prepare("INSERT OR IGNORE INTO payment_event_receipts (event_id, type, order_id, received_at, outcome) VALUES (?, ?, ?, ?, ?)").run(e.event_id, e.type, orderId, now(), outcome).changes === 1;
  }

  function apply(e: PaymentEvent, o0: OrderRow, view: PaymentRequestView): string {
    const confirmedNow = transaction(db, () => {
      if (!record(e, o0.id, "applied")) return "duplicate";
      const o = getOrder(o0.id)!;
      const outcome = (r: string) => {
        db.prepare("UPDATE payment_event_receipts SET outcome = ? WHERE event_id = ?").run(r, e.event_id);
        return r;
      };
      switch (e.type) {
        case "payment.processing":
          if (view.status !== "processing" && view.status !== "succeeded") return outcome("ignored_stale");
          if (!TRANSITIONS[o.status].includes("payment_processing")) return outcome("ignored");
          transition(o, "payment_processing", e.type, { event: e.event_id });
          return outcome("applied");
        case "payment.confirmed": {
          if (view.status !== "succeeded") {
            db.prepare("DELETE FROM payment_event_receipts WHERE event_id = ?").run(e.event_id);
            return "retry";
          }
          if (o.payment_timing_hold === "held") {
            const d = decideHeld(o, view, e.type);
            adoptWithdrawal(getOrder(o.id)!, view, e.type);
            return outcome(d);
          }
          if (PAID.includes(o.status)) return outcome("already_confirmed");
          const t = now();
          const paid = paidAt(o, view, t);
          const offer = offerOf(o);
          // S-2/S-7: the withdrawal period is HCG Payments' (hcg.withdrawal-period/1, from the provider's payment time),
          // recorded from this read-back below (adoptWithdrawal); the Store computes none of its own. Without consent to
          // delivery inside it, nothing is delivered before its deliver_after, even if the release comes sooner.
          const deliverAfter = null;
          if (offer?.licence?.entitlements?.length && paid.source.startsWith("receipt")) {
            // Founder ruling (relayed by HCG Payments, 14 Dec 2026): if the authoritative payment time cannot be
            // established, hold fulfilment for reconciliation rather than guess from the Store's receipt time.
            transition(o, "payment_confirmed", e.type, { event: e.event_id, timingHeld: paid.source }, {
              verified_payment_event_id: e.event_id, late_payment: o.status === "cancelled" ? 1 : 0, confirmed_at: t, deliver_after: deliverAfter, payment_timing_hold: "held",
            });
            adoptWithdrawal(getOrder(o.id)!, view, e.type);
            return outcome("confirmed_timing_held");
          }
          const late = o.status === "cancelled" || paid.at > o.expires_at;
          const held = foundingLate(o, offer, paid.at);
          const ent = held || !offer ? [] : [...(offer.licence?.entitlements ?? [])];
          transition(o, "payment_confirmed", e.type, { event: e.event_id, late, paidAt: paid.at, paidAtSource: paid.source, ...(held ? { foundingLate: true } : {}) }, {
            verified_payment_event_id: e.event_id, late_payment: late ? 1 : 0, confirmed_at: t, deliver_after: deliverAfter,
            paid_at: paid.at, paid_at_source: paid.source, licence_entitlements: JSON.stringify(ent),
            ...(held ? { founding_late_refund: "requested", founding_late_refund_requested_at: t, founding_late_refund_updated_at: t } : {}),
          });
          adoptWithdrawal(getOrder(o.id)!, view, e.type);
          return outcome(held ? "confirmed_founding_late" : "confirmed");
        }
        case "payment.failed":
          if (view.status !== "failed" || !TRANSITIONS[o.status].includes("payment_failed")) return outcome("ignored");
          transition(o, "payment_failed", e.type, { event: e.event_id });
          return outcome("applied");
        case "payment_request.expired":
        case "payment_request.cancelled": {
          const to = e.type === "payment_request.expired" ? "expired" : "cancelled";
          if (view.status !== to || !TRANSITIONS[o.status].includes(to)) return outcome("ignored");
          transition(o, to, e.type, { event: e.event_id });
          return outcome("applied");
        }
        case "refund.succeeded": {
          if (!PAID.includes(o.status)) return outcome("ignored");
          const refunded = Math.min(view.refunded_amount, o.amount);
          if (refunded <= o.refunded_amount) return outcome("ignored_stale");
          if (refunded >= o.amount) {
            transition(o, "refunded", e.type, { event: e.event_id, refunded }, {
              refunded_amount: refunded, refund_status: "full",
              ...(o.founding_late_refund === "requested" || o.founding_late_refund === "failed"
                ? { founding_late_refund: "completed", founding_late_refund_updated_at: now(), founding_late_refund_ref: (view.refunds?.find((x) => x.status === "succeeded" && x.key === `founding-late:${view.id}`) ?? view.refunds?.findLast((x) => x.status === "succeeded"))?.id ?? e.refund_id ?? o.founding_late_refund_ref }
                : {}),
              // HCG Payments' own long-stop refund can arrive before the Store's tick marked the order.
              ...(o.preorder_cancel === null && o.delivery_mode === "at-release" && view.refunds?.some((x) => x.status === "succeeded" && x.reason === "preorder_long_stop")
                ? { preorder_cancel: "completed", preorder_cancel_reason: "long_stop", preorder_cancel_requested_at: now(), preorder_cancel_updated_at: now(), preorder_cancel_ref: view.refunds.find((x) => x.status === "succeeded" && x.reason === "preorder_long_stop")!.id }
                : {}),
              ...(o.preorder_cancel === "requested" || o.preorder_cancel === "failed"
                ? { preorder_cancel: "completed", preorder_cancel_updated_at: now(), preorder_cancel_ref: (view.refunds?.find((x) => x.status === "succeeded" && x.key?.startsWith("preorder-")) ?? view.refunds?.findLast((x) => x.status === "succeeded"))?.id ?? e.refund_id ?? o.preorder_cancel_ref }
                : {}),
            });
            revokeEntitlement(o, "refund");
          } else {
            // A partial refund is a price adjustment: the purchase and its licence stay (policy pending review).
            db.prepare("UPDATE orders SET refunded_amount = ?, refund_status = 'partial', updated_at = ? WHERE id = ?").run(refunded, now(), o.id);
            db.prepare("INSERT INTO order_events (order_id, at, from_status, to_status, cause, detail) VALUES (?, ?, ?, ?, ?, ?)").run(o.id, now(), o.status, o.status, "partial_refund", JSON.stringify({ refunded }));
          }
          return outcome("applied");
        }
        case "refund.failed":
          if (o.preorder_cancel === "requested") {
            // As for late-payment refunds: the failure is taken only from the signed read-back.
            const failedPre = view.refunds?.find((x) => x.status === "failed" && x.key?.startsWith("preorder-"));
            if (failedPre && !view.refunds?.some((x) => x.status === "succeeded")) {
              db.prepare("UPDATE orders SET preorder_cancel = 'failed', preorder_cancel_updated_at = ?, preorder_cancel_ref = ?, updated_at = ? WHERE id = ?").run(now(), failedPre.id, now(), o.id);
            }
          }
          // A failed late-payment refund stays open for HCG staff (founding-late-refunds CLI) until a refund succeeds.
          // The Store never asks for another refund: HCG Payments' refund is keyed to the payment request.
          if (o.founding_late_refund === "requested") {
            // The failure is taken from the signed read-back (`refunds`), never from the event alone. An HCG Payments
            // version without `refunds` cannot confirm it, so the refund stays "requested" (still listed for staff).
            const failed = view.refunds?.find((x) => x.status === "failed" && x.key === `founding-late:${view.id}`);
            if (!failed || view.refunds?.some((x) => x.status === "succeeded")) return outcome("ignored_stale");
            db.prepare("UPDATE orders SET founding_late_refund = 'failed', founding_late_refund_updated_at = ?, founding_late_refund_ref = ?, updated_at = ? WHERE id = ?").run(now(), failed.id, now(), o.id);
          }
          db.prepare("INSERT INTO order_events (order_id, at, from_status, to_status, cause, detail) VALUES (?, ?, ?, ?, 'refund_failed', ?)").run(o.id, now(), o.status, o.status, JSON.stringify({ event: e.event_id, ...(e.refund_id ? { refund: e.refund_id } : {}), ...(o.founding_late_refund ? { foundingLate: true } : {}) }));
          return outcome("recorded");
        case "fulfilment.due":
          // HCG Payments: a delivery held for the withdrawal period may now be made (its read-back says may_deliver).
          if (o.delivery_mode === "after-withdrawal-period") {
            // S-3: HCG Payments' authorization and its recorded deliver_after on the Store's clock (authorize).
            if (o.status !== "payment_confirmed" || o.withdrawal_requested_at !== null || !authorize(o, view, e.type).ok) return outcome("ignored");
            return outcome("release_due");
          }
        // falls through: a pre-order is handled as its release
        case "fulfilment.released": {
          // HCG Payments released the product for this pre-order. Delivered only if its read-back says may_deliver and
          // the Store's own conditions hold (approved release, not cancelled, before long-stop).
          // Delivery itself runs after this transaction commits (fulfilment opens its own transactions).
          if (o.delivery_mode !== "at-release" || o.status !== "payment_confirmed") return outcome("ignored");
          // The release time is recorded even while delivery is held, so the long-stop never refunds a release in time.
          const rel = noteRelease(adoptWithdrawal(o, view, e.type), paymentsReleasedAt(view));
          const held = withdrawalHeld(rel) && !heldTimeReached(rel);
          if (view.may_deliver !== true) return outcome(view.delivery?.state === "released" && held ? "release_noted_withdrawal_period" : "release_noted");
          if (!preorderDeliverable(rel, paymentsReleasedAt(view))) return outcome(held ? "release_noted_withdrawal_period" : "release_noted");
          return outcome("release_due");
        }
        case "dispute.opened":
          if (view.dispute_status !== "open" || !TRANSITIONS[o.status].includes("disputed")) return outcome("ignored");
          transition(o, "disputed", e.type, { event: e.event_id }, { dispute_status: "open" });
          db.prepare("UPDATE store_entitlements SET status = 'suspended', reason = 'dispute', updated_at = ? WHERE order_id = ? AND status = 'active'").run(now(), o.id);
          return outcome("applied");
        case "dispute.won": {
          if (view.dispute_status !== "won" || o.status !== "disputed") return outcome("ignored");
          const hasEnt = !!entitlementOf(o.id);
          const restored = transition(o, hasEnt ? "fulfilled" : "fulfillment_pending", e.type, { event: e.event_id }, { dispute_status: "won" });
          db.prepare("UPDATE store_entitlements SET status = 'active', reason = NULL, updated_at = ? WHERE order_id = ? AND status = 'suspended'").run(now(), o.id);
          // St-8: a purchase claimed while its dispute was open was not granted to the account (only fulfilled orders
          // are); once the dispute is won it is. Idempotent: the central grant is keyed by order.
          if (restored.status === "fulfilled") {
            const c = restored.guest_customer_id ? getCustomer(restored.guest_customer_id) : undefined;
            if (c?.claimed_sub) grantCentral(restored, c.claimed_sub);
          }
          return outcome("applied");
        }
        case "dispute.lost":
          if (view.dispute_status !== "lost" || o.status !== "disputed") return outcome("ignored");
          db.prepare("UPDATE orders SET dispute_status = 'lost', updated_at = ? WHERE id = ?").run(now(), o.id);
          db.prepare("INSERT INTO order_events (order_id, at, from_status, to_status, cause) VALUES (?, ?, 'disputed', 'disputed', 'dispute.lost')").run(o.id, now());
          revokeEntitlement(o, "chargeback");
          return outcome("applied");
      }
    });
    if (confirmedNow === "release_due") {
      // fulfilment.released: delivered after the event is recorded, in its own step (as the release poll does).
      const r = deliverDue(getOrder(o0.id)!, view, paymentsReleasedAt(view), e.type) ? "delivered" : "delivery_pending";
      db.prepare("UPDATE payment_event_receipts SET outcome = ? WHERE event_id = ?").run(r, e.event_id);
      return r;
    }
    // Fulfilment runs after the payment is recorded, in its own step: its failure never undoes the payment.
    afterDecision(o0.id, confirmedNow, view);
    return confirmedNow;
  }

  /** Fulfilment and notices after a payment decision, outside its transaction (a failure never undoes the payment). */
  function afterDecision(orderId: string, decision: string, view: PaymentRequestView) {
    const vo = getOrder(orderId);
    if (vo?.verification_ref) {
      // St-4: a verification order is never paid. A payment confirmed anyway is an incident: nothing is delivered and no
      // confirmation is sent. HCG Payments refunds it in full by its own rule (verification_offer_never_sold); the Store
      // asks for no second refund, so there is never a duplicate. Its refund event completes the order; until then the
      // reconciliation reports it.
      if (vo.status === "payment_confirmed") verificationAudit(db, now(), vo.verification_ref, "payment_refused", vo.id, { decision, paymentRequest: vo.payment_request_id });
      return;
    }
    if (decision === "confirmed_founding_late") {
      notify(getOrder(orderId)!, "founding-late-refund", foundingLateText(getOrder(orderId)!));
    } else if (decision === "confirmed") {
      // Held orders (withdrawal period) pass the gate later; an immediate one now, if HCG Payments authorizes it.
      const gate = transaction(db, () => authorize(getOrder(orderId)!, view, "payment.confirmed"));
      const done = gate.ok ? fulfil(orderId, undefined, true) : getOrder(orderId)!;
      // The durable purchase confirmation (angrerettloven: confirmation on a durable medium), in the buyer's language.
      notify(done, "receipt", confirmationText(done));
      // Licence delivery is its own message, after the order confirmation; so is a failed first delivery.
      if (done.status === "fulfilled") deliveredNotice(done);
      else if (done.status === "fulfillment_pending" && done.fulfilment_error) notify(done, "delivery-failed", deliveryFailedText(langOf(done), done.reference));
    }
  }

  /**
   * Decides an order held because its payment time was not established, once HCG Payments' read-back gives a time
   * within bounds (measured against the Store's original receipt). Until then it stays held. Inside a transaction.
   */
  function decideHeld(o: OrderRow, view: PaymentRequestView, cause: string): string {
    if (o.payment_timing_hold !== "held" || o.status !== "payment_confirmed" || view.status !== "succeeded") return "ignored";
    const paid = paidAt(o, view, o.confirmed_at ?? now());
    if (paid.source.startsWith("receipt")) return "still_timing_held";
    const offer = offerOf(o);
    const late = o.late_payment === 1 || paid.at > o.expires_at;
    const isLate = foundingLate(o, offer, paid.at);
    const ent = isLate || !offer ? [] : [...(offer.licence?.entitlements ?? [])];
    const t = now();
    db.prepare(`UPDATE orders SET paid_at = ?, paid_at_source = ?, licence_entitlements = ?, late_payment = ?, payment_timing_hold = 'resolved', updated_at = ?
      ${isLate ? ", founding_late_refund = 'requested', founding_late_refund_requested_at = ?, founding_late_refund_updated_at = ?" : ""} WHERE id = ?`)
      .run(paid.at, paid.source, JSON.stringify(ent), late ? 1 : 0, t, ...(isLate ? [t, t] : []), o.id);
    db.prepare("INSERT INTO order_events (order_id, at, from_status, to_status, cause, detail) VALUES (?, ?, ?, ?, 'payment_timing_reconciled', ?)").run(o.id, t, o.status, o.status, JSON.stringify({ via: cause, paidAt: paid.at, paidAtSource: paid.source, late, ...(isLate ? { foundingLate: true } : {}) }));
    return isLate ? "confirmed_founding_late" : "confirmed";
  }

  /** Operator: re-reads a timing-held order's payment request from HCG Payments and decides it if the time is now known. */
  async function reconcileTiming(orderId: string): Promise<string> {
    const o = getOrder(orderId);
    if (!o || o.payment_timing_hold !== "held" || !o.payment_request_id) return "not_held";
    if (!gateway) return "payments_not_configured";
    const view = await gateway.get(o.payment_request_id);
    if (view.store_order_id !== o.id || view.amount !== o.amount || view.currency !== o.currency) return "payment_mismatch";
    const decision = transaction(db, () => {
      const d = decideHeld(getOrder(orderId)!, view, "operator");
      adoptWithdrawal(getOrder(orderId)!, view, "operator");
      return d;
    });
    afterDecision(orderId, decision, view);
    return decision;
  }

  function revokeEntitlement(o: OrderRow, reason: "refund" | "chargeback") {
    const t = now();
    const hadLicence = !!entitlementOf(o.id);
    db.prepare("UPDATE store_entitlements SET status = 'revoked', reason = ?, updated_at = ? WHERE order_id = ? AND status != 'revoked'").run(reason, t, o.id);
    // The licence goes on the signed revocation list. An offline perpetual licence cannot be recalled immediately.
    db.prepare("UPDATE licences SET revoked_at = ?, revoked_reason = ? WHERE order_id = ? AND revoked_at IS NULL").run(t, reason, o.id);
    db.prepare("DELETE FROM guest_download_grants WHERE order_id = ?").run(o.id);
    revokeCentral(o, reason);
    if (hadLicence) notify(o, "licence-revoked", revocationText(o, reason));
    else notify(o, "refund-confirmed", langOf(o) === "nb"
      ? `Kjøpet med ordre ${o.reference} er ${reason === "refund" ? "refundert" : "reversert"}. Ingen lisens var levert ennå, så ingenting blir levert.`
      : `Order ${o.reference} has been ${reason === "refund" ? "refunded" : "reversed"}. No licence had been delivered yet, so nothing will be delivered.`);
  }

  // ------------------------------------------------------------ customer notices (durable confirmations)

  const langOf = (o: OrderRow): LegalLanguage => (o.language === "nb" ? "nb" : "en");
  const oslo = (ms: number, lang: LegalLanguage, withTime = true) =>
    new Intl.DateTimeFormat(lang === "nb" ? "nb-NO" : "en-GB", { dateStyle: "long", ...(withTime ? { timeStyle: "short" } : {}), timeZone: "Europe/Oslo" }).format(new Date(ms));
  const money = (minor: number, currency: string, lang: LegalLanguage) => new Intl.NumberFormat(lang === "nb" ? "nb-NO" : "en-GB", { style: "currency", currency }).format(minor / 100);

  /** Sends a notice to the order's email address and records that it was sent (never the content). */
  function notify(o: OrderRow, template: OrderMailTemplate, body: string) {
    const c = o.guest_customer_id ? getCustomer(o.guest_customer_id) : undefined;
    const email = c ? unseal(cfg.secretKey, c.email_sealed, `guest-email:${c.id}`) : null;
    // One message per order for the once-only notices, however often the event that causes it is processed.
    const key = ONCE_PER_ORDER.has(template) ? `order:${o.id}:${template}` : undefined;
    if (key && db.prepare("SELECT 1 FROM order_events WHERE order_id = ? AND cause = 'notice' AND json_extract(detail, '$.template') = ? AND json_extract(detail, '$.sent') = 1").get(o.id, template)) return;
    const sent = email ? mailer.send(email, template, body, { key, lang: langOf(o), reference: o.reference }) : false;
    db.prepare("INSERT INTO order_events (order_id, at, from_status, to_status, cause, detail) VALUES (?, ?, ?, ?, 'notice', ?)").run(o.id, now(), o.status, o.status, JSON.stringify({ template, sent }));
  }

  function agreementsOf(orderId: string) {
    return db.prepare("SELECT document_id, language, version, sha256, document_status, role FROM order_agreements WHERE order_id = ? ORDER BY role, document_id").all(orderId) as { document_id: string; language: string; version: string; sha256: string; document_status: string; role: string }[];
  }
  function consentsOf(orderId: string) {
    return db.prepare("SELECT consent_id, text_version, language, text_sha256, at FROM order_consents WHERE order_id = ? ORDER BY at, consent_id").all(orderId) as { consent_id: keyof typeof CONSENT_TEXTS; text_version: string; language: LegalLanguage; text_sha256: string; at: number }[];
  }
  /**
   * S-1: the last instant of the withdrawal period, from HCG Payments' recorded record (hcg.withdrawal-period/1):
   * `ends_at` (24:00 Oslo after the last day, exclusive) − 1 ms. Null until HCG Payments has given it.
   */
  const withdrawalDeadline = (o: OrderRow): number | null => (o.withdrawal_ends_at !== null ? o.withdrawal_ends_at - 1 : null);
  /**
   * Without HCG Payments' record only: classifies a withdrawal notice in the customer's favour (the later of the
   * Store's estimates from its confirmation and from the payment time). Never shown, never enforced against a customer.
   */
  const withdrawalDeadlineEstimate = (o: OrderRow): number =>
    Math.max(withdrawalPeriod(o.confirmed_at ?? o.created_at).endsAt, o.paid_at !== null ? withdrawalPeriod(o.paid_at).endsAt : 0) - 1;

  /** B6: the payment came after the reservation ended, so no licence is issued and the full amount is refunded. */
  function foundingLateText(o: OrderRow): string {
    const lang = langOf(o);
    const nb = lang === "nb";
    const product = findProduct(registry, o.product_id);
    const offer = offerOf(o);
    const lines: string[] = [nb ? "Betalingen kom etter reservasjonen – HCG Store" : "Your payment arrived after the reservation – HCG Store", ""];
    if (cfg.mode === "test") lines.push(nb ? "TESTMODUS: ingen ekte betaling." : "TEST MODE: no real payment.", "");
    lines.push(
      `${nb ? "Ordrereferanse" : "Order reference"}: ${o.reference}`,
      `${nb ? "Produkt" : "Product"}: ${product?.name ?? o.product_id} (${offer?.title ?? o.offer_id})`,
      `${nb ? "Reservasjonen gjaldt til" : "Reserved until"}: ${oslo(o.expires_at, lang)}`,
      `${nb ? "Betaling bekreftet" : "Payment confirmed"}: ${o.paid_at ? oslo(o.paid_at, lang) : "—"}`,
      `${nb ? "Beløp" : "Amount"}: ${money(o.amount, o.currency, lang)}`,
      "",
      nb
        ? "Betalingen ble bekreftet etter at reservasjonen din var utløpt. Derfor er ingen lisens utstedt, og hele beløpet blir refundert til samme betalingsmåte. Du trenger ikke gjøre noe."
        : "Your payment was confirmed after your reservation had ended. No licence has been issued, and the full amount is being refunded to the same payment method. You do not need to do anything.",
      nb
        ? "Ønsker du fortsatt produktet, kan du kjøpe det på nytt i HCG Store til ordinær pris. Det blir et nytt, separat kjøp."
        : "If you still want the product, you can buy it again in HCG Store at the standard price. That is a new, separate purchase.",
    );
    if (seller) lines.push("", nb ? "Selger:" : "Seller:", ...sellerLines(seller, lang).map((l) => `  ${l}`));
    return lines.join("\n");
  }

  /** The purchase confirmation: seller, product, licence, price, delivery, withdrawal and the exact documents agreed to. */
  function confirmationText(o: OrderRow): string {
    const lang = langOf(o);
    const nb = lang === "nb";
    const product = findProduct(registry, o.product_id);
    const edition = product ? findEdition(product, o.edition_id) : null;
    const offer = offerOf(o);
    const lines: string[] = [nb ? "Ordrebekreftelse – HCG Store" : "Order confirmation – HCG Store", ""];
    if (cfg.mode === "test") lines.push(nb ? "TESTMODUS: ingen ekte betaling. Dokumentene er utkast og gjelder ikke." : "TEST MODE: no real payment. The documents are drafts and not in force.", "");
    if (seller) lines.push(nb ? "Selger:" : "Seller:", ...sellerLines(seller, lang).map((l) => `  ${l}`), "");
    lines.push(
      `${nb ? "Ordrereferanse" : "Order reference"}: ${o.reference}`,
      `${nb ? "Bestilt" : "Ordered"}: ${oslo(o.created_at, lang)}`,
      `${nb ? "Betaling bekreftet" : "Payment confirmed"}: ${o.confirmed_at ? oslo(o.confirmed_at, lang) : "—"}`,
      `${nb ? "Produkt" : "Product"}: ${product?.name ?? o.product_id}${edition ? ` – ${edition.name}` : ""} (${offer?.title ?? o.offer_id})`,
    );
    if (offer?.licence) {
      const upd = offer.licence.updates === "all" ? (nb ? "alle oppdateringer" : "all updates") : (nb ? `oppdateringer innen hovedversjon ${offer.licence.major ?? "—"}` : `updates within major version ${offer.licence.major ?? "—"}`);
      lines.push(`${nb ? "Lisens" : "Licence"}: ${nb ? "varig (livstids) lisens" : "perpetual (lifetime) licence"}, ${upd}. ${nb ? "Ingen skytjenester eller andre produkter er inkludert." : "No cloud services or other products are included."}`);
    }
    lines.push(`${nb ? "Totalpris" : "Total price"}: ${money(o.amount, o.currency, lang)}`);
    if (seller) lines.push(vatLine(seller, o.tax_amount, (n) => money(n, o.currency, lang), lang));
    lines.push("");
    if (o.delivery_mode === "at-release") {
      lines.push(
        nb ? "FORHÅNDSBESTILLING: programvaren er ikke tilgjengelig ennå. Du har betalt for en lisens som leveres når utgivelsen er tilgjengelig." : "PRE-ORDER: the software is not available yet. You have paid for a licence that is delivered when the release is available.",
        `${nb ? "Forventet levering" : "Expected delivery"}: ${o.preorder_expected_delivery ? oslo(o.preorder_expected_delivery, lang, false) : "—"}`,
        `${nb ? "Siste leveringsfrist" : "Long-stop date"}: ${o.preorder_long_stop ? oslo(o.preorder_long_stop, lang, false) : "—"}. ${nb ? "Er den ikke utgitt innen da, får du hele beløpet tilbake automatisk." : "If it has not been released by then, you are refunded in full automatically."}`,
        nb ? "Du kan avbestille og få hele beløpet tilbake når som helst før levering, på ordresiden eller ved å kontakte kundeservice." : "You can cancel for a full refund at any time before delivery, on the order page or by contacting customer support.",
        withdrawalLine(o, lang),
      );
      if (o.delivery_consent_at !== 0) {
        const c = consentsOf(o.id).find((x) => x.consent_id === "preorder-early-delivery");
        lines.push(nb
          ? `Du ba uttrykkelig om levering ved utgivelsen selv om den kommer før angrefristen er ute, og bekreftet at angreretten går tapt når leveringen begynner${c ? ` (${oslo(c.at, lang)})` : ""}.`
          : `You expressly asked for delivery at release even if it comes before the withdrawal period ends, and acknowledged that the right of withdrawal is lost once delivery begins${c ? ` (${oslo(c.at, lang)})` : ""}.`);
      } else {
        lines.push(nb
          ? `Du har beholdt angreretten. Kommer utgivelsen før angrefristen er ute, leveres lisensen ${heldDeliverFrom(o) !== null ? oslo(heldDeliverFrom(o)!, lang, false) : "dagen etter at angrefristen er ute"}.`
          : `You kept your right of withdrawal. If the release comes before the withdrawal period ends, the licence is delivered on ${heldDeliverFrom(o) !== null ? oslo(heldDeliverFrom(o)!, lang, false) : "the day after the withdrawal period ends"}.`);
      }
      lines.push(nb ? "Rettighetene dine ved mangler gjelder uansett." : "Your rights if the product is faulty apply in any case.");
      const ent = o.licence_entitlements ? (JSON.parse(o.licence_entitlements) as string[]) : [];
      if (ent.length) lines.push(`${nb ? "Lisensen vil inneholde" : "The licence will carry"}: ${ent.join(", ")}`);
    } else if (o.delivery_mode === "after-withdrawal-period") {
      lines.push(
        nb ? "Levering: etter angrefristen. Du har beholdt angreretten." : "Delivery: after the withdrawal period. You have kept your right of withdrawal.",
        withdrawalDeadline(o) !== null
          ? `${nb ? "Du kan gå fra avtalen til og med" : "You may withdraw until the end of"} ${oslo(withdrawalDeadline(o)!, lang, false)}.`
          : (nb ? "Du kan gå fra avtalen i 14 dager fra avtalen ble inngått (dagen betalingen ble bekreftet). Den nøyaktige siste dagen står på ordresiden." : "You may withdraw for 14 days from the contract date (the day your payment was confirmed). The exact last day is shown on your order page."),
        heldDeliverFrom(o) !== null
          ? `${nb ? "Lisensen leveres" : "The licence will be delivered on"} ${oslo(heldDeliverFrom(o)!, lang, false)}.`
          : (nb ? "Lisensen leveres når angrefristen er ute." : "The licence will be delivered once the withdrawal period has ended."),
      );
    } else {
      const c = consentsOf(o.id).find((x) => x.consent_id === "immediate-delivery");
      lines.push(
        nb ? "Levering: straks etter bekreftet betaling, etter ditt uttrykkelige ønske." : "Delivery: immediately after confirmed payment, at your express request.",
        nb
          ? `Du ga samtykke til straks levering og bekreftet at angreretten går tapt når leveringen begynner${c ? ` (${oslo(c.at, lang)})` : ""}. Angreretten gjelder derfor ikke etter at lisensen er levert.`
          : `You consented to immediate delivery and acknowledged that the right of withdrawal is lost once delivery begins${c ? ` (${oslo(c.at, lang)})` : ""}. The right of withdrawal therefore no longer applies once the licence has been delivered.`,
        nb ? "Retten til å klage på mangler etter digitalytelsesloven gjelder uansett." : "Your rights if the product is faulty (digitalytelsesloven) apply in any case.",
      );
    }
    lines.push("", nb ? "Dokumenter som gjelder for kjøpet (nøyaktig versjon):" : "Documents that apply to this purchase (exact versions):");
    // Only a test Store without a legal document set records none; say so rather than print an empty list.
    if (!agreementsOf(o.id).length) lines.push(nb ? `  Ingen juridiske dokumenter er satt opp (kun test). Vilkårsversjon: ${o.terms_version}` : `  No legal document set is configured (test only). Terms version: ${o.terms_version}`);
    for (const a of agreementsOf(o.id)) {
      lines.push(`  - ${a.document_id} ${a.language} v${a.version}${a.document_status === "draft" ? (nb ? " (UTKAST)" : " (DRAFT)") : ""}${a.role === "informed" ? (nb ? " – til informasjon" : " – for information") : ""}`,
        `    ${cfg.publicOrigin}/legal/${a.document_id}/${a.language}/${a.version}  SHA-256 ${a.sha256}`);
    }
    const consents = consentsOf(o.id);
    if (consents.length) {
      lines.push("", nb ? "Erklæringer du ga ved bestilling:" : "Statements you made when ordering:");
      for (const c of consents) lines.push(`  - "${CONSENT_TEXTS[c.consent_id]?.[c.language] ?? c.consent_id}" (${c.consent_id} v${c.text_version}, ${oslo(c.at, lang)})`);
    }
    lines.push(
      "",
      nb ? "Gå fra avtalen, klage eller spørsmål: bruk angreskjemaet eller kontakt kundeservice, og oppgi ordrereferansen." : "To withdraw, complain or ask a question: use the withdrawal form or contact customer support, quoting the order reference.",
      `${cfg.publicOrigin}/legal/withdrawal-form/${lang}`,
      nb ? "Lisensen og kjøpet finner du igjen med «Finn kjøpene dine» og e-postadressen du kjøpte med." : "You can find the licence and this purchase again with “Recover purchases” and the email address you bought with.",
      nb ? "Data du lager i programmet slettes aldri fordi en lisens trekkes tilbake." : "Data you create in the app is never deleted because a licence is withdrawn.",
    );
    return lines.join("\n");
  }

  /** The pre-order receipt's withdrawal line: HCG Payments' recorded last day, or the rule while it is not known yet. */
  function withdrawalLine(o: OrderRow, lang: LegalLanguage): string {
    const nb = lang === "nb";
    const d = withdrawalDeadline(o);
    if (d !== null) return `${nb ? "Angrerett: 14 dager fra avtalen ble inngått, til og med" : "Right of withdrawal: 14 days from the contract date, until the end of"} ${oslo(d, lang, false)}.`;
    return nb ? "Angrerett: 14 dager fra avtalen ble inngått (dagen betalingen ble bekreftet). Den nøyaktige siste dagen står på ordresiden." : "Right of withdrawal: 14 days from the contract date (the day your payment was confirmed). The exact last day is shown on your order page.";
  }

  function revocationText(o: OrderRow, reason: "refund" | "chargeback"): string {
    const nb = langOf(o) === "nb";
    const product = findProduct(registry, o.product_id)?.name ?? o.product_id;
    return [
      nb ? `Lisensen din for ${product} er trukket tilbake (ordre ${o.reference}).` : `Your licence for ${product} has been withdrawn (order ${o.reference}).`,
      "",
      reason === "refund"
        ? (nb ? "Årsak: kjøpet er refundert i sin helhet." : "Reason: the purchase was refunded in full.")
        : (nb ? "Årsak: betalingen ble reversert etter en innsigelse (chargeback)." : "Reason: the payment was reversed after a dispute (chargeback)."),
      nb ? "Dataene du har laget i programmet blir ikke slettet, kryptert eller låst. Du kan fortsatt lese og eksportere dem." : "The data you created in the app is not deleted, encrypted or locked. You can still read and export it.",
      nb ? "Mener du at dette er feil? Kontakt kundeservice og oppgi ordrereferansen, så retter vi det." : "If you believe this is a mistake, contact customer support quoting the order reference, and we will correct it.",
      seller?.supportContact ? `${nb ? "Kundeservice" : "Customer support"}: ${seller.supportContact}` : "",
    ].filter(Boolean).join("\n");
  }

  /**
   * Delivers deferred orders whose withdrawal period has ended, and pre-orders whose product is now released (called
   * periodically and before order reads).
   */
  function releaseDue(): number {
    // With HCG Payments, every delivery waits for a fresh read-back (preorderRelease, the fulfilment.* events).
    if (gateway?.kind === "hcg-payments") return 0;
    // Simulated gateway (test mode): its read-back is synchronous. Records periods not yet recorded, then delivers what
    // the gate allows. The simulator has no release of its own, so the Store's approved release decides in test mode.
    for (const o of awaitingRecord()) transaction(db, () => { const v = simulatedView(o); if (v) adoptWithdrawal(getOrder(o.id)!, v, "poll"); });
    let n = 0;
    const seen = new Set<string>();
    for (const o of [...deferredDue(), ...preorderCandidates(), ...heldImmediate()]) {
      if (seen.has(o.id)) continue;
      seen.add(o.id);
      if (deliverDue(getOrder(o.id)!, simulatedView(o), undefined, "poll")) n++;
    }
    return n;
  }

  const notRecordHeld = "(delivery_hold_reason IS NULL OR delivery_hold_reason NOT LIKE 'withdrawal\\_%' ESCAPE '\\')";
  /** Held orders (the customer kept the right of withdrawal) whose period HCG Payments has not given yet. */
  const awaitingRecord = () =>
    db.prepare(`SELECT * FROM orders WHERE status = 'payment_confirmed' AND withdrawal_record IS NULL AND preorder_cancel IS NULL AND founding_late_refund IS NULL
      AND (delivery_mode = 'after-withdrawal-period' OR (delivery_mode = 'at-release' AND delivery_consent_at = 0))`).all() as unknown as OrderRow[];
  /** Immediate orders HCG Payments did not authorize at confirmation (or could not be asked): retried by the polls. */
  const heldImmediate = () =>
    db.prepare("SELECT * FROM orders WHERE status = 'payment_confirmed' AND delivery_mode = 'immediate' AND delivery_hold_reason IS NOT NULL AND founding_late_refund IS NULL AND payment_timing_hold IS NOT 'held'").all() as unknown as OrderRow[];

  const preorderRows = () =>
    db.prepare("SELECT * FROM orders WHERE status = 'payment_confirmed' AND delivery_mode = 'at-release' AND preorder_cancel IS NULL AND founding_late_refund IS NULL").all() as unknown as OrderRow[];
  /** Simulated gateway: the Store's approved release is the release; noted once, before the long-stop only. */
  const preorderCandidates = () =>
    preorderRows().map((o) => (o.preorder_long_stop === null || now() < o.preorder_long_stop ? noteRelease(o, now()) : o)).filter((o) => preorderDeliverable(o));

  /** S-2: due by HCG Payments' recorded deliver_after (and an older recorded Store floor), never by a Store calculation. */
  const deferredDue = () =>
    db.prepare(`SELECT * FROM orders WHERE status = 'payment_confirmed' AND delivery_mode = 'after-withdrawal-period' AND withdrawal_requested_at IS NULL
      AND withdrawal_deliver_after IS NOT NULL AND withdrawal_deliver_after <= ? AND (deliver_after IS NULL OR deliver_after <= ?) AND ${notRecordHeld}`).all(now(), now()) as unknown as OrderRow[];

  /**
   * HCG Payments only (called periodically): delivers released pre-orders, and deferred orders whose withdrawal period
   * has ended, once its read-back says may_deliver. The Store's own hold (deliver_after) applies as well.
   */
  async function preorderRelease(): Promise<number> {
    if (!gateway || gateway.kind !== "hcg-payments") return 0;
    let n = 0;
    const seen = new Set<string>();
    // S-3: periods not yet recorded, due deferred orders and held immediate ones: each through a fresh read-back.
    for (const o of [...awaitingRecord().filter((r) => r.delivery_mode === "after-withdrawal-period"), ...deferredDue(), ...heldImmediate()]) {
      if (!o.payment_request_id || seen.has(o.id)) continue;
      seen.add(o.id);
      const view = await gateway.get(o.payment_request_id).catch(() => null);
      if (deliverDue(getOrder(o.id)!, view, undefined, "poll")) n++;
    }
    // Past the long-stop too: HCG Payments' release time decides (preorderDeliverable).
    for (const o of preorderRows().filter((r) => preorderReleasable(r))) {
      if (!o.payment_request_id) continue;
      const view = await gateway.get(o.payment_request_id).catch(() => null);
      if (!view) continue;
      const rel = noteRelease(transaction(db, () => adoptWithdrawal(getOrder(o.id)!, view, "poll")), paymentsReleasedAt(view));
      if (preorderDeliverable(rel, paymentsReleasedAt(view)) && deliverDue(rel, view, paymentsReleasedAt(view), "poll")) n++;
    }
    return n;
  }

  /** Delivers one order through the gate (authorize) with the read-back the caller just took. */
  function deliverDue(o: OrderRow, view: PaymentRequestView | null, releasedAt: number | undefined, via: string): boolean {
      if (o.status === "payment_confirmed") {
        // A deferred order is never delivered while its withdrawal notice is pending.
        if (o.delivery_mode === "after-withdrawal-period" && o.withdrawal_requested_at !== null) return false;
        const gate = transaction(db, () => authorize(getOrder(o.id)!, view, via));
        if (!gate.ok) return false;
      }
      const done = fulfil(o.id, releasedAt, true);
      if (done.status === "fulfilled") {
        deliveredNotice(done);
        return true;
      }
      return false;
  }

  /** Pre-orders not released by their long-stop are refunded in full automatically (called periodically). */
  async function preorderLongStop(): Promise<number> {
    const due = db.prepare("SELECT id FROM orders WHERE status = 'payment_confirmed' AND delivery_mode = 'at-release' AND preorder_cancel IS NULL AND founding_late_refund IS NULL AND preorder_long_stop IS NOT NULL AND preorder_long_stop <= ?").all(now()) as { id: string }[];
    let n = 0;
    for (const { id } of due) {
      if (gateway?.kind === "hcg-payments") {
        // HCG Payments decides the long-stop: an order it released on or before the long-stop is delivered, never
        // refunded; one it has not released is refunded by its rule. Unknown (no read-back) → try again next time.
        const o = getOrder(id)!;
        const view = o.payment_request_id ? await gateway.get(o.payment_request_id).catch(() => null) : null;
        if (!view) continue;
        const releasedAt = paymentsReleasedAt(view);
        if (releasedAt !== undefined && o.preorder_long_stop !== null && releasedAt <= o.preorder_long_stop) {
          // Released in time: never refunded. Delivered now if may_deliver, else by preorderRelease once it is.
          const rel = noteRelease(o, releasedAt);
          if (view.may_deliver === true && preorderDeliverable(rel, releasedAt)) deliverDue(rel, view, releasedAt, "long_stop");
          continue;
        }
        if (view.delivery?.state === "released") continue;
      } else {
        // Simulated: released before the long-stop (noted by the Store) → delivered, even if held for the withdrawal period.
        const o = getOrder(id)!;
        if (o.preorder_released_at !== null && o.preorder_long_stop !== null && o.preorder_released_at <= o.preorder_long_stop) continue;
      }
      if ((await requestPreorderRefund(id, "long_stop")) === "requested") n++;
    }
    return n;
  }

  // ------------------------------------------------------------ commercial state and interest registration

  /**
   * The product page's commercial state (LIFEOS-PREORDER-001), decided by the server: which offer the main button buys
   * and whether it can be bought now. "preorder-open" and "available" only when a checkout can really start; when HCG
   * Payments recently could not start a payment, "preorder-unavailable" (never a successful-looking order).
   */
  function commerceState(product: Product, order: readonly string[]) {
    const t = now();
    const mine = registry.offers.filter((o) => o.productId === product.id && o.customerTypes.includes("guest"));
    const ranked = [...order.map((id) => mine.find((o) => o.id === id)).filter((o): o is Offer => !!o), ...mine.filter((o) => !order.includes(o.id))];
    const sellable = ranked.filter((o) => o.status === "approved-for-sale" && offerWindow(o, t, registry.windows) === "open" && guestEligible(o));
    const cand = sellable[0] ?? null;
    const disclosure = (o: Offer) => (isPreorder(o) && o.preorder ? { expectedDelivery: o.preorder.expectedDelivery, longStop: o.preorder.longStop, platforms: o.preorder.platforms, includedAtDelivery: o.preorder.includedAtDelivery } : null);
    const interest = interestAvailable();
    // The Founding offer ended for everyone (the page says so even when the standard licence has taken its place).
    const foundingId = product.showcase?.founding?.offerId ?? null;
    const foundingEnded = ranked.some((o) => (o.id === foundingId || (o.licence?.entitlements?.length ?? 0) > 0) && (o.status === "announced" || o.status === "approved-for-sale") && offerWindow(o, t, registry.windows) === "ended");
    const extra = { foundingEnded, interestConsent: interest ? { version: INTEREST_CONSENT.version, text: INTEREST_CONSENT.en } : null };
    if (cand) {
      const pre = isPreorder(cand);
      // Option A: the listing stays, with its real terms and dates; nothing can be bought while the release is verified.
      // The reason says which pause it is (verification, HCG Payments' hold, a withdrawn or a moved release); none gives a date.
      const paused = pauseOf(product.id);
      if (paused) return { state: "paused", offerId: cand.id, preorder: disclosure(cand), interestRegistration: false, reason: customerPauseReason(paused.reason), ...extra, interestConsent: null };
      const canStart = ready && (!pre || preordersAvailable);
      if (canStart && !paymentsDegraded()) return { state: pre ? "preorder-open" : "available", offerId: cand.id, preorder: disclosure(cand), interestRegistration: false, reason: null, ...extra, interestConsent: null };
      return { state: "preorder-unavailable", offerId: cand.id, preorder: disclosure(cand), interestRegistration: interest, reason: paymentsDegraded() ? "payments_unavailable" : !ready ? "checkout_not_available" : "preorders_not_supported_by_payments", ...extra };
    }
    const preorderPending = ranked.some((o) => o.preorder && !o.preorder.approved);
    return {
      state: foundingEnded ? "founding-expired" : "coming-soon", offerId: null, preorder: null, interestRegistration: interest,
      reason: preorderPending ? "delivery_commitment_not_approved" : "commercial_activation_pending", ...extra,
    };
  }

  async function registerInterest(req: IncomingMessage, res: ServerResponse) {
    assertSameOrigin(req, cfg.publicOrigin);
    if (!interestAvailable()) return errorJson(res, 403, "interest_not_available", "Interest registration is not available yet.");
    const body = await readJson<{ productId?: unknown; email?: unknown; consent?: unknown; consentVersion?: unknown; language?: unknown }>(req);
    const product = typeof body.productId === "string" ? findProduct(registry, body.productId) : undefined;
    const email = EmailSchema.safeParse(body.email);
    if (!product || !product.showcase) return errorJson(res, 404, "unknown_product", "Unknown product.");
    if (!email.success) return errorJson(res, 400, "invalid_email", "Enter a valid email address.");
    if (body.consent !== true || body.consentVersion !== INTEREST_CONSENT.version) return errorJson(res, 400, "consent_required", "Tick the box to confirm you want the notice.");
    const lang: LegalLanguage = body.language === "nb" ? "nb" : "en";
    const hash = emailHash(email.data);
    if (!allow(`interest-ip:${clientIp(req)}`, 10, 15 * 60_000) || !allow(`interest-email:${hash}`, 3, 3600_000)) {
      return errorJson(res, 429, "rate_limited", "Too many registrations. Try again later.", { "retry-after": "900" });
    }
    const t = now();
    const confirm = randomToken(32);
    const remove = randomToken(32);
    // The answer is the same whether or not the address was already registered (no enumeration). A new registration
    // is confirmed by email (double opt-in); nothing is sent to an address that is already registered and confirmed.
    const fresh = transaction(db, () => {
      const cur = db.prepare("SELECT id, confirmed_at FROM interest_registrations WHERE product_id = ? AND email_hash = ?").get(product.id, hash) as { id: string; confirmed_at: number | null } | undefined;
      if (cur?.confirmed_at) return false;
      if (cur) db.prepare("UPDATE interest_registrations SET confirm_hash = ?, remove_hash = ?, language = ?, consent_version = ?, consent_sha256 = ?, created_at = ? WHERE id = ?")
        .run(sha256Hex(confirm), sha256Hex(remove), lang, INTEREST_CONSENT.version, sha256Hex(INTEREST_CONSENT[lang]), t, cur.id);
      else {
        const id = `int_${randomToken(12)}`;
        db.prepare("INSERT INTO interest_registrations (id, product_id, email_hash, email_sealed, language, consent_version, consent_sha256, created_at, confirm_hash, remove_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
          .run(id, product.id, hash, seal(cfg.secretKey, email.data, `interest-email:${id}`), lang, INTEREST_CONSENT.version, sha256Hex(INTEREST_CONSENT[lang]), t, sha256Hex(confirm), sha256Hex(remove));
      }
      return true;
    });
    if (fresh) {
      const nb = lang === "nb";
      mailer.send(email.data, "interest-confirm", [
        nb ? `Bekreft at du vil ha beskjed når forhåndsbestilling av ${product.name} åpner:` : `Confirm that you want a notice when pre-orders for ${product.name} open:`,
        `${cfg.publicOrigin}/interest/confirm?token=${confirm}`, "",
        nb ? "Fjern registreringen når som helst:" : "Remove your registration at any time:",
        `${cfg.publicOrigin}/interest/remove?token=${remove}`, "",
        nb ? "Dette er ikke et kjøp eller en reservasjon. Har du ikke bedt om dette, kan du se bort fra e-posten." : "This is not a purchase or a reservation. If you did not ask for this, ignore this message.",
      ].join("\n"));
    }
    return json(res, 202, { status: "check-email", message: "If this address is not registered yet, a confirmation email is on its way." });
  }

  async function interestToken(req: IncomingMessage, res: ServerResponse, action: "confirm" | "remove") {
    assertSameOrigin(req, cfg.publicOrigin);
    const body = await readJson<{ token?: unknown }>(req);
    if (typeof body.token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(body.token)) return errorJson(res, 400, "invalid_token", "This link is not valid.");
    if (!allow(`interest-token:${clientIp(req)}`, 30, 15 * 60_000)) return errorJson(res, 429, "rate_limited", "Too many attempts. Try again later.", { "retry-after": "900" });
    const h = sha256Hex(body.token);
    const row = db.prepare(`SELECT id, product_id, confirmed_at FROM interest_registrations WHERE ${action === "confirm" ? "confirm_hash" : "remove_hash"} = ?`).get(h) as { id: string; product_id: string; confirmed_at: number | null } | undefined;
    if (!row) return errorJson(res, 404, "invalid_token", "This link is not valid or the registration was already removed.");
    if (action === "remove") db.prepare("DELETE FROM interest_registrations WHERE id = ?").run(row.id);
    else if (!row.confirmed_at) db.prepare("UPDATE interest_registrations SET confirmed_at = ? WHERE id = ?").run(now(), row.id);
    return json(res, 200, { status: action === "remove" ? "removed" : "confirmed", product: findProduct(registry, row.product_id)?.name ?? row.product_id });
  }

  // ------------------------------------------------------------ recovery

  async function recoveryStart(req: IncomingMessage, res: ServerResponse) {
    assertSameOrigin(req, cfg.publicOrigin);
    if (!ready) return errorJson(res, 403, "recovery_not_available", "Purchase recovery is not available yet.");
    const parsed = EmailSchema.safeParse((await readJson<{ email?: unknown }>(req)).email);
    if (!parsed.success) return errorJson(res, 400, "invalid_email", "Enter the email address you used when buying.");
    const email = parsed.data;
    const hash = emailHash(email);
    if (!allow(`recover-ip:${clientIp(req)}`, 10, 15 * 60_000) || !allow(`recover-email:${hash}`, 3, 15 * 60_000)) {
      return errorJson(res, 429, "rate_limited", "Too many recovery requests. Try again in 15 minutes.", { "retry-after": "900" });
    }
    const t = now();
    const customer = db.prepare("SELECT * FROM guest_customers WHERE email_hash = ?").get(hash) as CustomerRow | undefined;
    const hasPurchases = !!customer && !!db.prepare(`SELECT 1 FROM orders WHERE guest_customer_id = ? AND status IN (${PAID.map(() => "?").join(",")}) LIMIT 1`).get(customer.id, ...PAID);
    const realCode = String(randomInt(0, 1e8)).padStart(8, "0");
    const link = randomToken(32);
    const id = `rch_${randomToken(16)}`;
    // A challenge is created for every address, so the answer never reveals whether an address has purchases.
    db.prepare("INSERT INTO recovery_challenges (id, email_hash, guest_customer_id, code_hash, link_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      id, hash, hasPurchases ? customer!.id : null, sha256Hex(`${id}:${realCode}`), sha256Hex(link), t, t + RECOVERY_CHALLENGE_MS,
    );
    if (hasPurchases) {
      mailer.send(email, "recovery-code", [
        "Your HCG Store purchase recovery code:", "", `    ${realCode}`, "",
        `Or open: ${cfg.publicOrigin}/purchases/recover?challenge=${id}&token=${link}`, "",
        "It expires in 15 minutes and works once. If you did not ask for it, ignore this message.",
      ].join("\n"));
    }
    return json(res, 202, { challengeId: id, expiresAt: new Date(t + RECOVERY_CHALLENGE_MS).toISOString(), message: "If this address has purchases, a code is on its way." });
  }

  async function recoveryVerify(req: IncomingMessage, res: ServerResponse) {
    assertSameOrigin(req, cfg.publicOrigin);
    if (!ready) return errorJson(res, 403, "recovery_not_available", "Purchase recovery is not available yet.");
    const body = await readJson<{ challengeId?: unknown; code?: unknown; token?: unknown }>(req);
    const invalid = () => errorJson(res, 400, "invalid_or_expired", "The code is wrong or has expired. Ask for a new one.");
    if (typeof body.challengeId !== "string") return invalid();
    if (!allow(`verify-ip:${clientIp(req)}`, 30, 15 * 60_000)) return errorJson(res, 429, "rate_limited", "Too many attempts. Try again in 15 minutes.", { "retry-after": "900" });
    const t = now();
    const result = transaction(db, () => {
      const c = db.prepare("SELECT * FROM recovery_challenges WHERE id = ?").get(body.challengeId as string) as
        | { id: string; guest_customer_id: string | null; code_hash: string; link_hash: string; expires_at: number; attempts: number; used_at: number | null }
        | undefined;
      if (!c || c.used_at !== null || c.expires_at <= t || c.attempts >= RECOVERY_MAX_ATTEMPTS) return null;
      db.prepare("UPDATE recovery_challenges SET attempts = attempts + 1 WHERE id = ?").run(c.id);
      const ok =
        (typeof body.code === "string" && /^\d{8}$/.test(body.code) && sha256Hex(`${c.id}:${body.code}`) === c.code_hash) ||
        (typeof body.token === "string" && body.token.length === 43 && sha256Hex(body.token) === c.link_hash);
      if (!ok || !c.guest_customer_id) return null;
      db.prepare("UPDATE recovery_challenges SET used_at = ? WHERE id = ?").run(t, c.id);
      const token = randomToken(32);
      db.prepare("INSERT INTO purchase_sessions (id_hash, kind, guest_customer_id, created_at, expires_at) VALUES (?, 'recovery', ?, ?, ?)").run(sha256Hex(token), c.guest_customer_id, t, t + RECOVERY_SESSION_MS);
      return token;
    });
    if (!result) return invalid();
    return json(res, 200, { verified: true, expiresAt: new Date(t + RECOVERY_SESSION_MS).toISOString() }, { "set-cookie": cookie(recoveryCookie, result, RECOVERY_SESSION_MS) });
  }

  function recoveryPurchases(req: IncomingMessage, res: ServerResponse) {
    expireStale();
    const r = purchaseSessionOf(req, "recovery");
    if (!r) return errorJson(res, 401, "recovery_required", "Verify your email address first.");
    const rows = db.prepare(`SELECT * FROM orders WHERE guest_customer_id = ? AND status IN (${PAID.map(() => "?").join(",")}) ORDER BY created_at DESC`).all(r.customerId, ...PAID) as unknown as OrderRow[];
    const c = getCustomer(r.customerId)!;
    return json(res, 200, {
      purchases: rows.map((o) => {
        const product = findProduct(registry, o.product_id);
        return { orderId: o.id, reference: o.reference, status: o.status, productName: product?.name ?? o.product_id, editionName: (product && findEdition(product, o.edition_id)?.name) ?? null, createdAt: new Date(o.created_at).toISOString() };
      }),
      claimed: !!c.claimed_sub,
    });
  }

  function recoveryEnd(req: IncomingMessage, res: ServerResponse) {
    assertSameOrigin(req, cfg.publicOrigin);
    const r = purchaseSessionOf(req, "recovery");
    if (r) db.prepare("DELETE FROM purchase_sessions WHERE id_hash = ?").run(r.hash);
    return json(res, 200, { ended: true }, { "set-cookie": cookie(recoveryCookie, "", 0) });
  }

  // ------------------------------------------------------------ claiming into HCG Connect

  async function claimStatus(req: IncomingMessage, res: ServerResponse) {
    const r = purchaseSessionOf(req, "recovery");
    if (!r) return errorJson(res, 401, "recovery_required", "Verify your email address first.");
    const c = getCustomer(r.customerId)!;
    const fresh = await deps.freshSession(req);
    return json(res, 200, {
      available: claimsAvailable,
      signedIn: !!fresh.session, claimed: !!c.claimed_sub, claimedByYou: !!fresh.session && c.claimed_sub === fresh.session.sub,
      consentVersion: CLAIM_CONSENT_VERSION,
    });
  }

  async function claim(req: IncomingMessage, res: ServerResponse) {
    assertSameOrigin(req, cfg.publicOrigin);
    if (!claimsAvailable) return errorJson(res, 403, "claim_not_available", "Adding purchases to an HCG account is not available yet.");
    const body = await readJson<{ consent?: unknown; consentVersion?: unknown }>(req);
    if (body.consent !== true || body.consentVersion !== CLAIM_CONSENT_VERSION) return errorJson(res, 400, "consent_required", "Confirm that you want to add these purchases to your HCG account.");
    // Proof of email ownership (a recovery verified in this browser within 30 minutes) AND a current HCG Connect session.
    const r = purchaseSessionOf(req, "recovery");
    if (!r) return errorJson(res, 401, "recovery_required", "Verify your email address first.");
    const fresh = await deps.freshSession(req);
    if (fresh.unavailable) return errorJson(res, 503, "hcg_unavailable", "HCG Connect could not be reached. Nothing was changed.");
    if (!fresh.session) return errorJson(res, 401, "sign_in_required", "Sign in with HCG Connect to add your purchases to your account.");
    const sub = fresh.session.sub;
    const t = now();
    const outcome = transaction(db, () => {
      const c = getCustomer(r.customerId)!;
      if (c.claimed_sub === sub) return { status: "already_claimed_by_you" as const, orders: [] as string[] };
      if (c.claimed_sub) return { status: "claimed_by_another_account" as const, orders: [] };
      const done = db.prepare("UPDATE guest_customers SET claimed_sub = ?, claimed_at = ? WHERE id = ? AND claimed_sub IS NULL").run(sub, t, c.id);
      if (done.changes !== 1) return { status: "claimed_by_another_account" as const, orders: [] };
      const orders = db.prepare("SELECT * FROM orders WHERE guest_customer_id = ?").all(c.id) as unknown as OrderRow[];
      db.prepare("INSERT INTO guest_claims (id, guest_customer_id, sub, orders, consent_text_version, at) VALUES (?, ?, ?, ?, ?, ?)").run(`clm_${randomToken(12)}`, c.id, sub, JSON.stringify(orders.map((o) => o.id)), CLAIM_CONSENT_VERSION, t);
      for (const o of orders) if (o.status === "fulfilled" && entitlementOf(o.id)?.status === "active") grantCentral(o, sub);
      // The references the customer is told were added: paid purchases they still own (St-8: not refunded ones, and
      // not ones reversed by a lost dispute). Pre-orders not yet released are included: they are granted at release.
      const kept = orders.filter((o) => PAID.includes(o.status) && o.status !== "refunded" && !(o.status === "disputed" && o.dispute_status === "lost"));
      return { status: "claimed" as const, orders: kept.map((o) => o.reference) };
    });
    if (outcome.status === "claimed_by_another_account") return errorJson(res, 409, "already_claimed", "These purchases are already in another HCG account. Contact HCG support if this is wrong.");
    return json(res, 200, { status: outcome.status, references: outcome.orders });
  }

  // ------------------------------------------------------------ simulated checkout page (TEST MODE ONLY)

  async function testPaymentPage(req: IncomingMessage, res: ServerResponse, id: string) {
    if (cfg.mode !== "test" || !simulated) return errorJson(res, 404, "not_found", "Not found.");
    let view: PaymentRequestView;
    try {
      view = await simulated.get(id);
    } catch {
      return errorJson(res, 404, "not_found", "Not found.");
    }
    if (req.method === "POST") {
      assertSameOrigin(req, cfg.publicOrigin);
      const outcome = new URLSearchParams(await readBody(req)).get("outcome");
      if (view.status !== "requires_payment") return redirect(res, `/purchase/complete?order=${encodeURIComponent(view.store_order_id)}`);
      if (outcome === "pay" || outcome === "fail" || outcome === "cancel") await simulated.act(id, outcome).catch(() => undefined);
      // The approved destination store.purchase-complete; the page then asks the server what really happened.
      return redirect(res, outcome === "cancel" ? `/purchase/complete?order=${encodeURIComponent(view.store_order_id)}&cancelled=1` : `/purchase/complete?order=${encodeURIComponent(view.store_order_id)}`);
    }
    const amount = `${(view.amount / 100).toFixed(2)} ${escapeHtml(view.currency)}`;
    return html(res, 200, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Simulated HCG Payments (TEST)</title>
<style>body{font:16px system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem}.b{border:2px dashed #b45309;padding:1rem;border-radius:.5rem}button{font:inherit;padding:.6rem 1rem;margin:.25rem .5rem .25rem 0}</style></head>
<body><div class="b"><p><strong>TEST MODE — simulated HCG Payments.</strong> No card is asked for and no money moves.</p>
<p>Amount: <strong>${amount}</strong> (tax included: ${(view.tax_amount / 100).toFixed(2)})</p>
<form method="post"><button name="outcome" value="pay">Simulate successful payment</button><button name="outcome" value="fail">Simulate declined payment</button><button name="outcome" value="cancel">Cancel</button></form></div></body></html>`,
      // Browsers send "Origin: null" for form posts from a no-referrer page; this page must prove it is same-origin.
      { "referrer-policy": "same-origin" });
  }

  // ------------------------------------------------------------ St-4: the never-paid verification offer

  /** The flag is on, guest commerce is ready, and this authorization's single verification is not spent. */
  const verificationOn = () => ready && !!g.verificationOffer && !!gateway;

  function verificationHtml(res: ServerResponse, status: number, title: string, bodyHtml: string) {
    return html(res, status, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
<style>body{font:16px system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem}.b{border:2px solid #b91c1c;padding:1rem;border-radius:.5rem}button,a.btn{font:inherit;padding:.6rem 1rem;display:inline-block;margin-top:.5rem}</style></head>
<body><div class="b"><p><strong>HCG Payments verification — not for sale.</strong> This page is for HCG's own production check. Do not enter any payment details.</p>${bodyHtml}</div></body></html>`,
      { "referrer-policy": "same-origin", "x-robots-tag": "noindex, nofollow" });
  }

  /**
   * GET shows what the link does; POST (same origin) uses the link once: creates the verification store order and asks
   * HCG Payments for its one payment request (the existing POST /v1/store-orders/payment-requests), which HCG Payments
   * answers already expired, with no checkout URL.
   */
  async function verificationPage(req: IncomingMessage, res: ServerResponse, token: string) {
    // Off (flag, guest commerce or gateway): indistinguishable from any unknown path.
    if (!verificationOn()) return errorJson(res, 404, "not_found", "Not found.");
    const vo = g.verificationOffer!;
    const link = linkOf(db, token);
    if (!link || link.authorization_ref !== vo.authorizationRef) return errorJson(res, 404, "not_found", "Not found.");
    const t = now();
    if (link.used_at !== null || link.expires_at <= t) return verificationHtml(res, 410, "Verification link used", "<p>This one-time link has been used or has expired. Ask the operator for a new one if the verification has not run yet.</p>");
    if (req.method !== "POST") {
      const amount = `${(VERIFICATION_OFFER.amount / 100).toFixed(2)} ${VERIFICATION_OFFER.currency}`;
      return verificationHtml(res, 200, "HCG Payments verification", `<p>Continuing creates one verification order (${escapeHtml(amount)}). HCG Payments creates its one Checkout Session and expires it before answering, so it can never be paid. Nothing is delivered and no licence is issued.</p>
<form method="post"><label><input type="checkbox" name="never_pay" value="yes" required> I understand this order can never be paid or delivered.</label><br><button>Create the verification order</button></form>`);
    }
    assertSameOrigin(req, cfg.publicOrigin);
    if (new URLSearchParams(await readBody(req)).get("never_pay") !== "yes") return verificationHtml(res, 400, "Confirmation needed", "<p>Confirm that this order can never be paid or delivered.</p>");
    const ref = vo.authorizationRef;
    const email = vo.email;
    const hash = emailHash(email);
    const created = transaction(db, () => {
      // One use of the link, and one verification per authorization (checked and recorded in one transaction).
      if (db.prepare("UPDATE verification_links SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?").run(t, link.token_hash, t).changes !== 1) return { error: "link_used" as const };
      const state = verificationState(db, ref);
      if (state !== "open") {
        verificationAudit(db, t, ref, "order_refused", null, { reason: state });
        return { error: state };
      }
      let customer = db.prepare("SELECT * FROM guest_customers WHERE email_hash = ?").get(hash) as CustomerRow | undefined;
      if (!customer) {
        const cid = `gst_${randomToken(12)}`;
        db.prepare("INSERT INTO guest_customers (id, email_hash, email_sealed, created_at) VALUES (?, ?, ?, ?)").run(cid, hash, seal(cfg.secretKey, email, `guest-email:${cid}`), t);
        customer = getCustomer(cid)!;
      }
      const sessionToken = randomToken(32);
      const sessionHash = sha256Hex(sessionToken);
      db.prepare("INSERT INTO purchase_sessions (id_hash, kind, guest_customer_id, created_at, expires_at) VALUES (?, 'purchase', ?, ?, ?)").run(sessionHash, customer.id, t, t + PURCHASE_SESSION_MS);
      const id = `ord_${randomToken(16)}`;
      const reference = `HCG-V${randomToken(6).toUpperCase().replace(/[^A-Z0-9]/g, "X").slice(0, 3)}-${randomToken(6).toUpperCase().replace(/[^A-Z0-9]/g, "Y").slice(0, 4)}`;
      const tax = includedTax(VERIFICATION_OFFER.amount, VERIFICATION_OFFER.tax.rateBasisPoints);
      db.prepare(
        `INSERT INTO orders (id, reference, customer_type, guest_customer_id, offer_id, product_id, edition_id, currency, amount, tax_amount, tax_rate_bp, tax_jurisdiction,
           terms_version, delivery_consent_at, status, correlation_id, purchase_session_hash, created_at, expires_at, updated_at, delivery_mode, language, legal_set,
           preorder_expected_delivery, preorder_long_stop, verification_ref)
         VALUES (?, ?, 'guest', ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 0, 'created', ?, ?, ?, ?, ?, 'at-release', NULL, NULL, NULL, ?, ?)`,
      ).run(id, reference, customer.id, VERIFICATION_OFFER.offerId, VERIFICATION_OFFER.productId, VERIFICATION_OFFER.currency, VERIFICATION_OFFER.amount, tax, VERIFICATION_OFFER.tax.rateBasisPoints, VERIFICATION_OFFER.tax.jurisdiction,
        g.termsVersion, `cor_${randomToken(12)}`, sessionHash, t, t + VERIFICATION_ORDER_WINDOW_MS, t, t + VERIFICATION_LONG_STOP_MS, ref);
      db.prepare("INSERT INTO order_events (order_id, at, from_status, to_status, cause) VALUES (?, ?, NULL, 'created', 'verification_offer')").run(id, t);
      db.prepare("UPDATE verification_links SET order_id = ? WHERE token_hash = ?").run(id, link.token_hash);
      verificationAudit(db, t, ref, "order_created", id, { reference, amount: VERIFICATION_OFFER.amount, currency: VERIFICATION_OFFER.currency, mode: cfg.mode });
      return { order: getOrder(id)!, customer, sessionToken };
    });
    if ("error" in created) return verificationHtml(res, 409, "Verification not available", "<p>This verification has already been started or completed. Nothing was created.</p>");
    const o = created.order;
    const setCookie = { "set-cookie": cookie(purchaseCookie, created.sessionToken, PURCHASE_SESSION_MS) };
    // Built only from the stored order, so `verification.mjs resolve` can replay it byte for byte.
    const input: PaymentRequestInput = verificationInput(o, email);
    let view: PaymentRequestView;
    let failure: unknown = null;
    try {
      view = await gateway!.create(input, verificationIdempotencyKey(o.id));
    } catch (e) {
      failure = e;
      view = undefined as never;
    }
    // An answer that arrives after the Store's own window already expired the order (and marked it unresolved) changes
    // nothing here: `resolve` replays the request and settles it.
    if (getOrder(o.id)!.status !== "created") {
      verificationAudit(db, now(), ref, "payment_request_late_answer", o.id, { code: failure instanceof GatewayError ? failure.code : failure ? "error" : null });
      return verificationHtml(res, 503, "Verification outcome held", "<p>HCG Payments answered after the order's window had closed. The verification is held: the operator runs <code>verification.mjs resolve</code> before anything else.</p>");
    }
    if (failure !== null) {
      const e = failure;
      const code = e instanceof GatewayError ? e.code : "error";
      if (!definiteRefusal(e)) {
        // No answer, a timeout, a 5xx or an unreadable answer: HCG Payments may have created the session. The order can
        // never be paid through the Store (no checkout URL was received), but the authorization is held, and the
        // reconciliation is never "ok", until `resolve` learns HCG Payments' answer.
        transaction(db, () => {
          transition(o, "cancelled", "payment_request_unresolved", { code });
          verificationAudit(db, now(), ref, "payment_request_unresolved", o.id, { code });
        });
        return verificationHtml(res, 503, "Verification outcome unknown", `<p>HCG Payments' answer was not received (${escapeHtml(code)}). It may have created the session. No checkout page was given, so nothing can be paid through the Store. The verification is held: the operator runs <code>verification.mjs resolve</code> before anything else.</p>`);
      }
      transaction(db, () => transition(o, "cancelled", "payment_request_failed", { code }));
      verificationAudit(db, now(), ref, "payment_request_refused", o.id, { code });
      return verificationHtml(res, 409, "Verification not started", `<p>HCG Payments did not start the verification (${escapeHtml(code)}). Nothing was created there and nothing was charged.</p>`);
    }
    // VO-1: HCG Payments expires the session before answering and never returns its URL. "requires_payment" with no URL
    // means the expiry is still being retried there (the provider was unreachable); it is expired by the next event.
    if (!verificationViewOk(view, o, cfg.mode)) {
      // The session exists (HCG Payments answered with one): keep its id, so the authorization is spent and the
      // reconciliation reads it back and reports the mismatch. Nothing from the answer (a URL) is ever shown.
      const known = view.store_order_id === o.id ? { payment_request_id: view.id, payment_mode: view.mode } : {};
      transaction(db, () => {
        transition(o, "cancelled", "payment_request_mismatch", null, known);
        verificationAudit(db, now(), ref, "payment_request_mismatch", o.id, { paymentRequest: view.id });
      });
      return verificationHtml(res, 502, "Verification not started", "<p>HCG Payments' answer did not match the verification contract. The order was cancelled; nothing can be paid through the Store. Run the reconciliation.</p>");
    }
    transaction(db, () => {
      const waiting = transition(o, "awaiting_payment", "payment_request_created", null, { payment_request_id: view.id, payment_mode: view.mode });
      verificationAudit(db, now(), ref, "payment_request_created", o.id, { paymentRequest: view.id, mode: view.mode, status: view.status });
      if (view.status === "expired") transition(waiting, "expired", "payment_request_expired_at_creation");
    });
    return html(res, 200, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow"><meta name="viewport" content="width=device-width,initial-scale=1"><title>HCG Payments verification</title>
<style>body{font:16px system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem}.b{border:2px solid #b91c1c;padding:1rem;border-radius:.5rem}</style></head>
<body><div class="b"><p><strong>Verification order ${escapeHtml(o.reference)} created.</strong> HCG Payments created its one Checkout Session and ${view.status === "expired" ? "expired it" : "is expiring it"} before answering, so nothing can be paid and there is no checkout page to open. The session's settings are checked from HCG Payments' read-back.</p>
<p>Next: run the reconciliation (<code>verification.mjs reconcile</code>), then turn the flag off.</p></div></body></html>`, { ...setCookie, "referrer-policy": "no-referrer", "x-robots-tag": "noindex, nofollow" });
  }

  /** Operator: a one-time link for the founder (printed once by the verification CLI). */
  function verificationLink(): { url: string; expiresAt: string } | { error: string } {
    if (!verificationOn()) return { error: "verification_offer_off" };
    const r = issueVerificationLink(db, g.verificationOffer!.authorizationRef, now());
    if ("error" in r) return r;
    return { url: `${cfg.publicOrigin}/api/v1/verification/${r.token}`, expiresAt: new Date(r.expiresAt).toISOString() };
  }

  /** Replays unresolved verification payment requests (same request, same idempotency key) to learn the outcome. */
  async function verificationResolve(ref = g.verificationOffer?.authorizationRef) {
    if (!ref || !gateway || !g.verificationOffer) return null;
    expireStale();
    return resolveVerification(db, gateway, ref, g.verificationOffer.email, cfg.mode, now);
  }

  /** V8: reconciliation with HCG Payments' read-back of each payment request. */
  async function verificationReconcile(ref = g.verificationOffer?.authorizationRef) {
    if (!ref) return null;
    expireStale();
    const prs = db.prepare("SELECT payment_request_id FROM orders WHERE verification_ref = ? AND payment_request_id IS NOT NULL").all(ref) as { payment_request_id: string }[];
    const remote: Record<string, string | null> = {};
    for (const { payment_request_id: id } of prs) remote[id] = gateway ? await gateway.get(id).then((v) => v.status, () => null) : null;
    return reconcileVerification(db, ref, now(), remote);
  }

  // ------------------------------------------------------------ routes

  async function route(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    const p = url.pathname;
    const m = req.method ?? "GET";
    let match: RegExpExecArray | null;
    if (p === "/api/v1/guest-checkout/offers" && m === "GET") {
      await freshWindows(60_000);
      const product = url.searchParams.get("product");
      const offers = registry.offers.filter((o) => (!product || o.productId === product) && o.customerTypes.includes("guest") && (o.status === "approved-for-sale" || o.status === "announced") && offerWindow(o, now(), registry.windows) !== "ended");
      const lang: LegalLanguage = url.searchParams.get("lang") === "nb" ? "nb" : "en";
      const first = offers[0];
      const set = legal && first ? legalSetFor(first, lang) : null;
      json(res, 200, {
        available: ready, termsVersion: set?.ok ? set.setId : g.termsVersion, recoveryAvailable: ready && mailer.transport !== "none", offers: offers.map(guestOffer),
        testCheckoutOrigins: cfg.mode === "test" ? g.testCheckoutOrigins : [],
        legal: legal ? {
          language: lang, mode: legalMode, setId: set?.ok ? set.setId : null, documents: set?.ok ? set.documents : [], missing: set && !set.ok ? set.missing : [],
          consents: consentTexts(lang), deferredDeliveryAvailable: deferredAvailable, preordersAvailable, withdrawalPeriodDays: WITHDRAWAL_PERIOD_DAYS,
          seller: seller ? { lines: sellerLines(seller, lang), vat: vatLine(seller, 0, () => "", lang), vatRegistered: seller.vatRegistered } : null,
        } : null,
      });
      return true;
    }
    if (p === "/api/public/v1/legal/documents" && m === "GET") {
      if (!legal) return errorJson(res, 404, "not_found", "Not found."), true;
      json(res, 200, { mode: legalMode, documents: legal.index(legalMode) });
      return true;
    }
    if ((match = /^\/api\/public\/v1\/legal\/documents\/([a-z0-9-]{2,80})\/(en|nb)(?:\/(\d+\.\d+\.\d+))?$/.exec(p)) && m === "GET") {
      const doc = legal?.text(match[1]!, match[2] as LegalLanguage, match[3] ?? null, legalMode);
      if (!doc) return errorJson(res, 404, "not_found", "This document version is not available."), true;
      json(res, 200, { id: match[1], language: match[2], ...doc });
      return true;
    }
    if (p === "/api/v1/orders" && m === "POST") return void (await createOrder(req, res)), true;
    if ((match = /^\/api\/v1\/orders\/(ord_[A-Za-z0-9_-]{16,40})$/.exec(p)) && m === "GET") return void (await viewOrder(req, res, match[1]!)), true;
    if ((match = /^\/api\/v1\/orders\/(ord_[A-Za-z0-9_-]{16,40})\/downloads$/.exec(p)) && m === "POST") return void (await createDownloadGrant(req, res, match[1]!)), true;
    if ((match = /^\/api\/v1\/orders\/(ord_[A-Za-z0-9_-]{16,40})\/confirmation$/.exec(p)) && m === "GET") return void (await viewConfirmation(req, res, match[1]!)), true;
    if ((match = /^\/api\/v1\/orders\/(ord_[A-Za-z0-9_-]{16,40})\/withdrawal$/.exec(p)) && m === "POST") return void (await requestWithdrawal(req, res, match[1]!)), true;
    if ((match = /^\/api\/v1\/orders\/(ord_[A-Za-z0-9_-]{16,40})\/cancel-preorder$/.exec(p)) && m === "POST") return void (await cancelPreorder(req, res, match[1]!)), true;
    if (p.startsWith("/api/v1/orders/")) return errorJson(res, 404, "order_not_found", "Not found."), true;
    if ((match = /^\/api\/v1\/guest-downloads\/([^/]+)$/.exec(p)) && (m === "GET" || m === "HEAD")) return void (await redeemDownload(req, res, match[1]!)), true;
    if (p === "/api/s2s/v1/payments/events" && m === "POST") {
      const raw = await readBody(req, 64 * 1024);
      const r = await receiveEvent(req.headers, m, raw);
      json(res, r.status, r.body);
      return true;
    }
    if (p === "/api/v1/interest" && m === "POST") return void (await registerInterest(req, res)), true;
    if (p === "/api/v1/interest/confirm" && m === "POST") return void (await interestToken(req, res, "confirm")), true;
    if (p === "/api/v1/interest/remove" && m === "POST") return void (await interestToken(req, res, "remove")), true;
    if (p === "/api/v1/recovery/start" && m === "POST") return void (await recoveryStart(req, res)), true;
    if (p === "/api/v1/recovery/verify" && m === "POST") return void (await recoveryVerify(req, res)), true;
    if (p === "/api/v1/recovery/purchases" && m === "GET") return recoveryPurchases(req, res), true;
    if (p === "/api/v1/recovery/end" && m === "POST") return recoveryEnd(req, res), true;
    if (p === "/api/v1/claims/status" && m === "GET") return void (await claimStatus(req, res)), true;
    if (p === "/api/v1/claims" && m === "POST") return void (await claim(req, res)), true;
    if (p === "/api/public/v1/licences/keys" && m === "GET") {
      if (!publicSigner) return errorJson(res, 404, "not_found", "Not found."), true;
      send(res, 200, JSON.stringify(keyDocument(publicSigner, g.verificationKeys)), { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*", "cache-control": "public, max-age=300" });
      return true;
    }
    if (p === "/api/public/v1/licences/revocations" && m === "GET") {
      if (!publicSigner) return errorJson(res, 404, "not_found", "Not found."), true;
      // Revoked licences, revoked ceremony canaries and revoked LC-F27 verification licences (licence-ceremony.ts).
      const ids = [...(db.prepare("SELECT id FROM licences WHERE revoked_at IS NOT NULL").all() as { id: string }[]).map((r) => r.id), ...revokedCanaryIds(db), ...revokedVerificationLicenceIds(db)];
      send(res, 200, JSON.stringify(signRevocations(publicSigner, revocationIssuedAt(), ids)), { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*", "cache-control": "public, max-age=300" });
      return true;
    }
    if ((match = /^\/api\/v1\/verification\/([A-Za-z0-9_-]{20,64})$/.exec(p)) && (m === "GET" || m === "POST")) return void (await verificationPage(req, res, match[1]!)), true;
    if ((match = /^\/api\/v1\/test-payments\/(spr_[A-Za-z0-9_-]{16})$/.exec(p)) && (m === "GET" || m === "POST")) return void (await testPaymentPage(req, res, match[1]!)), true;
    return false;
  }

  return {
    route, ready, simulated, verificationLink, verificationResolve, verificationReconcile, offerWindows, freshWindows, signer, mailer, fulfil, retryFulfilment, reissue, reconcileTiming, receiveEvent, expireStale, releaseDue, preorderLongStop, preorderRelease, preorderNoticeRelay, commerceState,
    interestConsent: INTEREST_CONSENT, interestAvailable, confirmationText: (id: string) => { const o = getOrder(id); return o ? confirmationText(o) : null; },
    health: () => ({ guestCommerce: ready ? (g.live ? "live" : `${cfg.mode}-mode`) : "disabled", accountLinking: claimsAvailable ? "enabled" : "disabled", gateway: ready ? gateway!.kind : null, mail: mailer.transport, licenceKeyId: signer?.kid ?? null, legal: legal ? (legal.problems.length ? "problems" : legalMode) : "not-configured" }),
    /** Operator view of an order's email (sealed at rest). */
    emailOf: (customerId: string) => {
      const c = getCustomer(customerId);
      return c ? unseal(cfg.secretKey, c.email_sealed, `guest-email:${c.id}`) : null;
    },
  };
}

export type GuestCommerce = ReturnType<typeof createGuestCommerce>;

/** Option A: a release-verification window was opened while an order was being written (release-authority.ts). */
class PausedError extends Error {}
