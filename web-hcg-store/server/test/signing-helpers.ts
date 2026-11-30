/**
 * Tests: record HCG Store's own macOS signing verification for a stored file, the way the operator CLI does after the
 * verify-macos-signing workflow ran Apple's tools on the stored bytes. Only this level of evidence meets the public
 * macOS requirement; a reported "notarized" never does.
 */
import type { Db } from "../src/db";
import { recordSigningVerification } from "../src/signing-verification";

export interface VerifyOptions {
  signature?: "valid" | "invalid" | "unsigned";
  developerId?: boolean;
  notarization?: "notarized" | "not-notarized" | "undetermined";
  runId?: string;
  now?: number;
  /** Override what the record claims about the file (to test refusals). */
  artifact?: Partial<{ fileName: string; sizeBytes: number; sha256: string }>;
  fetchedSha256?: string;
}

export function verificationRecord(db: Db, artifactId: string, o: VerifyOptions = {}) {
  const a = db.prepare("SELECT id, file_name, size_bytes, sha256 FROM pub_artifacts WHERE id = ?").get(artifactId) as { id: string; file_name: string; size_bytes: number; sha256: string | null };
  const signature = o.signature ?? "valid";
  const developerId = o.developerId ?? signature === "valid";
  const notarization = o.notarization ?? (signature === "valid" ? "notarized" : "not-notarized");
  const runId = o.runId ?? "9000000001";
  const sha = a.sha256 ?? "0".repeat(64);
  const authority = signature === "valid" ? [developerId ? "Developer ID Application: Example Developer (ABCDE12345)" : "Apple Development: dev@example.test (ABCDE12345)", "Developer ID Certification Authority", "Apple Root CA"] : [];
  return {
    format: "hcg.store.signing-verification", formatVersion: 1,
    artifact: { id: a.id, fileName: a.file_name, sizeBytes: a.size_bytes, sha256: sha, ...o.artifact },
    verifier: { kind: "hcg-store-ci-macos", repository: "example/store", workflow: "Verify macOS signing (HCG Store)", runId, runAttempt: "1", runUrl: `https://github.com/example/store/actions/runs/${runId}`, os: "macOS 15.5" },
    checkedAt: new Date(o.now ?? Date.UTC(2026, 10, 30)).toISOString(),
    fetchedSha256: o.fetchedSha256 ?? sha,
    signature: { status: signature, developerId, authority, teamId: signature === "valid" ? "ABCDE12345" : null, secureTimestamp: null, hardenedRuntime: signature === "valid" ? true : null },
    notarization: {
      status: notarization,
      gatekeeper: notarization === "notarized" ? "accepted" : notarization === "not-notarized" ? "rejected" : "error",
      source: notarization === "notarized" ? "Notarized Developer ID" : notarization === "not-notarized" ? "Unnotarized Developer ID" : null,
      stapled: notarization === "notarized" ? true : null,
    },
    checks: [{ name: "codesign --verify --deep --strict", command: "/usr/bin/codesign --verify --deep --strict --verbose=2 HCG-Mail.app", exitCode: signature === "valid" ? 0 : 1, output: signature === "valid" ? "valid on disk" : "code object is not signed at all" }],
  };
}

/** Records a verification as the operator CLI would. Defaults: valid Developer ID signature, notarized. */
export function storeVerifyMacos(db: Db, artifactId: string, o: VerifyOptions = {}) {
  // Recorded "now" in the test's own time (the latest audit entry), so the audit stays in order.
  const now = o.now ?? ((db.prepare("SELECT MAX(at) AS at FROM pub_audit").get() as { at: number | null }).at ?? Date.UTC(2026, 10, 30));
  return recordSigningVerification(db, verificationRecord(db, artifactId, { ...o, now }), { now, recordedBy: "test-operator via GitHub Actions run 1" });
}
