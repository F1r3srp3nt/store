// @vitest-environment node
/**
 * Backups of the database AND the private files (release files, product page images), restored into an isolated,
 * empty environment and served again by a second, independent HCG Store.
 */
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { backupStore, restoreStore, verifyBackup } from "../src/backup";
import { featureEdition, type TestLedgerAuthority } from "../src/entitlements";
import { newShotId, PRODUCT_PAGE_FORMAT } from "../../src/domain/product-page";
import { startHarness, type Client, type Harness } from "./harness";
import { png } from "./png";

const OWNER = { sub: "user-owner", email: "owner@example.test", name: "Owner" };
const REVIEWER = { sub: "user-reviewer", email: "reviewer@example.test", name: "Reviewer" };
const PRODUCT = "fixture-quasar-shell";
const ENV = {
  HCG_STORE_PUBLISHING: "enabled",
  HCG_STORE_PUBLISHER_CENTRAL_ID: "store.publish",
  HCG_STORE_RELEASE_APPROVER_CENTRAL_ID: "store.release.approve",
  HCG_STORE_RELEASE_PUBLICATION_CENTRAL_ID: "store.release.publish",
};
const harnesses: Harness[] = [];
afterEach(async () => { while (harnesses.length) await harnesses.pop()!.stop(); });
async function start(env: Record<string, string> = {}) {
  const h = await startHarness({ env: { ...ENV, ...env } });
  harnesses.push(h);
  return h;
}
type J = Record<string, any>;
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
async function call(c: Client, method: string, path: string, body?: unknown) {
  const r = await c.request(path, { method, ...(body !== undefined ? { json: body } : {}) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as J };
}
function exe(size = 300_000): Buffer {
  const b = Buffer.concat([Buffer.alloc(512), randomBytes(size - 512)]);
  b.write("MZ", 0, "latin1"); b.writeUInt32LE(128, 60); b.write("PE\0\0", 128, "latin1"); b.writeUInt16LE(0x8664, 132); b.writeUInt16LE(0x20b, 128 + 24); b.fill(0, 128 + 24 + 2, 128 + 24 + 240);
  return b;
}

/** A Store with real content: a verified release file, and a published product page with uploaded images. */
async function populate(h: Harness) {
  const ledger = h.authority as TestLedgerAuthority;
  ledger.grant(OWNER.sub, "hcg.store", featureEdition("store.publish"), "test", null);
  ledger.grant(OWNER.sub, "hcg.store", "feature:store.admin", "test", null); // HCG Store administration (browser Control Center)
  ledger.grant(REVIEWER.sub, "hcg.store", featureEdition("store.release.approve"), "test", null);
  ledger.grant(REVIEWER.sub, "hcg.store", "feature:store.admin", "test", null); // HCG Store administration (browser Control Center)
  ledger.grant(REVIEWER.sub, "hcg.store", featureEdition("store.release.publish"), "test", null);
  const owner = await h.signIn(OWNER);
  const reviewer = await h.signIn(REVIEWER);
  // A release file.
  const rel = await call(owner, "POST", "/api/v1/publishing/releases", { productId: PRODUCT, editionId: "standard", version: "3.0.0", build: "1", channel: "beta", distribution: "paid", eligibility: "private", releaseNotes: ["Backup test."] });
  const file = exe();
  const d = await call(owner, "POST", `/api/v1/publishing/releases/${rel.body.id}/artifacts`, { fileName: "Quasar.exe", platform: "windows", format: "exe", architectures: ["x64"], sizeBytes: file.length, sha256: sha(file), buildProvider: "manual-upload" });
  expect((await fetch(d.body.uploadUrl, { method: "PUT", headers: { "content-range": `bytes 0-${file.length - 1}/${file.length}` }, body: new Uint8Array(file) })).status).toBe(200);
  expect((await call(owner, "POST", `/api/v1/publishing/artifacts/${d.body.artifact.id}/complete`)).status).toBe(200);
  // Product page images, published.
  const up = async (role: string, bytes: Buffer) => (await (await owner.request(`/api/v1/publishing/products/${PRODUCT}/media?role=${role}`, { method: "POST", headers: { "content-type": "image/png" }, body: new Uint8Array(bytes) })).json() as J).asset;
  const icon = await up("icon", png(512, 512));
  const shot = await up("screenshot", png(1280, 800, [0, 90, 160]));
  const draftOnly = await up("screenshot", png(1280, 800, [160, 90, 0]));
  const doc = { format: PRODUCT_PAGE_FORMAT, details: { summary: null, description: null }, icon: { mode: "custom", image: { assetId: icon.id, alt: "", crop: null } }, cover: { mode: "default" }, hero: { mode: "default" },
    screenshots: [{ id: newShotId(), source: { kind: "asset", assetId: shot.id }, alt: "On Windows", caption: "Backed up.", platform: "windows" }] };
  expect((await call(owner, "PUT", `/api/v1/publishing/products/${PRODUCT}/page/draft`, { document: doc })).status).toBe(200);
  expect((await call(reviewer, "POST", `/api/v1/publishing/products/${PRODUCT}/page/publish`, { draftRevision: 1 })).status).toBe(200);
  // A newer draft that refers to an image not published yet.
  expect((await call(owner, "PUT", `/api/v1/publishing/products/${PRODUCT}/page/draft`, { document: { ...doc, screenshots: [...doc.screenshots, { id: newShotId(), source: { kind: "asset", assetId: draftOnly.id }, alt: "Draft", caption: "", platform: "shared" }] } })).status).toBe(200);
  return { releaseId: rel.body.id as string, artifactId: d.body.artifact.id as string, file, icon, shot, draftOnly };
}

describe("backups: database and files, restored consistently", () => {
  it("backs up database + release files + product media, restores into an isolated Store, and serves them identically", async () => {
    const h = await start();
    const c = await populate(h);
    const feedBefore = await (await fetch(`${h.origin}/api/public/v1/product-pages`)).json();
    const backups = mkdtempSync(join(tmpdir(), "hcg-store-backups-"));

    const b1 = backupStore(h.db, { dir: backups, keep: 3, now: h.clock.now(), filesRoot: h.cfg.artifactStorageDir });
    expect(b1.manifest.complete).toBe(true);
    const keys = b1.manifest.files.map((f) => f.key);
    expect(keys.filter((k) => k.startsWith(`media/${PRODUCT}/`))).toHaveLength(3); // published and draft images
    const release = b1.manifest.files.find((f) => f.referencedBy.includes("release"));
    expect(release).toMatchObject({ sha256: sha(c.file), sizeBytes: c.file.length });
    expect(keys.some((k) => k.startsWith(".uploads"))).toBe(false); // partial uploads are never backed up
    expect(b1.manifest.stats.linked).toBe(b1.manifest.files.length); // same volume: hard links, no extra space
    expect(statSync(join(b1.path, "database.sqlite")).mode & 0o777).toBe(0o600);
    expect((await verifyBackup(b1.path)).ok).toBe(true);

    // The next day: unchanged files are not hashed again.
    h.clock.advance(24 * 3600);
    const b2 = backupStore(h.db, { dir: backups, keep: 3, now: h.clock.now(), filesRoot: h.cfg.artifactStorageDir });
    expect(b2.manifest.stats.hashed).toBe(0);
    expect(b2.manifest.stats.reusedHashes).toBe(b2.manifest.files.length);

    // Disaster: the live storage loses the files. The backup set still holds them (hard links keep the data).
    rmSync(h.cfg.artifactStorageDir, { recursive: true, force: true });
    expect((await verifyBackup(b2.path)).ok).toBe(true);

    // Restore into an isolated, empty environment and start a second, independent Store on it.
    const dataDir = mkdtempSync(join(tmpdir(), "hcg-store-restored-data-"));
    const filesDir = mkdtempSync(join(tmpdir(), "hcg-store-restored-files-"));
    const r = await restoreStore(b2.path, { dataDir, filesRoot: filesDir });
    expect(r, JSON.stringify(r.problems)).toMatchObject({ ok: true, integrity: "ok", auditIntact: true, files: b2.manifest.files.length });
    const h2 = await start({ HCG_STORE_DATA_DIR: dataDir, HCG_STORE_ARTIFACT_STORAGE_DIR: filesDir });
    // Published page: identical; its images are served with the same bytes.
    const feedAfter = await (await fetch(`${h2.origin}/api/public/v1/product-pages`)).json();
    expect(feedAfter).toEqual(feedBefore);
    const iconBytes = Buffer.from(await (await fetch(`${h2.origin}/${c.icon.src}`)).arrayBuffer());
    expect(sha(iconBytes)).toBe(c.icon.sha256);
    // The draft and its unpublished image came back too (for the people who may review it).
    const owner2 = await h2.signIn(OWNER);
    const page = await call(owner2, "GET", `/api/v1/publishing/products/${PRODUCT}/page`);
    expect(page.body.draft.document.screenshots).toHaveLength(2);
    expect((await owner2.request(`/${c.draftOnly.src}`)).status).toBe(200);
    // The release file: present, and its stored bytes still match the recorded SHA-256.
    const check = await call(owner2, "POST", `/api/v1/publishing/releases/${c.releaseId}/verify-checksums`);
    expect(check.body).toMatchObject({ ok: true, files: [{ ok: true }] });
    // The restored Store keeps working: a new upload goes in.
    expect((await owner2.request(`/api/v1/publishing/products/${PRODUCT}/media?role=icon`, { method: "POST", headers: { "content-type": "image/png" }, body: new Uint8Array(png(512, 512, [1, 2, 3])) })).status).toBe(201);
  });

  it("refuses to restore over existing data, a tampered set, and (unless told) an incomplete set; retention keeps the newest", async () => {
    const h = await start();
    const c = await populate(h);
    const backups = mkdtempSync(join(tmpdir(), "hcg-store-backups-"));
    const b = backupStore(h.db, { dir: backups, keep: 2, now: h.clock.now(), filesRoot: h.cfg.artifactStorageDir });
    // Never over a live (non-empty) Store.
    const busy = mkdtempSync(join(tmpdir(), "hcg-store-busy-"));
    writeFileSync(join(busy, "hcg-store.sqlite"), "live");
    const over = await restoreStore(b.path, { dataDir: busy, filesRoot: mkdtempSync(join(tmpdir(), "f-")) });
    expect(over.ok).toBe(false);
    expect(over.problems[0]).toMatch(/not empty/);
    // A tampered file is caught before anything is written.
    const tampered = mkdtempSync(join(tmpdir(), "hcg-store-tampered-"));
    rmSync(tampered, { recursive: true });
    const { cpSync } = await import("node:fs");
    cpSync(b.path, tampered, { recursive: true, dereference: true });
    const victim = join(tampered, "files", b.manifest.files.find((f) => f.referencedBy.includes("media"))!.key);
    chmodSync(victim, 0o644);
    writeFileSync(victim, png(512, 512, [255, 0, 0]));
    const v = await verifyBackup(tampered);
    expect(v.ok).toBe(false);
    expect(v.problems.join(" ")).toMatch(/(size|SHA-256) differs from the manifest/);
    const emptyData = mkdtempSync(join(tmpdir(), "d-"));
    expect((await restoreStore(tampered, { dataDir: emptyData, filesRoot: mkdtempSync(join(tmpdir(), "f-")) })).ok).toBe(false);
    expect(readdirSync(emptyData)).toEqual([]); // nothing written
    // A file the database refers to is missing from storage: the set says so, and a restore refuses it by default.
    const lost = h.db.prepare("SELECT storage_key FROM media_assets WHERE id = ?").get(c.draftOnly.id) as { storage_key: string };
    rmSync(join(h.cfg.artifactStorageDir, lost.storage_key), { force: true });
    h.clock.advance(3600);
    const inc = backupStore(h.db, { dir: backups, keep: 2, now: h.clock.now(), filesRoot: h.cfg.artifactStorageDir });
    expect(inc.manifest).toMatchObject({ complete: false, missing: [{ key: lost.storage_key, referencedBy: "media" }] });
    expect((await restoreStore(inc.path, { dataDir: mkdtempSync(join(tmpdir(), "d-")), filesRoot: mkdtempSync(join(tmpdir(), "f-")) })).problems[0]).toMatch(/incomplete/);
    expect((await restoreStore(inc.path, { dataDir: mkdtempSync(join(tmpdir(), "d-")), filesRoot: mkdtempSync(join(tmpdir(), "f-")), allowMissing: true })).ok).toBe(true);
    // Retention: the newest `keep` sets.
    h.clock.advance(3600);
    backupStore(h.db, { dir: backups, keep: 2, now: h.clock.now(), filesRoot: h.cfg.artifactStorageDir });
    expect(readdirSync(backups).filter((f) => f.startsWith("hcg-store-"))).toHaveLength(2);
    expect(existsSync(b.path)).toBe(false);
    // The backup directory may never be inside the storage it copies.
    expect(() => backupStore(h.db, { dir: join(h.cfg.artifactStorageDir, "backups"), keep: 1, now: h.clock.now(), filesRoot: h.cfg.artifactStorageDir })).toThrow(/must not be inside/);
    expect(readFileSync(join(inc.path, "manifest.json"), "utf8")).toContain("hcg.store.backup/1");
  });
});
