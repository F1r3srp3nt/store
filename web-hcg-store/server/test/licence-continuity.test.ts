// @vitest-environment node
/**
 * Licence continuity (docs/contracts/hcg-license-v1.md): the Founding Player entitlement claims `ent` and the purchase
 * time `pat`, re-issue under a new key, every key still valid for verification, and a revocation list whose issue time
 * only increases. Answers LifeOS's founding-entitlement proposal (docs/handoffs/LIFEOS-FOUNDING-ENTITLEMENTS-REPLY.md).
 *
 * Synthetic data and the SIMULATED HCG Payments gateway only. No money moves; no production key exists here.
 */
import { createPublicKey, generateKeyPairSync, verify, type KeyObject } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseStoreConfig } from "../src/config";
import { ECOSYSTEM_KEY, ENTITLEMENT_KEYS, entitlementKeyProblem } from "../src/entitlement-keys";
import { licenceEntitlements } from "../src/guest-commerce";
import { licenseSigner, signLicense, storedLicensePayload, verifyLicense, type LicensePayload } from "../src/licensing";
import { capturedMail } from "../src/mailer";
import { startHarness, type Client, type Harness, type HarnessOptions } from "./harness";

const GUEST_ENV = { HCG_STORE_GUEST_COMMERCE: "test", HCG_STORE_GUEST_PAYMENTS: "simulated" };
const BOUNDARY = "2027-01-01T00:00:00+01:00";
const BOUNDARY_MS = Date.parse(BOUNDARY);
const FOUNDING_KEYS = ["lifeos.founding-player", "lifeos.founding-generation.2026", "pip.founding-player.2026"];
const base = { productId: "fixture-quasar-shell", centralProductId: "fixture.quasar.shell", kind: "one-time", interval: null, currency: "NOK", testOnly: true, status: "approved-for-sale", editionId: "unleashed", grants: [{ edition: "unleashed" }], customerTypes: ["guest", "connected"], systemRequirements: ["macOS 14 or later (TEST)"] } as const;
const tax = { jurisdiction: "NO", rateBasisPoints: 0, inclusive: true, label: "No MVA (test)" };
const FOUNDING = { ...base, id: "fixture-founding-player-test", title: "Founding Player (TEST)", unitAmount: 69900, availableUntil: BOUNDARY, tax, licence: { type: "perpetual", updates: "all", major: null, entitlements: FOUNDING_KEYS } };
const REGULAR = { ...base, id: "fixture-lifetime-test", title: "Lifetime (TEST)", unitAmount: 99900, availableFrom: BOUNDARY, tax, licence: { type: "perpetual", updates: "all", major: null } };
const PRODUCT = { product: "fixture-quasar-shell", edition: "unleashed" as string | null };

type Json = Record<string, any>;
const body = async (r: Response) => (await r.json()) as Json;
let h: Harness | undefined;
afterEach(async () => {
  await h?.stop();
  h = undefined;
});
const start = (opts: HarnessOptions = {}) => startHarness({ extraOffers: [FOUNDING, REGULAR], ...opts, env: { ...GUEST_ENV, ...opts.env } });
const to = (h: Harness, deltaMs: number) => h.clock.advance((BOUNDARY_MS + deltaMs - h.clock.now()) / 1000);

async function order(h: Harness, c: Client, offer: typeof FOUNDING | typeof REGULAR, email = "guest@example.test") {
  const r = await c.post("/api/v1/orders", { offerId: offer.id, email, quote: { amount: offer.unitAmount, currency: offer.currency }, terms: { version: h.cfg.guestCommerce.termsVersion, accepted: true }, deliveryConsent: true });
  expect(r.status).toBe(201);
  return (await body(r)) as { orderId: string; reference: string };
}
const prOf = (h: Harness, id: string) => (h.db.prepare("SELECT payment_request_id FROM orders WHERE id = ?").get(id) as { payment_request_id: string }).payment_request_id;
async function paid(h: Harness, c: Client, offer: typeof FOUNDING | typeof REGULAR = FOUNDING, email?: string) {
  const o = await order(h, c, offer, email);
  await h.app.guest.simulated!.act(prOf(h, o.orderId), "pay");
  const view = await body(await c.get(`/api/v1/orders/${o.orderId}`));
  expect(view.status).toBe("fulfilled");
  return { ...o, view, token: view.licence.token as string };
}
async function keys(c: Client): Promise<Record<string, KeyObject>> {
  const k = await body(await c.get("/api/public/v1/licences/keys"));
  return Object.fromEntries((k.keys as Json[]).map((j) => [j.kid, createPublicKey({ key: { kty: j.kty, crv: j.crv, x: j.x }, format: "jwk" })]));
}
const check = (token: string, k: Record<string, KeyObject>, h: Harness, revoked?: Set<string>) => verifyLicense(token, { keys: k, now: h.clock.now(), acceptTest: true, revoked, ...PRODUCT });
const payloadOf = (r: ReturnType<typeof verifyLicense>) => (r as { payload: LicensePayload }).payload;

describe("Founding Player claims ent and pat (hcg.license/1, additive)", () => {
  it("a founding purchase carries the three keys and the recorded payment time; a regular purchase carries no keys", async () => {
    h = await start();
    to(h, -60 * 60_000);
    const c = h.anonymous();
    const ord = await order(h, c, FOUNDING);
    h.clock.advance(120); // paid two minutes after the order was created
    await h.app.guest.simulated!.act(prOf(h, ord.orderId), "pay");
    const view = await body(await c.get(`/api/v1/orders/${ord.orderId}`));
    const r = check(view.licence.token, await keys(c), h);
    expect(r.valid).toBe(true);
    const p = payloadOf(r);
    expect(p.ent).toEqual(FOUNDING_KEYS);
    const row = h.db.prepare("SELECT created_at, confirmed_at FROM orders WHERE id = ?").get(ord.orderId) as { created_at: number; confirmed_at: number };
    const event = h.db.prepare("SELECT at FROM order_events WHERE order_id = ? AND to_status = 'payment_confirmed'").get(ord.orderId) as { at: number };
    // pat is the payment_confirmed event, not the order's creation or the fulfilment.
    expect(p.pat).toBe(Math.floor(event.at / 1000));
    expect(row.confirmed_at).toBe(event.at);
    expect(p.pat).toBeGreaterThan(Math.floor(row.created_at / 1000));
    expect(p.upd).toEqual({ policy: "all", major: null });
    expect(JSON.stringify(p)).not.toContain("guest@example.test");

    to(h, 60_000);
    const regular = await paid(h, c, REGULAR, "other@example.test");
    const rp = payloadOf(check(regular.token, await keys(c), h));
    expect(rp.ent).toBeUndefined();
    expect(typeof rp.pat).toBe("number");
  });

  it("an order created before midnight and paid within its window is founding; paid after it expired, it is not (provisional rule F-15)", async () => {
    h = await start();
    to(h, -10 * 60_000);
    const c = h.anonymous();
    const c2 = h.anonymous();
    const inWindow = await order(h, c, FOUNDING, "a@example.test");
    const late = await order(h, c2, FOUNDING, "b@example.test");
    to(h, 10 * 60_000); // 00:10, after the offer ended, inside both orders' payment windows
    await h.app.guest.simulated!.act(prOf(h, inWindow.orderId), "pay");
    to(h, 40 * 60_000); // 00:40: the second order's window has elapsed
    await h.app.guest.simulated!.act(prOf(h, late.orderId), "pay");
    const k = await keys(c);
    const a = await body(await c.get(`/api/v1/orders/${inWindow.orderId}`));
    const b = await body(await c2.get(`/api/v1/orders/${late.orderId}`));
    expect(a).toMatchObject({ status: "fulfilled", latePayment: false });
    expect(b).toMatchObject({ status: "fulfilled", latePayment: true });
    expect(payloadOf(check(a.licence.token, k, h)).ent).toEqual(FOUNDING_KEYS);
    expect(payloadOf(check(b.licence.token, k, h)).ent).toBeUndefined();
    // The rule itself, in one place.
    expect(licenceEntitlements({ late_payment: 0 }, FOUNDING as any)).toEqual(FOUNDING_KEYS);
    expect(licenceEntitlements({ late_payment: 1 }, FOUNDING as any)).toEqual([]);
  });

  it("the purchase time is never rewritten", async () => {
    h = await start();
    const o = await paid(h, h.anonymous());
    expect(() => h!.db.prepare("UPDATE orders SET confirmed_at = confirmed_at + 1000 WHERE id = ?").run(o.orderId)).toThrow(/never rewritten/);
  });

  it("old licences without ent/pat still verify; any other unknown claim is malformed; a skin key alone unlocks nothing", async () => {
    const { privateKey } = generateKeyPairSync("ed25519");
    const s = licenseSigner("test-old", privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    const old = signLicense(s, { lic: "lic_AAAAAAAAAAAAAAAA", prod: "fixture-quasar-shell", ed: "unleashed", typ: "perpetual", pref: "HCG-OLD", iat: 1, nbf: 1, exp: null, upd: { policy: "all", major: null }, mode: "test" });
    const keysOf = { "test-old": s.publicKey };
    const opts = { keys: keysOf, now: Date.now(), acceptTest: true, ...PRODUCT };
    expect(verifyLicense(old, opts).valid).toBe(true);
    expect(() => signLicense(s, { lic: "lic_AAAAAAAAAAAAAAAA", prod: "x", ed: null, typ: "perpetual", pref: "r", iat: 1, nbf: 1, exp: null, upd: { policy: "all", major: null }, mode: "test", ent: ["Bad Key"] })).toThrow();
    // A hand-made payload with an unknown claim, correctly signed, is still refused.
    const { sign } = await import("node:crypto");
    const extra = Buffer.from(JSON.stringify({ ...storedLicensePayload(old), skin: "pip" })).toString("base64url");
    const forged = `HCGL1.${extra}.${sign(null, Buffer.from("HCGL1." + extra), s.privateKey).toString("base64url")}`;
    expect(verifyLicense(forged, opts)).toEqual({ valid: false, reason: "malformed" });
    // The entitlement keys belong to the licence of one product: they do not make it valid for another.
    const withEnt = signLicense(s, { ...storedLicensePayload(old), ent: FOUNDING_KEYS, pat: 1 } as any);
    expect(verifyLicense(withEnt, { ...opts, product: "hcg-lifeos", edition: null })).toEqual({ valid: false, reason: "wrong_product" });
  });
});

describe("eligibility survives claiming, recovery and re-issue", () => {
  it("recovery and claiming re-deliver the stored token byte for byte", async () => {
    h = await start();
    const g = h.anonymous();
    const o = await paid(h, g, FOUNDING, "carol@example.test");
    const carol = await h.signIn({ sub: "user-carol", email: "carol@example.test" });
    const k = await body(await carol.post("/api/v1/recovery/start", { email: "carol@example.test" }));
    const code = /\n {4}(\d{8})\n/.exec(capturedMail(h.cfg, h.db, "carol@example.test")[0]!.body)![1]!;
    expect((await carol.post("/api/v1/recovery/verify", { challengeId: k.challengeId, code })).status).toBe(200);
    const recovered = await body(await carol.get("/api/v1/recovery/purchases"));
    expect(recovered.purchases.map((x: Json) => x.orderId)).toEqual([o.orderId]);
    expect((await body(await carol.get(`/api/v1/orders/${o.orderId}`))).licence.token).toBe(o.token);
    expect((await carol.post("/api/v1/claims", { consent: true, consentVersion: "claim-consent-2026-12-13" })).status).toBe(200);
    expect((await body(await carol.get(`/api/v1/orders/${o.orderId}`))).licence.token).toBe(o.token);
  });

  it("a re-issue under a new key keeps lic, pref, pat and ent; a refund revokes every copy; the replaced token is archived", async () => {
    h = await start();
    const c = h.anonymous();
    const o = await paid(h, c);
    const oldKeys = await keys(c);
    const { privateKey } = generateKeyPairSync("ed25519");
    const next = licenseSigner("test-next", privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    h.clock.advance(3600);
    const re = h.app.guest.reissue(o.orderId, "key-rotation", next)!;
    const before = payloadOf(check(o.token, oldKeys, h));
    const after = payloadOf(check(re.token, { ...oldKeys, "test-next": next.publicKey }, h));
    for (const f of ["lic", "pref", "pat", "ent", "prod", "ed", "typ", "upd", "nbf", "exp", "mode"] as const) expect(after[f]).toEqual(before[f]);
    expect(after.kid).toBe("test-next");
    expect(after.iat).toBeGreaterThan(before.iat);
    // The old token still verifies with the retired key; the customer now receives the new one.
    expect(check(o.token, oldKeys, h).valid).toBe(true);
    expect((await body(await c.get(`/api/v1/orders/${o.orderId}`))).licence.token).toBe(re.token);
    expect((h.db.prepare("SELECT token FROM licence_reissues WHERE licence_id = ?").get(before.lic) as { token: string }).token).toBe(o.token);
    expect(() => h!.db.prepare("DELETE FROM licence_reissues").run()).toThrow(/append-only/);
    // A full refund: both copies are on the signed list, so both are refused once it is seen.
    await h.app.guest.simulated!.act(prOf(h, o.orderId), "refund");
    const list = await body(await c.get("/api/public/v1/licences/revocations"));
    const revoked = new Set<string>(list.revoked);
    expect(revoked.has(before.lic)).toBe(true);
    expect(check(o.token, oldKeys, h, revoked)).toEqual({ valid: false, reason: "revoked" });
    expect(check(re.token, { ...oldKeys, "test-next": next.publicKey }, h, revoked)).toEqual({ valid: false, reason: "revoked" });
    expect((await body(await c.get(`/api/v1/orders/${o.orderId}`))).licence).toBeNull();
    // A revoked licence is not re-issued.
    expect(h.app.guest.reissue(o.orderId, "key-rotation", next)).toBeNull();
  });

  it("a founding licence issued without ent/pat (before this change) is re-issued with them, taken from the order", async () => {
    h = await start();
    const c = h.anonymous();
    const o = await paid(h, c);
    // Simulate a licence issued by the earlier Store: same order, no ent/pat.
    const p = storedLicensePayload(o.token);
    const { ent: _e, pat: _p, v: _v, kid: _k, iss: _i, ...older } = p;
    const legacy = signLicense(h.app.guest.signer!, older);
    h.db.prepare("UPDATE licences SET token = ? WHERE id = ?").run(legacy, p.lic);
    expect(storedLicensePayload(legacy).ent).toBeUndefined();
    const re = h.app.guest.reissue(o.orderId, "format-migration")!;
    const after = payloadOf(check(re.token, await keys(c), h));
    expect(after.ent).toEqual(FOUNDING_KEYS);
    expect(after.pat).toBe(p.pat);
    expect(after.lic).toBe(p.lic);
  });
});

describe("verification keys and the revocation list", () => {
  function keyFile(keys: unknown[]) {
    const dir = mkdtempSync(join(tmpdir(), "hcg-keys-"));
    const f = join(dir, "keys.json");
    writeFileSync(f, JSON.stringify({ keys }));
    return f;
  }
  const publicOf = (kid: string, status: string) => {
    const { publicKey } = generateKeyPairSync("ed25519");
    const j = publicKey.export({ format: "jwk" }) as { x: string };
    return { kid, kty: "OKP", crv: "Ed25519", x: j.x, status };
  };

  it("lists the current signer and every other key still valid (retired, next), with their status", async () => {
    const retired = publicOf("test-2026-1", "retired");
    const next = publicOf("test-2027-2", "next");
    h = await start({ env: { HCG_STORE_LICENSE_VERIFICATION_KEYS_FILE: keyFile([retired, next]) } });
    const doc = await body(await h.anonymous().get("/api/public/v1/licences/keys"));
    expect(doc.format).toBe("hcg.license-keys/1");
    expect(doc.keys.map((k: Json) => [k.kid, k.status])).toEqual([[h.app.guest.signer!.kid, "current"], ["test-2026-1", "retired"], ["test-2027-2", "next"]]);
    for (const k of doc.keys) {
      expect(k).toMatchObject({ kty: "OKP", crv: "Ed25519", use: "sig", alg: "EdDSA" });
      expect(k.d).toBeUndefined();
    }
  });

  it("refuses a private key, a duplicate kid, two next keys, and test keys outside test mode", () => {
    const env = { ...process.env, ...GUEST_ENV, HCG_STORE_MODE: "test" } as Record<string, string>;
    const { privateKey } = generateKeyPairSync("ed25519");
    const priv = { ...(privateKey.export({ format: "jwk" }) as object), kid: "test-x", status: "retired" };
    expect(() => parseStoreConfig({ ...env, HCG_STORE_LICENSE_VERIFICATION_KEYS_FILE: keyFile([priv]) })).toThrow(/VERIFICATION_KEYS_FILE/);
    expect(() => parseStoreConfig({ ...env, HCG_STORE_LICENSE_VERIFICATION_KEYS_FILE: keyFile([publicOf("test-a", "retired"), publicOf("test-a", "retired")]) })).toThrow(/twice/);
    expect(() => parseStoreConfig({ ...env, HCG_STORE_LICENSE_VERIFICATION_KEYS_FILE: keyFile([publicOf("test-a", "next"), publicOf("test-b", "next")]) })).toThrow(/one next key/);
    // Outside test mode a "test-" key is refused (the config throws on other production problems too, so match this one).
    expect(() => parseStoreConfig({ ...process.env, HCG_STORE_MODE: "production", HCG_STORE_LICENSE_VERIFICATION_KEYS_FILE: keyFile([publicOf("test-a", "retired")]) } as Record<string, string>)).toThrow(/cannot be published outside test mode/);
  });

  it("the list is signed by the current key, and its issue time always increases, even if the server clock goes back", async () => {
    h = await start();
    const c = h.anonymous();
    const k = await keys(c);
    const a = await body(await c.get("/api/public/v1/licences/revocations"));
    const b = await body(await c.get("/api/public/v1/licences/revocations")); // same millisecond
    h.clock.advance(-3600); // the clock is corrected backwards
    const d = await body(await c.get("/api/public/v1/licences/revocations"));
    const times = [a, b, d].map((x) => Date.parse(x.issued_at));
    expect(times[1]).toBeGreaterThan(times[0]!);
    expect(times[2]).toBeGreaterThan(times[1]!);
    for (const list of [a, b, d]) {
      const { signature, ...signed } = list;
      expect(list.kid).toBe(h.app.guest.signer!.kid);
      expect(verify(null, Buffer.from(JSON.stringify(signed)), k[list.kid]!, Buffer.from(signature, "base64url"))).toBe(true);
    }
    // The request needs nothing from the app: no cookie, identifier or licence id.
    const plain = await fetch(h.origin + "/api/public/v1/licences/revocations");
    expect(plain.status).toBe(200);
    expect(plain.headers.get("set-cookie")).toBeNull();
  });
});

describe("ecosystem entitlements (pip.*) and permanent purchase evidence", () => {
  it("defines the Founding Player keys once; pip.* is an ecosystem namespace of <character>.<cosmetic>.<generation>", () => {
    // Keys are never removed or renamed: licences already issued carry them for life.
    for (const k of FOUNDING_KEYS) expect(ENTITLEMENT_KEYS.some((d) => d.key === k)).toBe(true);
    expect(ENTITLEMENT_KEYS.find((d) => d.key === "pip.founding-player.2026")).toMatchObject({ scope: "ecosystem" });
    expect(ECOSYSTEM_KEY.test("pip.founding-player.2026")).toBe(true);
    for (const bad of ["pip.founding-player", "pip.Founding.2026", "pip.lifeos-skin.2026.x", "pip..2026"]) expect(ECOSYSTEM_KEY.test(bad)).toBe(false);
    const live = { centralProductId: "hcg.lifeos", testOnly: false };
    expect(entitlementKeyProblem("pip.founding-player.2026", live)).toBeNull();
    expect(entitlementKeyProblem("lifeos.founding-player", live)).toBeNull();
    // No offer mints a key that is not defined, and a product key stays with its product.
    expect(entitlementKeyProblem("pip.gold-hat.2027", live)).toMatch(/not a defined/);
    expect(entitlementKeyProblem("lifeos.founding-player", { centralProductId: "hcg.clarity", testOnly: false })).toMatch(/belongs to hcg.lifeos/);
  });

  it("refuses an offer that carries an undefined key", async () => {
    const rogue = { ...FOUNDING, id: "fixture-rogue-test", licence: { ...FOUNDING.licence, entitlements: ["pip.free-hat.2026"] } };
    await expect(startHarness({ extraOffers: [rogue], env: GUEST_ENV })).rejects.toThrow(/not a defined entitlement key/);
  });

  it("claiming carries the licence's keys into the central grant; a refund revokes it centrally", async () => {
    const sent: Json[] = [];
    const grantFetch = (async (_u: unknown, init?: RequestInit) => {
      const b = JSON.parse(String(init?.body));
      sent.push(b);
      return new Response(JSON.stringify({ purchase_id: b.purchase_id, status: b.action === "revoke" ? "revoked" : "active", revision: b.revision, replayed: false }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    h = await start({ env: { HCG_STORE_GRANT_API_URL: "https://hcg.test/api/public/store/v1/entitlements", HCG_STORE_GRANT_CREDENTIAL: "test-credential-0123456789abcdefghijklmnop" }, grantFetch });
    const o = await paid(h, h.anonymous(), FOUNDING, "dana@example.test");
    const dana = await h.signIn({ sub: "user-dana", email: "dana@example.test" });
    const k = await body(await dana.post("/api/v1/recovery/start", { email: "dana@example.test" }));
    const code = /\n {4}(\d{8})\n/.exec(capturedMail(h.cfg, h.db, "dana@example.test")[0]!.body)![1]!;
    await dana.post("/api/v1/recovery/verify", { challengeId: k.challengeId, code });
    expect((await dana.post("/api/v1/claims", { consent: true, consentVersion: "claim-consent-2026-12-13" })).status).toBe(200);
    await h.outbox.deliver();
    const grant = sent.find((b) => b.action === "grant")!;
    expect(grant).toMatchObject({ sub: "user-dana", product_id: "fixture.quasar.shell", entitlements: [...FOUNDING_KEYS].sort() });
    // The grant starts at the purchase time, the same instant as the licence's pat.
    expect(Date.parse(grant.starts_at) / 1000).toBe(storedLicensePayload(o.token).pat);
    await h.app.guest.simulated!.act(prOf(h, o.orderId), "refund");
    await h.outbox.deliver();
    expect(sent.find((b) => b.action === "revoke")).toMatchObject({ purchase_id: grant.purchase_id, reason: "refund" });
  });

  it("keeps the founding order's evidence and licence record: never deleted, never rewritten; the email stays erasable", async () => {
    h = await start();
    const o = await paid(h, h.anonymous());
    const db = h.db;
    expect(() => db.prepare("DELETE FROM orders WHERE id = ?").run(o.orderId)).toThrow(/evidence is kept/);
    expect(() => db.prepare("UPDATE orders SET offer_id = 'x' WHERE id = ?").run(o.orderId)).toThrow(/never rewritten/);
    expect(() => db.prepare("UPDATE orders SET reference = 'x' WHERE id = ?").run(o.orderId)).toThrow(/never rewritten/);
    expect(() => db.prepare("DELETE FROM licences").run()).toThrow(/records are kept/);
    expect(() => db.prepare("UPDATE licences SET order_id = 'x'").run()).toThrow(/never rewritten/);
    // Status changes (refunds, disputes) still work, and the sealed email address can still be erased.
    await h.app.guest.simulated!.act(prOf(h, o.orderId), "refund");
    expect((db.prepare("SELECT status FROM orders WHERE id = ?").get(o.orderId) as Json).status).toBe("refunded");
    expect(() => db.prepare("UPDATE guest_customers SET email_sealed = '' ").run()).not.toThrow();
  });
});
