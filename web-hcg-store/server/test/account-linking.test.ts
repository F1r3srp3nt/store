// @vitest-environment node
/**
 * Commercial Readiness 003, St-7 and St-8 (docs/GUEST-COMMERCE.md §Account linking).
 *
 * St-7: claiming guest purchases into an HCG Connect account is its own switch (HCG_STORE_GUEST_CLAIMS), off by
 * default and enforced by the server. While off, recovery and ownership work as before and nothing is lost: switched
 * on later, the same purchases can be claimed once, without duplicate entitlements.
 *
 * St-8: refunds, partial refunds and disputes decide what an account receives, before and after linking, including
 * duplicate and concurrent requests. Partial refunds keep the purchase (contract hcg.store-payments/1 §refunds; the
 * policy is pending review).
 *
 * Synthetic data and the SIMULATED HCG Payments gateway only. No money moves.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { capturedMail } from "../src/mailer";
import { startHarness, type Client, type Harness, type HarnessOptions } from "./harness";

const base = { productId: "fixture-quasar-shell", centralProductId: "fixture.quasar.shell", kind: "one-time", interval: null, currency: "NOK", testOnly: true, status: "approved-for-sale", systemRequirements: ["macOS 14 or later (TEST)"] } as const;
const tax = { jurisdiction: "NO", rateBasisPoints: 2500, inclusive: true, label: "MVA" };
const licence = { type: "perpetual", updates: "all", major: null };
const OFFER = { ...base, id: "fixture-guest-linking-test", editionId: "unleashed", title: "Linking (TEST)", unitAmount: 69900, grants: [{ edition: "unleashed" }], customerTypes: ["guest", "connected"], tax, licence };
const GUEST = { HCG_STORE_GUEST_COMMERCE: "test", HCG_STORE_GUEST_PAYMENTS: "simulated" };
const CLAIMS_ON = { ...GUEST, HCG_STORE_GUEST_CLAIMS: "enabled" };
const CONSENT = { consent: true, consentVersion: "claim-consent-2026-12-13" };
const CENTRAL = "fixture.quasar.shell";
/** A restarted server keeps its secret key (as production does), so sealed records stay readable. */
const SAME_SERVER = (dir: string) => ({ HCG_STORE_DATA_DIR: dir, HCG_STORE_SECRET_KEY: Buffer.alloc(32, 7).toString("base64") });

type Json = Record<string, any>;
const body = async (r: Response) => (await r.json()) as Json;

let h: Harness | undefined;
const dirs: string[] = [];
afterEach(async () => {
  await h?.stop();
  h = undefined;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const start = (env: Record<string, string>, opts: HarnessOptions = {}) => startHarness({ extraOffers: [OFFER], ...opts, env: { ...env, ...opts.env } });

async function purchase(h: Harness, c: Client, email: string) {
  const r = await c.post("/api/v1/orders", { offerId: OFFER.id, email, quote: { amount: OFFER.unitAmount, currency: OFFER.currency }, terms: { version: h.cfg.guestCommerce.termsVersion, accepted: true }, deliveryConsent: true });
  expect(r.status).toBe(201);
  const o = await body(r);
  await c.get(o.checkoutUrl);
  const done = await c.request(o.checkoutUrl, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "outcome=pay" });
  expect(done.status).toBe(302);
  return o as { orderId: string; reference: string };
}

async function recovered(h: Harness, c: Client, email: string) {
  const k = await body(await c.post("/api/v1/recovery/start", { email }));
  // Newest first: the code just sent.
  const mail = capturedMail(h.cfg, h.db, email).find((m) => m.template === "recovery-code")!;
  const code = /\n {4}(\d{8})\n/.exec(mail.body)![1]!;
  expect((await c.post("/api/v1/recovery/verify", { challengeId: k.challengeId, code })).status).toBe(200);
}

const pr = (h: Harness, orderId: string) => (h.db.prepare("SELECT payment_request_id FROM orders WHERE id = ?").get(orderId) as { payment_request_id: string }).payment_request_id;
const act = (h: Harness, orderId: string, a: Parameters<NonNullable<Harness["app"]["guest"]["simulated"]>["act"]>[1]) => h.app.guest.simulated!.act(pr(h, orderId), a);
/** Central entitlement rows for the account and the product (the TEST ledger stands in for HCG's licensing). */
const grants = (h: Harness, sub: string) => h.db.prepare("SELECT edition, source, status FROM test_entitlements WHERE sub = ? AND product_id = ?").all(sub, CENTRAL) as { edition: string; source: string; status: string }[];
const active = (h: Harness, sub: string) => grants(h, sub).filter((g) => g.status === "active");
const claims = (h: Harness) => (h.db.prepare("SELECT COUNT(*) AS n FROM guest_claims").get() as { n: number }).n;
const owned = async (c: Client) => ((await body(await c.get("/api/v1/library"))).owned as Json[]).some((e) => e.productId === "fixture-quasar-shell");

describe("St-7: account linking is a separate switch, off by default", () => {
  it("is off by default; the server refuses claims with claim_not_available and the storefront is told so", async () => {
    h = await start(GUEST);
    expect(h.cfg.guestCommerce.claimsEnabled).toBe(false);
    const buyer = h.anonymous();
    const o = await purchase(h, buyer, "ann@example.test");
    // The order page says linking is not available (so it shows no promise or control).
    expect(await body(await buyer.get(`/api/v1/orders/${o.orderId}`))).toMatchObject({ status: "fulfilled", claimed: false, claimAvailable: false });
    const ann = await h.signIn({ sub: "user-ann", email: "ann@example.test" });
    await recovered(h, ann, "ann@example.test");
    expect(await body(await ann.get("/api/v1/claims/status"))).toMatchObject({ available: false, signedIn: true, claimed: false });
    const r = await ann.post("/api/v1/claims", CONSENT);
    expect(r.status).toBe(403);
    expect((await body(r)).error.code).toBe("claim_not_available");
    expect(claims(h)).toBe(0);
    expect(grants(h, "user-ann")).toEqual([]);
    expect(await owned(ann)).toBe(false);
  });

  it("recovery and ownership are unaffected: the verified guest still sees, opens and downloads their purchase", async () => {
    h = await start(GUEST);
    const o = await purchase(h, h.anonymous(), "bea@example.test");
    const other = h.anonymous();
    await recovered(h, other, "bea@example.test");
    const list = await body(await other.get("/api/v1/recovery/purchases"));
    expect(list.purchases.map((p: Json) => p.reference)).toEqual([o.reference]);
    const view = await body(await other.get(`/api/v1/orders/${o.orderId}`));
    expect(view).toMatchObject({ access: "recovery", status: "fulfilled", entitlement: "active" });
    expect(view.licence).toBeTruthy();
    const g = await other.post(`/api/v1/orders/${o.orderId}/downloads`, { artifactId: "fixture-quasar-unleashed-1-0-0-arm64" });
    expect(g.status).toBe(201);
  });

  it("can be switched on later for the same purchases: one claim, one entitlement, no duplicates", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hcg-st7-"));
    dirs.push(dir);
    h = await start(GUEST, { env: SAME_SERVER(dir) });
    const o = await purchase(h, h.anonymous(), "cai@example.test");
    const early = await h.signIn({ sub: "user-cai", email: "cai@example.test" });
    await recovered(h, early, "cai@example.test");
    expect((await early.post("/api/v1/claims", CONSENT)).status).toBe(403);
    await h.stop();
    // The founder later approves account linking: same database, switch on.
    h = await start(CLAIMS_ON, { env: SAME_SERVER(dir) });
    const cai = await h.signIn({ sub: "user-cai", email: "cai@example.test" });
    await recovered(h, cai, "cai@example.test");
    const first = await body(await cai.post("/api/v1/claims", CONSENT));
    expect(first).toEqual({ status: "claimed", references: [o.reference] });
    expect(await body(await cai.post("/api/v1/claims", CONSENT))).toMatchObject({ status: "already_claimed_by_you" });
    expect(claims(h)).toBe(1);
    expect(active(h, "user-cai")).toEqual([{ edition: "unleashed", source: `guest:${o.orderId}`, status: "active" }]);
    expect(await owned(cai)).toBe(true);
  });

  it("purchases claimed while linking was on stay in the account when it is switched off", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hcg-st7-"));
    dirs.push(dir);
    h = await start(CLAIMS_ON, { env: SAME_SERVER(dir) });
    const o = await purchase(h, h.anonymous(), "dia@example.test");
    const dia = await h.signIn({ sub: "user-dia", email: "dia@example.test" });
    await recovered(h, dia, "dia@example.test");
    expect((await dia.post("/api/v1/claims", CONSENT)).status).toBe(200);
    await h.stop();
    h = await start(GUEST, { env: SAME_SERVER(dir) });
    const again = await h.signIn({ sub: "user-dia", email: "dia@example.test" });
    expect(await owned(again)).toBe(true);
    expect((await body(await again.get(`/api/v1/orders/${o.orderId}`))).access).toBe("claimed");
  });
});

describe("St-8: refunds, disputes and linking", () => {
  async function linked(h: Harness, email: string, sub: string) {
    const c = await h.signIn({ sub, email });
    await recovered(h, c, email);
    return c;
  }

  it("full refund before linking: the claim grants nothing and does not list the refunded purchase", async () => {
    h = await start(CLAIMS_ON);
    const o = await purchase(h, h.anonymous(), "eva@example.test");
    await act(h, o.orderId, "refund");
    const eva = await linked(h, "eva@example.test", "user-eva");
    expect(await body(await eva.post("/api/v1/claims", CONSENT))).toEqual({ status: "claimed", references: [] });
    expect(active(h, "user-eva")).toEqual([]);
    expect(await owned(eva)).toBe(false);
    const view = await body(await eva.get(`/api/v1/orders/${o.orderId}`));
    expect(view).toMatchObject({ status: "refunded", entitlement: "revoked", licence: null });
    const revoked = (await body(await eva.get("/api/public/v1/licences/revocations"))).revoked as string[];
    expect(revoked).toContain((h.db.prepare("SELECT id FROM licences WHERE order_id = ?").get(o.orderId) as { id: string }).id);
  });

  it("partial refund before linking: the purchase is kept and granted (partial-refund policy: price adjustment, pending review)", async () => {
    h = await start(CLAIMS_ON);
    const o = await purchase(h, h.anonymous(), "finn@example.test");
    await act(h, o.orderId, "partial-refund");
    const finn = await linked(h, "finn@example.test", "user-finn");
    expect(await body(await finn.post("/api/v1/claims", CONSENT))).toEqual({ status: "claimed", references: [o.reference] });
    expect(active(h, "user-finn")).toHaveLength(1);
    expect(await body(await finn.get(`/api/v1/orders/${o.orderId}`))).toMatchObject({ status: "fulfilled", refund: { status: "partial" }, entitlement: "active" });
    // A later full refund revokes it from the account.
    await act(h, o.orderId, "refund");
    expect(active(h, "user-finn")).toEqual([]);
  });

  it("lost dispute before linking: nothing is granted", async () => {
    h = await start(CLAIMS_ON);
    const o = await purchase(h, h.anonymous(), "gus@example.test");
    await act(h, o.orderId, "dispute");
    await act(h, o.orderId, "dispute-lost");
    const gus = await linked(h, "gus@example.test", "user-gus");
    expect(await body(await gus.post("/api/v1/claims", CONSENT))).toEqual({ status: "claimed", references: [] });
    expect(active(h, "user-gus")).toEqual([]);
    expect(await owned(gus)).toBe(false);
  });

  it("open dispute at linking, won later: the account receives the purchase then, once", async () => {
    h = await start(CLAIMS_ON);
    const o = await purchase(h, h.anonymous(), "hal@example.test");
    await act(h, o.orderId, "dispute");
    const hal = await linked(h, "hal@example.test", "user-hal");
    expect((await hal.post("/api/v1/claims", CONSENT)).status).toBe(200);
    expect(active(h, "user-hal")).toEqual([]); // suspended while disputed
    await act(h, o.orderId, "dispute-won");
    expect(active(h, "user-hal")).toHaveLength(1);
    expect(await owned(hal)).toBe(true);
  });

  it("duplicate claim attempts, sent at once: one claim record, one entitlement", async () => {
    h = await start(CLAIMS_ON);
    const o = await purchase(h, h.anonymous(), "ida@example.test");
    const ida = await linked(h, "ida@example.test", "user-ida");
    const results = await Promise.all([1, 2, 3, 4].map(async () => body(await ida.post("/api/v1/claims", CONSENT))));
    expect(results.filter((r) => r.status === "claimed")).toHaveLength(1);
    expect(results.filter((r) => r.status === "already_claimed_by_you")).toHaveLength(3);
    expect(claims(h)).toBe(1);
    expect(grants(h, "user-ida")).toEqual([{ edition: "unleashed", source: `guest:${o.orderId}`, status: "active" }]);
  });

  it("concurrent refund and claim: whichever lands first, the account ends with no access", async () => {
    for (let round = 0; round < 3; round++) {
      h = await start(CLAIMS_ON);
      const email = `jon${round}@example.test`;
      const o = await purchase(h, h.anonymous(), email);
      const jon = await linked(h, email, `user-jon${round}`);
      const claim = jon.post("/api/v1/claims", CONSENT);
      const refund = act(h, o.orderId, "refund");
      // Vary the interleaving: refund first, claim first, both at once.
      if (round === 0) await refund, await claim;
      else if (round === 1) await claim, await refund;
      else await Promise.all([claim, refund]);
      expect((await claim).status).toBe(200);
      expect(active(h, `user-jon${round}`)).toEqual([]);
      expect(await owned(jon)).toBe(false);
      expect((h.db.prepare("SELECT status FROM orders WHERE id = ?").get(o.orderId) as { status: string }).status).toBe("refunded");
      await h.stop();
      h = undefined;
    }
  });

  it("refund after linking revokes the account's access; the guest order record is kept", async () => {
    h = await start(CLAIMS_ON);
    const o = await purchase(h, h.anonymous(), "kai@example.test");
    const kai = await linked(h, "kai@example.test", "user-kai");
    expect((await kai.post("/api/v1/claims", CONSENT)).status).toBe(200);
    expect(active(h, "user-kai")).toHaveLength(1);
    await act(h, o.orderId, "refund");
    expect(active(h, "user-kai")).toEqual([]);
    expect(grants(h, "user-kai")).toEqual([{ edition: "unleashed", source: `guest:${o.orderId}`, status: "revoked" }]);
    expect(await owned(kai)).toBe(false);
    expect((h.db.prepare("SELECT customer_type, status FROM orders WHERE id = ?").get(o.orderId) as Json)).toEqual({ customer_type: "guest", status: "refunded" });
  });
});
