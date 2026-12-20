// @vitest-environment node
/**
 * Production revocation infrastructure (founder directive "Commercial Release Authority" §6, 20 Dec 2026; LifeOS
 * REVOCATION-ENDPOINT-QUALIFICATION E-1, E-2, E-3, E-8; docs/REVOCATION-ENDPOINTS.md). Store-side qualification of
 * GET /api/public/v1/licences/keys and GET /api/public/v1/licences/revocations, with rehearsal keys only:
 *   - what each endpoint depends on (served only with a configured signing key; 404 otherwise);
 *   - public-key identity and fingerprint;
 *   - signed revocation-list authenticity (verifies with the published key; any change breaks it);
 *   - exactly the revoked licence ids, nothing else;
 *   - server-side caching headers;
 *   - issued_at: after a revocation, strictly increasing, and across a restart (persisted).
 * Client-side refresh, outage behaviour and recovery are LifeOS's (its own qualification).
 */
import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fingerprintOf, issueCanary, issueVerificationLicence, revokeCanary, revokeVerificationLicence } from "../src/licence-ceremony";
import { licenseSigner, type LicenseSigner } from "../src/licensing";
import { startHarness, type Harness } from "./harness";

const WHO = { reason: "Revocation endpoint qualification (rehearsal)", authorisedBy: "Founder (rehearsal)", performedBy: "Operator (rehearsal)" };
const KEYS = "/api/public/v1/licences/keys";
const LIST = "/api/public/v1/licences/revocations";

let h: Harness | undefined;
const dirs: string[] = [];
afterEach(async () => {
  await h?.stop();
  h = undefined;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const pem = () => generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString();
async function start(env: Record<string, string> = {}, opts: { shippedCatalogue?: boolean } = {}): Promise<LicenseSigner | null> {
  h = await startHarness({ shippedCatalogue: opts.shippedCatalogue ?? true, env });
  const k = h.cfg.guestCommerce.licenseKey;
  return k ? licenseSigner(k.kid, k.privateKeyPem) : null;
}
const get = (path: string) => fetch(h!.origin + path);
type List = { format: string; kid: string; issued_at: string; revoked: string[]; signature: string };
const list = async () => (await (await get(LIST)).json()) as List;
const keyDoc = async () => (await (await get(KEYS)).json()) as { format: string; keys: { kid: string; kty: string; crv: string; x: string; status: string; use: string; alg: string }[] };
const keyOf = (k: { kty: string; crv: string; x: string }) => createPublicKey({ key: { kty: k.kty, crv: k.crv, x: k.x }, format: "jwk" });

describe("what each public licence endpoint depends on", () => {
  it("both answer 404 without a configured signing key (as before the production key ceremony), whatever else is on", async () => {
    // No key and guest commerce off (the production configuration before the ceremony), then guest commerce on
    // in test mode with issuance deferred (no key either): the endpoints answer 404 in both, so 404 alone does not
    // say whether the build or the key is missing.
    for (const env of [{} as Record<string, string>, { HCG_STORE_GUEST_COMMERCE: "test", HCG_STORE_GUEST_PAYMENTS: "simulated", HCG_STORE_LICENCE_ISSUANCE: "deferred-until-release" }]) {
      const signer = await start(env);
      expect(signer, JSON.stringify(env)).toBeNull();
      for (const p of [KEYS, LIST]) {
        const r = await get(p);
        expect(r.status, p).toBe(404);
        expect(((await r.json()) as { error: { code: string } }).error.code).toBe("not_found");
      }
      await h!.stop();
      h = undefined;
    }
  });
  it("both are served with a signing key, even with guest commerce off: they depend on the key, not on sales", async () => {
    const signer = await start({ HCG_STORE_LICENSE_SIGNING_KEY: pem(), HCG_STORE_LICENSE_KEY_ID: "hcg-store-lic-rehearsal" });
    expect(signer).not.toBeNull();
    expect(h!.cfg.guestCommerce.enabled).toBe(false);
    expect((await get(KEYS)).status).toBe(200);
    expect((await get(LIST)).status).toBe(200);
  });
});

describe("E-1, E-2: identity, fingerprint and authenticity", () => {
  it("publishes the signing key under its kid; its fingerprint is the ceremony's; the list is signed by it and any change breaks it", async () => {
    const signer = (await start({ HCG_STORE_LICENSE_SIGNING_KEY: pem(), HCG_STORE_LICENSE_KEY_ID: "hcg-store-lic-rehearsal" }))!;
    const doc = await keyDoc();
    expect(doc.format).toBe("hcg.license-keys/1");
    const current = doc.keys.filter((k) => k.status === "current");
    expect(current.map((k) => [k.kid, k.kty, k.crv, k.use, k.alg])).toEqual([["hcg-store-lic-rehearsal", "OKP", "Ed25519", "sig", "EdDSA"]]);
    // The fingerprint the ceremony prints (SHA-256 of the raw Ed25519 public key, hex in groups of four).
    const fp = fingerprintOf(keyOf(current[0]!));
    expect(fp).toBe(fingerprintOf(signer.publicKey));
    expect(fp).toMatch(/^([0-9a-f]{4} ){15}[0-9a-f]{4}$/);
    // No private material in the key document.
    expect(JSON.stringify(doc)).not.toMatch(/"d"\s*:/);
    const l = await list();
    expect(l.format).toBe("hcg.license-revocations/1");
    expect(l.kid).toBe("hcg-store-lic-rehearsal");
    const { signature, ...unsigned } = l;
    const pub = keyOf(current[0]!);
    expect(verify(null, Buffer.from(JSON.stringify(unsigned)), pub, Buffer.from(signature, "base64url"))).toBe(true);
    for (const tampered of [{ ...unsigned, revoked: ["lic_injected"] }, { ...unsigned, issued_at: "2099-01-01T00:00:00.000Z" }, { ...unsigned, kid: "other" }]) {
      expect(verify(null, Buffer.from(JSON.stringify(tampered)), pub, Buffer.from(signature, "base64url"))).toBe(false);
    }
    // Another key does not verify it.
    expect(verify(null, Buffer.from(JSON.stringify(unsigned)), generateKeyPairSync("ed25519").publicKey, Buffer.from(signature, "base64url"))).toBe(false);
  });
});

describe("E-3: exactly the revoked licence ids, nothing else", () => {
  it("lists revoked canary and verification licences (and order licences), never unrevoked ones, with no other data", async () => {
    const signer = (await start({ HCG_STORE_GUEST_COMMERCE: "test", HCG_STORE_GUEST_PAYMENTS: "simulated", HCG_STORE_LICENCE_CANARY: "authorized", HCG_STORE_VERIFICATION_LICENCE: "authorized" }))!;
    const reg = h!.app.deps.registry;
    const t = h!.clock.now();
    // There is never more than one unrevoked canary: issue one, revoke it, then issue the one that stays active.
    const gone = issueCanary(h!.db, signer, reg, { enabled: true, mode: "test" }, { product: "canary.lifeos-ceremony", ttlSeconds: 3600, ...WHO }, t);
    const v = issueVerificationLicence(h!.db, signer, reg, { enabled: true, mode: "test" }, { product: "hcg-lifeos", revokeWithinHours: 24, ...WHO }, t);
    expect((await list()).revoked).toEqual([]);
    revokeCanary(h!.db, gone.id, WHO, t + 1000);
    const kept = issueCanary(h!.db, signer, reg, { enabled: true, mode: "test" }, { product: "canary.lifeos-ceremony", ttlSeconds: 3600, ...WHO }, t + 1500);
    revokeVerificationLicence(h!.db, v.id, WHO, t + 2000);
    const l = await list();
    expect(Object.keys(l).sort()).toEqual(["format", "issued_at", "kid", "revoked", "signature"]);
    expect(l.revoked).toEqual([gone.id, v.id].sort());
    expect(l.revoked).not.toContain(kept.id);
    // Exactly what the Store's revocation records hold (order licences, canaries, verification licences).
    const fromDb = (h!.db.prepare(
      "SELECT id FROM licences WHERE revoked_at IS NOT NULL UNION SELECT id FROM licence_canaries WHERE revoked_at IS NOT NULL UNION SELECT id FROM verification_licences WHERE revoked_at IS NOT NULL",
    ).all() as { id: string }[]).map((r) => r.id).sort();
    expect(l.revoked).toEqual(fromDb);
    // Ids only: no token, name, email, order or reason.
    expect(JSON.stringify(l)).not.toMatch(/HCGL1\.|@|ord_|reason/);
  });
});

describe("E-8: caching and issued_at", () => {
  it("serves both with public, 5-minute caching and open CORS; issued_at follows a revocation and only ever increases", async () => {
    const signer = (await start({ HCG_STORE_GUEST_COMMERCE: "test", HCG_STORE_GUEST_PAYMENTS: "simulated", HCG_STORE_LICENCE_CANARY: "authorized" }))!;
    for (const p of [KEYS, LIST]) {
      const r = await get(p);
      expect(r.headers.get("cache-control"), p).toBe("public, max-age=300");
      expect(r.headers.get("access-control-allow-origin"), p).toBe("*");
      expect(r.headers.get("content-type"), p).toMatch(/^application\/json/);
    }
    const c = issueCanary(h!.db, signer, h!.app.deps.registry, { enabled: true, mode: "test" }, { product: "canary.lifeos-ceremony", ttlSeconds: 3600, ...WHO }, h!.clock.now());
    h!.clock.advance(60);
    const revokedAt = h!.clock.now();
    revokeCanary(h!.db, c.id, WHO, revokedAt);
    const a = await list();
    expect(a.revoked).toContain(c.id);
    expect(Date.parse(a.issued_at)).toBeGreaterThanOrEqual(revokedAt);
    // Same instant, and a clock that goes back: still strictly later than the list already served.
    const b = await list();
    h!.clock.advance(-3600);
    const d = await list();
    expect(Date.parse(b.issued_at)).toBeGreaterThan(Date.parse(a.issued_at));
    expect(Date.parse(d.issued_at)).toBeGreaterThan(Date.parse(b.issued_at));
  });

  it("issued_at keeps increasing across a restart on the same database", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hcg-store-revocation-clock-"));
    dirs.push(dir);
    const env = { HCG_STORE_DATA_DIR: dir, HCG_STORE_LICENSE_SIGNING_KEY: pem(), HCG_STORE_LICENSE_KEY_ID: "hcg-store-lic-rehearsal" };
    await start(env);
    h!.clock.advance(24 * 3600);
    const before = await list();
    await h!.stop();
    // The new process's clock is earlier than the last list served (harness clock restarts at its default).
    await start(env);
    expect(h!.clock.now()).toBeLessThan(Date.parse(before.issued_at));
    const after = await list();
    expect(Date.parse(after.issued_at)).toBeGreaterThan(Date.parse(before.issued_at));
  });
});
