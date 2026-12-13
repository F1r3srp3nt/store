/**
 * HCG commercial licences, format hcg.license/1 (docs/contracts/hcg-license-v1.md).
 *
 *   HCGL1.<base64url(JSON payload)>.<base64url(Ed25519 signature over "HCGL1." + payload part)>
 *
 * A licence is a signed statement that a purchase entitles its holder to a product edition. It is verified OFFLINE by the
 * app with a public key it ships with (looked up by `kid`); no network, account or HCG Connect sign-in is needed. It holds
 * no personal data: no email, name, account or device. Signing keys are the Store's own, separate from any payment
 * credential, and keys whose id starts with "test-" are refused outside test mode (config.ts) and must be refused by
 * production app builds.
 *
 * A perpetual licence cannot be recalled from a device that never goes online. Revocation (refund, lost dispute) is
 * published in a signed revocation list that apps MAY consult when they are online; it never deletes or locks user data.
 */
import { createPrivateKey, createPublicKey, sign, verify, type KeyObject } from "node:crypto";
import { z } from "zod";

export const LICENSE_FORMAT = "hcg.license/1";
const PREFIX = "HCGL1.";

export const LicensePayloadSchema = z.strictObject({
  /** Contract version. */
  v: z.literal(1),
  /** Signing key id. */
  kid: z.string().min(1).max(64),
  /** Licence id (public, opaque). */
  lic: z.string().regex(/^lic_[A-Za-z0-9_-]{16,64}$/),
  /** Issuer. */
  iss: z.literal("hcg-store"),
  /** Catalogue product id and edition id (null: product without editions). */
  prod: z.string().min(1).max(100),
  ed: z.string().min(1).max(100).nullable(),
  /** Licence type. Only perpetual licences are issued until a subscription policy is approved. */
  typ: z.enum(["perpetual", "subscription", "organization"]),
  /** Purchase reference shown to the customer (the order reference, not a payment identifier). */
  pref: z.string().min(1).max(40),
  /** Issued at, not before, expires (seconds; exp null = perpetual). */
  iat: z.number().int(),
  nbf: z.number().int(),
  exp: z.number().int().nullable(),
  /** Update entitlement: "all" versions, or versions of the same major as `major`. */
  upd: z.strictObject({ policy: z.enum(["all", "same-major"]), major: z.number().int().min(0).nullable() }),
  /** "test" licences are issued by test-mode Stores only and are never valid in production app builds. */
  mode: z.enum(["test", "live"]),
});
export type LicensePayload = z.infer<typeof LicensePayloadSchema>;

export interface LicenseSigner {
  kid: string;
  privateKey: KeyObject;
  publicKey: KeyObject;
}

export function licenseSigner(kid: string, privateKeyPem: string): LicenseSigner {
  const privateKey = createPrivateKey(privateKeyPem);
  if (privateKey.asymmetricKeyType !== "ed25519") throw new Error("The licence signing key must be an Ed25519 private key.");
  return { kid, privateKey, publicKey: createPublicKey(privateKey) };
}

export function signLicense(signer: LicenseSigner, payload: Omit<LicensePayload, "v" | "kid" | "iss">): string {
  const full: LicensePayload = LicensePayloadSchema.parse({ v: 1, kid: signer.kid, iss: "hcg-store", ...payload });
  const body = Buffer.from(JSON.stringify(full)).toString("base64url");
  const sig = sign(null, Buffer.from(PREFIX + body), signer.privateKey).toString("base64url");
  return `${PREFIX}${body}.${sig}`;
}

export type LicenseCheck =
  | { valid: true; payload: LicensePayload }
  | { valid: false; reason: "malformed" | "unknown_key" | "bad_signature" | "test_licence" | "not_yet_valid" | "expired" | "wrong_product" | "wrong_edition" | "revoked" };

/**
 * The reference verifier, what an app does offline. `keys` maps kid → public key (apps embed these). `acceptTest` is
 * true only in test builds. `revoked` is the last revocation list the app saw, if any (optional and best effort).
 */
export function verifyLicense(
  token: string,
  opts: { keys: Record<string, KeyObject>; now: number; product: string; edition: string | null; acceptTest: boolean; revoked?: ReadonlySet<string> },
): LicenseCheck {
  if (!token.startsWith(PREFIX)) return { valid: false, reason: "malformed" };
  const [body, sig, extra] = token.slice(PREFIX.length).split(".");
  if (!body || !sig || extra !== undefined) return { valid: false, reason: "malformed" };
  let payload: LicensePayload;
  try {
    payload = LicensePayloadSchema.parse(JSON.parse(Buffer.from(body, "base64url").toString("utf8")));
  } catch {
    return { valid: false, reason: "malformed" };
  }
  const key = opts.keys[payload.kid];
  if (!key) return { valid: false, reason: "unknown_key" };
  if (!verify(null, Buffer.from(PREFIX + body), key, Buffer.from(sig, "base64url"))) return { valid: false, reason: "bad_signature" };
  if ((payload.mode === "test" || payload.kid.startsWith("test-")) && !opts.acceptTest) return { valid: false, reason: "test_licence" };
  const t = Math.floor(opts.now / 1000);
  if (payload.nbf > t) return { valid: false, reason: "not_yet_valid" };
  if (payload.exp !== null && payload.exp <= t) return { valid: false, reason: "expired" };
  if (payload.prod !== opts.product) return { valid: false, reason: "wrong_product" };
  if (payload.ed !== opts.edition) return { valid: false, reason: "wrong_edition" };
  if (opts.revoked?.has(payload.lic)) return { valid: false, reason: "revoked" };
  return { valid: true, payload };
}

/** Public key as a JWK (OKP / Ed25519), for /api/public/v1/licences/keys and for embedding in apps. */
export function publicJwk(signer: LicenseSigner) {
  const jwk = signer.publicKey.export({ format: "jwk" }) as { kty: string; crv: string; x: string };
  return { kty: jwk.kty, crv: jwk.crv, x: jwk.x, kid: signer.kid, use: "sig", alg: "EdDSA" };
}

/** Signed revocation list: { format, kid, issued_at, revoked: [lic] } plus an Ed25519 signature over the canonical JSON. */
export function signRevocations(signer: LicenseSigner, issuedAt: number, revoked: string[]) {
  const list = { format: "hcg.license-revocations/1", kid: signer.kid, issued_at: new Date(issuedAt).toISOString(), revoked: [...revoked].sort() };
  const signature = sign(null, Buffer.from(JSON.stringify(list)), signer.privateKey).toString("base64url");
  return { ...list, signature };
}
