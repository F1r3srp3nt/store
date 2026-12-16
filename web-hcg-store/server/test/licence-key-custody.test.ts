// @vitest-environment node
/**
 * D1 qualification with TEST keys only (docs/LICENCE-KEY-CEREMONY.md, "Custody qualification"): private key material
 * never reaches logs, shell history, commits, evidence files or customer applications; and the rotation and recovery
 * procedure works, including what losing or compromising the current or the next key means. No production key is
 * generated, read or installed here.
 */
import { spawn, execFileSync } from "node:child_process";
import { createPrivateKey, createPublicKey, verify, type KeyObject } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkKeySet, generateLicenceKey, recordCeremony, recordKeyInstallation, verificationEntry } from "../src/licence-ceremony";
import { keyDocument, licenseSigner, reissueLicense, signLicense, signRevocations, storedLicensePayload, verifyLicense, type LicenseSigner } from "../src/licensing";
import { scanFiles, scanText } from "../../scripts/check-repo-secrets.mjs";
import { ROOT, startHarness, type Harness } from "./harness";

const WHO = { reason: "Custody rehearsal (test keys)", authorisedBy: "Founder (rehearsal)", performedBy: "Operator (rehearsal)" };
const PASS = "rehearsal passphrase 0123456789";
const TSX = join(ROOT, "node_modules/.bin/tsx");

let h: Harness | undefined;
afterEach(async () => { await h?.stop(); h = undefined; });

/** Every form the private key could leak in: the PEM, its base64 body lines, and the raw private scalar "d". */
function secretForms(pem: string): string[] {
  const d = createPrivateKey(pem).export({ format: "jwk" }).d as string;
  const body = pem.split("\n").filter((l) => l && !l.startsWith("-----"));
  return [pem.trim(), ...body, d, Buffer.from(d, "base64url").toString("hex"), Buffer.from(d, "base64url").toString("base64")];
}
const leaks = (text: string, forms: string[]) => forms.filter((f) => text.includes(f));
const pubKeys = (doc: { keys: { kid: string; x: string }[] }) =>
  Object.fromEntries(doc.keys.map((k) => [k.kid, createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: k.x }, format: "jwk" })])) as Record<string, KeyObject>;
const T0 = Date.UTC(2027, 0, 10) / 1000;
const licence = (s: LicenseSigner, lic: string, prod = "hcg-lifeos") =>
  signLicense(s, { lic, prod, ed: "standard", typ: "perpetual", pref: "HCG-REHEARSE", iat: T0, nbf: T0, exp: null, upd: { policy: "same-major", major: 1 }, mode: "test", pat: T0 });
const check = (token: string, keys: Record<string, KeyObject>, revoked?: Set<string>) =>
  verifyLicense(token, { keys, now: (T0 + 3600) * 1000, product: "hcg-lifeos", edition: "standard", acceptTest: true, revoked });
/** What an app does with the published list: check the signature with a key it pinned, then use the ids. */
function verifyRevocationList(list: Record<string, unknown>, keys: Record<string, KeyObject>) {
  const { signature, ...body } = list as { signature: string; kid: string };
  const key = keys[body.kid];
  return !!key && verify(null, Buffer.from(JSON.stringify(body)), key, Buffer.from(signature, "base64url"));
}

describe("D1: private key material never leaves the ceremony files", () => {
  it("logs: the server prints no key material at start, at a configuration error or in any response; its environment copy is the documented Fly limitation", async () => {
    const key = generateLicenceKey("test-lic-logs");
    const forms = secretForms(key.privatePem);
    const run = (env: Record<string, string>, port: number) => new Promise<{ out: string; environ: string; bodies: string }>((resolve, reject) => {
      const child = spawn(TSX, [join(ROOT, "server/src/main.ts")], { env: { ...process.env, HCG_STORE_MODE: "test", PORT: String(port), HCG_STORE_LICENSE_SIGNING_KEY: key.privatePem, ...env }, stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      let bodies = "";
      let environ = "";
      let probed = false;
      const done = setTimeout(() => child.kill("SIGTERM"), 20_000);
      child.stdout.on("data", async (b: Buffer) => {
        out += b.toString();
        if (probed || !out.includes("HCG Store server (")) return;
        probed = true;
        try {
          // Linux keeps the start environment in /proc/<pid>/environ even after process.env is cleaned.
          environ = existsSync(`/proc/${child.pid}/environ`) ? readFileSync(`/proc/${child.pid}/environ`, "latin1") : "";
          for (const p of ["/api/v1/health", "/api/public/v1/licences/keys", "/api/public/v1/licences/revocations"]) bodies += await (await fetch(`http://127.0.0.1:${port}${p}`)).text();
        } catch (e) { reject(e); }
        child.kill("SIGTERM");
      });
      child.stderr.on("data", (b: Buffer) => { out += b.toString(); });
      child.on("exit", () => { clearTimeout(done); resolve({ out, environ, bodies }); });
    });
    const port = 46000 + Math.floor(Math.random() * 1000);
    const ok = await run({ HCG_STORE_LICENSE_KEY_ID: key.kid }, port);
    expect(ok.out).toContain("HCG Store server (test mode)");
    expect(ok.bodies).toContain(key.publicJwk.x); // the public key is published …
    expect(leaks(ok.out + ok.bodies, forms)).toEqual([]); // … and nothing private is printed or served
    expect(ok.out + ok.bodies).not.toMatch(/PRIVATE KEY|"d"\s*:/);
    // Documented limitation (LICENCE-KEY-CEREMONY.md, "What Fly secret storage does not protect against"): the start
    // environment stays readable to the same user through /proc, so anyone with SSH/console access can read it.
    if (ok.environ) expect(ok.environ).toContain("HCG_STORE_LICENSE_SIGNING_KEY=");
    // A configuration error names the problem, never the value.
    const bad = await run({ HCG_STORE_LICENSE_KEY_ID: "Not A Kid" }, port + 1);
    expect(bad.out).toMatch(/HCG_STORE_LICENSE_KEY_ID is missing or not valid/);
    expect(leaks(bad.out, forms)).toEqual([]);
  }, 60_000);

  it("shell history and terminal: the key CLI takes the passphrase from the environment, prints neither it nor the key, and refuses a short passphrase", () => {
    const dir = mkdtempSync(join(tmpdir(), "hcg-custody-"));
    const cli = (args: string[], env: Record<string, string> = {}) => {
      try {
        return execFileSync(TSX, [join(ROOT, "server/src/licence-keys-cli.ts"), ...args], { env: { ...process.env, ...env }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      } catch (e) {
        return (e as { stdout: string; stderr: string }).stdout + (e as { stderr: string }).stderr;
      }
    };
    const outGen = cli(["generate", "--kid", "test-lic-cur", "--private-out", join(dir, "cur.pem"), "--backup-out", join(dir, "cur.enc.pem")], { HCG_LICENCE_BACKUP_PASSPHRASE: PASS });
    const forms = secretForms(readFileSync(join(dir, "cur.pem"), "utf8"));
    const kid = JSON.parse(outGen).kid as string;
    writeFileSync(join(dir, "keys.json"), JSON.stringify({ keys: [{ ...generateLicenceKey("test-lic-nxt").publicJwk, status: "next" }] }));
    const outCheck = cli(["check", "--kid", kid, "--private", join(dir, "cur.enc.pem"), "--verification-keys", join(dir, "keys.json")], { HCG_LICENCE_BACKUP_PASSPHRASE: PASS });
    const outEntry = cli(["public-entry", "--kid", kid, "--private", join(dir, "cur.enc.pem"), "--status", "retired"], { HCG_LICENCE_BACKUP_PASSPHRASE: PASS });
    expect(JSON.parse(outCheck)).toMatchObject({ ok: true });
    for (const o of [outGen, outCheck, outEntry]) {
      expect(leaks(o, forms)).toEqual([]);
      expect(o).not.toContain(PASS);
      expect(o).not.toMatch(/PRIVATE KEY/);
    }
    // The command line carries file names only; the passphrase is never an argument (so never in shell history).
    expect(cli(["generate", "--kid", "test-lic-x", "--private-out", join(dir, "x.pem"), "--backup-out", join(dir, "x.enc.pem")], { HCG_LICENCE_BACKUP_PASSPHRASE: "short" })).toMatch(/at least 16 characters/);
    expect(existsSync(join(dir, "x.pem"))).toBe(false);
    // The encrypted backup is useless without the passphrase.
    expect(() => verificationEntry(readFileSync(join(dir, "cur.enc.pem"), "utf8"), kid, "retired", "wrong passphrase 0123456789")).toThrow();
    expect(() => verificationEntry(readFileSync(join(dir, "cur.enc.pem"), "utf8"), kid, "retired")).toThrow();
  });

  it("evidence: the ceremony audit and key-installation records hold fingerprints and public keys only", async () => {
    const cur = generateLicenceKey("test-lic-ev-1");
    const nxt = generateLicenceKey("test-lic-ev-2");
    h = await startHarness({ env: { HCG_STORE_LICENSE_SIGNING_KEY: cur.privatePem, HCG_STORE_LICENSE_KEY_ID: cur.kid } });
    const r = recordKeyInstallation(h.db, licenseSigner(cur.kid, cur.privatePem), [{ ...nxt.publicJwk, status: "next" }], WHO, h.clock.now());
    recordCeremony(h.db, h.clock.now(), "ceremony.note", WHO, { step: "custody rehearsal", fingerprint: cur.fingerprint });
    const dump = JSON.stringify(h.db.prepare("SELECT * FROM licence_ceremony_audit").all()) + JSON.stringify(r);
    expect(dump).toContain(cur.fingerprint);
    expect(leaks(dump, [...secretForms(cur.privatePem), ...secretForms(nxt.privatePem)])).toEqual([]);
    expect(scanText(dump)).toEqual([]);
  });

  it("commits: the repository check finds a key in any form, by content or by name, and never prints it", () => {
    const dir = mkdtempSync(join(tmpdir(), "hcg-repo-scan-"));
    const k = generateLicenceKey("test-lic-scan");
    const enc = createPrivateKey(k.privatePem).export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: PASS }).toString();
    const jwk = { ...createPrivateKey(k.privatePem).export({ format: "jwk" }), kid: k.kid };
    mkdirSync(join(dir, "docs"));
    writeFileSync(join(dir, "docs/notes.md"), `Pasted by mistake:\n${k.privatePem}`);
    writeFileSync(join(dir, "backup.txt"), enc);
    writeFileSync(join(dir, "key.json"), JSON.stringify(jwk));
    writeFileSync(join(dir, "signing.pem"), "placeholder");
    writeFileSync(join(dir, "keys.json"), JSON.stringify(keyDocument(licenseSigner(k.kid, k.privatePem), []))); // public: allowed
    writeFileSync(join(dir, "README.md"), "Never paste -----BEGIN PRIVATE KEY----- blocks here."); // a mention, no key
    const files = ["docs/notes.md", "backup.txt", "key.json", "signing.pem", "keys.json", "README.md"];
    expect(scanFiles(dir, files).map((f: { file: string }) => f.file).sort()).toEqual(["backup.txt", "docs/notes.md", "key.json", "signing.pem"]);
    let stderr = "";
    try { execFileSync("node", [join(ROOT, "scripts/check-repo-secrets.mjs"), ...files], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); } catch (e) { stderr = (e as { stderr: string }).stderr; }
    expect(stderr).toMatch(/Private key material in 4 place/);
    expect(leaks(stderr, secretForms(k.privatePem))).toEqual([]);
    // The ignore rules keep key files out of `git add .` in the first place.
    const ignored = execFileSync("git", ["check-ignore", "--no-index", "x.pem", "secret.env", "licence-keys/a"], { cwd: ROOT, encoding: "utf8" }).trim().split("\n");
    expect(ignored).toEqual(["x.pem", "secret.env", "licence-keys/a"]);
  });

  it("customer applications: what an app embeds or fetches is public only, and the bundle check refuses a private key", () => {
    const k = generateLicenceKey("test-lic-app");
    const s = licenseSigner(k.kid, k.privatePem);
    const published = JSON.stringify(keyDocument(s, [])) + JSON.stringify(signRevocations(s, Date.now(), ["lic_canaryAAAAAAAAAAAAAAAA"])) + licence(s, "lic_appAAAAAAAAAAAAAAAAAA");
    expect(leaks(published, secretForms(k.privatePem))).toEqual([]);
    expect(published).not.toMatch(/"d"\s*:/);
    const dist = mkdtempSync(join(tmpdir(), "hcg-bundle-"));
    writeFileSync(join(dist, "app.js"), `const k = ${JSON.stringify(k.privatePem)};`);
    let code = 0;
    try { execFileSync("node", [join(ROOT, "scripts/check-bundle-secrets.mjs"), dist], { stdio: "ignore" }); } catch (e) { code = (e as { status: number }).status; }
    expect(code).toBe(1);
  });
});

describe("D1: rotation and recovery rehearsal (test keys)", () => {
  /** A = current, B = next (offline: only its encrypted backup is used), as the ceremony leaves them. */
  function ceremony() {
    const A = generateLicenceKey("test-lic-a");
    const B = generateLicenceKey("test-lic-b");
    const bBackup = createPrivateKey(B.privatePem).export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: PASS }).toString();
    const a = licenseSigner(A.kid, A.privatePem);
    const docAtLaunch = keyDocument(a, [{ ...B.publicJwk, status: "next" }]);
    return { A, B, bBackup, a, docAtLaunch, appAtLaunch: pubKeys(docAtLaunch) };
  }
  const recover = (kid: string, encrypted: string) => licenseSigner(kid, createPrivateKey({ key: encrypted, passphrase: PASS }).export({ type: "pkcs8", format: "pem" }).toString());

  it("planned rotation: next, recovered from its encrypted backup, becomes current; old licences keep verifying; apps that shipped next accept the new licences and lists", async () => {
    const { A, B, bBackup, a, appAtLaunch } = ceremony();
    const old = licence(a, "lic_oldAAAAAAAAAAAAAAAAAA");
    const b = recover(B.kid, bBackup);
    expect(b.publicKey.export({ format: "jwk" }).x).toBe(B.publicJwk.x);
    const C = generateLicenceKey("test-lic-c"); // the new next, generated offline in the rotation ceremony
    const planned = { keys: [{ ...A.publicJwk, status: "retired" as const }, { ...C.publicJwk, status: "next" as const }] };
    expect(checkKeySet({ kid: B.kid, privatePem: bBackup, passphrase: PASS }, planned)).toMatchObject({ ok: true });
    const dir = mkdtempSync(join(tmpdir(), "hcg-rotation-"));
    writeFileSync(join(dir, "keys.json"), JSON.stringify(planned));
    h = await startHarness({ env: { HCG_STORE_LICENSE_SIGNING_KEY: b.privateKey.export({ type: "pkcs8", format: "pem" }).toString(), HCG_STORE_LICENSE_KEY_ID: B.kid, HCG_STORE_LICENSE_VERIFICATION_KEYS_FILE: join(dir, "keys.json") } });
    const doc = (await (await fetch(h.origin + "/api/public/v1/licences/keys")).json()) as { keys: { kid: string; x: string; status: string }[] };
    expect(doc.keys.map((k) => [k.kid, k.status])).toEqual([[B.kid, "current"], [A.kid, "retired"], [C.kid, "next"]]);
    const fresh = licence(b, "lic_newAAAAAAAAAAAAAAAAAA");
    // An app that shipped at launch (A current, B next) needs no update for either licence or the new list.
    expect(check(old, appAtLaunch)).toMatchObject({ valid: true });
    expect(check(fresh, appAtLaunch)).toMatchObject({ valid: true });
    const list = (await (await fetch(h.origin + "/api/public/v1/licences/revocations")).json()) as Record<string, unknown>;
    expect(list.kid).toBe(B.kid);
    expect(verifyRevocationList(list, appAtLaunch)).toBe(true);
    // The updated app (from the new document) still accepts the lifetime licence signed by the retired key.
    expect(check(old, pubKeys(doc))).toMatchObject({ valid: true });
    // Consequence: an app that never shipped B cannot verify anything B signs, so next must ship BEFORE promotion.
    const { [B.kid]: _b, ...withoutB } = appAtLaunch;
    expect(check(fresh, withoutB)).toEqual({ valid: false, reason: "unknown_key" });
    expect(verifyRevocationList(list, withoutB)).toBe(false);
  });

  it("current key compromised: it is removed (never marked); its licences are re-issued under next with the same licence id; revocation keeps covering every copy", () => {
    const { A, B, bBackup, a, appAtLaunch } = ceremony();
    const genuine = licence(a, "lic_genuineAAAAAAAAAAAAA");
    const forged = licence(a, "lic_forgedAAAAAAAAAAAAAA", "hcg-lifeos"); // what a thief holding A can do
    // Consequence until apps update: an app that still trusts A cannot tell a forgery from a genuine licence, and
    // revocation cannot help because the thief chooses new licence ids.
    expect(check(forged, appAtLaunch)).toMatchObject({ valid: true });
    const b = recover(B.kid, bBackup);
    const C = generateLicenceKey("test-lic-c");
    const afterCompromise = keyDocument(b, [{ ...C.publicJwk, status: "next" }]); // A gone, not "retired"
    expect(afterCompromise.keys.map((k) => k.kid)).toEqual([B.kid, C.kid]);
    const updatedApp = pubKeys(afterCompromise);
    expect(check(forged, updatedApp)).toEqual({ valid: false, reason: "unknown_key" });
    expect(check(genuine, updatedApp)).toEqual({ valid: false, reason: "unknown_key" }); // genuine customers too …
    const reissued = reissueLicense(b, storedLicensePayload(genuine), T0 + 60); // … until re-issued from the Store's record
    expect(check(reissued, updatedApp)).toMatchObject({ valid: true });
    const p = storedLicensePayload(reissued);
    expect([p.kid, p.lic, p.pref, p.pat]).toEqual([B.kid, "lic_genuineAAAAAAAAAAAAA", "HCG-REHEARSE", T0]);
    expect(check(reissued, updatedApp, new Set(["lic_genuineAAAAAAAAAAAAA"]))).toEqual({ valid: false, reason: "revoked" });
    expect(checkKeySet({ kid: B.kid, privatePem: bBackup, passphrase: PASS }, { keys: [{ ...C.publicJwk, status: "next" }] })).toMatchObject({ ok: true });
    void A;
  });

  it("next key compromised before promotion: it is replaced by a new next, which apps must ship; current keeps signing", () => {
    const { A, B, a, appAtLaunch } = ceremony();
    const thief = licenseSigner(B.kid, B.privatePem);
    const forged = licence(thief, "lic_forgedNextAAAAAAAAAA");
    expect(check(forged, appAtLaunch)).toMatchObject({ valid: true }); // consequence: apps that shipped B accept it
    const C = generateLicenceKey("test-lic-c");
    const replaced = keyDocument(a, [{ ...C.publicJwk, status: "next" }]);
    expect(checkKeySet({ kid: A.kid, privatePem: A.privatePem }, { keys: [{ ...C.publicJwk, status: "next" }] })).toMatchObject({ ok: true });
    expect(check(forged, pubKeys(replaced))).toEqual({ valid: false, reason: "unknown_key" });
    expect(check(licence(a, "lic_stillAAAAAAAAAAAAAAA"), pubKeys(replaced))).toMatchObject({ valid: true });
  });

  it("loss: losing current is recovered by promoting next; losing both stops new licences but never invalidates issued ones", () => {
    const { A, B, bBackup, a, docAtLaunch, appAtLaunch } = ceremony();
    const issued = licence(a, "lic_issuedAAAAAAAAAAAAAA");
    // Current lost (signer copy and its recovery copy): issued licences keep verifying from the PUBLIC key alone.
    const b = recover(B.kid, bBackup);
    const promoted = keyDocument(b, [{ ...A.publicJwk, status: "retired" }]);
    expect(check(issued, pubKeys(promoted))).toMatchObject({ valid: true });
    expect(check(licence(b, "lic_afterLossAAAAAAAAAAA"), appAtLaunch)).toMatchObject({ valid: true });
    // Both lost: nothing already issued breaks (the public keys are in every app and in the published document) …
    expect(check(issued, pubKeys(docAtLaunch))).toMatchObject({ valid: true });
    // … but no new licence or revocation list can be signed with a key apps trust until a new key ships in an update.
    const D = licenseSigner("test-lic-d", generateLicenceKey("test-lic-d").privatePem);
    expect(check(licence(D, "lic_unshippedAAAAAAAAAAA"), appAtLaunch)).toEqual({ valid: false, reason: "unknown_key" });
    expect(verifyRevocationList(signRevocations(D, Date.now(), []), appAtLaunch)).toBe(false);
  });
});
