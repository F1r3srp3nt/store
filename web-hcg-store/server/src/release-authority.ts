/**
 * Commercial release authority and the release-verification sales pause (founder directive "Commercial Release
 * Authority", 20 Dec 2026; Legal Centre LC-F30; docs/RELEASE-AUTHORITY.md).
 *
 * Six things are kept apart, and none of them implies another:
 *   1. product listing publication   — the catalogue lists the product (public page);
 *   2. artefact publication          — Ship to Store published a public release, or the catalogue names a current one;
 *   3. internal verification         — an internal-testing release is approved (testers and the verification identity);
 *   4. pre-order availability        — an approved pre-order policy whose offer is open and sellable;
 *   5. commercial release            — HCG Payments' release of the product (offer-windows.ts `releaseOf`), ONLY;
 *   6. order delivery eligibility    — HCG Payments' per-order read-back (`may_deliver`), guest-commerce.ts.
 *
 * Option A (fail closed): every purchase of a product is refused server-side
 *   - while a release-verification window is open for it (the operator opens it before an artefact of a pre-order
 *     product is published, and can close it only once HCG Payments reports the product released), and
 *   - automatically, whatever the operator did, while a pre-order product has a Store release (2) that HCG Payments
 *     has not confirmed as its commercial release (5): unknown, stale, unreachable or contradictory counts as not.
 * Publishing a public artefact of a pre-order product is refused unless its window is open. Existing orders, their
 * deadlines, cancellation and refunds are not touched by any of this; nothing here delivers anything.
 */
import type { Db } from "./db";
import { transaction } from "./db";
import { randomToken } from "./crypto";
import type { CommercialRelease } from "./offer-windows";
import { currentReleaseOf, findProduct, type Offer, type Registry } from "./registry";

export interface ReleaseWindowRow {
  id: string;
  product_id: string;
  opened_at: number;
  opened_by: string;
  reason: string;
  closed_at: number | null;
  closed_by: string | null;
  release_evidence: string | null;
}

export type SalesPauseReason = "release_verification" | "payments_release_hold" | "release_not_confirmed" | "release_state_unavailable";

/**
 * How long the Store keeps a product paused after HCG Payments refused a purchase with its release hold (409
 * purchases_closed_for_release, LC-F30). HCG Payments enforces the hold on its own; this only stops the Store from
 * presenting the product as purchasable meanwhile. After it, the next purchase asks HCG Payments again.
 */
export const PAYMENTS_RELEASE_HOLD_PAUSE_MS = 5 * 60_000;

/** Records that HCG Payments refused a purchase of the product because of its release hold. Never opens anything. */
export function notePaymentsReleaseHold(reg: Pick<Registry, "paymentsReleaseHolds">, productId: string, now: number) {
  (reg.paymentsReleaseHolds ??= new Map()).set(productId, now);
}
export interface SalesPause {
  reason: SalesPauseReason;
  /** The open window (release_verification). */
  windowId?: string;
  since?: string;
}

export class ReleaseWindowError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

const iso = (t: number | null) => (t === null ? null : new Date(t).toISOString());
const BY = /^[\p{L}\p{N} .,'_@()-]{2,120}$/u;

export function openWindowOf(db: Db, productId: string): ReleaseWindowRow | null {
  return (db.prepare("SELECT * FROM release_verification_windows WHERE product_id = ? AND closed_at IS NULL").get(productId) as ReleaseWindowRow | undefined) ?? null;
}

export function listReleaseWindows(db: Db, productId?: string): ReleaseWindowRow[] {
  return (productId
    ? db.prepare("SELECT * FROM release_verification_windows WHERE product_id = ? ORDER BY opened_at").all(productId)
    : db.prepare("SELECT * FROM release_verification_windows ORDER BY opened_at").all()) as unknown as ReleaseWindowRow[];
}

export const windowView = (w: ReleaseWindowRow) => ({
  id: w.id, productId: w.product_id, openedAt: iso(w.opened_at), openedBy: w.opened_by, reason: w.reason,
  closedAt: iso(w.closed_at), closedBy: w.closed_by, releaseEvidence: w.release_evidence ? JSON.parse(w.release_evidence) : null,
});

/** Opens the release-verification window of a catalogue product: from now on nothing of it can be bought. */
export function openReleaseWindow(db: Db, reg: Registry, input: { productId: string; by: string; reason: string; now: number }): ReleaseWindowRow {
  if (!findProduct(reg, input.productId)) throw new ReleaseWindowError("unknown_product", `"${input.productId}" is not a catalogue product.`);
  if (!BY.test(input.by)) throw new ReleaseWindowError("operator_required", "Name the operator (--by).");
  if (input.reason.trim().length < 4 || input.reason.length > 500) throw new ReleaseWindowError("reason_required", "Give the reason (--reason, 4–500 characters).");
  return transaction(db, () => {
    if (openWindowOf(db, input.productId)) throw new ReleaseWindowError("already_open", `A release-verification window is already open for ${input.productId}.`);
    const id = `rvw_${randomToken(12)}`;
    db.prepare("INSERT INTO release_verification_windows (id, product_id, opened_at, opened_by, reason) VALUES (?, ?, ?, ?, ?)").run(id, input.productId, input.now, input.by, input.reason.trim());
    return openWindowOf(db, input.productId)!;
  });
}

/**
 * Closes the window, only on HCG Payments' confirmed commercial release of the product (a fresh, consistent answer:
 * offer-windows.ts `releaseOf`). The answer is kept with the window. Anything but "released" changes nothing.
 */
export function closeReleaseWindow(db: Db, input: { productId: string; by: string; now: number; release: CommercialRelease }): ReleaseWindowRow {
  if (!BY.test(input.by)) throw new ReleaseWindowError("operator_required", "Name the operator (--by).");
  if (input.release.state !== "released" || !input.release.releasedAt) {
    throw new ReleaseWindowError("release_not_confirmed", `HCG Payments has not confirmed the commercial release of ${input.productId} (${input.release.state}${input.release.reason ? `: ${input.release.reason}` : ""}). The window stays open.`);
  }
  return transaction(db, () => {
    const w = openWindowOf(db, input.productId);
    if (!w) throw new ReleaseWindowError("not_open", `No release-verification window is open for ${input.productId}.`);
    const evidence = JSON.stringify({ source: "hcg-payments", state: input.release.state, releasedAt: input.release.releasedAt, observedAt: iso(input.now) });
    db.prepare("UPDATE release_verification_windows SET closed_at = ?, closed_by = ?, release_evidence = ? WHERE id = ?").run(input.now, input.by, evidence, w.id);
    return db.prepare("SELECT * FROM release_verification_windows WHERE id = ?").get(w.id) as unknown as ReleaseWindowRow;
  });
}

const preorderOffers = (reg: Registry, productId: string): Offer[] => reg.offers.filter((o) => o.productId === productId && !!o.preorder);

/**
 * True when HCG Store itself has a release of the product (artefact publication, stage 2): the catalogue names a
 * current release, or Ship to Store published a public release (read from the database too, whether or not customer
 * delivery of published releases is switched on, so the pause never depends on that switch).
 */
export function storeReleaseCandidate(db: Db, reg: Registry, productId: string): boolean {
  const product = findProduct(reg, productId);
  if (!product) return false;
  if (currentReleaseOf(reg.catalogue, product)) return true;
  const published = db.prepare("SELECT COUNT(*) AS n FROM pub_releases WHERE product_id = ? AND status = 'published' AND approved_eligibility = 'public' AND availability = 'available'").get(productId) as { n: number };
  if (published.n > 0) return true;
  const editions = new Set<string | null>([null, ...product.editions.map((e) => e.id), ...reg.offers.filter((o) => o.productId === productId).map((o) => o.editionId)]);
  return [...editions].some((e) => (reg.published?.publishedFor(productId, e).length ?? 0) > 0);
}

/**
 * Why nothing of this product may be bought right now, or null. Fails closed: an error reading the state pauses.
 */
export function salesPauseOf(db: Db, reg: Registry, productId: string, now: number): SalesPause | null {
  try {
    const w = openWindowOf(db, productId);
    if (w) return { reason: "release_verification", windowId: w.id, since: iso(w.opened_at)! };
    // HCG Payments' release hold (an independent layer): seen on a refused purchase, kept for a few minutes, or until
    // HCG Payments reports the commercial release (its hold ends by itself at the confirmed release).
    const held = reg.paymentsReleaseHolds?.get(productId);
    if (held !== undefined && now >= held && now - held < PAYMENTS_RELEASE_HOLD_PAUSE_MS && reg.release?.(productId, now).state !== "released") {
      return { reason: "payments_release_hold", since: iso(held)! };
    }
    if (preorderOffers(reg, productId).some((o) => o.preorder?.approved) && storeReleaseCandidate(db, reg, productId)) {
      const r = reg.release?.(productId, now);
      if (r?.state !== "released") return { reason: "release_not_confirmed" };
    }
    return null;
  } catch {
    return { reason: "release_state_unavailable" };
  }
}

/** Ship to Store: a public artefact of a pre-order product is published only inside its open window. */
export function publicationGuard(db: Db, reg: Registry, productId: string): { code: string; message: string } | null {
  if (!preorderOffers(reg, productId).length) return null;
  if (!openWindowOf(db, productId)) {
    return {
      code: "release_verification_window_required",
      message: `Publication refused: ${productId} is sold as a pre-order. Open its release-verification window first (release-window open), so that no purchase is possible while the release is verified. Nothing was changed.`,
    };
  }
  // A payment page handed out before the window opened can still be paid until it expires (30 minutes, actively
  // expired) or resolves. Publish only once no such payment is left, so none completes after the artefact is public.
  if (paymentsInFlight(db, productId) > 0) {
    return {
      code: "payments_in_flight",
      message: `Publication refused: an order for ${productId} placed before the release-verification window still has a payment that could complete. Wait until it has expired or resolved (at most 30 minutes for an unpaid checkout), then publish again. Nothing was changed.`,
    };
  }
  return null;
}

/** Orders of the product whose payment could still complete (unresolved checkout or payment in progress). */
export function paymentsInFlight(db: Db, productId: string): number {
  return (db.prepare("SELECT COUNT(*) AS n FROM orders WHERE product_id = ? AND status IN ('created', 'awaiting_payment', 'payment_processing')").get(productId) as { n: number }).n;
}

/** The six stages of docs/RELEASE-AUTHORITY.md for one product, for operators (no customer data). */
export function releaseStages(db: Db, reg: Registry, productId: string, now: number, extra: { preorderAvailable?: boolean } = {}) {
  const product = findProduct(reg, productId);
  const internal = db.prepare("SELECT COUNT(*) AS n FROM pub_releases WHERE product_id = ? AND status = 'approved' AND approved_eligibility = 'internal-testing' AND availability = 'available'").get(productId) as { n: number };
  const release = reg.release?.(productId, now) ?? { state: "unknown" as const, releasedAt: null, reason: "offers_not_loaded" as const };
  const pause = salesPauseOf(db, reg, productId, now);
  return {
    productId,
    listing: !!product,
    artefactPublished: storeReleaseCandidate(db, reg, productId),
    internalVerification: internal.n > 0,
    preorderAvailable: extra.preorderAvailable ?? null,
    commercialRelease: release,
    salesPause: pause,
    paymentsInFlight: paymentsInFlight(db, productId),
    window: (() => { const w = openWindowOf(db, productId); return w ? windowView(w) : null; })(),
    /** Delivery eligibility is per order (HCG Payments' may_deliver); it is never decided here. */
    deliveryEligibility: "per-order:hcg-payments-may_deliver",
  };
}
