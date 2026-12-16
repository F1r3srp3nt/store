// @vitest-environment node
/**
 * D16 qualification of the restricted canary licence (docs/LICENCE-KEY-CEREMONY.md §5), with test keys only. One test
 * per rule the founder set: production signature architecture, never unlocks LifeOS, no purchase or payment, no Founder
 * or Founding entitlements, independently identifiable, revocable through the real revocation list, complete sanitized
 * audit record. Signature acceptance is checked separately from product acceptance, before and after revocation.
 */
import { createPublicKey, generateKeyPairSync, verify, type KeyObject } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { canaryRecord, issueCanary, revokeCanary, tokenSha256 } from "../src/licence-ceremony";
import { licenseSigner, verifyLicense, type LicenseSigner } from "../src/licensing";
import { ROOT, startHarness, type Harness } from "./harness";

const WHO = { reason: "D16 qualification (test keys)", authorisedBy: "Founder (rehearsal)", performedBy: "Operator (rehearsal)" };
const CANARY = "canary.lifeos-ceremony";
const COMMERCE_TABLES = ["orders", "order_events", "store_entitlements", "licences", "simulated_payment_requests", "payment_event_receipts", "purchases", "checkout_sessions"];

let h: Harness | undefined;
afterEach(async () => {
  await h?.stop();
  h = undefined;
});

async function start(): Promise<LicenseSigner> {
  h = await startHarness({ env: { HCG_STORE_GUEST_COMMERCE: "test", HCG_STORE_GUEST_PAYMENTS: "simulated", HCG_STORE_LICENCE_CANARY: "authorized" } });
  const k = h.cfg.guestCommerce.licenseKey!;
  return licenseSigner(k.kid, k.privateKeyPem);
}
const counts = () => Object.fromEntries(COMMERCE_TABLES.map((t) => [t, (h!.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n]));
const payloadOf = (token: string) => JSON.parse(Buffer.from(token.slice("HCGL1.".length).split(".")[0]!, "base64url").toString()) as Record<string, unknown>;

/** What an application does: keys from the public key document, revocations from the signed public list. */
async function published(): Promise<{ keys: Record<string, KeyObject>; revoked: Set<string>; listVerified: boolean }> {
  const doc = (await (await fetch(h!.origin + "/api/public/v1/licences/keys")).json()) as { keys: { kid: string; kty: string; crv: string; x: string }[] };
  const keys = Object.fromEntries(doc.keys.map((k) => [k.kid, createPublicKey({ key: { kty: k.kty, crv: k.crv, x: k.x }, format: "jwk" })]));
  const list = (await (await fetch(h!.origin + "/api/public/v1/licences/revocations")).json()) as { kid: string; revoked: string[]; signature: string } & Record<string, unknown>;
  const { signature, ...body } = list;
  const listVerified = verify(null, Buffer.from(JSON.stringify(body)), keys[list.kid]!, Buffer.from(signature, "base64url"));
  return { keys, revoked: new Set(list.revoked), listVerified };
}

describe("D16 restricted canary: qualification (test keys)", () => {
  it("uses the production signature architecture: verifies with the published key document, like any licence", async () => {
    const signer = await start();
    const now = h!.clock.now();
    const c = issueCanary(h!.db, signer, h!.app.deps.registry, { enabled: true, mode: "test" }, { product: CANARY, ttlSeconds: 3600, ...WHO }, now);
    const { keys } = await published();
    expect(c.token.startsWith("HCGL1.")).toBe(true);
    expect(payloadOf(c.token)).toMatchObject({ v: 1, kid: signer.kid, iss: expect.any(String) });
    // Signature acceptance, on its own: valid for its own (non-sellable) product id.
    expect(verifyLicense(c.token, { keys, now, product: CANARY, edition: null, acceptTest: true })).toMatchObject({ valid: true });
  });

  it("never unlocks LifeOS: the signature verifies, the product does not match", async () => {
    const signer = await start();
    const now = h!.clock.now();
    const c = issueCanary(h!.db, signer, h!.app.deps.registry, { enabled: true, mode: "test" }, { product: CANARY, ttlSeconds: 3600, ...WHO }, now);
    const { keys } = await published();
    for (const edition of [null, "standard", "founding-player"]) {
      expect(verifyLicense(c.token, { keys, now, product: "hcg-lifeos", edition, acceptTest: true })).toEqual({ valid: false, reason: "wrong_product" });
    }
  });

  it("creates no purchase, payment, order, entitlement or customer licence, and carries no Founder or Founding entitlement", async () => {
    const signer = await start();
    const before = counts();
    const c = issueCanary(h!.db, signer, h!.app.deps.registry, { enabled: true, mode: "test" }, { product: CANARY, ttlSeconds: 3600, ...WHO }, h!.clock.now());
    revokeCanary(h!.db, c.id, WHO, h!.clock.now() + 1000);
    expect(counts()).toEqual(before);
    const p = payloadOf(c.token);
    expect(p.ent).toBeUndefined();
    expect(p.pat).toBeUndefined();
    expect(JSON.stringify(p)).not.toMatch(/founder|founding/i);
    expect(canaryRecord(h!.db, c.id).grants).toEqual({ purchase: false, payment: false, entitlements: [], founder: false, foundingPlayer: false });
  });

  it("is independently identifiable: canary licence id, CANARY reference, reserved product namespace", async () => {
    const signer = await start();
    const c = issueCanary(h!.db, signer, h!.app.deps.registry, { enabled: true, mode: "test" }, { product: CANARY, ttlSeconds: 600, ...WHO }, h!.clock.now());
    expect(c.id).toMatch(/^lic_canary[A-Za-z0-9_-]{16}$/);
    expect(payloadOf(c.token)).toMatchObject({ lic: c.id, prod: CANARY, pref: "CANARY" });
  });

  it("is revoked through the real, signed revocation list; revoked it still never activates LifeOS", async () => {
    const signer = await start();
    const now = h!.clock.now();
    const c = issueCanary(h!.db, signer, h!.app.deps.registry, { enabled: true, mode: "test" }, { product: CANARY, ttlSeconds: 3600, ...WHO }, now);
    revokeCanary(h!.db, c.id, WHO, now + 1000);
    const { keys, revoked, listVerified } = await published();
    expect(listVerified).toBe(true);
    expect(revoked.has(c.id)).toBe(true);
    // Signature still verifies; once revoked, the licence is refused as "revoked" in every app (contract 1.0.0
    // verification order), including LifeOS, and also after it has expired.
    expect(verifyLicense(c.token, { keys, now: now + 2000, product: CANARY, edition: null, acceptTest: true, revoked })).toEqual({ valid: false, reason: "revoked" });
    expect(verifyLicense(c.token, { keys, now: now + 2000, product: "hcg-lifeos", edition: null, acceptTest: true, revoked })).toEqual({ valid: false, reason: "revoked" });
    expect(verifyLicense(c.token, { keys, now: now + 3_601_000, product: "hcg-lifeos", edition: null, acceptTest: true, revoked })).toEqual({ valid: false, reason: "revoked" });
    // Without the list (an app offline since issue), LifeOS still refuses it as another product: it can never activate.
    expect(verifyLicense(c.token, { keys, now: now + 2000, product: "hcg-lifeos", edition: null, acceptTest: true })).toEqual({ valid: false, reason: "wrong_product" });
  });

  it("produces a complete sanitized audit record: no token, no signature, no key; the token only as SHA-256", async () => {
    const signer = await start();
    const now = h!.clock.now();
    const c = issueCanary(h!.db, signer, h!.app.deps.registry, { enabled: true, mode: "test" }, { product: CANARY, ttlSeconds: 3600, ...WHO }, now);
    revokeCanary(h!.db, c.id, WHO, now + 1000);
    const record = canaryRecord(h!.db, c.id);
    const text = JSON.stringify(record);
    const [, sig] = c.token.slice("HCGL1.".length).split(".");
    expect(text).not.toContain(c.token);
    expect(text).not.toContain(sig!);
    expect(text).not.toMatch(/PRIVATE KEY/);
    expect(record).toMatchObject({ id: c.id, product: CANARY, state: "revoked", tokenSha256: tokenSha256(c.token), auditChain: { brokenAt: null } });
    expect(record.audit.map((a) => [a.action, a.authorisedBy, a.performedBy])).toEqual([
      ["canary.issued", WHO.authorisedBy, WHO.performedBy],
      ["canary.revoked", WHO.authorisedBy, WHO.performedBy],
    ]);
    expect((record.audit[0]!.detail as { tokenSha256: string }).tokenSha256).toBe(tokenSha256(c.token));
    // Nothing in the whole audit table holds the token or its signature.
    const all = JSON.stringify(h!.db.prepare("SELECT * FROM licence_ceremony_audit").all());
    expect(all).not.toContain(sig!);
  });

  it("can never be a sellable product: catalogue, offer and draft product ids cannot hold the canary namespace", async () => {
    await start();
    const reg = h!.app.deps.registry;
    expect(reg.catalogue.products.some((p) => p.id.startsWith("canary") || p.slug.startsWith("canary"))).toBe(false);
    expect(reg.offers.some((o) => o.productId.startsWith("canary"))).toBe(false);
    // Product and offer ids are kebab-case: a dot is refused, so "canary.<name>" can never be a Store product.
    const kebab = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
    expect(kebab.test(CANARY)).toBe(false);
  });

  it("the operator CLI issues, records, revokes and records again; only `issue` prints the token, nothing prints a key", () => {
    const { privateKey } = generateKeyPairSync("ed25519");
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const env = {
      ...process.env, HCG_STORE_MODE: "test", HCG_STORE_DATA_DIR: mkdtempSync(join(tmpdir(), "hcg-canary-cli-")),
      HCG_STORE_LICENSE_SIGNING_KEY: pem, HCG_STORE_LICENSE_KEY_ID: "test-lic-canary-cli", HCG_STORE_LICENCE_CANARY: "authorized",
    };
    const b64 = (s: string) => Buffer.from(s).toString("base64");
    const who = ["--reason-b64", b64(WHO.reason), "--authorised-by-b64", b64(WHO.authorisedBy), "--performed-by-b64", b64(WHO.performedBy)];
    const run = (args: string[]) => {
      const out = execFileSync(join(ROOT, "node_modules/.bin/tsx"), [join(ROOT, "server/src/licence-canary-cli.ts"), ...args], { env, cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      expect(out).not.toMatch(/PRIVATE KEY/);
      return JSON.parse(out.trim().split("\n").pop()!) as Record<string, any>;
    };
    const issued = run(["issue", "--product", CANARY, "--ttl-hours", "1", ...who]);
    expect(issued.token).toMatch(/^HCGL1\./);
    expect(issued.issued.tokenSha256).toBe(tokenSha256(issued.token));
    const id = issued.issued.id as string;
    const active = run(["record", "--id", id]);
    expect(JSON.stringify(active)).not.toContain(issued.token);
    expect(active.record.state).toBe("active");
    run(["revoke", "--id", id, ...who]);
    const revoked = run(["record", "--id", id]);
    expect(revoked.record).toMatchObject({ state: "revoked", tokenSha256: issued.issued.tokenSha256, auditChain: { rows: 2, brokenAt: null } });
    expect(JSON.stringify(run(["list"]))).not.toContain(issued.token);
  });
});
