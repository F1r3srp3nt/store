/**
 * Licence-signing key ceremony and the restricted canary licence (F-17; docs/LICENCE-KEY-CEREMONY.md).
 *
 * Key tooling works offline (no database): it generates an Ed25519 key pair, writes the private key only to a file
 * the operator names (mode 0400, never overwritten, optionally encrypted for the offline backup), and prints only
 * public material: the JWK for HCG_STORE_LICENSE_VERIFICATION_KEYS_FILE and a fingerprint to read aloud and record.
 * A key id that does not start with "test-" is a production key and is refused unless the ceremony is explicitly
 * authorised (HCG_STORE_LICENCE_CEREMONY=founder-approved plus --production-ceremony).
 *
 * The canary is ONE short-lived, non-commercial licence signed with the Store's current key, so an application can show
 * that a correctly signed licence for another product is refused. It is deliberately not a way to sell or grant:
 * - only from the operator command on the server, never over HTTP, and only when the server is configured for it
 *   (HCG_STORE_LICENCE_CANARY=authorized; in production also HCG_STORE_LICENCE_CANARY_APPROVED=founder-approved);
 * - only for a product id in the reserved "canary." namespace that is no catalogue product, slug, central ID or
 *   offer product;
 * - no entitlement keys, no purchase time, a purchase reference of "CANARY", and an expiry of at most 24 hours;
 * - at most one unrevoked, unexpired canary at a time; it is revoked (published in the revocation list) after use;
 * - every step is recorded in an append-only, hash-chained audit with who authorised and who performed it.
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";
import { z } from "zod";
import { transaction, type Db } from "./db";
import { licenseSigner, signLicense, storedLicensePayload, VerificationKeySchema, type LicenseSigner } from "./licensing";
import type { Registry } from "./registry";

export class CeremonyError extends Error {}

export const KID_PATTERN = /^[a-z0-9][a-z0-9._-]{2,63}$/;
export const CANARY_PRODUCT_PATTERN = /^canary\.[a-z0-9-]{1,40}$/;
export const CANARY_MAX_TTL_SECONDS = 24 * 3600;
export const isTestKid = (kid: string) => kid.startsWith("test-");

// ------------------------------------------------------------------------------------------------ keys (offline)

export interface GeneratedKey {
  kid: string;
  /** PKCS#8 PEM; encrypted (aes-256-cbc) when a passphrase was given. Only ever written to the operator's file. */
  privatePem: string;
  publicJwk: { kty: "OKP"; crv: "Ed25519"; x: string; kid: string };
  fingerprint: string;
}

/** SHA-256 of the raw 32-byte public key, hex in groups of four: short enough to read aloud and compare. */
export function fingerprintOf(publicKey: KeyObject): string {
  const x = Buffer.from(publicKey.export({ format: "jwk" }).x as string, "base64url");
  return createHash("sha256").update(x).digest("hex").match(/.{4}/g)!.join(" ");
}

export function generateLicenceKey(kid: string, opts: { productionAuthorised?: boolean; passphrase?: string } = {}): GeneratedKey {
  if (!KID_PATTERN.test(kid)) throw new CeremonyError(`Key id "${kid}" is not valid ([a-z0-9][a-z0-9._-]{2,63}).`);
  if (!isTestKid(kid) && !opts.productionAuthorised) {
    throw new CeremonyError(`"${kid}" is a production key id. Generating it needs the founder-approved ceremony (HCG_STORE_LICENCE_CEREMONY=founder-approved and --production-ceremony).`);
  }
  if (opts.passphrase !== undefined && opts.passphrase.length < 16) throw new CeremonyError("The backup passphrase must be at least 16 characters.");
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const privatePem = (opts.passphrase
    ? privateKey.export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: opts.passphrase })
    : privateKey.export({ type: "pkcs8", format: "pem" })).toString();
  return { kid, privatePem, publicJwk: publicJwkOf(publicKey, kid), fingerprint: fingerprintOf(publicKey) };
}

function publicJwkOf(publicKey: KeyObject, kid: string) {
  const jwk = publicKey.export({ format: "jwk" });
  return { kty: "OKP" as const, crv: "Ed25519" as const, x: jwk.x as string, kid };
}

/** The verification-keys entry (public only) for a private key: to announce it as `next`, or keep it as `retired`. */
export function verificationEntry(privatePem: string, kid: string, status: "next" | "retired", passphrase?: string) {
  const key = createPrivateKey(passphrase ? { key: privatePem, passphrase } : privatePem);
  if (key.asymmetricKeyType !== "ed25519") throw new CeremonyError("Not an Ed25519 private key.");
  const pub = createPublicKey(key);
  return { entry: VerificationKeySchema.parse({ ...publicJwkOf(pub, kid), status }), fingerprint: fingerprintOf(pub) };
}

/**
 * Checks a planned key set before it is installed: the signer (current) and the verification-keys document. The
 * same rules the server applies at start, plus the ceremony's own: exactly one `next` is expected after a ceremony,
 * no `test-` key next to a production signer, and no private material anywhere in the document.
 */
export function checkKeySet(current: { kid: string; privatePem: string; passphrase?: string }, verificationDoc: unknown) {
  const problems: string[] = [];
  const raw = JSON.stringify(verificationDoc);
  if (/"d"\s*:/.test(raw) || raw.includes("PRIVATE KEY")) problems.push("The verification-keys document contains private key material.");
  const parsed = z.strictObject({ $comment: z.string().optional(), keys: z.array(VerificationKeySchema).max(16) }).safeParse(verificationDoc);
  let signer: LicenseSigner | null = null;
  try {
    const key = createPrivateKey(current.passphrase ? { key: current.privatePem, passphrase: current.passphrase } : current.privatePem);
    signer = licenseSigner(current.kid, key.export({ type: "pkcs8", format: "pem" }).toString());
  } catch (e) {
    problems.push(`The current signing key cannot be read: ${(e as Error).message}`);
  }
  if (!parsed.success) return { ok: false, problems: [...problems, "The verification-keys document is not { keys: [{ kid, kty, crv, x, status }] } with public keys only."], keys: [] };
  const kids = new Set([current.kid]);
  for (const k of parsed.data.keys) {
    if (kids.has(k.kid)) problems.push(`Key "${k.kid}" is listed twice (or is the current signer).`);
    kids.add(k.kid);
    if (!isTestKid(current.kid) && isTestKid(k.kid)) problems.push(`A test key ("${k.kid}") cannot be published next to a production signer.`);
    if (signer && k.x === (signer.publicKey.export({ format: "jwk" }).x as string)) problems.push(`"${k.kid}" is the current signer's own public key under another id.`);
  }
  const next = parsed.data.keys.filter((k) => k.status === "next");
  if (next.length !== 1) problems.push(`Expected exactly one "next" key after the ceremony; found ${next.length}.`);
  return {
    ok: problems.length === 0,
    problems,
    keys: [
      ...(signer ? [{ kid: current.kid, status: "current", fingerprint: fingerprintOf(signer.publicKey) }] : []),
      ...parsed.data.keys.map((k) => ({ kid: k.kid, status: k.status, fingerprint: fingerprintOf(createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: k.x }, format: "jwk" })) })),
    ],
  };
}

// ------------------------------------------------------------------------------------------------ audit

export interface Who { authorisedBy: string; performedBy: string; reason: string }

function checkWho(w: Who) {
  for (const k of ["reason", "authorisedBy", "performedBy"] as const) {
    const v = w[k];
    if (typeof v !== "string" || v.trim().length < 3 || v.length > 300) throw new CeremonyError(`"${k}" is required (3–300 characters).`);
  }
}

/** Appends to the hash-chained ceremony audit (each row's hash covers the previous row's hash). */
export function recordCeremony(db: Db, at: number, action: string, who: Who, detail: Record<string, unknown>, target: string | null = null) {
  checkWho(who);
  const prev = (db.prepare("SELECT hash FROM licence_ceremony_audit ORDER BY seq DESC LIMIT 1").get() as { hash: string } | undefined)?.hash ?? "genesis";
  const body = JSON.stringify({ at, action, target, authorisedBy: who.authorisedBy, performedBy: who.performedBy, reason: who.reason, detail, prev });
  const hash = createHash("sha256").update(body).digest("hex");
  db.prepare("INSERT INTO licence_ceremony_audit (at, action, target, authorised_by, performed_by, reason, detail, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(at, action, target, who.authorisedBy, who.performedBy, who.reason, JSON.stringify(detail), prev, hash);
  return hash;
}

/** Re-computes the chain; returns the first broken sequence number, or null. */
export function verifyCeremonyAudit(db: Db): { rows: number; brokenAt: number | null } {
  const rows = db.prepare("SELECT * FROM licence_ceremony_audit ORDER BY seq").all() as { seq: number; at: number; action: string; target: string | null; authorised_by: string; performed_by: string; reason: string; detail: string; prev_hash: string; hash: string }[];
  let prev = "genesis";
  for (const r of rows) {
    const body = JSON.stringify({ at: r.at, action: r.action, target: r.target, authorisedBy: r.authorised_by, performedBy: r.performed_by, reason: r.reason, detail: JSON.parse(r.detail), prev });
    if (r.prev_hash !== prev || createHash("sha256").update(body).digest("hex") !== r.hash) return { rows: rows.length, brokenAt: r.seq };
    prev = r.hash;
  }
  return { rows: rows.length, brokenAt: null };
}

/** Records, on the server, which public keys were installed (current, next): fingerprints only. */
export function recordKeyInstallation(db: Db, signer: LicenseSigner, verification: readonly { kid: string; status: string; x: string }[], who: Who, at: number) {
  const keys = [{ kid: signer.kid, status: "current", fingerprint: fingerprintOf(signer.publicKey) }, ...verification.map((k) => ({ kid: k.kid, status: k.status, fingerprint: fingerprintOf(createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: k.x }, format: "jwk" })) }))];
  return { hash: recordCeremony(db, at, "keys.installed", who, { keys }), keys };
}

// ------------------------------------------------------------------------------------------------ canary

export interface CanarySettings { enabled: boolean; mode: "test" | "live" }

export interface CanaryRow {
  id: string; kid: string; product_id: string; edition_id: string | null; issued_at: number; expires_at: number;
  revoked_at: number | null; revoked_reason: string | null; token: string;
}

/** Product ids the canary may never use: every catalogue product id, slug and central ID, and every offer's product. */
function reservedProductIds(registry: Registry): Set<string> {
  const ids = new Set<string>();
  for (const p of registry.catalogue.products) {
    ids.add(p.id);
    ids.add(p.slug);
    const central = (p as { registry?: { centralId?: string | null } }).registry?.centralId;
    if (central) ids.add(central);
  }
  for (const o of registry.offers) {
    ids.add(o.productId);
    if (o.centralProductId) ids.add(o.centralProductId);
  }
  return ids;
}

export function issueCanary(
  db: Db, signer: LicenseSigner, registry: Registry, settings: CanarySettings,
  req: { product: string; edition?: string | null; ttlSeconds: number } & Who, now: number,
): { id: string; token: string; expiresAt: number; fingerprint: string } {
  if (!settings.enabled) throw new CeremonyError("The canary is not authorised on this server (HCG_STORE_LICENCE_CANARY=authorized; in production also HCG_STORE_LICENCE_CANARY_APPROVED=founder-approved).");
  checkWho(req);
  if (!CANARY_PRODUCT_PATTERN.test(req.product)) throw new CeremonyError(`A canary product id must be in the reserved namespace: canary.<name> (got "${req.product}").`);
  if (reservedProductIds(registry).has(req.product)) throw new CeremonyError(`"${req.product}" is a catalogue product or an offer's product: a canary never names a real product.`);
  if (req.edition != null && !/^[a-z0-9-]{1,40}$/.test(req.edition)) throw new CeremonyError("Edition id is not valid.");
  if (!Number.isInteger(req.ttlSeconds) || req.ttlSeconds < 60 || req.ttlSeconds > CANARY_MAX_TTL_SECONDS) throw new CeremonyError("A canary expires within 60 seconds to 24 hours.");
  if (settings.mode === "live" && isTestKid(signer.kid)) throw new CeremonyError("A live canary needs a production signer.");
  return transaction(db, () => {
    const active = db.prepare("SELECT id FROM licence_canaries WHERE revoked_at IS NULL AND expires_at > ?").get(now) as { id: string } | undefined;
    if (active) throw new CeremonyError(`Canary ${active.id} is still active. Revoke it first; there is never more than one.`);
    const id = `lic_canary${randomBytes(12).toString("base64url")}`;
    const iat = Math.floor(now / 1000);
    const exp = iat + req.ttlSeconds;
    // No `ent`, no `pat`: it grants nothing and records no purchase. `pref` "CANARY" tells support what it is.
    const token = signLicense(signer, { lic: id, prod: req.product, ed: req.edition ?? null, typ: "perpetual", pref: "CANARY", iat, nbf: iat, exp, upd: { policy: "same-major", major: 0 }, mode: settings.mode });
    db.prepare("INSERT INTO licence_canaries (id, kid, product_id, edition_id, token, issued_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, signer.kid, req.product, req.edition ?? null, token, now, exp * 1000);
    // The audit keeps the token's SHA-256 only: identifiable and comparable with the application's record, never usable.
    recordCeremony(db, now, "canary.issued", req, { kid: signer.kid, product: req.product, edition: req.edition ?? null, mode: settings.mode, expiresAt: new Date(exp * 1000).toISOString(), tokenSha256: tokenSha256(token) }, id);
    return { id, token, expiresAt: exp * 1000, fingerprint: fingerprintOf(signer.publicKey) };
  });
}

export function revokeCanary(db: Db, id: string, who: Who, now: number): CanaryRow {
  checkWho(who);
  return transaction(db, () => {
    const row = db.prepare("SELECT * FROM licence_canaries WHERE id = ?").get(id) as unknown as CanaryRow | undefined;
    if (!row) throw new CeremonyError(`No canary ${id}.`);
    if (row.revoked_at !== null) throw new CeremonyError(`Canary ${id} is already revoked.`);
    db.prepare("UPDATE licence_canaries SET revoked_at = ?, revoked_reason = ? WHERE id = ?").run(now, who.reason.slice(0, 300), id);
    recordCeremony(db, now, "canary.revoked", who, { product: row.product_id }, id);
    return db.prepare("SELECT * FROM licence_canaries WHERE id = ?").get(id) as unknown as CanaryRow;
  });
}

export const tokenSha256 = (token: string) => createHash("sha256").update(token).digest("hex");

export function listCanaries(db: Db) {
  return (db.prepare("SELECT id, kid, product_id, edition_id, issued_at, expires_at, revoked_at, revoked_reason, token FROM licence_canaries ORDER BY issued_at").all() as unknown as CanaryRow[])
    .map(({ token, ...row }) => ({ ...row, token_sha256: tokenSha256(token) }));
}

/**
 * The complete sanitized record of one canary: what it carries (no signature), its state, the token's SHA-256, every
 * ceremony-audit entry about it, and whether the audit chain verifies. Safe to paste into evidence: no token, no key.
 */
export function canaryRecord(db: Db, id: string) {
  const row = db.prepare("SELECT * FROM licence_canaries WHERE id = ?").get(id) as unknown as CanaryRow | undefined;
  if (!row) throw new CeremonyError(`No canary ${id}.`);
  const audit = (db.prepare("SELECT seq, at, action, authorised_by, performed_by, reason, detail, hash FROM licence_ceremony_audit WHERE target = ? ORDER BY seq").all(id) as { seq: number; at: number; action: string; authorised_by: string; performed_by: string; reason: string; detail: string; hash: string }[])
    .map((a) => ({ seq: a.seq, at: new Date(a.at).toISOString(), action: a.action, authorisedBy: a.authorised_by, performedBy: a.performed_by, reason: a.reason, detail: JSON.parse(a.detail) as unknown, hash: a.hash }));
  return {
    format: "hcg.store.licence-canary-record/1",
    id: row.id, kid: row.kid, product: row.product_id, edition: row.edition_id,
    carries: describeCanary(row.token),
    tokenSha256: tokenSha256(row.token),
    issuedAt: new Date(row.issued_at).toISOString(), expiresAt: new Date(row.expires_at).toISOString(),
    state: row.revoked_at !== null ? "revoked" : row.expires_at <= Date.now() ? "expired" : "active",
    revokedAt: row.revoked_at !== null ? new Date(row.revoked_at).toISOString() : null, revokedReason: row.revoked_reason,
    grants: { purchase: false, payment: false, entitlements: [] as string[], founder: false, foundingPlayer: false },
    audit, auditChain: verifyCeremonyAudit(db),
  };
}

/** Revoked canary ids, for the signed revocation list. */
export const revokedCanaryIds = (db: Db) => (db.prepare("SELECT id FROM licence_canaries WHERE revoked_at IS NOT NULL").all() as { id: string }[]).map((r) => r.id);

/** What the canary carries, for the operator to confirm before handing it over (never the signature). */
export const describeCanary = (token: string) => {
  const p = storedLicensePayload(token);
  return { lic: p.lic, prod: p.prod, ed: p.ed, mode: p.mode, kid: p.kid, exp: p.exp, ent: p.ent ?? null, pat: p.pat ?? null, pref: p.pref };
};

// ------------------------------------------------------------------------------------------------ verification licence

/**
 * LC-F27: the non-commercial verification licence. One production licence for a real product, issued to an
 * HCG-controlled Mac so HCG can show, before the first paying buyer, that production licensing works end to end
 * (signature, key, product check, revocation). It is deliberately not a way to sell or grant:
 * - only from the operator command on the server, never over HTTP, and only when the server is configured for it
 *   (HCG_STORE_VERIFICATION_LICENCE=authorized; outside test mode also HCG_STORE_VERIFICATION_LICENCE_APPROVED=
 *   founder-approved and the production signing key, so not before the key ceremony);
 * - only for a product on VERIFICATION_LICENCE_PRODUCTS that is a catalogue product; no edition, no entitlement keys
 *   (no Founding), no purchase time, and the purchase reference "HCG-VERIFICATION";
 * - never an order, payment, licence row, entitlement, grant or download; its id starts "lic_hcgverify";
 * - at most one unrevoked at a time; it does not expire (so its revoked state stays checkable) but carries the time by
 *   which it must be revoked; revoking publishes it in the signed revocation list; the record is kept forever;
 * - every step is recorded in the hash-chained ceremony audit with who authorised and who performed it.
 */
export const VERIFICATION_LICENCE_PRODUCTS: readonly string[] = ["hcg-lifeos"];
export const VERIFICATION_LICENCE_PREF = "HCG-VERIFICATION";
export const VERIFICATION_LICENCE_ID_PREFIX = "lic_hcgverify";
export const VERIFICATION_MAX_REVOKE_HOURS = 168;
/** The update terms carried: the 1.x line only, the narrowest a 1.0 build accepts (no "all updates" promise). */
export const VERIFICATION_LICENCE_UPDATES = { policy: "same-major", major: 1 } as const;

export interface VerificationLicenceSettings { enabled: boolean; mode: "test" | "live" }

export interface VerificationLicenceRow {
  id: string; kid: string; product_id: string; token: string; issued_at: number; revoke_by: number;
  authorised_by: string; performed_by: string; reason: string; revoked_at: number | null; revoked_reason: string | null;
}

export function issueVerificationLicence(
  db: Db, signer: LicenseSigner, registry: Registry, settings: VerificationLicenceSettings,
  req: { product: string; revokeWithinHours: number } & Who, now: number,
): { id: string; token: string; revokeBy: number; fingerprint: string } {
  if (!settings.enabled) throw new CeremonyError("The verification licence is not authorised on this server (HCG_STORE_VERIFICATION_LICENCE=authorized; outside test mode also HCG_STORE_VERIFICATION_LICENCE_APPROVED=founder-approved and the production signing key).");
  checkWho(req);
  if (!VERIFICATION_LICENCE_PRODUCTS.includes(req.product)) throw new CeremonyError(`A verification licence is only for ${VERIFICATION_LICENCE_PRODUCTS.join(", ")} (got "${req.product}").`);
  if (!registry.catalogue.products.some((p) => p.id === req.product)) throw new CeremonyError(`"${req.product}" is not a catalogue product on this server.`);
  if (!Number.isInteger(req.revokeWithinHours) || req.revokeWithinHours < 1 || req.revokeWithinHours > VERIFICATION_MAX_REVOKE_HOURS) throw new CeremonyError(`A verification licence is revoked within 1 to ${VERIFICATION_MAX_REVOKE_HOURS} hours.`);
  if (settings.mode === "live" && isTestKid(signer.kid)) throw new CeremonyError("A verification licence needs the production signer: a test key is refused.");
  return transaction(db, () => {
    const active = db.prepare("SELECT id FROM verification_licences WHERE revoked_at IS NULL").get() as { id: string } | undefined;
    if (active) throw new CeremonyError(`Verification licence ${active.id} is not revoked yet. Revoke it first; there is never more than one.`);
    const id = `${VERIFICATION_LICENCE_ID_PREFIX}${randomBytes(12).toString("base64url")}`;
    const iat = Math.floor(now / 1000);
    const revokeBy = now + req.revokeWithinHours * 3600_000;
    // No `ent`, no `pat`, no edition: it grants nothing and records no purchase. `pref` tells support what it is.
    const token = signLicense(signer, { lic: id, prod: req.product, ed: null, typ: "perpetual", pref: VERIFICATION_LICENCE_PREF, iat, nbf: iat, exp: null, upd: { ...VERIFICATION_LICENCE_UPDATES }, mode: settings.mode });
    db.prepare("INSERT INTO verification_licences (id, kid, product_id, token, issued_at, revoke_by, authorised_by, performed_by, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, signer.kid, req.product, token, now, revokeBy, req.authorisedBy, req.performedBy, req.reason);
    recordCeremony(db, now, "verification-licence.issued", req, { kid: signer.kid, product: req.product, edition: null, mode: settings.mode, pref: VERIFICATION_LICENCE_PREF, entitlements: [], revokeBy: new Date(revokeBy).toISOString(), tokenSha256: tokenSha256(token) }, id);
    return { id, token, revokeBy, fingerprint: fingerprintOf(signer.publicKey) };
  });
}

export function revokeVerificationLicence(db: Db, id: string, who: Who, now: number): VerificationLicenceRow {
  checkWho(who);
  return transaction(db, () => {
    const row = db.prepare("SELECT * FROM verification_licences WHERE id = ?").get(id) as unknown as VerificationLicenceRow | undefined;
    if (!row) throw new CeremonyError(`No verification licence ${id}.`);
    if (row.revoked_at !== null) throw new CeremonyError(`Verification licence ${id} is already revoked.`);
    db.prepare("UPDATE verification_licences SET revoked_at = ?, revoked_reason = ? WHERE id = ?").run(now, who.reason.slice(0, 300), id);
    recordCeremony(db, now, "verification-licence.revoked", who, { product: row.product_id, overdue: now > row.revoke_by }, id);
    return db.prepare("SELECT * FROM verification_licences WHERE id = ?").get(id) as unknown as VerificationLicenceRow;
  });
}

const verificationState = (row: VerificationLicenceRow, now: number) => (row.revoked_at !== null ? "revoked" : now > row.revoke_by ? "overdue-for-revocation" : "active");

export function listVerificationLicences(db: Db, now = Date.now()) {
  return (db.prepare("SELECT * FROM verification_licences ORDER BY issued_at").all() as unknown as VerificationLicenceRow[])
    .map(({ token, ...row }) => ({ ...row, state: verificationState({ token, ...row }, now), token_sha256: tokenSha256(token) }));
}

/**
 * The complete sanitized record of one verification licence, safe to paste into evidence (no token, no key): what it
 * carries, its state, that nothing commercial refers to it, every ceremony-audit entry about it, and the chain check.
 */
export function verificationLicenceRecord(db: Db, id: string, now = Date.now()) {
  const row = db.prepare("SELECT * FROM verification_licences WHERE id = ?").get(id) as unknown as VerificationLicenceRow | undefined;
  if (!row) throw new CeremonyError(`No verification licence ${id}.`);
  const audit = (db.prepare("SELECT seq, at, action, authorised_by, performed_by, reason, detail, hash FROM licence_ceremony_audit WHERE target = ? ORDER BY seq").all(id) as { seq: number; at: number; action: string; authorised_by: string; performed_by: string; reason: string; detail: string; hash: string }[])
    .map((a) => ({ seq: a.seq, at: new Date(a.at).toISOString(), action: a.action, authorisedBy: a.authorised_by, performedBy: a.performed_by, reason: a.reason, detail: JSON.parse(a.detail) as unknown, hash: a.hash }));
  const inLicences = (db.prepare("SELECT COUNT(*) AS n FROM licences WHERE id = ?").get(id) as { n: number }).n;
  return {
    format: "hcg.store.verification-licence-record/1",
    id: row.id, kid: row.kid, product: row.product_id,
    carries: describeCanary(row.token),
    tokenSha256: tokenSha256(row.token),
    issuedAt: new Date(row.issued_at).toISOString(), revokeBy: new Date(row.revoke_by).toISOString(),
    state: verificationState(row, now),
    revokedAt: row.revoked_at !== null ? new Date(row.revoked_at).toISOString() : null, revokedReason: row.revoked_reason,
    authorisedBy: row.authorised_by, performedBy: row.performed_by, reason: row.reason,
    grants: { purchase: false, payment: false, order: false, entitlements: [] as string[], founding: false, download: false },
    commercialRecords: { licenceRows: inLicences },
    audit, auditChain: verifyCeremonyAudit(db),
  };
}

/** Revoked verification-licence ids, for the signed revocation list. */
export const revokedVerificationLicenceIds = (db: Db) => (db.prepare("SELECT id FROM verification_licences WHERE revoked_at IS NOT NULL").all() as { id: string }[]).map((r) => r.id);
