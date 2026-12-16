/**
 * Writes the conformance vectors of the shared licensing contract (docs/contracts/hcg-license-v1.md 1.0.0) to
 * docs/contracts/hcg-license-v1.vectors.json. Every app that verifies HCG licences (LifeOS first) runs these vectors
 * in its test suite and must reproduce every expected result; HCG Store runs them in
 * server/test/licence-contract-vectors.test.ts against its reference verifier.
 *
 *   npx tsx scripts/licence-vectors.ts
 *
 * The signing keys are generated in memory for this run and discarded: only public keys, signed tokens and signed
 * lists are written. They are throwaway vector keys, never a Store key. Re-running produces new keys and tokens; the
 * expected results stay the same. Change the vectors only together with a contract version change.
 */
import { generateKeyPairSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { keyDocument, licenseSigner, signLicense, signRevocations, type LicensePayload, type LicenseSigner } from "../server/src/licensing";

const OUT = join(import.meta.dirname, "..", "docs/contracts/hcg-license-v1.vectors.json");
const signer = (kid: string) => licenseSigner(kid, generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString());

// Throwaway keys. "vector-live-*" ids are deliberately not "test-…", so production-build behaviour can be checked;
// they are not and never will be HCG Store keys, and are not in any app.
const current = signer("vector-live-current");
const retired = signer("vector-live-retired");
const next = signer("vector-live-next");
const testKey = signer("test-vector-key");
const removed = signer("vector-live-removed"); // a compromised key: removed from the document, so unknown to apps

const T = 1_798_761_600; // 2027-01-01T00:00:00Z
const NOW_MS = (T + 86_400) * 1000; // the verification time of every vector: 2027-01-02T00:00:00Z
type Body = Omit<LicensePayload, "v" | "kid" | "iss">;
const base: Body = { lic: "lic_vectorStandard000001", prod: "hcg-lifeos", ed: "standard", typ: "perpetual", pref: "HCG-VECTOR-1", iat: T, nbf: T, exp: null, upd: { policy: "same-major", major: 1 }, mode: "live", pat: T };
const sign = (s: LicenseSigner, over: Partial<Body> = {}) => signLicense(s, { ...base, ...over });
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

const keys = keyDocument(current, [{ ...pub(retired), status: "retired" }, { ...pub(next), status: "next" }]);
const testKeys = keyDocument(testKey, []);
function pub(s: LicenseSigner) {
  const j = s.publicKey.export({ format: "jwk" }) as { x: string };
  return { kid: s.kid, kty: "OKP" as const, crv: "Ed25519" as const, x: j.x };
}

const valid = sign(current);
const [vp, vb, vs] = [valid.slice(0, 6), valid.slice(6).split(".")[0]!, valid.slice(6).split(".")[1]!];
const tamperedBody = b64({ ...JSON.parse(Buffer.from(vb, "base64url").toString()), ed: "founding-player" });
const revokedList = signRevocations(current, NOW_MS - 3600_000, ["lic_vectorRevoked0000001", "lic_canaryVector00000001"]);
const { signature: _s, ...listBody } = revokedList;
const tamperedList = { ...listBody, revoked: ["lic_vectorRevoked0000001"], signature: revokedList.signature };
const listByNext = signRevocations(next, NOW_MS - 1800_000, []);
const listByRemoved = signRevocations(removed, NOW_MS - 1800_000, []);

type Expect = { valid: true } | { valid: false; reason: string };
const vectors: { id: string; description: string; token: string; keySet: "keys" | "keys+testKeys"; product: string; edition: string | null; acceptTest: boolean; useRevocationList: boolean; expect: Expect }[] = [];
const v = (id: string, description: string, token: string, expect: Expect, o: { product?: string; edition?: string | null; acceptTest?: boolean; revocations?: boolean; testKeys?: boolean } = {}) =>
  vectors.push({ id, description, token, keySet: o.testKeys ? "keys+testKeys" : "keys", product: o.product ?? "hcg-lifeos", edition: o.edition === undefined ? "standard" : o.edition, acceptTest: o.acceptTest ?? false, useRevocationList: o.revocations ?? false, expect });

v("valid-standard", "A live perpetual Standard licence signed by the current key.", valid, { valid: true });
v("valid-founding-player", "Founding Player edition with entitlement keys and updates for all versions.", sign(current, { lic: "lic_vectorFounding000001", ed: "founding-player", upd: { policy: "all", major: null }, ent: ["lifeos.founding-player", "lifeos.founding-generation.2026", "pip.founding-player.2026"] }), { valid: true }, { edition: "founding-player" });
v("valid-retired-key", "Signed by a retired key: lifetime licences keep verifying after a rotation.", sign(retired, { lic: "lic_vectorRetired0000001" }), { valid: true });
v("valid-next-key", "Signed by the published next key (after the Store promotes it).", sign(next, { lic: "lic_vectorNextKey0000001" }), { valid: true });
v("valid-without-optional", "No `ent` and no `pat` (licences issued before they existed stay valid).", (() => { const { pat: _p, ...b } = base; return signLicense(current, { ...b, lic: "lic_vectorNoOptional0001" }); })(), { valid: true });
v("valid-revocation-list-other", "A valid licence not in the revocation list.", valid, { valid: true }, { revocations: true });
v("malformed-prefix", "Wrong prefix.", "HCGL2." + valid.slice(6), { valid: false, reason: "malformed" });
v("malformed-parts", "A third part after the signature.", valid + ".x", { valid: false, reason: "malformed" });
v("malformed-unknown-field", "An unknown payload field (only `ent` and `pat` are optional additions within /1).", (() => { const b = b64({ ...JSON.parse(Buffer.from(vb, "base64url").toString()), extra: 1 }); return `${vp}${b}.${vs}`; })(), { valid: false, reason: "malformed" });
v("unknown-key", "Signed by a key that is not in the document (for example a compromised key that was removed).", sign(removed, { lic: "lic_vectorRemoved0000001" }), { valid: false, reason: "unknown_key" });
v("bad-signature", "The payload was changed after signing (edition raised to Founding Player).", `${vp}${tamperedBody}.${vs}`, { valid: false, reason: "bad_signature" }, { edition: "founding-player" });
const testLicence = sign(testKey, { lic: "lic_vectorTestMode000001", mode: "test" });
v("test-key-not-embedded", "A test-key licence in a production build, which embeds no test key.", testLicence, { valid: false, reason: "unknown_key" });
v("test-licence-production-build", "A test-key, test-mode licence in a production build that (wrongly) holds the test key too: still refused.", testLicence, { valid: false, reason: "test_licence" }, { testKeys: true });
v("test-mode-live-key", "mode \"test\" signed by a live key, in a production build.", sign(current, { lic: "lic_vectorTestMode000002", mode: "test" }), { valid: false, reason: "test_licence" });
v("test-licence-test-build", "The test licence in a test build that embeds test keys and accepts them.", testLicence, { valid: true }, { acceptTest: true, testKeys: true });
v("not-yet-valid", "nbf is after the verification time.", sign(current, { lic: "lic_vectorFuture00000001", nbf: T + 2 * 86_400 }), { valid: false, reason: "not_yet_valid" });
v("expired", "exp is before the verification time.", sign(current, { lic: "lic_vectorExpired0000001", exp: T + 3600 }), { valid: false, reason: "expired" });
v("wrong-product", "A licence for another HCG product.", sign(current, { lic: "lic_vectorOtherProduct01", prod: "hcg-mail", ed: null }), { valid: false, reason: "wrong_product" });
v("wrong-edition", "A Standard licence checked by a Founding Player edition gate.", valid, { valid: false, reason: "wrong_edition" }, { edition: "founding-player" });
v("revoked", "In the signed revocation list.", sign(current, { lic: "lic_vectorRevoked0000001" }), { valid: false, reason: "revoked" }, { revocations: true });
v("revoked-before-expiry-and-product", "Revocation is reported before time, product and edition: a revoked, expired licence for another product is `revoked`.", sign(current, { lic: "lic_vectorRevoked0000001", prod: "hcg-mail", ed: null, exp: T + 3600 }), { valid: false, reason: "revoked" }, { revocations: true });
const canary = sign(current, { lic: "lic_canaryVector00000001", prod: "canary.lifeos-ceremony", ed: null, pref: "CANARY", exp: T + 2 * 86_400, upd: { policy: "same-major", major: null }, pat: undefined });
v("canary-not-lifeos", "The restricted canary (reserved `canary.` namespace, no `ent`, no `pat`, pref CANARY): the signature verifies, LifeOS refuses it as another product.", canary, { valid: false, reason: "wrong_product" });
v("canary-revoked", "The same canary after revocation: refused as revoked.", canary, { valid: false, reason: "revoked" }, { revocations: true });

const doc = {
  $comment: "Conformance vectors for docs/contracts/hcg-license-v1.md. Public material only; generated by scripts/licence-vectors.ts with throwaway keys that are not HCG Store keys. Verify every vector at verificationTime with the public keys of `keys` (keySet keys) or of `keys` and `testKeys` together (keySet keys+testKeys), acceptTest as given, using `revocationList` only where useRevocationList is true and only after its signature verifies.",
  contract: "hcg-license-v1",
  contractVersion: "1.0.0",
  verificationTime: new Date(NOW_MS).toISOString(),
  keys,
  testKeys,
  revocationList: revokedList,
  vectors,
  revocationListVectors: [
    { id: "list-valid", description: "Signed by the current key.", list: revokedList, expect: { signatureValid: true } },
    { id: "list-tampered", description: "An id removed after signing.", list: tamperedList, expect: { signatureValid: false } },
    { id: "list-by-next", description: "Signed by the next key, after promotion: valid for an app that shipped next.", list: listByNext, expect: { signatureValid: true } },
    { id: "list-by-removed-key", description: "Signed by a key not in the document: not accepted.", list: listByRemoved, expect: { signatureValid: false } },
  ],
};
writeFileSync(OUT, JSON.stringify(doc, null, 2) + "\n");
console.log(`Wrote ${vectors.length} licence vectors and 4 revocation-list vectors (public material only).`);
