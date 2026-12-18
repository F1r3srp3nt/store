/**
 * Restricted canary licence and key-installation record (licence-ceremony.ts, docs/LICENCE-KEY-CEREMONY.md). Runs on
 * the server (operator command over SSH), never over HTTP. Text is passed base64-encoded, as in the other operator
 * commands.
 *
 *   node server-dist/licence-canary.mjs issue --product canary.<name> [--edition <id>] [--ttl-hours 1]
 *        --reason-b64 … --authorised-by-b64 … --performed-by-b64 …
 *   node server-dist/licence-canary.mjs revoke --id lic_canary… --reason-b64 … --authorised-by-b64 … --performed-by-b64 …
 *   node server-dist/licence-canary.mjs record --id lic_canary…   (sanitized record: no token, no key)
 *   node server-dist/licence-canary.mjs list
 *   node server-dist/licence-canary.mjs record-keys --reason-b64 … --authorised-by-b64 … --performed-by-b64 …
 *   node server-dist/licence-canary.mjs verify-audit
 *
 * LC-F27 verification licence (one non-commercial hcg-lifeos production licence for an HCG-controlled Mac):
 *   node server-dist/licence-canary.mjs issue-verification --product hcg-lifeos [--revoke-within-hours 72]
 *        --reason-b64 … --authorised-by-b64 … --performed-by-b64 …
 *   node server-dist/licence-canary.mjs revoke-verification --id lic_hcgverify… --reason-b64 … --authorised-by-b64 … --performed-by-b64 …
 *   node server-dist/licence-canary.mjs verification-record --id lic_hcgverify…   (sanitized record: no token, no key)
 *   node server-dist/licence-canary.mjs list-verification
 *
 * The canary or verification token is printed once, on issue, for the operator to hand to the application under test.
 */
import { parseStoreConfig } from "./config";
import { openDatabase } from "./db";
import {
  canaryRecord, CeremonyError, describeCanary, issueCanary, issueVerificationLicence, listCanaries, listVerificationLicences, recordKeyInstallation,
  revokeCanary, revokeVerificationLicence, tokenSha256, verificationLicenceRecord, verifyCeremonyAudit,
} from "./licence-ceremony";
import { licenseSigner } from "./licensing";
import { loadRegistry } from "./registry";

const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  const v = i > 0 ? process.argv[i + 1] : undefined;
  return v === undefined || v.startsWith("--") ? undefined : v;
};
const b64 = (name: string) => Buffer.from(arg(name) ?? "", "base64").toString("utf8");
const iso = (t: number | null) => (t === null ? null : new Date(t).toISOString());

const cfg = parseStoreConfig(process.env);
delete process.env.HCG_STORE_LICENSE_SIGNING_KEY;
const db = openDatabase(cfg.dataDir);
const now = Date.now();
try {
  const who = { reason: b64("--reason-b64"), authorisedBy: b64("--authorised-by-b64"), performedBy: b64("--performed-by-b64") };
  const key = cfg.guestCommerce.licenseKey;
  const signer = key ? licenseSigner(key.kid, key.privateKeyPem) : null;
  const cmd = process.argv[2];
  if (cmd === "issue") {
    if (!signer) throw new CeremonyError("No licence signing key is configured.");
    const registry = loadRegistry({ catalogueDir: cfg.catalogueDir, offersFile: cfg.offersFile, artifactsFile: cfg.artifactsFile, testMode: cfg.mode === "test" });
    const hours = Number(arg("--ttl-hours") ?? "1");
    const c = issueCanary(db, signer, registry, { enabled: cfg.guestCommerce.licenceCanary, mode: cfg.mode === "test" ? "test" : "live" }, { product: arg("--product") ?? "", edition: arg("--edition") ?? null, ttlSeconds: Math.round(hours * 3600), ...who }, now);
    process.stdout.write(JSON.stringify({ issued: { id: c.id, expiresAt: iso(c.expiresAt), signerFingerprint: c.fingerprint, carries: describeCanary(c.token), tokenSha256: tokenSha256(c.token) }, token: c.token, note: "Non-commercial canary. The token is printed only here: hand it to the application under test, never into evidence (use `record`). Revoke it after the test." }) + "\n");
  } else if (cmd === "revoke") {
    const r = revokeCanary(db, arg("--id") ?? "", who, now);
    process.stdout.write(JSON.stringify({ revoked: { id: r.id, revokedAt: iso(r.revoked_at) }, note: "Listed in /api/public/v1/licences/revocations from now on." }) + "\n");
  } else if (cmd === "record") {
    process.stdout.write(JSON.stringify({ record: canaryRecord(db, arg("--id") ?? "") }) + "\n");
  } else if (cmd === "list") {
    process.stdout.write(JSON.stringify({ canaries: listCanaries(db).map((c) => ({ ...c, issued_at: iso(c.issued_at), expires_at: iso(c.expires_at), revoked_at: iso(c.revoked_at) })) }) + "\n");
  } else if (cmd === "issue-verification") {
    if (!signer) throw new CeremonyError("No licence signing key is configured.");
    const registry = loadRegistry({ catalogueDir: cfg.catalogueDir, offersFile: cfg.offersFile, artifactsFile: cfg.artifactsFile, testMode: cfg.mode === "test" });
    const v = issueVerificationLicence(db, signer, registry, { enabled: cfg.guestCommerce.licenceVerification, mode: cfg.mode === "test" ? "test" : "live" }, { product: arg("--product") ?? "", revokeWithinHours: Number(arg("--revoke-within-hours") ?? "72"), ...who }, now);
    process.stdout.write(JSON.stringify({ issued: { id: v.id, revokeBy: iso(v.revokeBy), signerFingerprint: v.fingerprint, carries: describeCanary(v.token), tokenSha256: tokenSha256(v.token) }, token: v.token, note: "Non-commercial HCG verification licence (LC-F27): no order, no payment, no entitlements. The token is printed only here: install it on the HCG-controlled Mac, never into evidence (use `verification-record`). Revoke it after verification." }) + "\n");
  } else if (cmd === "revoke-verification") {
    const r = revokeVerificationLicence(db, arg("--id") ?? "", who, now);
    process.stdout.write(JSON.stringify({ revoked: { id: r.id, revokedAt: iso(r.revoked_at) }, note: "Listed in /api/public/v1/licences/revocations from now on." }) + "\n");
  } else if (cmd === "verification-record") {
    process.stdout.write(JSON.stringify({ record: verificationLicenceRecord(db, arg("--id") ?? "", now) }) + "\n");
  } else if (cmd === "list-verification") {
    process.stdout.write(JSON.stringify({ verificationLicences: listVerificationLicences(db, now).map((v) => ({ ...v, issued_at: iso(v.issued_at), revoke_by: iso(v.revoke_by), revoked_at: iso(v.revoked_at) })) }) + "\n");
  } else if (cmd === "record-keys") {
    if (!signer) throw new CeremonyError("No licence signing key is configured.");
    process.stdout.write(JSON.stringify({ recorded: recordKeyInstallation(db, signer, cfg.guestCommerce.verificationKeys, who, now) }) + "\n");
  } else if (cmd === "verify-audit") {
    const v = verifyCeremonyAudit(db);
    process.stdout.write(JSON.stringify(v) + "\n");
    if (v.brokenAt !== null) process.exitCode = 1;
  } else {
    throw new CeremonyError("Use: issue | revoke | record | list | issue-verification | revoke-verification | verification-record | list-verification | record-keys | verify-audit");
  }
} catch (e) {
  process.stdout.write(JSON.stringify({ error: (e as Error).message }) + "\n");
  process.exitCode = 1;
} finally {
  db.close();
}
