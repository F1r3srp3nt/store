// @vitest-environment node
// LC-F27: the non-commercial verification licence (licence-ceremony.ts, docs/LC-F27-VERIFICATION-LICENCE.md). A
// production-shaped hcg-lifeos licence for an HCG-controlled Mac: issued only with every lock in place, never tied to
// an order or payment, revoked into the signed revocation list, kept forever. Rehearsal keys only.
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ConfigError, parseStoreConfig } from "../src/config";
import {
  issueVerificationLicence, listVerificationLicences, revokeVerificationLicence, verificationLicenceRecord, verifyCeremonyAudit,
  VERIFICATION_LICENCE_PRODUCTS,
} from "../src/licence-ceremony";
import { licenseSigner, verifyLicense } from "../src/licensing";
import { ROOT, startHarness, type Harness } from "./harness";

const WHO = { reason: "LC-F27 verification rehearsal", authorisedBy: "Founder (rehearsal)", performedBy: "Operator (rehearsal)" };
const KEY = Buffer.alloc(32, 7).toString("base64");
const prod = (env: Record<string, string>) => () => parseStoreConfig({ HCG_STORE_PUBLIC_ORIGIN: "https://store.example.test", HCG_STORE_SECRET_KEY: KEY, ...env });
const ON = { enabled: true, mode: "live" as const };
const payloadOf = (token: string) => JSON.parse(Buffer.from(token.slice(6).split(".")[0]!, "base64url").toString());

/** Commercial tables a verification licence must never touch. */
const COMMERCIAL = ["orders", "order_events", "licences", "store_entitlements", "guest_download_grants", "guest_customers", "purchase_sessions", "simulated_payment_requests", "payment_event_receipts", "hcg_payments_checkouts", "central_grants", "purchases", "test_entitlements", "verification_links", "verification_audit"];

let h: Harness | undefined;
afterEach(async () => {
  await h?.stop();
  h = undefined;
});

/** A harness whose signer has a production-shaped key id (as after the ceremony), so mode "live" is accepted. */
async function start(extra: Record<string, string> = {}) {
  const { privateKey } = generateKeyPairSync("ed25519");
  // The shipped catalogue (it lists hcg-lifeos), no offers: nothing here can be bought.
  h = await startHarness({ shippedCatalogue: true, env: {
    HCG_STORE_LICENSE_SIGNING_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    HCG_STORE_LICENSE_KEY_ID: "hcg-store-lic-rehearsal",
    HCG_STORE_VERIFICATION_LICENCE: "authorized",
    ...extra,
  } });
  const k = h.cfg.guestCommerce.licenseKey!;
  return licenseSigner(k.kid, k.privateKeyPem);
}
const registry = () => h!.app.deps.registry;
const counts = () => Object.fromEntries(COMMERCIAL.map((t) => [t, (h!.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n]));

describe("LC-F27 verification licence: configuration", () => {
  it("is off by default; outside test mode it needs the founder's approval and the signing key", () => {
    expect(parseStoreConfig({ HCG_STORE_MODE: "test" }).guestCommerce.licenceVerification).toBe(false);
    expect(parseStoreConfig({ HCG_STORE_MODE: "test", HCG_STORE_VERIFICATION_LICENCE: "authorized" }).guestCommerce.licenceVerification).toBe(true);
    let err: ConfigError | undefined;
    try {
      prod({ HCG_STORE_VERIFICATION_LICENCE: "authorized" })();
    } catch (e) {
      err = e as ConfigError;
    }
    expect(err!.problems.join("\n")).toMatch(/HCG_STORE_VERIFICATION_LICENCE_APPROVED=founder-approved/);
    expect(err!.problems.join("\n")).toMatch(/production licence signing key/);
    expect(() => prod({ HCG_STORE_VERIFICATION_LICENCE: "yes" })()).toThrow(ConfigError);
    // A test key is never accepted outside test mode, so a production verification licence needs the ceremony's key.
    const { privateKey } = generateKeyPairSync("ed25519");
    try {
      prod({ HCG_STORE_VERIFICATION_LICENCE: "authorized", HCG_STORE_VERIFICATION_LICENCE_APPROVED: "founder-approved", HCG_STORE_LICENSE_KEY_ID: "test-lic-1", HCG_STORE_LICENSE_SIGNING_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString() })();
    } catch (e) {
      err = e as ConfigError;
    }
    expect(err!.problems.join("\n")).toMatch(/"test-" licence key cannot be used outside test mode/);
  });
});

describe("LC-F27 verification licence", () => {
  it("signs one production hcg-lifeos licence with no edition, entitlement or purchase, which a production build accepts; revocation publishes it", async () => {
    const signer = await start();
    const now = h!.clock.now();
    const before = counts();
    const v = issueVerificationLicence(h!.db, signer, registry(), ON, { product: "hcg-lifeos", revokeWithinHours: 72, ...WHO }, now);
    expect(v.id).toMatch(/^lic_hcgverify[A-Za-z0-9_-]{16}$/);

    // What LifeOS 1.0 checks: authentic, live, for hcg-lifeos, not revoked. Test licences are not accepted (acceptTest false).
    const keys = { [signer.kid]: signer.publicKey };
    const check = verifyLicense(v.token, { keys, now, product: "hcg-lifeos", edition: null, acceptTest: false });
    expect(check.valid).toBe(true);
    const p = payloadOf(v.token);
    expect(p).toMatchObject({ prod: "hcg-lifeos", ed: null, typ: "perpetual", pref: "HCG-VERIFICATION", mode: "live", exp: null, kid: "hcg-store-lic-rehearsal", upd: { policy: "same-major", major: 1 } });
    expect(p.ent).toBeUndefined(); // no Founding
    expect(p.pat).toBeUndefined(); // no purchase time
    expect(verifyLicense(v.token, { keys, now, product: "hcg-mail", edition: null, acceptTest: false })).toEqual({ valid: false, reason: "wrong_product" });

    // Never an order, payment, licence row, entitlement, grant or download.
    expect(counts()).toEqual(before);

    // One at a time; even after the revoke-by time it stays the one until revoked.
    expect(() => issueVerificationLicence(h!.db, signer, registry(), ON, { product: "hcg-lifeos", revokeWithinHours: 1, ...WHO }, now + 80 * 3600_000)).toThrow(/not revoked yet/);
    expect(listVerificationLicences(h!.db, now + 80 * 3600_000)[0]!.state).toBe("overdue-for-revocation");

    // Revocation: listed in the signed list (and the list's signature verifies with the published key).
    const list = async () => (await (await fetch(h!.origin + "/api/public/v1/licences/revocations")).json()) as { revoked: string[]; signature: string; kid: string };
    expect((await list()).revoked).not.toContain(v.id);
    revokeVerificationLicence(h!.db, v.id, { ...WHO, reason: "LC-F27 verification complete" }, now + 3600_000);
    const signed = await list();
    expect(signed.revoked).toContain(v.id);
    const { signature, ...body } = signed;
    expect(verify(null, Buffer.from(JSON.stringify(body)), signer.publicKey, Buffer.from(signature, "base64url"))).toBe(true);
    // An application holding that list refuses the licence.
    expect(verifyLicense(v.token, { keys, now, product: "hcg-lifeos", edition: null, acceptTest: false, revoked: new Set(signed.revoked) })).toEqual({ valid: false, reason: "revoked" });
    expect(() => revokeVerificationLicence(h!.db, v.id, WHO, now + 7200_000)).toThrow(/already revoked/);
    expect(counts()).toEqual(before);

    // The sanitized record: no token, grants nothing, nothing commercial refers to it, audit chain intact.
    const r = verificationLicenceRecord(h!.db, v.id, now + 7200_000);
    expect(JSON.stringify(r)).not.toContain(v.token);
    expect(JSON.stringify(r)).not.toContain("PRIVATE KEY");
    expect(r).toMatchObject({ state: "revoked", product: "hcg-lifeos", carries: { ent: null, pat: null, pref: "HCG-VERIFICATION", ed: null, mode: "live" }, grants: { purchase: false, payment: false, order: false, entitlements: [], founding: false, download: false }, commercialRecords: { licenceRows: 0 }, authorisedBy: WHO.authorisedBy, performedBy: WHO.performedBy });
    expect(r.audit.map((a) => a.action)).toEqual(["verification-licence.issued", "verification-licence.revoked"]);
    expect(r.auditChain).toEqual({ rows: 2, brokenAt: null });

    // Kept forever; can only be revoked, once; the audit is append-only.
    expect(() => h!.db.prepare("DELETE FROM verification_licences").run()).toThrow(/kept/);
    expect(() => h!.db.prepare("UPDATE verification_licences SET revoked_at = NULL").run()).toThrow(/only be revoked/);
    expect(() => h!.db.prepare("UPDATE verification_licences SET product_id = 'hcg-mail'").run()).toThrow(/only be revoked/);
    expect(() => h!.db.prepare("DELETE FROM licence_ceremony_audit").run()).toThrow(/append-only/);

    // After revocation another may be issued (e.g. to repeat the check); the first stays revoked and listed.
    const v2 = issueVerificationLicence(h!.db, signer, registry(), ON, { product: "hcg-lifeos", revokeWithinHours: 24, ...WHO }, now + 8000_000);
    expect(v2.id).not.toBe(v.id);
    expect((await list()).revoked).toEqual([v.id]);
    expect(verifyCeremonyAudit(h!.db)).toEqual({ rows: 3, brokenAt: null });
  });

  it("is refused without every lock: switch, names, allowed catalogue product, production key in live mode, bounded revoke-by", async () => {
    const signer = await start();
    const now = h!.clock.now();
    const issue = (over: { product?: string; hours?: number; who?: typeof WHO; settings?: typeof ON | { enabled: boolean; mode: "test" | "live" } } = {}) => () =>
      issueVerificationLicence(h!.db, signer, registry(), over.settings ?? ON, { product: over.product ?? "hcg-lifeos", revokeWithinHours: over.hours ?? 24, ...(over.who ?? WHO) }, now);
    expect(issue({ settings: { enabled: false, mode: "live" } })).toThrow(/not authorised/);
    for (const k of ["reason", "authorisedBy", "performedBy"] as const) expect(issue({ who: { ...WHO, [k]: " " } })).toThrow(new RegExp(k));
    expect(VERIFICATION_LICENCE_PRODUCTS).toEqual(["hcg-lifeos"]);
    for (const other of ["hcg-mail", "canary.hcg-lifeos", "hcg-lifeos-founding", "HCG-LIFEOS", ""]) expect(issue({ product: other })).toThrow(/only for hcg-lifeos/);
    const reg = { ...registry(), catalogue: { ...registry().catalogue, products: registry().catalogue.products.filter((p) => p.id !== "hcg-lifeos") } };
    expect(() => issueVerificationLicence(h!.db, signer, reg, ON, { product: "hcg-lifeos", revokeWithinHours: 24, ...WHO }, now)).toThrow(/not a catalogue product/);
    for (const hours of [0, 169, 1.5, Number.NaN]) expect(issue({ hours })).toThrow(/within 1 to 168 hours/);
    const testSigner = licenseSigner("test-lic-1", generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString());
    expect(() => issueVerificationLicence(h!.db, testSigner, registry(), ON, { product: "hcg-lifeos", revokeWithinHours: 24, ...WHO }, now)).toThrow(/production signer/);
    expect(listVerificationLicences(h!.db)).toHaveLength(0);
    expect(verifyCeremonyAudit(h!.db)).toEqual({ rows: 0, brokenAt: null });
    // The table itself refuses a canary product or a foreign id.
    expect(() => h!.db.prepare("INSERT INTO verification_licences (id, kid, product_id, token, issued_at, revoke_by, authorised_by, performed_by, reason) VALUES ('lic_hcgverifyx', 'k', 'canary.x', 't', 0, 1, 'a', 'b', 'c')").run()).toThrow(/CHECK/);
    expect(() => h!.db.prepare("INSERT INTO verification_licences (id, kid, product_id, token, issued_at, revoke_by, authorised_by, performed_by, reason) VALUES ('lic_other', 'k', 'hcg-lifeos', 't', 0, 1, 'a', 'b', 'c')").run()).toThrow(/CHECK/);
  });

  it("a test-mode Store issues only test licences, which a production build refuses", async () => {
    const signer = await start();
    const now = h!.clock.now();
    const v = issueVerificationLicence(h!.db, signer, registry(), { enabled: true, mode: "test" }, { product: "hcg-lifeos", revokeWithinHours: 24, ...WHO }, now);
    expect(payloadOf(v.token).mode).toBe("test");
    expect(verifyLicense(v.token, { keys: { [signer.kid]: signer.publicKey }, now, product: "hcg-lifeos", edition: null, acceptTest: false }).valid).toBe(false);
  });

  it("has no HTTP route: only the operator command issues it", async () => {
    await start();
    for (const path of ["/api/v1/verification-licences", "/api/public/v1/licences/verification", "/api/admin/v1/verification-licences"]) {
      expect((await fetch(h!.origin + path, { method: "POST" })).status).toBeGreaterThanOrEqual(400);
    }
    expect(listVerificationLicences(h!.db)).toHaveLength(0);
  });

  it("the operator command refuses when the server is not authorised; when authorised it prints the token only on issue, never a key", () => {
    const run = (args: string[], env: Record<string, string>) => {
      try {
        const out = execFileSync(join(ROOT, "node_modules/.bin/tsx"), [join(ROOT, "server/src/licence-canary-cli.ts"), ...args], { env: { ...process.env, ...env }, cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
        expect(out).not.toMatch(/PRIVATE KEY/);
        return JSON.parse(out.trim().split("\n").pop()!);
      } catch (e) {
        return JSON.parse((e as { stdout: string }).stdout.trim().split("\n").pop()!);
      }
    };
    const dataDir = mkdtempSync(join(tmpdir(), "hcg-verification-cli-"));
    const pem = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const b = (s: string) => Buffer.from(s).toString("base64");
    const env = { HCG_STORE_MODE: "test", HCG_STORE_DATA_DIR: dataDir, HCG_STORE_LICENSE_SIGNING_KEY: pem, HCG_STORE_LICENSE_KEY_ID: "test-lic-verification-cli" };
    const who = ["--reason-b64", b(WHO.reason), "--authorised-by-b64", b(WHO.authorisedBy), "--performed-by-b64", b(WHO.performedBy)];
    expect(run(["issue-verification", "--product", "hcg-lifeos", ...who], env).error).toMatch(/not authorised/);
    expect(run(["list-verification"], env)).toEqual({ verificationLicences: [] });
    const issued = run(["issue-verification", "--product", "hcg-lifeos", "--revoke-within-hours", "24", ...who], { ...env, HCG_STORE_VERIFICATION_LICENCE: "authorized" });
    expect(issued.issued.carries).toMatchObject({ prod: "hcg-lifeos", ent: null, pat: null, pref: "HCG-VERIFICATION", mode: "test" });
    const record = run(["verification-record", "--id", issued.issued.id], env);
    expect(JSON.stringify(record)).not.toContain(issued.token);
    expect(run(["revoke-verification", "--id", issued.issued.id, ...who], env).revoked.id).toBe(issued.issued.id);
    expect(run(["list-verification"], env).verificationLicences[0].state).toBe("revoked");
  });
});
