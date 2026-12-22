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
import type { CommercialRelease, PaymentsReleaseView } from "./offer-windows";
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

export type SalesPauseReason =
  | "release_verification"
  | "payments_release_hold"
  | "release_authorization_withdrawn"
  | "release_timestamp_changed"
  | "release_not_confirmed"
  | "release_state_unavailable";

/**
 * What HCG Payments refused, or what its offers feed shows, for a product (docs/RELEASE-AUTHORITY.md §2.9; founder,
 * 21 Dec 2026). Three different things, kept apart:
 *   - release_hold:              its temporary LC-F30 hold (409 purchases_closed_for_release, or the feed's release_hold);
 *   - release_withdrawn:         a commercial release it reported is no longer reported (409 release_withdrawn, or the
 *                                feed's release going back to not_released);
 *   - release_timestamp_changed: it still reports a release, at another time than the one first reported (409
 *                                release_withdrawn while released, or the feed's released_at moving).
 */
export type PaymentsRefusalKind = "release_hold" | "release_withdrawn" | "release_timestamp_changed";
const PAUSE_REASON: Record<PaymentsRefusalKind, SalesPauseReason> = {
  release_hold: "payments_release_hold",
  release_withdrawn: "release_authorization_withdrawn",
  release_timestamp_changed: "release_timestamp_changed",
};
/** A withdrawn or moved release outranks a hold: an open record never goes back to "hold". */
const SEVERITY: Record<PaymentsRefusalKind, number> = { release_hold: 0, release_withdrawn: 1, release_timestamp_changed: 1 };

/**
 * The re-evaluation interval (founder, 21 Dec 2026: five minutes is acceptable). After a withdrawn or moved release, or
 * after a hold that came back within this interval of being cleared, the Store does not accept any HCG Payments answer
 * as authorisation until this long after the latest refusal or observation. Time passing NEVER reopens anything by
 * itself: reopening needs HCG Payments' affirmative, current answer (paymentsRefusalEvidence).
 */
export const PAYMENTS_RELEASE_REEVALUATION_MS = 5 * 60_000;
/** How recent HCG Payments' answer must be to count as current authorisation (the checkout freshness). */
export const PAYMENTS_RELEASE_EVIDENCE_MAX_AGE_MS = 30_000;

export interface PaymentsRefusalRow {
  id: string;
  product_id: string;
  kind: PaymentsRefusalKind;
  source: "checkout_refusal" | "offers_feed";
  opened_at: number;
  last_seen_at: number;
  refusals: number;
  released_at_seen: string | null;
  repeated: 0 | 1;
  cleared_at: number | null;
  clearing_evidence: string | null;
}

export function openPaymentsRefusalOf(db: Db, productId: string): PaymentsRefusalRow | null {
  return (db.prepare("SELECT * FROM payments_release_refusals WHERE product_id = ? AND cleared_at IS NULL").get(productId) as PaymentsRefusalRow | undefined) ?? null;
}
export function listPaymentsRefusals(db: Db, productId: string): PaymentsRefusalRow[] {
  return db.prepare("SELECT * FROM payments_release_refusals WHERE product_id = ? ORDER BY opened_at, id").all(productId) as unknown as PaymentsRefusalRow[];
}
/** The first commercial release of the product HCG Payments reported to this Store (written once, never changed). */
export function firstPaymentsReleaseOf(db: Db, productId: string): { released_at: string; first_seen_at: number } | null {
  return (db.prepare("SELECT released_at, first_seen_at FROM payments_release_first_reports WHERE product_id = ?").get(productId) as { released_at: string; first_seen_at: number } | undefined) ?? null;
}

export const paymentsRefusalView = (r: PaymentsRefusalRow) => ({
  id: r.id, productId: r.product_id, kind: r.kind, pauseReason: PAUSE_REASON[r.kind], source: r.source, openedAt: iso(r.opened_at), lastSeenAt: iso(r.last_seen_at),
  refusals: r.refusals, releasedAtSeen: r.released_at_seen, repeated: r.repeated === 1, clearedAt: iso(r.cleared_at),
  clearingEvidence: r.clearing_evidence ? JSON.parse(r.clearing_evidence) : null,
});

/** Records (or extends) the product's open refusal. Never opens anything; never touches an order. */
function recordPaymentsRefusal(db: Db, productId: string, kind: PaymentsRefusalKind, source: PaymentsRefusalRow["source"], now: number, releasedAtSeen: string | null, refusal: boolean) {
  transaction(db, () => {
    const open = openPaymentsRefusalOf(db, productId);
    if (open) {
      const k = SEVERITY[kind] >= SEVERITY[open.kind] ? kind : open.kind;
      db.prepare("UPDATE payments_release_refusals SET kind = ?, last_seen_at = MAX(last_seen_at, ?), refusals = refusals + ?, released_at_seen = COALESCE(?, released_at_seen) WHERE id = ?")
        .run(k, now, refusal ? 1 : 0, releasedAtSeen, open.id);
      return;
    }
    // A checkout refused soon after the Store cleared the previous record: HCG Payments refused what its own answer had
    // authorised, so from now on the re-evaluation interval applies to this record too (no rapid reopen-and-refuse
    // cycle). A pause seen in the feed is HCG Payments' own statement, not such a contradiction.
    const last = db.prepare("SELECT MAX(cleared_at) AS t FROM payments_release_refusals WHERE product_id = ? AND cleared_at IS NOT NULL").get(productId) as { t: number | null };
    const repeated = source === "checkout_refusal" && last.t !== null && now - last.t < PAYMENTS_RELEASE_REEVALUATION_MS ? 1 : 0;
    db.prepare("INSERT INTO payments_release_refusals (id, product_id, kind, source, opened_at, last_seen_at, refusals, released_at_seen, repeated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(`prr_${randomToken(12)}`, productId, kind, source, now, now, refusal ? 1 : 0, releasedAtSeen, repeated);
  });
}

/**
 * HCG Payments refused a purchase of the product on its own authority (409 purchases_closed_for_release or
 * release_withdrawn). The product stays paused until HCG Payments affirmatively authorises it again.
 */
export function notePaymentsRefusal(db: Db, reg: Pick<Registry, "releaseView">, productId: string, code: "purchases_closed_for_release" | "release_withdrawn", refusedAt: number, now: number) {
  const view = reg.releaseView?.(productId, now) ?? null;
  // Only an answer read after the refusal classifies it; an earlier (stale) one says nothing about it.
  const current = !!view && view.readAt !== null && view.readAt >= refusedAt && view.release.state !== "unknown";
  if (code === "release_withdrawn" && current && view!.incident?.reported) {
    // HCG Payments reports its incident: its reason says which it is (an incident it does not report is a withdrawal).
    recordPaymentsRefusal(db, productId, view!.incident.open ? incidentKind(view!.incident.reason) : "release_withdrawn", "checkout_refusal", now, null, true);
    return;
  }
  const released = current && view!.release.state === "released" ? view!.release.releasedAt : null;
  // release_withdrawn while HCG Payments still reports a release: the release was moved (another time than the one it
  // first reported). Not released, or no current answer: withdrawn.
  const kind: PaymentsRefusalKind = code === "purchases_closed_for_release" ? "release_hold" : released ? "release_timestamp_changed" : "release_withdrawn";
  recordPaymentsRefusal(db, productId, kind, "checkout_refusal", now, code === "release_withdrawn" ? released : null, true);
}

/** The kind of an open HCG Payments release incident (RELEASE-AUTHORITY-1 §3): a changed time, or a withdrawal. */
const incidentKind = (reason: string | null): PaymentsRefusalKind => (reason === "time_changed" ? "release_timestamp_changed" : "release_withdrawn");

/**
 * What HCG Payments' current answer shows on its own. With its release incident reported (Payments `f87bf4c`), that
 * is the state: an open incident pauses whatever `release` says, and nothing is inferred. Without it (earlier builds),
 * the release is compared with the first release HCG Payments reported to this Store.
 */
function feedRefusalKind(db: Db, productId: string, view: PaymentsReleaseView): PaymentsRefusalKind | null {
  if (view.incident?.reported) {
    if (view.incident.open) return incidentKind(view.incident.reason);
    return view.hold === "open" ? "release_hold" : null;
  }
  if (view.hold === "open") return "release_hold";
  const first = firstPaymentsReleaseOf(db, productId);
  if (!first) return null;
  if (view.release.state === "not_released") return "release_withdrawn";
  if (view.release.state === "released" && view.release.releasedAt !== first.released_at) return "release_timestamp_changed";
  return null;
}

/**
 * HCG Payments' affirmative, current authorisation to end an open refusal, or null. All of:
 *   - an answer READ AFTER the latest refusal or observation (a response from before it is stale, whatever it says);
 *   - no older than PAYMENTS_RELEASE_EVIDENCE_MAX_AGE_MS;
 *   - its hold reported, and closed, for every offer of the product (not reported is not closed);
 *   - for a withdrawn or moved release, or a repeated refusal: at least the re-evaluation interval after the latest one;
 *   - for a withdrawn or moved release: released, at exactly the first release reported to this Store, and not at the
 *     time HCG Payments refused (a time it refused is never taken as its authorisation).
 */
export function paymentsRefusalEvidence(db: Db, row: PaymentsRefusalRow, view: PaymentsReleaseView | null, now: number): string | null {
  if (!view || view.readAt === null || view.readAt <= row.last_seen_at) return null;
  if (now - view.readAt > PAYMENTS_RELEASE_EVIDENCE_MAX_AGE_MS) return null;
  if (view.hold !== "closed") return null;
  if (view.incident?.reported) {
    // HCG Payments reports its incident (RELEASE-AUTHORITY-1 §5.2): only its own `release_incident: null` (the
    // founder's settlement, or no incident at all) authorises, and for a withdrawn or moved release also its confirmed
    // release, at whatever time the settlement accepted. The interval still applies to a repeated refusal.
    if (view.incident.open) return null;
    if (row.repeated === 1 && now - row.last_seen_at < PAYMENTS_RELEASE_REEVALUATION_MS) return null;
    if (row.kind !== "release_hold" && view.release.state !== "released") return null;
    return JSON.stringify({ source: "hcg-payments", readAt: iso(view.readAt), hold: view.hold, incident: null, release: { state: view.release.state, releasedAt: view.release.releasedAt }, observedAt: iso(now) });
  }
  if ((row.kind !== "release_hold" || row.repeated === 1) && now - row.last_seen_at < PAYMENTS_RELEASE_REEVALUATION_MS) return null;
  if (row.kind !== "release_hold") {
    const first = firstPaymentsReleaseOf(db, row.product_id);
    if (!first || view.release.state !== "released" || view.release.releasedAt !== first.released_at || view.release.releasedAt === row.released_at_seen) return null;
  }
  return JSON.stringify({ source: "hcg-payments", readAt: iso(view.readAt), hold: view.hold, release: { state: view.release.state, releasedAt: view.release.releasedAt }, observedAt: iso(now) });
}

/** Ends the product's open refusal if HCG Payments' current answer authorises it (paymentsRefusalEvidence). */
function settlePaymentsRefusal(db: Db, reg: Pick<Registry, "releaseView">, productId: string, now: number): PaymentsRefusalRow | null {
  const open = openPaymentsRefusalOf(db, productId);
  if (!open) return null;
  const evidence = paymentsRefusalEvidence(db, open, reg.releaseView?.(productId, now) ?? null, now);
  if (!evidence) return open;
  db.prepare("UPDATE payments_release_refusals SET cleared_at = ?, clearing_evidence = ? WHERE id = ? AND cleared_at IS NULL").run(now, evidence, open.id);
  return null;
}

/**
 * After each read of HCG Payments' offers (offer-windows.ts onSnapshot): records the first release it reports for each
 * pre-order product, opens or extends a refusal when its answer shows a hold, a withdrawn or a moved release, and ends
 * a refusal only on its affirmative authorisation. Existing orders are never touched.
 */
export function observePaymentsRelease(db: Db, reg: Pick<Registry, "offers" | "releaseView">, now: number) {
  for (const productId of new Set(reg.offers.filter((o) => !!o.preorder).map((o) => o.productId))) {
    const view = reg.releaseView?.(productId, now);
    if (!view || view.readAt === null) continue;
    if (view.release.state === "released" && view.release.releasedAt && !firstPaymentsReleaseOf(db, productId)) {
      db.prepare("INSERT OR IGNORE INTO payments_release_first_reports (product_id, released_at, first_seen_at) VALUES (?, ?, ?)").run(productId, view.release.releasedAt, now);
    }
    const kind = feedRefusalKind(db, productId, view);
    if (kind) recordPaymentsRefusal(db, productId, kind, "offers_feed", now, null, false);
    else settlePaymentsRefusal(db, reg, productId, now);
  }
}

/**
 * The reason customers are given for a pause (the product page's commerce state). Wording is drafted per reason and is
 * subject to Legal Centre's approval; none promises a date.
 */
export function customerPauseReason(r: SalesPauseReason): "release_verification" | "release_hold" | "release_withdrawn" | "release_date_changed" {
  return r === "payments_release_hold" ? "release_hold" : r === "release_authorization_withdrawn" ? "release_withdrawn" : r === "release_timestamp_changed" ? "release_date_changed" : "release_verification";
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
    // HCG Payments' refusal or its feed (an independent layer): a hold, a withdrawn or a moved release. Kept until HCG
    // Payments' affirmative, current answer authorises the product again; never ended by time alone.
    const refused = settlePaymentsRefusal(db, reg, productId, now);
    if (refused) return { reason: PAUSE_REASON[refused.kind], since: iso(refused.opened_at)! };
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
    /** HCG Payments' open refusal (hold, withdrawn or moved release) and the first release it reported here. */
    paymentsRefusal: (() => { const r = openPaymentsRefusalOf(db, productId); return r ? paymentsRefusalView(r) : null; })(),
    firstReportedRelease: firstPaymentsReleaseOf(db, productId)?.released_at ?? null,
    /** Delivery eligibility is per order (HCG Payments' may_deliver); it is never decided here. */
    deliveryEligibility: "per-order:hcg-payments-may_deliver",
  };
}
