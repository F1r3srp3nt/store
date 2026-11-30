// @vitest-environment node
/**
 * Release evidence for macOS files, kept in separate dimensions: account authorization, artifact integrity, the code
 * signature, notarization and separation of duties. The shape under test is the HCG Mail 1.0.0 build 3 macOS release
 * as it is in production: a manual upload of HCG-Mail.app.zip through the website, submitted by the person who created
 * it, a signature structure present, nothing verified, no Release Passport.
 *
 *   - "Not checked" (no verification of these bytes) is never presented as "not notarized".
 *   - Reported evidence (the upload form, an HCG Signing Report, a Release Passport's code_signing) is shown and never
 *     satisfies the public requirement. Only HCG Store's own macOS check (Apple's tools on the stored bytes, recorded by
 *     the operator CLI) does.
 *   - A founder exception resolves separation of duties only. It is not available while signing or notarization is
 *     unmet, and once they are met it works for exactly these files.
 *   - New bytes have no verification, take the release back to draft and void the exception's file binding.
 */
import { createHash, randomBytes } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { featureEdition, type TestLedgerAuthority } from "../src/entitlements";
import { classifyMacosChecks, recordSigningVerification, SigningVerificationError } from "../src/signing-verification";
import { startHarness, type Client, type Harness } from "./harness";
import { storeVerifyMacos, verificationRecord } from "./signing-helpers";

const FOUNDER = { sub: "user-founder", email: "founder@example.test", name: "Founder" };
const REVIEWER = { sub: "user-reviewer", email: "reviewer@example.test", name: "Reviewer" };
const PRODUCT = "fixture-quasar-shell";
const ALL = ["store.publish", "store.release.approve", "store.release.publish"];

let h: Harness;
beforeEach(async () => {
  h = await startHarness({
    env: {
      HCG_STORE_PUBLISHING: "enabled", HCG_STORE_UPLOAD_CHUNK_MB: "1",
      HCG_STORE_PUBLISHER_CENTRAL_ID: "store.publish", HCG_STORE_RELEASE_APPROVER_CENTRAL_ID: "store.release.approve", HCG_STORE_RELEASE_PUBLICATION_CENTRAL_ID: "store.release.publish",
    },
  });
  const ledger = h.authority as TestLedgerAuthority;
  for (const f of ALL) ledger.grant(FOUNDER.sub, "hcg.store", featureEdition(f), "test", null);
  for (const f of ALL.slice(1)) ledger.grant(REVIEWER.sub, "hcg.store", featureEdition(f), "test", null);
  for (const u of [FOUNDER, REVIEWER]) ledger.grant(u.sub, "hcg.store", featureEdition("store.admin"), "test", null);
  ledger.setFounderPolicy(FOUNDER.sub, true);
});
afterEach(async () => h.stop());

type J = Record<string, any>;
const sha = (b: Buffer, alg = "sha256") => createHash(alg).update(b).digest("hex");
function zip(files: { name: string; data: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const comp = deflateRawSync(f.data);
    const name = Buffer.from(f.name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(f.data.length, 22); lh.writeUInt16LE(name.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(0x031e, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(f.data.length, 24);
    ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE((0o100644 << 16) >>> 0, 38); ch.writeUInt32LE(offset, 42);
    locals.push(lh, name, comp);
    central.push(ch, name);
    offset += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
/** A .app in a ZIP with a signature structure (_CodeSignature), which is not a verified signature. */
const mailApp = () => zip([
  { name: "HCG-Mail.app/Contents/Info.plist", data: Buffer.from("<plist/>") },
  { name: "HCG-Mail.app/Contents/MacOS/HCG-Mail", data: randomBytes(4096) },
  { name: "HCG-Mail.app/Contents/_CodeSignature/CodeResources", data: Buffer.from("<plist/>") },
]);
const MAC = { fileName: "HCG-Mail.app.zip", platform: "macos", format: "zip", architectures: ["arm64"], buildProvider: "manual-upload" };

async function call(c: Client, method: string, path: string, body?: unknown): Promise<{ status: number; body: J }> {
  const r = await c.request(path, { method, ...(body !== undefined ? { json: body } : {}) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as J };
}
async function upload(c: Client, releaseId: string, file: Buffer, decl: J = MAC) {
  const d = await call(c, "POST", `/api/v1/publishing/releases/${releaseId}/artifacts`, { sizeBytes: file.length, sha256: sha(file), ...decl });
  expect(d.status, JSON.stringify(d.body)).toBe(201);
  const r = await fetch(d.body.uploadUrl, { method: "PUT", headers: { "content-range": `bytes 0-${file.length - 1}/${file.length}` }, body: file });
  expect(r.status).toBe(200);
  const done = await call(c, "POST", `/api/v1/publishing/artifacts/${d.body.artifact.id}/complete`);
  expect(done.status, JSON.stringify(done.body)).toBe(200);
  return done.body.artifact as J;
}
/** The HCG Mail 1.0.0 build 3 shape: created and submitted by the same (founder) account on the website. */
async function submittedMacRelease(founder: Client, decl: J = MAC) {
  const r = await call(founder, "POST", "/api/v1/publishing/releases", {
    productId: PRODUCT, editionId: "standard", version: "1.0.0", build: "3", channel: "stable", distribution: "paid", eligibility: "public", releaseNotes: ["TEST 1.0.0 build 3."],
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const file = mailApp();
  const art = await upload(founder, r.body.id, file, decl);
  expect((await call(founder, "POST", `/api/v1/publishing/releases/${r.body.id}/submit`)).status).toBe(200);
  return { id: r.body.id as string, art, file };
}
const readiness = async (c: Client, id: string) => (await call(c, "GET", `/api/v1/publishing/releases/${id}/readiness`)).body;
const categories = (g: J) => [...new Set((g.blockers as J[]).map((b) => b.category))].sort();
const exceptionFor = async (c: Client, id: string) => {
  const rd = await readiness(c, id);
  return call(c, "POST", `/api/v1/publishing/releases/${id}/founder-exception`, { confirm: "1.0.0", reason: "TEST: founder-operated HCG Mail build", filesDigest: rd.governance.filesDigest });
};

describe("macOS release evidence: separate dimensions, exact blockers", () => {
  it("HCG Mail 1.0.0 build 3 as in production: signature and notarization are NOT CHECKED (not 'not notarized'), and the founder exception waits for them", async () => {
    const founder = await h.signIn(FOUNDER);
    const { id, art } = await submittedMacRelease(founder);
    const rd = await readiness(founder, id);

    // Authorization and integrity pass; they are reported on their own.
    expect(rd.requirements.authorization).toEqual({ submit: true, approve: true, publication: true });
    expect(rd.requirements.integrity).toMatchObject({ verifiedFiles: 1, pending: 0, rejected: 0 });
    // Signing and notarization: not met because nothing was verified, said as such.
    expect(rd.requirements.signing.met).toBe(false);
    expect(rd.requirements.signing.blockers.join(" ")).toMatch(/signature NOT CHECKED\. HCG Store has no verification of these bytes \(a signature structure is present, which is not a verification\)/);
    expect(rd.requirements.notarization.met).toBe(false);
    expect(rd.requirements.notarization.blockers.join(" ")).toMatch(/notarization NOT CHECKED: no verification of these bytes yet\. This is not a finding that it is not notarized\./);
    expect(rd.requirements.notarization.blockers.join(" ")).toContain(art.id);
    expect(rd.requirements.separation).toEqual({ required: true, sameParty: true, resolvedBy: null });
    // The per-file summary the Control Center shows: null = not checked, never false.
    expect(rd.signing.notarized).toEqual([{ fileName: "HCG-Mail.app.zip", artifactId: art.id, state: "not-checked", notarized: null }]);
    const f = rd.files.list[0];
    expect(f.readiness.status).toBe("signature-not-verified");
    expect(f.evidence).toMatchObject({
      integrity: { state: "verified", sha256: art.sha256, passport: { state: "none" }, buildProvider: "manual-upload" },
      signing: { state: "not-checked", structure: "present", verifiedBy: null, verified: null },
      notarization: { state: "not-checked", verifiedBy: null },
      reported: [],
      publicRequirementMet: false,
    });

    // Each action shows its exact blockers by dimension.
    expect(categories(rd.steps.approve)).toEqual(["notarization", "separation", "signing"]);
    // The founder exception is not blocked by authorization or by separation itself: only by the unmet file
    // requirements, which it never waives.
    expect(categories(rd.steps.founderException)).toEqual(["notarization", "signing"]);
    expect(rd.steps.publish.allowed).toBe(false);
    const refused = await exceptionFor(founder, id);
    expect(refused.status).toBe(409);
    // A reviewer (another person) is refused for the same file reasons, not for separation.
    const reviewer = await h.signIn(REVIEWER);
    const rv = await readiness(reviewer, id);
    expect(categories(rv.steps.approve)).toEqual(["notarization", "signing"]);
    const tryApprove = await call(reviewer, "POST", `/api/v1/publishing/releases/${id}/approve`, { eligibility: "public", confirm: "1.0.0" });
    expect(tryApprove.body.error.code).toBe("not_installable");
    expect(tryApprove.body.error.message).toMatch(/NOT CHECKED/);
    expect(tryApprove.body.error.message).not.toMatch(/: NOT notarized/);
  });

  it("reported 'notarized' (upload declaration, HCG Signing Report-style claim, Release Passport code_signing) is shown but never satisfies the requirement", async () => {
    const founder = await h.signIn(FOUNDER);
    const { id, art, file } = await submittedMacRelease(founder, { ...MAC, signing: { status: "notarized", evidence: "TEST: notarytool Accepted; stapled", tool: "HCG Executable Maker 2.4" } });
    const passport = {
      format: "hcg.release-passport", formatVersion: 1, source: { repository: "example/hcg-mail", commit: "8bb1a4f078326da6373962cb81a96f88675bc3f4" }, build: { provider: "github-actions", run_id: 77 },
      artifact: { filename: "HCG-Mail.app.zip", size: file.length, sha256: sha(file), sha512: sha(file, "sha512") },
      code_signing: { status: "signed", authority: "Developer ID Application: Example (ABCDE12345)", team_id: "ABCDE12345", signature_valid: true, gatekeeper: "accepted", notarization: "Notarized Developer ID", notarized: true },
    };
    // Awaiting review, the matching passport may still be attached; arbitrary JSON for other bytes is refused.
    const wrong = await call(founder, "POST", `/api/v1/publishing/artifacts/${art.id}/passport`, { ...passport, artifact: { ...passport.artifact, sha256: "0".repeat(64) } });
    expect(wrong).toMatchObject({ status: 422, body: { error: { code: "passport_mismatch" } } });
    const ok = await call(founder, "POST", `/api/v1/publishing/artifacts/${art.id}/passport`, passport);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await call(founder, "GET", `/api/v1/publishing/releases/${id}`)).body.status).toBe("submitted"); // evidence does not change the files

    const rd = await readiness(founder, id);
    const ev = rd.files.list[0].evidence;
    expect(ev.reported).toEqual([
      expect.objectContaining({ source: "Uploader's check (HCG Executable Maker 2.4)", signature: "signed", notarization: "notarized" }),
      expect.objectContaining({ source: "Release Passport code_signing (HCG Executable Maker)", signature: "signed", notarization: "notarized" }),
    ]);
    expect(ev.integrity.passport).toMatchObject({ state: "matched", provider: "github-actions", runId: "77" });
    expect(ev).toMatchObject({ signing: { state: "not-checked" }, notarization: { state: "not-checked" }, publicRequirementMet: false });
    expect(rd.requirements.notarization.met).toBe(false);
    expect(categories(rd.steps.founderException)).toEqual(["notarization", "signing"]);
  });

  it("after HCG Store's macOS check shows a valid Developer ID signature and notarization, the audited founder exception works for exactly these files", async () => {
    const founder = await h.signIn(FOUNDER);
    const { id, art } = await submittedMacRelease(founder);
    const rec = storeVerifyMacos(h.db, art.id, { runId: "123456" });
    expect(rec).toMatchObject({ artifactId: art.id, releaseId: id, notarization: { status: "notarized" } });

    let rd = await readiness(founder, id);
    expect(rd.requirements.signing).toEqual({ required: true, met: true, blockers: [] });
    expect(rd.requirements.notarization).toEqual({ required: true, met: true, blockers: [] });
    expect(rd.signing.notarized).toEqual([{ fileName: "HCG-Mail.app.zip", artifactId: art.id, state: "verified-notarized", notarized: true }]);
    expect(rd.files.list[0].evidence.notarization.verifiedBy).toMatchObject({ runId: "123456" });
    // Only separation of duties remains, and the founder exception resolves it.
    expect(categories(rd.steps.approve)).toEqual(["separation"]);
    expect(rd.steps.founderException.allowed).toBe(true);
    expect(rd.steps.approve.resolution).toEqual({ action: "founder-exception", label: "Record founder exception" });
    const ex = await exceptionFor(founder, id);
    expect(ex.status).toBe(201);
    expect(ex.body.exception).toMatchObject({ kind: "founder-operated", artifactDigest: rd.governance.filesDigest });
    rd = await readiness(founder, id);
    expect(rd.requirements.separation.resolvedBy).toBe("founder-exception");
    expect(rd.steps.approve.allowed).toBe(true);
    // Nothing was approved or published by recording evidence or the exception.
    expect(rd.status).toBe("submitted");
    const audit = (await call(founder, "GET", `/api/v1/publishing/releases/${id}`)).body.audit.map((a: J) => a.action);
    expect(audit).toEqual(expect.arrayContaining(["artifact.signing-verified", "release.exception-granted"]));
    expect(audit).not.toContain("release.approved");
    expect(audit).not.toContain("release.published");
    // The founder may now approve it publicly (a deliberate step in the browser, never automatic).
    expect((await call(founder, "POST", `/api/v1/publishing/releases/${id}/approve`, { eligibility: "public", confirm: "1.0.0" })).status).toBe(200);
  });

  it("checked and NOT notarized is a definite finding, with a different blocker; undetermined is neither; the exception stays unavailable", async () => {
    const founder = await h.signIn(FOUNDER);
    const { id, art } = await submittedMacRelease(founder);
    storeVerifyMacos(h.db, art.id, { notarization: "not-notarized", runId: "222" });
    let rd = await readiness(founder, id);
    expect(rd.requirements.signing.met).toBe(true);
    expect(rd.requirements.notarization.blockers.join(" ")).toMatch(/HCG-Mail\.app\.zip: NOT notarized \(HCG Store's macOS check, run 222\): Gatekeeper rejected, source Unnotarized Developer ID\. Notarize it/);
    expect(rd.requirements.notarization.blockers.join(" ")).not.toMatch(/NOT CHECKED/);
    expect(rd.signing.notarized[0]).toMatchObject({ state: "verified-not-notarized", notarized: false });
    expect(categories(rd.steps.founderException)).toEqual(["notarization"]);
    expect((await exceptionFor(founder, id)).status).toBe(409);

    // A later check that cannot decide does not turn into either answer.
    storeVerifyMacos(h.db, art.id, { notarization: "undetermined", runId: "333" });
    rd = await readiness(founder, id);
    expect(rd.signing.notarized[0]).toMatchObject({ state: "verified-undetermined", notarized: null });
    expect(rd.requirements.notarization.blockers.join(" ")).toMatch(/notarization could not be determined \(HCG Store's macOS check, run 333\)/);

    // A valid signature that is not Developer ID fails the signing dimension.
    storeVerifyMacos(h.db, art.id, { developerId: false, notarization: "not-notarized", runId: "444" });
    rd = await readiness(founder, id);
    expect(rd.requirements.signing.blockers.join(" ")).toMatch(/not signed with a Developer ID certificate \(HCG Store's macOS check, run 444\)/);
  });

  it("changed bytes invalidate everything tied to the previous ones: approval, verification and the exception's file binding", async () => {
    const founder = await h.signIn(FOUNDER);
    const { id, art } = await submittedMacRelease(founder);
    storeVerifyMacos(h.db, art.id);
    expect((await exceptionFor(founder, id)).status).toBe(201);
    expect((await call(founder, "POST", `/api/v1/publishing/releases/${id}/approve`, { eligibility: "public", confirm: "1.0.0" })).status).toBe(200);
    // Once approved, no more evidence is attached to the record.
    const late = await call(founder, "POST", `/api/v1/publishing/artifacts/${art.id}/passport`, { format: "hcg.release-passport", formatVersion: 1, artifact: { filename: "HCG-Mail.app.zip", size: 1, sha256: "0".repeat(64), sha512: "0".repeat(128) } });
    expect(late).toMatchObject({ status: 409, body: { error: { code: "not_draft" } } });

    // Replace the file (for example after notarizing and stapling in Executable Maker). File names are unique within a
    // release, so the notarized file gets its own name; the old bytes are kept, immutable, but leave the release.
    const replacement = await upload(founder, id, mailApp(), { ...MAC, fileName: "HCG-Mail-1.0.0-3-notarized.app.zip", replaces: art.id });
    const view = (await call(founder, "GET", `/api/v1/publishing/releases/${id}`)).body;
    expect(view.status).toBe("draft");
    expect(view.audit.map((a: J) => a.action)).toEqual(expect.arrayContaining(["release.approval-invalidated", "artifact.replaced"]));
    expect(view.artifacts.filter((a: J) => a.status !== "removed").map((a: J) => a.id)).toEqual([replacement.id]);
    expect(view.artifacts.find((a: J) => a.id === art.id).status).toBe("removed");
    const rd = await readiness(founder, id);
    expect(rd.governance.exception).toBeNull();
    expect(rd.requirements.separation.resolvedBy).toBeNull();
    const f = rd.files.list.find((x: J) => x.id === replacement.id);
    expect(f.evidence).toMatchObject({ signing: { state: "not-checked" }, notarization: { state: "not-checked" }, publicRequirementMet: false });
    // The old verification cannot be applied to the new file: it names other bytes.
    const moved = { ...verificationRecord(h.db, replacement.id), artifact: { id: replacement.id, fileName: replacement.fileName, sizeBytes: replacement.sizeBytes, sha256: art.sha256 } };
    expect(() => recordSigningVerification(h.db, moved, { now: 1, recordedBy: "t" })).toThrow(/does not describe the stored file/);
  });
});

describe("recording HCG Store's macOS verification", () => {
  it("is refused unless it describes exactly the stored bytes of a verified macOS file", async () => {
    const founder = await h.signIn(FOUNDER);
    const { id, art } = await submittedMacRelease(founder);
    const rec = (o: Parameters<typeof verificationRecord>[2]) => () => storeVerifyMacos(h.db, art.id, o);
    expect(rec({ artifact: { sha256: "1".repeat(64) } })).toThrow(/the SHA-256 is not the stored file's/);
    expect(rec({ fetchedSha256: "2".repeat(64) })).toThrow(/the verifier computed a different SHA-256/);
    expect(rec({ artifact: { sizeBytes: 7 } })).toThrow(/the size is not the stored file's/);
    expect(rec({ artifact: { fileName: "Other.app.zip" } })).toThrow(/names Other\.app\.zip/);
    expect(rec({ signature: "invalid", notarization: "notarized" })).toThrow(/cannot be notarized/);
    // Not the expected format at all (arbitrary JSON, e.g. a Release Passport) is not a verification.
    expect(() => recordSigningVerification(h.db, { format: "hcg.release-passport", formatVersion: 1, artifact: { id: art.id } }, { now: 1, recordedBy: "t" })).toThrow();
    expect(() => recordSigningVerification(h.db, { ...verificationRecord(h.db, art.id), verifier: { ...verificationRecord(h.db, art.id).verifier, kind: "uploader" } }, { now: 1, recordedBy: "t" })).toThrow();
    // A Windows file is not verified this way.
    const r = await call(founder, "POST", "/api/v1/publishing/releases", { productId: PRODUCT, editionId: "standard", version: "1.0.1", build: "1", channel: "stable", distribution: "paid", eligibility: "public", releaseNotes: ["x"] });
    const exe = Buffer.concat([Buffer.alloc(512), randomBytes(4096)]);
    exe.write("MZ", 0, "latin1"); exe.writeUInt32LE(128, 60); exe.write("PE\0\0", 128, "latin1"); exe.writeUInt16LE(0x8664, 132); exe.writeUInt16LE(0x20b, 128 + 24);
    const win = await upload(founder, r.body.id, exe, { fileName: "Setup.exe", platform: "windows", format: "exe", architectures: ["x64"], buildProvider: "manual-upload" });
    expect(() => storeVerifyMacos(h.db, win.id)).toThrow(SigningVerificationError);
    expect(() => storeVerifyMacos(h.db, win.id)).toThrow(/Only macOS files/);
    // Nothing was recorded by any refusal.
    expect((h.db.prepare("SELECT COUNT(*) AS n FROM artifact_signing_verifications").get() as { n: number }).n).toBe(0);
    expect((await readiness(founder, id)).files.list[0].evidence.signing.state).toBe("not-checked");
  });

  it("verifications are append-only: never changed, never deleted", async () => {
    const founder = await h.signIn(FOUNDER);
    const { art } = await submittedMacRelease(founder);
    const { id } = storeVerifyMacos(h.db, art.id);
    expect(() => h.db.prepare("UPDATE artifact_signing_verifications SET notarization_status = 'notarized' WHERE id = ?").run(id)).toThrow();
    expect(() => h.db.prepare("DELETE FROM artifact_signing_verifications WHERE id = ?").run(id)).toThrow();
  });
});

describe("classifying Apple's tool output (conservative)", () => {
  const ok = (output: string) => ({ command: "x", exitCode: 0, output });
  const fail = (output: string, exitCode = 3) => ({ command: "x", exitCode, output });
  const display = ok("Executable=/x/HCG-Mail.app/Contents/MacOS/HCG-Mail\nAuthority=Developer ID Application: Example Ltd (ABCDE12345)\nAuthority=Developer ID Certification Authority\nAuthority=Apple Root CA\nTimestamp=30 Nov 2026 at 10:00:00\nTeamIdentifier=ABCDE12345\nCodeDirectory v=20500 size=1 flags=0x10000(runtime) hashes=1+7 location=embedded");

  it("notarized only when Gatekeeper accepts with source Notarized Developer ID", () => {
    const c = classifyMacosChecks({ verify: ok("valid on disk\nsatisfies its Designated Requirement"), display, assess: ok("HCG-Mail.app: accepted\nsource=Notarized Developer ID\norigin=Developer ID Application: Example Ltd (ABCDE12345)"), staple: ok("The validate action worked!") });
    expect(c.signature).toMatchObject({ status: "valid", developerId: true, teamId: "ABCDE12345", hardenedRuntime: true });
    expect(c.notarization).toEqual({ status: "notarized", gatekeeper: "accepted", source: "Notarized Developer ID", stapled: true });
  });
  it("accepted from another source, or rejected, is a definite 'not notarized'", () => {
    expect(classifyMacosChecks({ verify: ok("valid on disk"), display, assess: ok("x: accepted\nsource=Developer ID"), staple: null }).notarization.status).toBe("not-notarized");
    const r = classifyMacosChecks({ verify: ok("valid on disk"), display, assess: fail("x: rejected\nsource=Unnotarized Developer ID"), staple: fail("x does not have a ticket stapled to it.", 65) });
    expect(r.notarization).toEqual({ status: "not-notarized", gatekeeper: "rejected", source: "Unnotarized Developer ID", stapled: false });
  });
  it("a tool error is undetermined, never a finding either way", () => {
    expect(classifyMacosChecks({ verify: ok("valid on disk"), display, assess: fail("spctl: network error", 1), staple: fail("could not reach", 68) }).notarization).toMatchObject({ status: "undetermined", gatekeeper: "error", stapled: null });
  });
  it("unsigned, invalid and non-Developer ID signatures", () => {
    expect(classifyMacosChecks({ verify: fail("x: code object is not signed at all", 1), display: null, assess: fail("x: rejected"), staple: null }).signature).toMatchObject({ status: "unsigned", developerId: false });
    expect(classifyMacosChecks({ verify: fail("x: a sealed resource is missing or invalid", 1), display, assess: fail("x: rejected"), staple: null }).signature).toMatchObject({ status: "invalid", developerId: false });
    const dev = ok("Authority=Apple Development: someone (ABCDE12345)\nTeamIdentifier=ABCDE12345");
    expect(classifyMacosChecks({ verify: ok("valid on disk"), display: dev, assess: fail("x: rejected"), staple: null }).signature).toMatchObject({ status: "valid", developerId: false });
  });
  it("pkgutil's certificate chain names the Developer ID Installer", () => {
    const c = classifyMacosChecks({ verify: ok("Package \"x.pkg\":\n   Status: signed by a developer certificate issued by Apple for distribution\n   Certificate Chain:\n    1. Developer ID Installer: Example Ltd (ABCDE12345)\n    2. Developer ID Certification Authority"), display: null, assess: ok("x.pkg: accepted\nsource=Notarized Developer ID"), staple: null });
    expect(c.signature).toMatchObject({ status: "valid", developerId: true, teamId: "ABCDE12345" });
    expect(c.notarization.status).toBe("notarized");
  });
});
