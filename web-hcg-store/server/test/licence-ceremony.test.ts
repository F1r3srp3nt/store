// @vitest-environment node
// Licence key ceremony tooling and the restricted canary (docs/LICENCE-KEY-CEREMONY.md). Test keys only.
import { createPrivateKey, generateKeyPairSync } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ConfigError, parseStoreConfig } from "../src/config";
import {
  CeremonyError, checkKeySet, generateLicenceKey, issueCanary, listCanaries, recordCeremony, recordKeyInstallation, revokeCanary,
  verificationEntry, verifyCeremonyAudit,
} from "../src/licence-ceremony";
import { licenseSigner, verifyLicense } from "../src/licensing";
import type { Registry } from "../src/registry";
import { ROOT, startHarness, type Harness } from "./harness";

const WHO = { reason: "Ceremony rehearsal (test keys)", authorisedBy: "Founder (rehearsal)", performedBy: "Operator (rehearsal)" };
const KEY = Buffer.alloc(32, 7).toString("base64");
const prod = (env: Record<string, string>) => () => parseStoreConfig({ HCG_STORE_PUBLIC_ORIGIN: "https://store.example.test", HCG_STORE_SECRET_KEY: KEY, ...env });

let h: Harness | undefined;
afterEach(async () => {
  await h?.stop();
  h = undefined;
});

describe("key generation (offline)", () => {
  it("generates a test key with a readable fingerprint and refuses production key ids without the authorised ceremony", () => {
    const k = generateLicenceKey("test-lic-2027-1");
    expect(k.privatePem).toContain("BEGIN PRIVATE KEY");
    expect(k.publicJwk).toMatchObject({ kty: "OKP", crv: "Ed25519", kid: "test-lic-2027-1" });
    expect(k.fingerprint).toMatch(/^([0-9a-f]{4} ){15}[0-9a-f]{4}$/);
    expect(() => generateLicenceKey("hcg-store-lic-2027-1")).toThrow(/production key id/);
    expect(() => generateLicenceKey("Bad Kid")).toThrow(CeremonyError);
  });

  it("the CLI writes the private key only to a new 0400 file, an encrypted backup, and prints public material only", () => {
    const dir = mkdtempSync(join(tmpdir(), "hcg-ceremony-"));
    const run = (args: string[], env: Record<string, string> = {}) => {
      try {
        return JSON.parse(execFileSync(join(ROOT, "node_modules/.bin/tsx"), [join(ROOT, "server/src/licence-keys-cli.ts"), ...args], { env: { ...process.env, ...env }, encoding: "utf8" }));
      } catch (e) {
        return JSON.parse((e as { stdout: string }).stdout); // exit code 1 with a JSON error
      }
    };
    const pass = "rehearsal passphrase 0123456789";
    const r = run(["generate", "--kid", "test-lic-2027-2", "--status", "next", "--private-out", join(dir, "next.pem"), "--backup-out", join(dir, "next.enc.pem")], { HCG_LICENCE_BACKUP_PASSPHRASE: pass });
    expect(JSON.stringify(r)).not.toContain("PRIVATE KEY");
    expect(r.publicJwk).not.toHaveProperty("d");
    expect(r.verificationEntry).not.toHaveProperty("d");
    expect(r.verificationEntry).toMatchObject({ kid: "test-lic-2027-2", status: "next" });
    expect(statSync(join(dir, "next.pem")).mode & 0o777).toBe(0o400);
    expect(readFileSync(join(dir, "next.enc.pem"), "utf8")).toContain("ENCRYPTED PRIVATE KEY");
    // The encrypted backup recovers the same public key.
    expect(verificationEntry(readFileSync(join(dir, "next.enc.pem"), "utf8"), "test-lic-2027-2", "next", pass).fingerprint).toBe(r.fingerprint);
    // Never overwrites an existing key file.
    expect(run(["generate", "--kid", "test-lic-2027-2", "--private-out", join(dir, "next.pem")]).error).toMatch(/EEXIST|exists/);
    // A production key id is refused even with only one of the two authorisations.
    expect(run(["generate", "--kid", "hcg-store-lic-2027-1", "--private-out", join(dir, "p.pem"), "--production-ceremony"]).error).toMatch(/founder-approved ceremony/);
    expect(run(["generate", "--kid", "hcg-store-lic-2027-1", "--private-out", join(dir, "p.pem")], { HCG_STORE_LICENCE_CEREMONY: "founder-approved" }).error).toMatch(/founder-approved ceremony/);
  });

  it("checks a planned key set: exactly one next, no duplicates, no private material, no test key beside a production signer", () => {
    const current = generateLicenceKey("test-lic-2027-1");
    const next = generateLicenceKey("test-lic-2027-2");
    const ok = checkKeySet({ kid: current.kid, privatePem: current.privatePem }, { keys: [{ ...next.publicJwk, status: "next" }] });
    expect(ok).toMatchObject({ ok: true, problems: [] });
    expect(ok.keys.map((k) => k.status)).toEqual(["current", "next"]);
    expect(checkKeySet({ kid: current.kid, privatePem: current.privatePem }, { keys: [] }).problems.join()).toMatch(/exactly one "next"/);
    expect(checkKeySet({ kid: current.kid, privatePem: current.privatePem }, { keys: [{ ...next.publicJwk, kid: current.kid, status: "next" }] }).problems.join()).toMatch(/listed twice/);
    expect(checkKeySet({ kid: current.kid, privatePem: current.privatePem }, { keys: [{ ...current.publicJwk, kid: "test-lic-2027-9", status: "next" }] }).problems.join()).toMatch(/own public key/);
    const withPrivate = { keys: [{ ...next.publicJwk, d: "secret", status: "next" }] };
    expect(checkKeySet({ kid: current.kid, privatePem: current.privatePem }, withPrivate).problems.join()).toMatch(/private key material/);
    // An in-memory key with a non-test id stands in for a production signer here (never stored).
    const prodLike = generateLicenceKey("fixture-lic-1", { productionAuthorised: true });
    expect(checkKeySet({ kid: prodLike.kid, privatePem: prodLike.privatePem }, { keys: [{ ...next.publicJwk, status: "next" }] }).problems.join()).toMatch(/test key/);
  });
});

describe("configuration", () => {
  it("reads the signing key from a platform secret (never both sources), and refuses an encrypted key", () => {
    const { privateKey } = generateKeyPairSync("ed25519");
    const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const cfg = parseStoreConfig({ HCG_STORE_MODE: "test", HCG_STORE_LICENSE_SIGNING_KEY: pem.replace(/\n/g, "\\n"), HCG_STORE_LICENSE_KEY_ID: "test-lic-env" });
    expect(cfg.guestCommerce.licenseKey?.kid).toBe("test-lic-env");
    expect(createPrivateKey(cfg.guestCommerce.licenseKey!.privateKeyPem).asymmetricKeyType).toBe("ed25519");
    // A multi-line secret (e.g. `fly secrets import`) works as it is.
    const multi = parseStoreConfig({ HCG_STORE_MODE: "test", HCG_STORE_LICENSE_SIGNING_KEY: pem, HCG_STORE_LICENSE_KEY_ID: "test-lic-env" });
    expect(createPrivateKey(multi.guestCommerce.licenseKey!.privateKeyPem).asymmetricKeyType).toBe("ed25519");
    const both = () => parseStoreConfig({ HCG_STORE_MODE: "test", HCG_STORE_LICENSE_SIGNING_KEY: pem, HCG_STORE_LICENSE_SIGNING_KEY_FILE: "/nonexistent", HCG_STORE_LICENSE_KEY_ID: "test-lic-env" });
    expect(both).toThrow(ConfigError);
    const enc = privateKey.export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: "x".repeat(16) }).toString();
    expect(() => parseStoreConfig({ HCG_STORE_MODE: "test", HCG_STORE_LICENSE_SIGNING_KEY: enc, HCG_STORE_LICENSE_KEY_ID: "test-lic-env" })).toThrow(/unencrypted/);
  });

  it("the canary is off by default; in production it needs the founder's approval and a signing key", () => {
    expect(parseStoreConfig({ HCG_STORE_MODE: "test" }).guestCommerce.licenceCanary).toBe(false);
    let err: ConfigError | undefined;
    try {
      prod({ HCG_STORE_LICENCE_CANARY: "authorized" })();
    } catch (e) {
      err = e as ConfigError;
    }
    expect(err!.problems.join("\n")).toMatch(/HCG_STORE_LICENCE_CANARY_APPROVED=founder-approved/);
    expect(err!.problems.join("\n")).toMatch(/needs a configured licence signing key/);
  });
});

describe("restricted canary licence", () => {
  async function start(extra: Record<string, string> = {}) {
    h = await startHarness({ env: { HCG_STORE_GUEST_COMMERCE: "test", HCG_STORE_GUEST_PAYMENTS: "simulated", HCG_STORE_LICENCE_CANARY: "authorized", ...extra } });
    const k = h.cfg.guestCommerce.licenseKey!;
    return licenseSigner(k.kid, k.privateKeyPem);
  }
  const registry = () => h!.app.deps.registry;

  it("signs one short-lived licence for a reserved non-product id, which an app refuses as another product; then revokes it into the public list", async () => {
    const signer = await start();
    const now = h!.clock.now();
    const c = issueCanary(h!.db, signer, registry(), { enabled: true, mode: "test" }, { product: "canary.lifeos-ceremony", ttlSeconds: 3600, ...WHO }, now);
    const check = verifyLicense(c.token, { keys: { [signer.kid]: signer.publicKey }, now, product: "hcg-lifeos", edition: null, acceptTest: true });
    expect(check).toEqual({ valid: false, reason: "wrong_product" }); // the signature verified first
    const payload = JSON.parse(Buffer.from(c.token.slice(6).split(".")[0]!, "base64url").toString());
    expect(payload).toMatchObject({ prod: "canary.lifeos-ceremony", pref: "CANARY", mode: "test" });
    expect(payload.ent).toBeUndefined();
    expect(payload.pat).toBeUndefined();
    expect(payload.exp - payload.iat).toBe(3600);
    // One at a time.
    expect(() => issueCanary(h!.db, signer, registry(), { enabled: true, mode: "test" }, { product: "canary.second", ttlSeconds: 600, ...WHO }, now)).toThrow(/still active/);
    // Not in the revocation list until revoked; then listed, and listed for good.
    const list = async () => (await (await fetch(h!.origin + "/api/public/v1/licences/revocations")).json()) as { revoked: string[] };
    expect((await list()).revoked).not.toContain(c.id);
    revokeCanary(h!.db, c.id, WHO, now + 1000);
    expect((await list()).revoked).toContain(c.id);
    expect(() => revokeCanary(h!.db, c.id, WHO, now + 2000)).toThrow(/already revoked/);
    expect(listCanaries(h!.db)).toHaveLength(1);
    // The records are append-only and hash-chained.
    expect(verifyCeremonyAudit(h!.db)).toEqual({ rows: 2, brokenAt: null });
    expect(() => h!.db.prepare("UPDATE licence_ceremony_audit SET reason = 'x'").run()).toThrow(/append-only/);
    expect(() => h!.db.prepare("DELETE FROM licence_canaries").run()).toThrow(/kept/);
    expect(() => h!.db.prepare("UPDATE licence_canaries SET product_id = 'canary.other'").run()).toThrow(/only be revoked/);
    // After revocation a new canary may be issued.
    expect(issueCanary(h!.db, signer, registry(), { enabled: true, mode: "test" }, { product: "canary.second", ttlSeconds: 600, ...WHO }, now + 3000).id).toMatch(/^lic_canary/);
  });

  it("is never a way around sale restrictions: off unless authorised, reserved namespace only, never a catalogue or offer product, at most 24 hours, names required", async () => {
    const signer = await start();
    const now = h!.clock.now();
    const issue = (product: string, opts: { ttl?: number; enabled?: boolean; who?: typeof WHO; reg?: Registry } = {}) => () =>
      issueCanary(h!.db, signer, opts.reg ?? registry(), { enabled: opts.enabled ?? true, mode: "test" }, { product, ttlSeconds: opts.ttl ?? 600, ...(opts.who ?? WHO) }, now);
    expect(issue("canary.x", { enabled: false })).toThrow(/not authorised/);
    for (const real of registry().catalogue.products.slice(0, 3).map((p) => p.id)) expect(issue(real)).toThrow(/reserved namespace/);
    const reg = { ...registry(), catalogue: { ...registry().catalogue, products: [...registry().catalogue.products, { ...registry().catalogue.products[0]!, id: "canary.real", slug: "canary.real" }] } } as Registry;
    expect(issue("canary.real", { reg })).toThrow(/catalogue product/);
    expect(issue("canary.x", { ttl: 24 * 3600 + 1 })).toThrow(/24 hours/);
    expect(issue("canary.x", { who: { ...WHO, authorisedBy: "" } })).toThrow(/authorisedBy/);
    expect(() => issueCanary(h!.db, signer, registry(), { enabled: true, mode: "live" }, { product: "canary.x", ttlSeconds: 600, ...WHO }, now)).toThrow(/production signer/);
    expect(listCanaries(h!.db)).toHaveLength(0);
    expect(() => h!.db.prepare("INSERT INTO licence_canaries (id, kid, product_id, token, issued_at, expires_at) VALUES ('lic_x', 'k', 'hcg-lifeos', 't', 0, 1)").run()).toThrow(/CHECK/);
  });

  it("publishes the keys and the revocation list when a key is configured even with guest commerce off; records installed keys by fingerprint", async () => {
    const { privateKey } = generateKeyPairSync("ed25519");
    const next = generateLicenceKey("test-lic-next");
    const dir = mkdtempSync(join(tmpdir(), "hcg-keys-"));
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(dir, "keys.json"), JSON.stringify({ keys: [{ ...next.publicJwk, status: "next" }] }));
    h = await startHarness({ env: { HCG_STORE_LICENSE_SIGNING_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(), HCG_STORE_LICENSE_KEY_ID: "test-lic-current", HCG_STORE_LICENSE_VERIFICATION_KEYS_FILE: join(dir, "keys.json") } });
    expect(h.cfg.guestCommerce.enabled).toBe(false);
    const keys = (await (await fetch(h.origin + "/api/public/v1/licences/keys")).json()) as { keys: { kid: string; status: string }[] };
    expect(keys.keys.map((k) => [k.kid, k.status])).toEqual([["test-lic-current", "current"], ["test-lic-next", "next"]]);
    expect((await fetch(h.origin + "/api/public/v1/licences/revocations")).status).toBe(200);
    const k = h.cfg.guestCommerce.licenseKey!;
    const r = recordKeyInstallation(h.db, licenseSigner(k.kid, k.privateKeyPem), h.cfg.guestCommerce.verificationKeys, WHO, h.clock.now());
    expect(r.keys.map((x) => x.status)).toEqual(["current", "next"]);
    expect(r.keys[1]!.fingerprint).toBe(next.fingerprint);
    recordCeremony(h.db, h.clock.now(), "ceremony.note", WHO, { step: "rehearsal complete" });
    expect(verifyCeremonyAudit(h.db)).toEqual({ rows: 2, brokenAt: null });
  });
});
