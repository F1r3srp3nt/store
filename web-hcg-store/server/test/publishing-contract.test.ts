// @vitest-environment node
/**
 * Publishing contract 2 (Ship to Store), shared by the HCG Store website, HCG Executable Maker, HCG Store Manager and
 * HCG Signing Studio: ship plans (new product, new version, another platform's file, resume, replace), idempotent
 * retries without duplicates, HCG Signing Reports bound to exact bytes with the signer shown apart from the registered
 * owner and the publisher, approval bound to the exact file hashes, and server-side authorisation of every operation.
 */
import { createHash, randomBytes } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { artifactSetDigest } from "../src/release-exceptions";
import { featureEdition, type TestLedgerAuthority } from "../src/entitlements";
import { storeVerifyMacos } from "./signing-helpers";
import { startHarness, type Client, type Harness } from "./harness";

const MAKER = "99999999-8888-4777-8666-555555555555";
const SIGNING_STUDIO = "99999999-8888-4777-8666-5555555555bb";
const OWNER = { sub: "user-owner", email: "owner@example.test", name: "Owner" };
const REVIEWER = { sub: "user-reviewer", email: "reviewer@example.test", name: "Reviewer" };
const CUSTOMER = { sub: "user-customer", email: "customer@example.test", name: "Customer" };
const PRODUCT = "fixture-quasar-shell";

let h: Harness;
beforeEach(async () => {
  h = await startHarness({
    env: {
      HCG_STORE_PUBLISHING: "enabled",
      HCG_STORE_PUBLISHING_CLIENT_IDS: MAKER,
      HCG_STORE_PUBLISHING_CLIENT_APPS: `${SIGNING_STUDIO}=hcg-signing-studio,${MAKER}=hcg-executable-maker`,
      HCG_STORE_PUBLISHER_CENTRAL_ID: "store.publish",
      HCG_STORE_RELEASE_APPROVER_CENTRAL_ID: "store.release.approve",
      HCG_STORE_RELEASE_PUBLICATION_CENTRAL_ID: "store.release.publish",
      HCG_STORE_UPLOAD_CHUNK_MB: "1",
    },
  });
  h.idp.otherClients.add(MAKER);
  h.idp.otherClients.add(SIGNING_STUDIO);
  const ledger = h.authority as TestLedgerAuthority;
  ledger.grant(OWNER.sub, "hcg.store", featureEdition("store.publish"), "test", null);
  ledger.grant(OWNER.sub, "hcg.store", "feature:store.admin", "test", null); // HCG Store administration (browser Control Center)
  ledger.grant(REVIEWER.sub, "hcg.store", featureEdition("store.release.approve"), "test", null);
  ledger.grant(REVIEWER.sub, "hcg.store", "feature:store.admin", "test", null); // HCG Store administration (browser Control Center)
  ledger.grant(REVIEWER.sub, "hcg.store", featureEdition("store.release.publish"), "test", null);
  ledger.grant(CUSTOMER.sub, "fixture.quasar.shell", "standard", "test", null);
});
afterEach(async () => {
  await h.stop();
});

type J = Record<string, any>;
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

function exe(size = 1_500_000): Buffer {
  const b = Buffer.concat([Buffer.alloc(512), randomBytes(size - 512)]);
  b.write("MZ", 0, "latin1");
  b.writeUInt32LE(128, 60);
  b.write("PE\0\0", 128, "latin1");
  b.writeUInt16LE(0x8664, 132);
  b.writeUInt16LE(0x20b, 128 + 24);
  b.fill(0, 128 + 24 + 2, 128 + 24 + 240);
  return b;
}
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
const macApp = () => zip([
  { name: "Quasar.app/Contents/Info.plist", data: Buffer.from("<plist><dict><key>CFBundleIdentifier</key><string>com.hcg.quasar</string></dict></plist>") },
  { name: "Quasar.app/Contents/MacOS/Quasar", data: randomBytes(4096) },
  { name: "Quasar.app/Contents/_CodeSignature/CodeResources", data: Buffer.from("<plist/>") },
]);

async function web(c: Client, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const r = await c.request(path, { method, headers, ...(body !== undefined ? { json: body } : {}) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as J };
}
type Call = (method: string, path: string, body?: unknown) => Promise<{ status: number; body: J }>;
async function desktop(user: { sub: string; email: string; name: string }, client: string): Promise<Call> {
  const token = await h.idp.accessToken(user, client);
  return async (method, path, body) => {
    const r = await fetch(h.origin + path, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: (await r.json().catch(() => ({}))) as J };
  };
}
async function putChunks(url: string, file: Buffer, chunk: number, from = 0, upTo = file.length) {
  for (let start = from; start < upTo; ) {
    const end = Math.min(upTo, start + chunk) - 1;
    const r = await fetch(url, { method: "PUT", headers: { "content-range": `bytes ${start}-${end}/${file.length}` }, body: file.subarray(start, end + 1) });
    expect(r.status, await r.clone().text()).toBe(200);
    start = end + 1;
  }
}
const RELEASE = (version: string, build: string, extra: J = {}) => ({
  productId: PRODUCT, editionId: "standard", version, build, channel: "stable", distribution: "paid", eligibility: "public",
  releaseNotes: [`HCG Quasar Shell ${version}.`], knownLimitations: ["Test build."], ...extra,
});
const MANUAL = { buildProvider: "manual-upload" };
const PROVENANCE = { sourceCommit: "a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0", buildProvider: "local", toolchain: "Xcode 17" };

function signingReport(file: { fileName: string; bytes: Buffer }, over: J = {}): J {
  return {
    format: "hcg.signing-report", formatVersion: 1,
    tool: { name: "HCG Signing Studio", version: "0.1.0" }, engine: { name: "HCG Executable Maker signing engine", version: "2.4.0" },
    artifact: { fileName: file.fileName, sizeBytes: file.bytes.length, sha256: sha(file.bytes) },
    signature: { status: "signed", scheme: "apple-developer-id", signer: { commonName: "Developer ID Application: Example Contractor Ltd (ABCDE12345)", organization: "Example Contractor Ltd", teamId: "ABCDE12345", certificateSha256: "c".repeat(64), issuer: "Developer ID Certification Authority" } },
    notarization: { status: "notarized", submissionId: "00000000-0000-4000-8000-000000000001", stapled: true },
    checks: [{ name: "codesign --verify --deep --strict", passed: true, detail: "valid on disk" }, { name: "spctl --assess", passed: true, detail: "accepted, source=Notarized Developer ID" }],
    checkedAt: "2026-11-28T12:00:00Z",
    ...over,
  };
}

describe("publishing contract 2", () => {
  it("authorises every publishing operation on the server: no session, an ordinary account and a buyer get nothing", async () => {
    const anon = h.anonymous();
    expect((await web(anon, "GET", "/api/v1/publishing/drafts")).status).toBe(401);
    const customer = await h.signIn(CUSTOMER);
    const body = { productId: PRODUCT, editionId: "standard", version: "1.0.0", build: "1", platform: "windows" };
    for (const [m, p, b] of [
      ["POST", "/api/v1/publishing/ship-plan", body],
      ["GET", "/api/v1/publishing/drafts", undefined],
      ["GET", "/api/v1/publishing/capabilities", undefined],
      ["POST", "/api/v1/publishing/releases", RELEASE("1.0.0", "1")],
      ["POST", "/api/v1/publishing/products", { id: "sneaky", title: "Sneaky" }],
    ] as const) {
      const r = await web(customer, m, p, b);
      expect(r.status, `${m} ${p}`).toBe(403);
    }
    expect((await web(customer, "GET", "/api/v1/publishing/drafts")).body.drafts).toBeUndefined();
    // /me tells the website to show nothing; the website's hidden button is not what stops them.
    expect((await web(customer, "GET", "/api/v1/publishing/me")).body).toMatchObject({ administrator: false, permissions: { submit: false, approve: false, publish: false } });
    // The same desktop client token without HCG's permission is refused too.
    const studio = await desktop(CUSTOMER, SIGNING_STUDIO);
    expect((await studio("POST", "/api/v1/publishing/ship-plan", body)).status).toBe(403);
  });

  it("plans shipping: new product, new version, resume a draft and an upload, already uploaded, another platform, replace, new build", async () => {
    const owner = await h.signIn(OWNER);
    const plan = async (b: J) => {
      const r = await web(owner, "POST", "/api/v1/publishing/ship-plan", { productId: PRODUCT, editionId: "standard", version: "1.0.0", build: "1", platform: "windows", architectures: ["x64"], ...b });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      return r.body;
    };
    expect((await plan({ productId: "hcg-brand-new" , editionId: null })).intent).toBe("create-product");
    expect((await plan({})).intent).toBe("new-version");
    const rel = await web(owner, "POST", "/api/v1/publishing/releases", RELEASE("1.0.0", "1"));
    expect(rel.status).toBe(201);
    expect(await plan({})).toMatchObject({ intent: "resume-draft", releaseId: rel.body.id });
    expect((await plan({ version: "1.0.1" })).openDrafts.map((d: J) => d.id)).toContain(rel.body.id);

    // An upload interrupted after the first chunk: the plan says resume at the received byte.
    const win = exe();
    const decl = await web(owner, "POST", `/api/v1/publishing/releases/${rel.body.id}/artifacts`, { fileName: "Quasar.exe", platform: "windows", format: "exe", architectures: ["x64"], sizeBytes: win.length, sha256: sha(win), ...MANUAL });
    expect(decl.status).toBe(201);
    await putChunks(decl.body.uploadUrl, win, decl.body.chunkBytes, 0, decl.body.chunkBytes);
    const file = { fileName: "Quasar.exe", sizeBytes: win.length, sha256: sha(win) };
    expect(await plan({ file })).toMatchObject({ intent: "resume-upload", artifactId: decl.body.artifact.id, received: decl.body.chunkBytes });
    await putChunks(decl.body.uploadUrl, win, decl.body.chunkBytes, decl.body.chunkBytes);
    expect((await web(owner, "POST", `/api/v1/publishing/artifacts/${decl.body.artifact.id}/complete`)).status).toBe(200);
    expect(await plan({ file })).toMatchObject({ intent: "already-uploaded", artifactId: decl.body.artifact.id });

    // Another platform's file for the same version: added to the same release.
    const mac = macApp();
    expect((await plan({ platform: "macos", architectures: ["arm64"], file: { fileName: "Quasar.app.zip", sizeBytes: mac.length, sha256: sha(mac) } })).intent).toBe("add-platform-artifact");
    // Different bytes for a platform the release already has: a replacement (the old bytes leave the release).
    const win2 = exe();
    const repl = await plan({ file: { fileName: "Quasar-2.exe", sizeBytes: win2.length, sha256: sha(win2) } });
    expect(repl).toMatchObject({ intent: "replace-artifact", artifactId: decl.body.artifact.id });

    // Once published, the same version and build can never change again: a new build is required.
    expect((await web(owner, "POST", `/api/v1/publishing/releases/${rel.body.id}/submit`)).status).toBe(200);
    const reviewer = await h.signIn(REVIEWER);
    expect((await web(reviewer, "POST", `/api/v1/publishing/releases/${rel.body.id}/approve`, { eligibility: "public", confirm: "1.0.0" })).status).toBe(200);
    expect((await web(reviewer, "POST", `/api/v1/publishing/releases/${rel.body.id}/publish`, { confirm: "1.0.0" })).status).toBe(200);
    expect((await plan({ file: { fileName: "Quasar-3.exe", sizeBytes: 10, sha256: "a".repeat(64) } })).intent).toBe("new-build-required");
  });

  it("retries without duplicates: create, declare (resume), complete and submit answer with the existing record", async () => {
    const maker = await desktop(OWNER, MAKER);
    const a = await maker("POST", "/api/v1/publishing/releases", RELEASE("2.0.0", "7"));
    const b = await maker("POST", "/api/v1/publishing/releases", RELEASE("2.0.0", "7"));
    expect(a.status).toBe(201);
    expect(b).toMatchObject({ status: 200, body: { id: a.body.id, reused: true } });
    const win = exe();
    const decl = { fileName: "Quasar.exe", platform: "windows", format: "exe", architectures: ["x64"], sizeBytes: win.length, sha256: sha(win), ...PROVENANCE };
    const d1 = await maker("POST", `/api/v1/publishing/releases/${a.body.id}/artifacts`, decl);
    expect(d1.status).toBe(201);
    await putChunks(d1.body.uploadUrl, win, d1.body.chunkBytes, 0, d1.body.chunkBytes);
    // The app restarts and declares the same file again: same artifact, fresh URL, resume from the received byte.
    const d2 = await maker("POST", `/api/v1/publishing/releases/${a.body.id}/artifacts`, decl);
    expect(d2).toMatchObject({ status: 200, body: { reused: true, received: d1.body.chunkBytes, artifact: { id: d1.body.artifact.id } } });
    await putChunks(d2.body.uploadUrl, win, d2.body.chunkBytes, d2.body.received);
    const c1 = await maker("POST", `/api/v1/publishing/artifacts/${d1.body.artifact.id}/complete`);
    const c2 = await maker("POST", `/api/v1/publishing/artifacts/${d1.body.artifact.id}/complete`);
    expect(c1.status).toBe(200);
    expect(c2).toMatchObject({ status: 200, body: { reused: true, artifact: { status: "verified", sha256: sha(win) } } });
    // Declaring the verified file again is a no-op, not a duplicate.
    expect((await maker("POST", `/api/v1/publishing/releases/${a.body.id}/artifacts`, decl)).body).toMatchObject({ reused: true, uploadUrl: null });
    const s1 = await maker("POST", `/api/v1/publishing/releases/${a.body.id}/submit`);
    const s2 = await maker("POST", `/api/v1/publishing/releases/${a.body.id}/submit`);
    expect(s1.status).toBe(200);
    expect(s2).toMatchObject({ status: 200, body: { reused: true, status: "submitted" } });
    const rel = await maker("GET", `/api/v1/publishing/releases/${a.body.id}`);
    expect(rel.body.artifacts.filter((x: J) => x.status !== "removed")).toHaveLength(1);
    expect((h.db.prepare("SELECT COUNT(*) AS n FROM pub_releases WHERE version = '2.0.0'").get() as { n: number }).n).toBe(1);
    expect(rel.body.audit.filter((x: J) => x.action === "release.submitted")).toHaveLength(1);
    // Upload source: the named desktop app.
    expect(rel.body.uploadSource).toEqual({ via: "desktop", client: MAKER, app: "hcg-executable-maker" });
  });

  it("HCG Signing Studio: a signing report bound to the exact bytes; the signer is shown apart from the owner and the publisher", async () => {
    const studio = await desktop(OWNER, SIGNING_STUDIO);
    const who = await studio("GET", "/api/v1/publishing/whoami");
    expect(who.body).toMatchObject({ contractVersion: 2, client: { via: "desktop", client: SIGNING_STUDIO, app: "hcg-signing-studio" } });
    const caps = await studio("GET", "/api/v1/publishing/capabilities");
    expect(caps.body.capabilities).toMatchObject({ shipPlan: true, signingReports: true, idempotentRetries: true, hashBoundApproval: true, parties: true, authOutcomes: true });
    expect(caps.body.clients.find((c: J) => c.id === "hcg-signing-studio")).toMatchObject({ name: "HCG Signing Studio", allowListed: true });

    const rel = await studio("POST", "/api/v1/publishing/releases", RELEASE("3.0.0", "1"));
    const mac = macApp();
    const fileName = "Quasar.app.zip";
    // A report for other bytes is refused: it must describe this file.
    const other = await studio("POST", `/api/v1/publishing/releases/${rel.body.id}/artifacts`, {
      fileName, platform: "macos", format: "zip", architectures: ["arm64"], sizeBytes: mac.length, sha256: sha(mac), ...PROVENANCE,
      signingReport: signingReport({ fileName, bytes: macApp() }),
    });
    expect(other.status).toBe(400);
    expect(other.body.error?.message ?? other.body.message).toMatch(/signing report does not describe this file/);
    const d = await studio("POST", `/api/v1/publishing/releases/${rel.body.id}/artifacts`, {
      fileName, platform: "macos", format: "zip", architectures: ["arm64"], sizeBytes: mac.length, sha256: sha(mac), ...PROVENANCE,
      signingReport: signingReport({ fileName, bytes: mac }),
    });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    await putChunks(d.body.uploadUrl, mac, d.body.chunkBytes);
    const done = await studio("POST", `/api/v1/publishing/artifacts/${d.body.artifact.id}/complete`);
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body.artifact).toMatchObject({
      signingReported: { status: "notarized" },
      signer: { commonName: "Developer ID Application: Example Contractor Ltd (ABCDE12345)", teamId: "ABCDE12345", reportedBy: "HCG Signing Studio" },
      signingReport: { matchesFile: true, notarization: { status: "notarized" }, engine: { name: "HCG Executable Maker signing engine" } },
      verification: { sha256: sha(mac) },
      // The report is the signing tool's claim about these bytes: shown, never a verification.
      readiness: { status: "signature-not-verified" },
      evidence: {
        signing: { state: "not-checked", verifiedBy: null },
        notarization: { state: "not-checked", verifiedBy: null },
        reported: [{ source: "HCG Signing Report (HCG Signing Studio)", signature: "signed", notarization: "notarized" }],
        publicRequirementMet: false,
      },
    });
    // HCG Store's own macOS check of the stored bytes is what makes it ready.
    storeVerifyMacos(h.db, d.body.artifact.id);
    const checked = await studio("GET", `/api/v1/publishing/releases/${rel.body.id}`);
    expect(checked.body.artifacts.find((a: J) => a.id === d.body.artifact.id)).toMatchObject({
      readiness: { status: "ready" },
      evidence: { signing: { state: "verified-valid" }, notarization: { state: "verified-notarized", verifiedBy: { runId: "9000000001" } }, publicRequirementMet: true },
    });
    const view = await studio("GET", `/api/v1/publishing/releases/${rel.body.id}`);
    expect(view.body.parties).toMatchObject({
      owner: { kind: "first-party", name: "Hakmi Capital Group (first party)" },
      publisher: { createdBy: OWNER.sub, app: { id: "hcg-signing-studio", name: "HCG Signing Studio" } },
      signers: [{ fileName, signer: { commonName: expect.stringContaining("Example Contractor Ltd"), teamId: "ABCDE12345" } }],
    });

    // A report attached later must match the stored bytes, and only while the release is a draft.
    const win = exe();
    const w = await studio("POST", `/api/v1/publishing/releases/${rel.body.id}/artifacts`, { fileName: "Quasar.exe", platform: "windows", format: "exe", architectures: ["x64"], sizeBytes: win.length, sha256: sha(win), ...PROVENANCE });
    await putChunks(w.body.uploadUrl, win, w.body.chunkBytes);
    await studio("POST", `/api/v1/publishing/artifacts/${w.body.artifact.id}/complete`);
    const authenticode = (bytes: Buffer, name = "Quasar.exe") => signingReport({ fileName: name, bytes }, { signature: { status: "signed", scheme: "authenticode", signer: { commonName: "HCG Test Signing", certificateSha256: "d".repeat(64) } }, notarization: { status: "not-applicable" } });
    expect((await studio("POST", `/api/v1/publishing/artifacts/${w.body.artifact.id}/signing-report`, authenticode(exe()))).status).toBe(422);
    // A failed check makes the reported status "invalid", never "signed".
    const failing = { ...authenticode(win), checks: [{ name: "signtool verify /pa", passed: false, detail: "certificate chain not trusted" }] };
    expect((await studio("POST", `/api/v1/publishing/artifacts/${w.body.artifact.id}/signing-report`, failing)).body.artifact).toMatchObject({ signingReported: { status: "invalid" } });
    const ok = await studio("POST", `/api/v1/publishing/artifacts/${w.body.artifact.id}/signing-report`, authenticode(win));
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.artifact).toMatchObject({ signingReported: { status: "signed" }, signer: { commonName: "HCG Test Signing", scheme: "authenticode" } });
    expect((await studio("POST", `/api/v1/publishing/releases/${rel.body.id}/submit`)).status).toBe(200);
    expect((await studio("POST", `/api/v1/publishing/artifacts/${w.body.artifact.id}/signing-report`, authenticode(win))).status).toBe(409);
  });

  it("binds approval to the exact file hashes: other bytes are never published under it, and replacing bytes needs a new review", async () => {
    const owner = await h.signIn(OWNER);
    const reviewer = await h.signIn(REVIEWER);
    const rel = await web(owner, "POST", "/api/v1/publishing/releases", RELEASE("4.0.0", "1"));
    const win = exe();
    const d = await web(owner, "POST", `/api/v1/publishing/releases/${rel.body.id}/artifacts`, { fileName: "Quasar.exe", platform: "windows", format: "exe", architectures: ["x64"], sizeBytes: win.length, sha256: sha(win), ...MANUAL });
    await putChunks(d.body.uploadUrl, win, d.body.chunkBytes);
    await web(owner, "POST", `/api/v1/publishing/artifacts/${d.body.artifact.id}/complete`);
    await web(owner, "POST", `/api/v1/publishing/releases/${rel.body.id}/submit`);
    // The approver says which files they reviewed; another set is refused.
    const wrong = await web(reviewer, "POST", `/api/v1/publishing/releases/${rel.body.id}/approve`, { eligibility: "public", confirm: "4.0.0", filesDigest: "0".repeat(64) });
    expect(wrong).toMatchObject({ status: 409, body: { error: { code: "files_changed" } } });
    const digest = artifactSetDigest(h.db, rel.body.id)!;
    const ok = await web(reviewer, "POST", `/api/v1/publishing/releases/${rel.body.id}/approve`, { eligibility: "public", confirm: "4.0.0", filesDigest: digest });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.audit.find((x: J) => x.action === "release.approved").detail).toMatchObject({ filesDigest: digest, files: [{ sha256: sha(win) }] });
    const ready = await web(reviewer, "GET", `/api/v1/publishing/releases/${rel.body.id}/readiness`);
    expect(ready.body.governance.approval).toEqual({ filesDigest: digest, matchesCurrent: true });

    // Verified bytes are immutable (a database trigger). If the release's file set changed behind the approval's back
    // anyway (here written straight into the database, as a failed invalidation would leave it), publication refuses
    // and nothing is published.
    expect(() => h.db.prepare("UPDATE pub_artifacts SET sha256 = ? WHERE id = ?").run("e".repeat(64), d.body.artifact.id)).toThrow(/immutable/);
    h.db.prepare("UPDATE pub_artifacts SET status = 'removed' WHERE id = ?").run(d.body.artifact.id);
    const stale = await web(reviewer, "POST", `/api/v1/publishing/releases/${rel.body.id}/publish`, { confirm: "4.0.0" });
    expect(stale).toMatchObject({ status: 409, body: { error: { code: "approval_stale" } } });
    expect((await web(reviewer, "GET", `/api/v1/publishing/releases/${rel.body.id}/readiness`)).body.steps.publish.allowed).toBe(false);
    expect((await web(reviewer, "GET", `/api/v1/publishing/releases/${rel.body.id}`)).body.status).toBe("approved");
    h.db.prepare("UPDATE pub_artifacts SET status = 'verified' WHERE id = ?").run(d.body.artifact.id);

    // Replacing the bytes through the API takes the release back to draft: the approval no longer applies.
    const win2 = exe();
    const r = await web(owner, "POST", `/api/v1/publishing/releases/${rel.body.id}/artifacts`, { fileName: "Quasar-2.exe", platform: "windows", format: "exe", architectures: ["x64"], sizeBytes: win2.length, sha256: sha(win2), replaces: d.body.artifact.id, ...MANUAL });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const after = await web(owner, "GET", `/api/v1/publishing/releases/${rel.body.id}`);
    expect(after.body).toMatchObject({ status: "draft", approvedEligibility: null });
    expect(after.body.audit.map((x: J) => x.action)).toContain("release.approval-invalidated");
    expect((await web(reviewer, "POST", `/api/v1/publishing/releases/${rel.body.id}/publish`, { confirm: "4.0.0" })).status).toBe(409);
  });

  it("keeps upload, submit, approve and publish distinct: an app can do the first two, never the last two", async () => {
    const studio = await desktop(OWNER, SIGNING_STUDIO);
    const rel = await studio("POST", "/api/v1/publishing/releases", RELEASE("5.0.0", "1"));
    const win = exe();
    const d = await studio("POST", `/api/v1/publishing/releases/${rel.body.id}/artifacts`, { fileName: "Quasar.exe", platform: "windows", format: "exe", architectures: ["x64"], sizeBytes: win.length, sha256: sha(win), ...PROVENANCE });
    await putChunks(d.body.uploadUrl, win, d.body.chunkBytes);
    expect((await studio("GET", `/api/v1/publishing/releases/${rel.body.id}`)).body.status).toBe("draft"); // uploading never submits
    await studio("POST", `/api/v1/publishing/artifacts/${d.body.artifact.id}/complete`);
    expect((await studio("GET", `/api/v1/publishing/releases/${rel.body.id}`)).body.status).toBe("draft"); // verifying never submits
    expect((await studio("POST", `/api/v1/publishing/releases/${rel.body.id}/submit`)).body.status).toBe("submitted"); // submitting never approves
    // Even with HCG's approval and publication permissions, an app token cannot approve or publish.
    const reviewerApp = await desktop(REVIEWER, SIGNING_STUDIO);
    expect((await reviewerApp("POST", `/api/v1/publishing/releases/${rel.body.id}/approve`, { eligibility: "public", confirm: "5.0.0" })).status).toBe(403);
    expect((await reviewerApp("POST", `/api/v1/publishing/releases/${rel.body.id}/publish`, { confirm: "5.0.0" })).status).toBe(403);
    // Drafts listing for resuming in an app: this release is no longer a draft.
    expect((await studio("GET", "/api/v1/publishing/drafts")).body.drafts.map((x: J) => x.id)).not.toContain(rel.body.id);
  });
});
