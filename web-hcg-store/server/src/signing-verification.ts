/**
 * HCG Store's own verification of a macOS file's code signature and notarization, for exact stored bytes.
 *
 * Three levels of signing evidence are kept apart everywhere:
 *   - MEASURED by HCG Store from the bytes on its own server: the file's kind and whether a signature STRUCTURE is
 *     present (artifact-validation.ts). Presence is not validity.
 *   - REPORTED by the uploader: the upload form's "signing, as you checked it", Executable Maker's local
 *     codesign/spctl/stapler result, an HCG Signing Report, the code_signing section of a Release Passport. Each is
 *     bound to the bytes by SHA-256 (which anyone holding the file can compute), so it shows the uploader's claim
 *     about these bytes, never proof. It is displayed, and never satisfies a requirement.
 *   - VERIFIED by HCG Store: Apple's own tools (codesign, spctl, stapler) run by HCG Store's macOS verification
 *     workflow on a macOS runner, on the bytes it fetched from HCG Store's server itself, then recorded by the operator
 *     CLI on the server (signing-verification-cli.ts). There is no HTTP route that writes a verification, so uploaded
 *     JSON can never become one. Only this level satisfies the public macOS requirement: Developer ID signed AND
 *     notarized.
 *
 * The HCG Store server runs Linux and cannot run Apple's tools; a file name, a checksum or a signature structure never
 * stands in for them.
 */
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { transaction, type Db } from "./db";
import { appendPubAudit } from "./release-records";

const hex64 = /^[a-f0-9]{64}$/;

export const SIGNATURE_STATES = ["valid", "invalid", "unsigned"] as const;
export const NOTARIZATION_STATES = ["notarized", "not-notarized", "undetermined"] as const;

const Check = z.strictObject({
  name: z.string().min(1).max(80),
  command: z.string().min(1).max(400),
  exitCode: z.number().int(),
  output: z.string().max(4000),
});

export const SigningVerification = z.strictObject({
  format: z.literal("hcg.store.signing-verification"),
  formatVersion: z.literal(1),
  artifact: z.strictObject({ id: z.string().regex(/^art-[a-f0-9]{16}$/), fileName: z.string().min(1).max(255), sizeBytes: z.number().int().positive(), sha256: z.string().regex(hex64) }),
  verifier: z.strictObject({
    kind: z.literal("hcg-store-ci-macos"),
    repository: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/),
    workflow: z.string().min(1).max(200),
    runId: z.string().regex(/^\d{1,20}$/),
    runAttempt: z.string().regex(/^\d{1,4}$/),
    runUrl: z.string().url().max(300),
    os: z.string().max(120),
  }),
  checkedAt: z.string().max(40),
  /** The SHA-256 the verifier computed itself from the bytes it fetched from HCG Store's server. */
  fetchedSha256: z.string().regex(hex64),
  signature: z.strictObject({
    status: z.enum(SIGNATURE_STATES),
    developerId: z.boolean(),
    authority: z.array(z.string().max(300)).max(10),
    teamId: z.string().regex(/^[A-Z0-9]{10}$/).nullable(),
    secureTimestamp: z.string().max(120).nullable(),
    hardenedRuntime: z.boolean().nullable(),
  }),
  notarization: z.strictObject({
    status: z.enum(NOTARIZATION_STATES),
    gatekeeper: z.enum(["accepted", "rejected", "error"]),
    source: z.string().max(120).nullable(),
    stapled: z.boolean().nullable(),
  }),
  checks: z.array(Check).min(1).max(12),
});
export type SigningVerification = z.infer<typeof SigningVerification>;

/** Output of one command the macOS verifier ran. */
export interface ToolRun { command: string; exitCode: number; output: string }

/**
 * Apple's tools' results → what HCG Store records. Conservative: "notarized" only when Gatekeeper ACCEPTED the code
 * with source "Notarized Developer ID"; "not-notarized" only when Gatekeeper gave a definite answer that it is not
 * (rejected, or accepted from a non-notarized source); anything else (tool error, no network) is "undetermined".
 */
export function classifyMacosChecks(runs: { verify: ToolRun; display: ToolRun | null; assess: ToolRun; staple: ToolRun | null }) {
  const v = runs.verify;
  const status: (typeof SIGNATURE_STATES)[number] = v.exitCode === 0 ? "valid" : /not signed at all|no signature|Status: no signature/i.test(v.output) ? "unsigned" : "invalid";
  const display = runs.display?.output ?? "";
  const authority = [...display.matchAll(/^\s*Authority=(.+)$/gm)].map((m) => m[1]!.trim()).slice(0, 10);
  // pkgutil --check-signature lists the chain as "1. Developer ID Installer: …".
  for (const m of v.output.matchAll(/^\s*\d+\.\s+(Developer ID (?:Application|Installer): .+)$/gm)) if (!authority.includes(m[1]!.trim())) authority.push(m[1]!.trim());
  const team = /TeamIdentifier=([A-Z0-9]{10})\b/.exec(display)?.[1] ?? /\(([A-Z0-9]{10})\)\s*$/m.exec(authority[0] ?? "")?.[1] ?? null;
  const ts = /^\s*Timestamp=(.+)$/m.exec(display)?.[1]?.trim() ?? null;
  const runtime = runs.display ? /flags=0x[0-9a-f]+\([^)]*\bruntime\b/i.test(display) : null;
  const developerId = status === "valid" && /^Developer ID (Application|Installer): /.test(authority[0] ?? "");

  const a = runs.assess;
  const source = /source=([^\n]+)/.exec(a.output)?.[1]?.trim() ?? null;
  const gatekeeper: "accepted" | "rejected" | "error" = a.exitCode === 0 && /\baccepted\b/.test(a.output) ? "accepted" : /\brejected\b/.test(a.output) ? "rejected" : "error";
  let notarization: (typeof NOTARIZATION_STATES)[number] = "undetermined";
  if (gatekeeper === "accepted") notarization = /^Notarized Developer ID$/i.test(source ?? "") ? "notarized" : "not-notarized";
  else if (gatekeeper === "rejected") notarization = "not-notarized";
  const st = runs.staple;
  const stapled = !st ? null : st.exitCode === 0 && /worked/i.test(st.output) ? true : /does not have a ticket stapled|not stapled/i.test(st.output) ? false : null;
  return {
    signature: { status, developerId, authority, teamId: team, secureTimestamp: ts, hardenedRuntime: runtime },
    notarization: { status: notarization, gatekeeper, source, stapled },
  };
}

export class SigningVerificationError extends Error {}

interface ArtifactFacts { id: string; release_id: string; file_name: string; size_bytes: number; sha256: string | null; status: string; platform: string }

/**
 * Records a verification for exactly the stored file it names. Refused unless the record names this file's ID, name,
 * size and SHA-256, the verifier computed the same SHA-256 from the bytes it fetched, and the file is a verified macOS
 * file. Appends to the hash-chained publishing audit. Called only by the operator CLI on the server.
 */
export function recordSigningVerification(db: Db, raw: unknown, ctx: { now: number; recordedBy: string }) {
  const rec = SigningVerification.parse(raw);
  const a = db.prepare("SELECT id, release_id, file_name, size_bytes, sha256, status, platform FROM pub_artifacts WHERE id = ?").get(rec.artifact.id) as ArtifactFacts | undefined;
  if (!a) throw new SigningVerificationError("No such file.");
  if (a.status !== "verified" || !a.sha256) throw new SigningVerificationError(`The file is ${a.status}; only a file HCG Store verified can be signing-verified.`);
  if (a.platform !== "macos") throw new SigningVerificationError("Only macOS files are verified this way.");
  const wrong: string[] = [];
  if (rec.artifact.sha256 !== a.sha256) wrong.push("the SHA-256 is not the stored file's");
  if (rec.fetchedSha256 !== a.sha256) wrong.push("the verifier computed a different SHA-256 from the bytes it fetched");
  if (rec.artifact.sizeBytes !== a.size_bytes) wrong.push("the size is not the stored file's");
  if (rec.artifact.fileName !== a.file_name) wrong.push(`it names ${rec.artifact.fileName}, not ${a.file_name}`);
  if (wrong.length) throw new SigningVerificationError(`This verification does not describe the stored file: ${wrong.join("; ")}.`);
  if (rec.notarization.status === "notarized" && rec.signature.status !== "valid") throw new SigningVerificationError("A file without a valid signature cannot be notarized.");
  const recordedBy = ctx.recordedBy.trim().slice(0, 200);
  if (!recordedBy) throw new SigningVerificationError("Who recorded it is required.");
  const id = `sv-${randomBytes(6).toString("hex")}`;
  transaction(db, () => {
    db.prepare(`INSERT INTO artifact_signing_verifications (id, artifact_id, sha256, size_bytes, verifier, run_id, run_url, checked_at, signature_status, notarization_status, result, recorded_at, recorded_by)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, a.id, a.sha256!, a.size_bytes, rec.verifier.kind, rec.verifier.runId, rec.verifier.runUrl, Date.parse(rec.checkedAt) || ctx.now, rec.signature.status, rec.notarization.status, JSON.stringify(rec), ctx.now, recordedBy);
    appendPubAudit(db, ctx.now, `ci:hcg-store-macos-verification`, "artifact.signing-verified", a.release_id, a.id, {
      verificationId: id, sha256: a.sha256, fileName: a.file_name,
      signature: rec.signature.status, developerId: rec.signature.developerId, teamId: rec.signature.teamId,
      notarization: rec.notarization.status, gatekeeper: rec.notarization.gatekeeper, stapled: rec.notarization.stapled,
      runId: rec.verifier.runId, runUrl: rec.verifier.runUrl, recordedBy,
    });
  });
  return { id, artifactId: a.id, releaseId: a.release_id, signature: rec.signature, notarization: rec.notarization };
}

export interface StoredVerification {
  id: string; checkedAt: number; runId: string; runUrl: string;
  signature: SigningVerification["signature"]; notarization: SigningVerification["notarization"];
}

/** The newest verification of exactly these bytes (a replaced file has a new ID and none). */
export function latestVerification(db: Db, artifactId: string, sha256: string | null): StoredVerification | null {
  if (!sha256) return null;
  const row = db.prepare("SELECT id, checked_at, run_id, run_url, result FROM artifact_signing_verifications WHERE artifact_id = ? AND sha256 = ? ORDER BY recorded_at DESC, rowid DESC LIMIT 1")
    .get(artifactId, sha256) as { id: string; checked_at: number; run_id: string; run_url: string; result: string } | undefined;
  if (!row) return null;
  const rec = JSON.parse(row.result) as SigningVerification;
  return { id: row.id, checkedAt: row.checked_at, runId: row.run_id, runUrl: row.run_url, signature: rec.signature, notarization: rec.notarization };
}

/** What the public macOS requirement needs: a valid Developer ID signature and notarization, both verified by HCG Store. */
export function meetsPublicMacosRequirement(v: StoredVerification | null): boolean {
  return !!v && v.signature.status === "valid" && v.signature.developerId && v.notarization.status === "notarized";
}
