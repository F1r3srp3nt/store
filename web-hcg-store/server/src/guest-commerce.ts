/**
 * Guest commerce (TEST MODE ONLY until the launch conditions in docs/GUEST-COMMERCE.md are met and the founder approves).
 *
 * A guest buys an eligible standalone product with an email address only. HCG Connect stays optional: a guest is never
 * given an account, and a purchase is never attached to an account because an email address matches. Ownership is held
 * by the Store (orders, store_entitlements, signed offline licences). A guest who later proves they own the email address
 * AND is signed in with HCG Connect may explicitly claim their purchases into their HCG Library.
 *
 *   GET  /api/v1/guest-checkout/offers?product=   guest-purchasable offers with the server's price and tax
 *   POST /api/v1/orders                            { offerId, email, quote, terms, deliveryConsent } → order + checkout
 *   GET  /api/v1/orders/:id                        status for the completion page (owner only; never grants by itself)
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
import { randomToken, seal, sha256Hex, unseal } from "./crypto";
import { transaction, type Db } from "./db";
import type { EntitlementAuthority } from "./entitlements";
import type { CentralGrantOutbox } from "./grants";
import { assertSameOrigin, errorJson, escapeHtml, html, json, parseCookies, readBody, readJson, redirect, send } from "./http";
import { licenseSigner, publicJwk, signLicense, signRevocations, LICENSE_FORMAT, type LicenseSigner } from "./licensing";
import { createMailer, type Mailer } from "./mailer";
import {
  GatewayError, HcgPaymentsStoreOrders, PaymentEventSchema, RETURN_DESTINATIONS, SimulatedPayments, STORE_PAYMENTS_CONTRACT, verifyServiceRequest,
  type PaymentEvent, type PaymentGateway, type PaymentRequestInput, type PaymentRequestView,
} from "./payments-contract";
import { findArtifact, findEdition, findProduct, includedTax, offerOnSale, offerWindow, type Offer, type Registry } from "./registry";
import type { Session } from "./sessions";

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

/** 35 minutes: Stripe Checkout sessions must stay open at least 30 minutes after HCG Payments creates them. */
const ORDER_PAYMENT_WINDOW_MS = 35 * 60 * 1000;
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
  /** TEST ONLY: called inside fulfilment, so tests can make it fail. */
  hooks?: { beforeFulfil?: (orderId: string) => void };
}

const EmailSchema = z.string().trim().toLowerCase().max(254).regex(/^[^\s@<>()",;:]{1,64}@[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)+$/);

const OrderRequestSchema = z.strictObject({
  offerId: z.string().min(1).max(100),
  email: EmailSchema,
  /** The price the customer saw and confirmed. Never used as the price: a mismatch is refused. */
  quote: z.strictObject({ amount: z.number().int(), currency: z.string() }),
  terms: z.strictObject({ version: z.string().min(1).max(60), accepted: z.literal(true) }),
  /** Consent to immediate delivery of digital content (and the acknowledgement that the withdrawal right then ends). */
  deliveryConsent: z.literal(true),
});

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

export function createGuestCommerce(deps: GuestCommerceDeps) {
  const { cfg, db, registry, now } = deps;
  const g = cfg.guestCommerce;
  const secure = cfg.publicOrigin.startsWith("https://");
  const purchaseCookie = secure ? "__Host-hcg_purchase" : "hcg_purchase";
  const recoveryCookie = secure ? "__Host-hcg_recovery" : "hcg_recovery";
  const cookie = (name: string, value: string, maxAgeMs: number) => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(maxAgeMs / 1000)}${secure ? "; Secure" : ""}`;
  const signer: LicenseSigner | null = g.enabled && g.licenseKey ? licenseSigner(g.licenseKey.kid, g.licenseKey.privateKeyPem) : null;
  const mailer: Mailer = createMailer(cfg, db, now);
  const emailHash = (email: string) => sha256Hex(`guest-email\n${cfg.secretKey.toString("base64")}\n${email}`);
  const priceOf = (offerId: string) => {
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
  const ready = !!(g.enabled && gateway && signer && g.eventsSecret);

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
    return getOrder(o.id)!;
  }

  /** Orders still waiting for a payment that never came are expired (a late verified payment is still honoured). */
  function expireStale() {
    const stale = db.prepare("SELECT * FROM orders WHERE status IN ('created', 'awaiting_payment', 'payment_failed') AND expires_at <= ?").all(now()) as unknown as OrderRow[];
    for (const o of stale) transaction(db, () => transition(o, "expired", "payment_window_elapsed"));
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
    for (const gr of grantsOf(offer)) {
      if (deps.authority.canGrant) deps.authority.grant(sub, offer.centralProductId, gr.edition, `guest:${o.id}`, null);
      if (deps.outbox?.enabled) deps.outbox.setActive(deps.outbox.key("store-guest", o.id, gr.centralEdition), sub, offer.centralProductId, gr.centralEdition, o.created_at, null, gr.features);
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
  function fulfil(orderId: string): OrderRow {
    let o = getOrder(orderId)!;
    if (o.status === "payment_confirmed") o = transaction(db, () => transition(o, "fulfillment_pending", "payment_confirmed"));
    if (o.status !== "fulfillment_pending") return o;
    db.prepare("UPDATE orders SET fulfilment_attempts = fulfilment_attempts + 1, updated_at = ? WHERE id = ?").run(now(), o.id);
    try {
      return transaction(db, () => {
        const cur = getOrder(orderId)!;
        if (cur.status !== "fulfillment_pending") return cur;
        deps.hooks?.beforeFulfil?.(cur.id);
        const offer = offerOf(cur);
        if (!offer || !offer.licence) throw new Error("offer_unavailable_for_fulfilment");
        if (!signer) throw new Error("licence_signing_not_configured");
        const t = now();
        db.prepare("INSERT OR IGNORE INTO store_entitlements (id, order_id, product_id, edition_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'active', ?, ?)").run(`ent_${randomToken(12)}`, cur.id, cur.product_id, cur.edition_id, t, t);
        const lic = `lic_${randomToken(16)}`;
        const token = signLicense(signer, {
          lic, prod: cur.product_id, ed: cur.edition_id, typ: offer.licence.type, pref: cur.reference, iat: Math.floor(t / 1000), nbf: Math.floor(cur.created_at / 1000), exp: null,
          upd: { policy: offer.licence.updates, major: offer.licence.major }, mode: cfg.mode === "test" ? "test" : "live",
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
      return getOrder(orderId)!;
    }
  }

  /** Retries fulfilment of a paid, unfulfilled order (operator, completion page, or event redelivery). Never charges. */
  function retryFulfilment(orderId: string): OrderRow | null {
    const o = getOrder(orderId);
    if (!o) return null;
    if (o.status !== "fulfillment_pending" && o.status !== "payment_confirmed") return o;
    if (o.fulfilment_attempts >= MAX_FULFILMENT_ATTEMPTS) return o;
    return fulfil(orderId);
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
      taxLabel: o.tax?.label ?? null, taxJurisdiction: o.tax?.jurisdiction ?? null, licence: o.licence, availableUntil: o.availableUntil, window: offerWindow(o, now()),
      purchasable: ready && guestEligible(o) && offerOnSale(o, now()),
    };
  }
  const guestEligible = (o: Offer) => o.customerTypes.includes("guest") && o.kind === "one-time" && !!o.tax && !!o.licence;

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
    // The server's clock decides the offer window, whatever the page shows.
    const w = offerWindow(offer, t);
    if (w === "ended") return errorJson(res, 410, "offer_ended", "This offer has ended. Nothing was charged.");
    if (w === "upcoming") return errorJson(res, 409, "offer_not_open", "This offer is not open yet. Nothing was charged.");
    if (body.quote.amount !== offer.unitAmount || body.quote.currency !== offer.currency) {
      return json(res, 409, { error: { code: "price_changed", message: "The price is not the one you confirmed. Check it and confirm again." }, offer: guestOffer(offer) });
    }
    if (body.terms.version !== g.termsVersion) return json(res, 409, { error: { code: "terms_changed", message: "The terms have changed. Read and accept the current terms." }, termsVersion: g.termsVersion });
    const tax = offer.tax!;
    const hash = emailHash(body.email);

    const existing = purchaseSessionOf(req, "purchase");
    const created = transaction(db, () => {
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
           terms_version, delivery_consent_at, status, correlation_id, purchase_session_hash, created_at, expires_at, updated_at)
         VALUES (?, ?, 'guest', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'created', ?, ?, ?, ?, ?)`,
      ).run(id, reference, customer.id, offer.id, offer.productId, offer.editionId, offer.currency, offer.unitAmount, includedTax(offer.unitAmount, tax.rateBasisPoints), tax.rateBasisPoints, tax.jurisdiction,
        g.termsVersion, t, `cor_${randomToken(12)}`, sessionHash, t, t + ORDER_PAYMENT_WINDOW_MS, t);
      db.prepare("INSERT INTO order_events (order_id, at, from_status, to_status, cause) VALUES (?, ?, NULL, 'created', 'guest_checkout')").run(id, t);
      return { order: getOrder(id)!, customer, token };
    });
    const o = created.order;
    const input: PaymentRequestInput = {
      contract: STORE_PAYMENTS_CONTRACT, store_order_id: o.id, order_reference: o.reference, correlation_id: o.correlation_id,
      product: { store_product_id: o.product_id, store_edition_id: o.edition_id, offer_id: o.offer_id, payments_product_id: offer.payments?.productId ?? null, payments_price_id: offer.payments?.priceId ?? null },
      customer: { type: "guest", ref: created.customer.id, email: body.email }, currency: o.currency, amount: o.amount,
      tax: { amount: o.tax_amount, rate_basis_points: o.tax_rate_bp, inclusive: true, jurisdiction: o.tax_jurisdiction },
      expires_at: new Date(o.expires_at).toISOString(), return_destinations: RETURN_DESTINATIONS, terms: { version: o.terms_version, delivery_consent: true },
    };
    const setCookie: Record<string, string> = created.token ? { "set-cookie": cookie(purchaseCookie, created.token, PURCHASE_SESSION_MS) } : {};
    let view: PaymentRequestView;
    try {
      view = await gateway.create(input, `store-order:${o.id}`);
    } catch (e) {
      transaction(db, () => transition(o, "cancelled", "payment_request_failed", { code: e instanceof GatewayError ? e.code : "error" }));
      const status = e instanceof GatewayError && e.status < 500 ? 409 : 503;
      return errorJson(res, status, e instanceof GatewayError ? e.code : "payments_error", "The payment could not be started. Nothing was charged.", setCookie);
    }
    const checkoutOk = view.checkout_url !== null && (gateway.kind === "simulated" ? view.checkout_url.startsWith("/api/v1/test-payments/") : safeCheckoutUrl(view.checkout_url));
    if (view.store_order_id !== o.id || view.amount !== o.amount || view.currency !== o.currency || view.status !== "requires_payment" || !checkoutOk || (cfg.mode === "test" && view.mode !== "test")) {
      transaction(db, () => transition(o, "cancelled", "payment_request_mismatch"));
      return errorJson(res, 502, "payments_contract_mismatch", "The payment could not be started safely. Nothing was charged.", setCookie);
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
      product: { id: o.product_id, name: product?.name ?? o.product_id }, edition: o.edition_id ? { id: o.edition_id, name: edition?.name ?? o.edition_id } : null,
      currency: o.currency, amount: o.amount, taxAmount: o.tax_amount, taxRateBasisPoints: o.tax_rate_bp, taxJurisdiction: o.tax_jurisdiction,
      createdAt: new Date(o.created_at).toISOString(), latePayment: !!o.late_payment,
      refund: { status: o.refund_status, amount: o.refunded_amount }, dispute: o.dispute_status,
      entitlement: ent ? ent.status : null,
      licence: licence && ent && ent.status !== "revoked" ? { id: licence.id, format: LICENSE_FORMAT, keyId: licence.kid, token: licence.token, issuedAt: new Date(licence.issued_at).toISOString() } : null,
      downloads: downloads.map((a) => ({ artifactId: a.id, fileName: a.fileName, sha256: a.sha256 })),
      downloadsAvailable: downloads.length > 0,
      access: owner.via, claimed: !!c?.claimed_sub, recoveryAvailable: mailer.transport !== "none",
    };
  }

  async function viewOrder(req: IncomingMessage, res: ServerResponse, id: string) {
    expireStale();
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
    db.prepare("INSERT INTO guest_download_grants (token_hash, order_id, artifact_id, bound_session_hash, created_at, expires_at, max_redemptions) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
      sha256Hex(token), o.id, artifact.id, owner.binding, t, t + DOWNLOAD_GRANT_MS, DOWNLOAD_GRANT_USES,
    );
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
          if (PAID.includes(o.status)) return outcome("already_confirmed");
          const late = o.status === "expired" || o.status === "cancelled" || now() > o.expires_at;
          transition(o, "payment_confirmed", e.type, { event: e.event_id, late }, { verified_payment_event_id: e.event_id, late_payment: late ? 1 : 0 });
          return outcome("confirmed");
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
            transition(o, "refunded", e.type, { event: e.event_id, refunded }, { refunded_amount: refunded, refund_status: "full" });
            revokeEntitlement(o, "refund");
          } else {
            // A partial refund is a price adjustment: the purchase and its licence stay (policy pending review).
            db.prepare("UPDATE orders SET refunded_amount = ?, refund_status = 'partial', updated_at = ? WHERE id = ?").run(refunded, now(), o.id);
            db.prepare("INSERT INTO order_events (order_id, at, from_status, to_status, cause, detail) VALUES (?, ?, ?, ?, ?, ?)").run(o.id, now(), o.status, o.status, "partial_refund", JSON.stringify({ refunded }));
          }
          return outcome("applied");
        }
        case "refund.failed":
          db.prepare("INSERT INTO order_events (order_id, at, from_status, to_status, cause) VALUES (?, ?, ?, ?, 'refund_failed')").run(o.id, now(), o.status, o.status);
          return outcome("recorded");
        case "dispute.opened":
          if (view.dispute_status !== "open" || !TRANSITIONS[o.status].includes("disputed")) return outcome("ignored");
          transition(o, "disputed", e.type, { event: e.event_id }, { dispute_status: "open" });
          db.prepare("UPDATE store_entitlements SET status = 'suspended', reason = 'dispute', updated_at = ? WHERE order_id = ? AND status = 'active'").run(now(), o.id);
          return outcome("applied");
        case "dispute.won": {
          if (view.dispute_status !== "won" || o.status !== "disputed") return outcome("ignored");
          const hasEnt = !!entitlementOf(o.id);
          transition(o, hasEnt ? "fulfilled" : "fulfillment_pending", e.type, { event: e.event_id }, { dispute_status: "won" });
          db.prepare("UPDATE store_entitlements SET status = 'active', reason = NULL, updated_at = ? WHERE order_id = ? AND status = 'suspended'").run(now(), o.id);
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
    // Fulfilment runs after the payment is recorded, in its own step: its failure never undoes the payment.
    if (confirmedNow === "confirmed") fulfil(o0.id);
    return confirmedNow;
  }

  function revokeEntitlement(o: OrderRow, reason: "refund" | "chargeback") {
    const t = now();
    db.prepare("UPDATE store_entitlements SET status = 'revoked', reason = ?, updated_at = ? WHERE order_id = ? AND status != 'revoked'").run(reason, t, o.id);
    // The licence goes on the signed revocation list. An offline perpetual licence cannot be recalled immediately.
    db.prepare("UPDATE licences SET revoked_at = ?, revoked_reason = ? WHERE order_id = ? AND revoked_at IS NULL").run(t, reason, o.id);
    db.prepare("DELETE FROM guest_download_grants WHERE order_id = ?").run(o.id);
    revokeCentral(o, reason);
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
      signedIn: !!fresh.session, claimed: !!c.claimed_sub, claimedByYou: !!fresh.session && c.claimed_sub === fresh.session.sub,
      consentVersion: CLAIM_CONSENT_VERSION,
    });
  }

  async function claim(req: IncomingMessage, res: ServerResponse) {
    assertSameOrigin(req, cfg.publicOrigin);
    if (!ready) return errorJson(res, 403, "claim_not_available", "Adding purchases to an HCG account is not available yet.");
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
      return { status: "claimed" as const, orders: orders.filter((o) => PAID.includes(o.status)).map((o) => o.reference) };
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

  // ------------------------------------------------------------ routes

  async function route(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    const p = url.pathname;
    const m = req.method ?? "GET";
    let match: RegExpExecArray | null;
    if (p === "/api/v1/guest-checkout/offers" && m === "GET") {
      const product = url.searchParams.get("product");
      const offers = registry.offers.filter((o) => (!product || o.productId === product) && o.customerTypes.includes("guest") && (o.status === "approved-for-sale" || o.status === "announced") && offerWindow(o, now()) !== "ended");
      json(res, 200, { available: ready, termsVersion: g.termsVersion, recoveryAvailable: ready && mailer.transport !== "none", offers: offers.map(guestOffer), testCheckoutOrigins: cfg.mode === "test" ? g.testCheckoutOrigins : [] });
      return true;
    }
    if (p === "/api/v1/orders" && m === "POST") return void (await createOrder(req, res)), true;
    if ((match = /^\/api\/v1\/orders\/(ord_[A-Za-z0-9_-]{16,40})$/.exec(p)) && m === "GET") return void (await viewOrder(req, res, match[1]!)), true;
    if ((match = /^\/api\/v1\/orders\/(ord_[A-Za-z0-9_-]{16,40})\/downloads$/.exec(p)) && m === "POST") return void (await createDownloadGrant(req, res, match[1]!)), true;
    if (p.startsWith("/api/v1/orders/")) return errorJson(res, 404, "order_not_found", "Not found."), true;
    if ((match = /^\/api\/v1\/guest-downloads\/([^/]+)$/.exec(p)) && (m === "GET" || m === "HEAD")) return void (await redeemDownload(req, res, match[1]!)), true;
    if (p === "/api/s2s/v1/payments/events" && m === "POST") {
      const raw = await readBody(req, 64 * 1024);
      const r = await receiveEvent(req.headers, m, raw);
      json(res, r.status, r.body);
      return true;
    }
    if (p === "/api/v1/recovery/start" && m === "POST") return void (await recoveryStart(req, res)), true;
    if (p === "/api/v1/recovery/verify" && m === "POST") return void (await recoveryVerify(req, res)), true;
    if (p === "/api/v1/recovery/purchases" && m === "GET") return recoveryPurchases(req, res), true;
    if (p === "/api/v1/recovery/end" && m === "POST") return recoveryEnd(req, res), true;
    if (p === "/api/v1/claims/status" && m === "GET") return void (await claimStatus(req, res)), true;
    if (p === "/api/v1/claims" && m === "POST") return void (await claim(req, res)), true;
    if (p === "/api/public/v1/licences/keys" && m === "GET") {
      if (!signer) return errorJson(res, 404, "not_found", "Not found."), true;
      send(res, 200, JSON.stringify({ format: "hcg.license-keys/1", keys: [publicJwk(signer)] }), { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*", "cache-control": "public, max-age=300" });
      return true;
    }
    if (p === "/api/public/v1/licences/revocations" && m === "GET") {
      if (!signer) return errorJson(res, 404, "not_found", "Not found."), true;
      const ids = (db.prepare("SELECT id FROM licences WHERE revoked_at IS NOT NULL").all() as { id: string }[]).map((r) => r.id);
      send(res, 200, JSON.stringify(signRevocations(signer, now(), ids)), { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*", "cache-control": "public, max-age=300" });
      return true;
    }
    if ((match = /^\/api\/v1\/test-payments\/(spr_[A-Za-z0-9_-]{16})$/.exec(p)) && (m === "GET" || m === "POST")) return void (await testPaymentPage(req, res, match[1]!)), true;
    return false;
  }

  return {
    route, ready, simulated, signer, mailer, fulfil, retryFulfilment, receiveEvent, expireStale,
    health: () => ({ guestCommerce: ready ? `${cfg.mode}-mode` : "disabled", gateway: ready ? gateway!.kind : null, mail: mailer.transport, licenceKeyId: signer?.kid ?? null }),
    /** Operator view of an order's email (sealed at rest). */
    emailOf: (customerId: string) => {
      const c = getCustomer(customerId);
      return c ? unseal(cfg.secretKey, c.email_sealed, `guest-email:${c.id}`) : null;
    },
  };
}

export type GuestCommerce = ReturnType<typeof createGuestCommerce>;
