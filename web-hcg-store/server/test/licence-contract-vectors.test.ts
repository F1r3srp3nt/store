// @vitest-environment node
/**
 * The shared licensing contract's conformance vectors (docs/contracts/hcg-license-v1.vectors.json), run against the
 * Store's reference verifier. LifeOS runs the same file against its own verifier; both must give every expected
 * result. The file is public material only.
 */
import { createHash, createPublicKey, verify, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { verifyLicense } from "../src/licensing";
import { scanText } from "../../scripts/check-repo-secrets.mjs";
import { ROOT } from "./harness";

const FILE = join(ROOT, "docs/contracts/hcg-license-v1.vectors.json");
const CONTRACT = join(ROOT, "docs/contracts/hcg-license-v1.md");
const raw = readFileSync(FILE, "utf8");
const doc = JSON.parse(raw) as {
  contract: string; contractVersion: string; verificationTime: string;
  keys: { format: string; keys: { kid: string; x: string; kty: string; crv: string; use: string; alg: string; status: string }[] };
  testKeys: { keys: { kid: string; x: string }[] };
  revocationList: Record<string, unknown>;
  vectors: { id: string; token: string; keySet: "keys" | "keys+testKeys"; product: string; edition: string | null; acceptTest: boolean; useRevocationList: boolean; expect: { valid: boolean; reason?: string } }[];
  revocationListVectors: { id: string; list: Record<string, unknown>; expect: { signatureValid: boolean } }[];
};
const toKeys = (ks: { kid: string; x: string }[]) => Object.fromEntries(ks.map((k) => [k.kid, createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: k.x }, format: "jwk" })])) as Record<string, KeyObject>;
function listSignatureValid(list: Record<string, unknown>, keys: Record<string, KeyObject>) {
  const { signature, ...body } = list as { signature: string; kid: string };
  return !!keys[body.kid] && verify(null, Buffer.from(JSON.stringify(body)), keys[body.kid]!, Buffer.from(signature, "base64url"));
}

describe("hcg-license-v1 conformance vectors", () => {
  it("are for the contract version the contract document states, and hold public material only", () => {
    const text = readFileSync(CONTRACT, "utf8");
    expect(text).toContain(`Contract version: **${doc.contractVersion}**`);
    expect(doc.contract).toBe("hcg-license-v1");
    expect(scanText(raw)).toEqual([]);
    expect(raw).not.toMatch(/"d"\s*:|PRIVATE KEY/);
    expect(doc.keys.format).toBe("hcg.license-keys/1");
    expect(doc.keys.keys.map((k) => k.status)).toEqual(["current", "retired", "next"]);
    for (const k of doc.keys.keys) expect(k).toMatchObject({ kty: "OKP", crv: "Ed25519", use: "sig", alg: "EdDSA" });
    // The contract names the vectors file by its SHA-256, so both apps can pin exactly the same file.
    expect(text).toContain(createHash("sha256").update(raw).digest("hex"));
  });

  it("the reference verifier gives every expected result", () => {
    const now = Date.parse(doc.verificationTime);
    const keys = toKeys(doc.keys.keys);
    const all = { ...keys, ...toKeys(doc.testKeys.keys) };
    expect(listSignatureValid(doc.revocationList, keys)).toBe(true);
    const revoked = new Set((doc.revocationList as { revoked: string[] }).revoked);
    expect(doc.vectors.length).toBeGreaterThanOrEqual(20);
    for (const v of doc.vectors) {
      const r = verifyLicense(v.token, { keys: v.keySet === "keys+testKeys" ? all : keys, now, product: v.product, edition: v.edition, acceptTest: v.acceptTest, revoked: v.useRevocationList ? revoked : undefined });
      expect({ id: v.id, valid: r.valid, reason: r.valid ? undefined : r.reason }).toEqual({ id: v.id, valid: v.expect.valid, reason: v.expect.reason });
    }
  });

  it("revocation lists verify only with a key in the document, and only untampered", () => {
    const keys = toKeys(doc.keys.keys);
    for (const v of doc.revocationListVectors) expect({ id: v.id, ok: listSignatureValid(v.list, keys) }).toEqual({ id: v.id, ok: v.expect.signatureValid });
  });
});
