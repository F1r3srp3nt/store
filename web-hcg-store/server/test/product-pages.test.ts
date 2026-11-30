// @vitest-environment node
/**
 * Product pages: product images and presentation managed in the Control Center, independently of releases. Real
 * server code, real PNG files, the mock HCG Connect provider and the TEST entitlement ledger (standing in for HCG's
 * central permissions).
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { featureEdition, type TestLedgerAuthority } from "../src/entitlements";
import { UNUSED_MEDIA_GRACE_MS } from "../src/product-pages";
import { newShotId, PRODUCT_PAGE_FORMAT } from "../../src/domain/product-page";
import { startHarness, type Client, type Harness } from "./harness";
import { png } from "./png";

const MAKER = "99999999-8888-4777-8666-555555555555";
const OWNER = { sub: "user-owner", email: "owner@example.test", name: "Owner" };
const OTHER = { sub: "user-other", email: "other@example.test", name: "Other publisher" };
const REVIEWER = { sub: "user-reviewer", email: "reviewer@example.test", name: "Reviewer" };
const CUSTOMER = { sub: "user-customer", email: "customer@example.test", name: "Customer" };
const PRODUCT = "fixture-quasar-shell";

let h: Harness;
beforeEach(async () => {
  h = await startHarness({
    env: {
      HCG_STORE_PUBLISHING: "enabled",
      HCG_STORE_PUBLISHING_CLIENT_IDS: MAKER,
      HCG_STORE_PUBLISHER_CENTRAL_ID: "store.publish",
      HCG_STORE_RELEASE_APPROVER_CENTRAL_ID: "store.release.approve",
      HCG_STORE_RELEASE_PUBLICATION_CENTRAL_ID: "store.release.publish",
    },
  });
  h.idp.otherClients.add(MAKER);
  const ledger = h.authority as TestLedgerAuthority;
  ledger.grant(OWNER.sub, "hcg.store", featureEdition("store.publish"), "test", null);
  ledger.grant(OWNER.sub, "hcg.store", "feature:store.admin", "test", null); // HCG Store administration (browser Control Center)
  ledger.grant(OTHER.sub, "hcg.store", featureEdition("store.publish"), "test", null);
  ledger.grant(OTHER.sub, "hcg.store", "feature:store.admin", "test", null); // HCG Store administration (browser Control Center)
  ledger.grant(REVIEWER.sub, "hcg.store", featureEdition("store.release.approve"), "test", null);
  ledger.grant(REVIEWER.sub, "hcg.store", "feature:store.admin", "test", null); // HCG Store administration (browser Control Center)
  ledger.grant(REVIEWER.sub, "hcg.store", featureEdition("store.release.publish"), "test", null);
});
afterEach(async () => {
  await h.stop();
});

type J = Record<string, any>;
async function call(c: Client, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const r = await c.request(path, { method, headers, ...(body !== undefined ? { json: body } : {}) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as J, headers: r.headers };
}
async function uploadImage(c: Client, productId: string, role: string, bytes: Buffer, name = "image.png", type = "image/png") {
  const r = await c.request(`/api/v1/publishing/products/${productId}/media?role=${role}`, { method: "POST", headers: { "content-type": type, "x-hcg-file-name": name }, body: new Uint8Array(bytes) });
  return { status: r.status, body: (await r.json()) as J };
}
const feed = async () => (await (await fetch(`${h.origin}/api/public/v1/product-pages`)).json()) as J;
const doc = (over: J = {}) => ({ format: PRODUCT_PAGE_FORMAT, details: { summary: null, description: null }, icon: { mode: "default" }, cover: { mode: "default" }, hero: { mode: "default" }, screenshots: null, ...over });
const crop3to1 = (w: number, h: number) => ({ x: 0, y: (1 - (w / 3) / h) / 2, w: 1, h: (w / 3) / h });

describe("product pages", () => {
  it("refuses everyone HCG grants nothing: no session, a buyer, and the public feed shows nothing unpublished", async () => {
    expect((await call(h.anonymous(), "GET", `/api/v1/publishing/products/${PRODUCT}/page`)).status).toBe(401);
    const customer = await h.signIn(CUSTOMER);
    expect((await call(customer, "GET", `/api/v1/publishing/products/${PRODUCT}/page`)).status).toBe(403);
    expect((await call(customer, "PUT", `/api/v1/publishing/products/${PRODUCT}/page/draft`, { document: doc() })).status).toBe(403);
    expect((await uploadImage(customer, PRODUCT, "icon", png(512, 512))).status).toBe(403);
    expect((await call(customer, "POST", `/api/v1/publishing/products/${PRODUCT}/page/publish`, { draftRevision: 1 })).status).toBe(403);
    expect(await feed()).toEqual({ format: "hcg.store.product-pages/1", products: {} });
  });

  it("uploads check the image's own bytes, size and limits; the same bytes twice are one image", async () => {
    const owner = await h.signIn(OWNER);
    const icon = png(1024, 1024);
    const a = await uploadImage(owner, PRODUCT, "icon", icon, "icon.png");
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(a.body.asset).toMatchObject({ width: 1024, height: 1024, contentType: "image/png", sha256: createHash("sha256").update(icon).digest("hex"), public: false });
    expect(a.body.asset.src).toMatch(/^media\/v1\/med-[a-f0-9]{16}\/[a-f0-9]{16}\.png$/);
    const again = await uploadImage(owner, PRODUCT, "icon", icon, "icon-again.png");
    expect(again).toMatchObject({ status: 200, body: { reused: true, asset: { id: a.body.asset.id } } });
    expect((await uploadImage(owner, PRODUCT, "icon", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"), "x.svg", "image/svg+xml")).status).toBe(415);
    expect((await uploadImage(owner, PRODUCT, "icon", png(100, 100))).body.error.code).toBe("too_small");
    expect((await uploadImage(owner, PRODUCT, "icon", png(300, 300), "x.jpg", "image/jpeg")).body.error.code).toBe("type_mismatch");
    expect((await uploadImage(owner, "no-such-product", "icon", icon)).status).toBe(404);
    // An unpublished image is not public.
    expect((await fetch(`${h.origin}/${a.body.asset.src}`)).status).toBe(404);
    const priv = await owner.request(`/${a.body.asset.src}`);
    expect(priv.status).toBe(200);
    expect(priv.headers.get("cache-control")).toBe("private, no-store");
  });

  it("draft → preview → publish → edit → publish → restore; the public page changes only on publication, all at once", async () => {
    const owner = await h.signIn(OWNER);
    const reviewer = await h.signIn(REVIEWER);
    const base = `/api/v1/publishing/products/${PRODUCT}`;
    const start = await call(owner, "GET", `${base}/page`);
    expect(start.status).toBe(200);
    expect(start.body).toMatchObject({ productId: PRODUCT, published: null, draft: null, permissions: { edit: true, publish: false } });
    const icon = (await uploadImage(owner, PRODUCT, "icon", png(1024, 1024))).body.asset;
    const cover = (await uploadImage(owner, PRODUCT, "cover", png(2400, 1000, [120, 60, 200]))).body.asset;
    const hero = (await uploadImage(owner, PRODUCT, "hero", png(3000, 1000, [200, 80, 40]))).body.asset;
    const mac = (await uploadImage(owner, PRODUCT, "screenshot", png(1440, 900, [30, 30, 30]))).body.asset;
    const win = (await uploadImage(owner, PRODUCT, "screenshot", png(1280, 800, [0, 90, 160]))).body.asset;
    const phone = (await uploadImage(owner, PRODUCT, "screenshot", png(645, 1398, [10, 120, 60]))).body.asset;
    const shots = [
      { id: newShotId(), source: { kind: "asset", assetId: mac.id }, alt: "Quasar Shell on macOS", caption: "The main window on macOS.", platform: "macos" },
      { id: newShotId(), source: { kind: "asset", assetId: win.id }, alt: "Quasar Shell on Windows", caption: "", platform: "windows" },
      { id: newShotId(), source: { kind: "asset", assetId: phone.id }, alt: "Quasar Shell on iPhone", caption: "Companion on iPhone.", platform: "ios" },
    ];
    // A cover that is not 3:1 needs a 3:1 crop; a wrong crop is refused (it would stretch or misframe).
    const bad = await call(owner, "PUT", `${base}/page/draft`, { document: doc({ cover: { mode: "custom", image: { assetId: cover.id, alt: "Quasar", crop: null } } }) });
    expect(bad).toMatchObject({ status: 400, body: { error: { code: "invalid_page" } } });
    const d1 = doc({
      details: { summary: "Quasar Shell, presented from the Control Center.", description: null },
      icon: { mode: "custom", image: { assetId: icon.id, alt: "", crop: null } },
      cover: { mode: "custom", image: { assetId: cover.id, alt: "Quasar Shell cover", crop: crop3to1(2400, 1000) } },
      hero: { mode: "custom", image: { assetId: hero.id, alt: "Quasar Shell banner", crop: null } },
      screenshots: shots,
    });
    const saved = await call(owner, "PUT", `${base}/page/draft`, { document: d1 }, { "if-match": '"0"' });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.draft).toMatchObject({ revision: 1, updatedBy: "you" });
    expect(saved.body.changes.map((c: J) => c.change)).toEqual(expect.arrayContaining(["Summary changed", "App icon replaced with a new image", "Gallery now managed in HCG Store (3 images)"]));
    // A stale editor is refused, never silently overwritten.
    expect((await call(owner, "PUT", `${base}/page/draft`, { document: d1 }, { "if-match": '"0"' })).status).toBe(409);
    // Saved, reloaded: the same draft.
    expect((await call(owner, "GET", `${base}/page`)).body.draft.document.screenshots.map((s: J) => s.id)).toEqual(shots.map((s) => s.id));

    // Draft edits leave the public page unchanged; the preview shows the draft.
    expect((await feed()).products).toEqual({});
    const preview = await call(owner, "GET", `${base}/page/preview`);
    expect(preview.body.products[PRODUCT]).toMatchObject({ revision: null, details: { summary: "Quasar Shell, presented from the Control Center." }, icon: { mode: "custom" } });
    expect(preview.body.products[PRODUCT].screenshots.map((s: J) => s.platform)).toEqual(["macos", "windows", "ios"]);

    // Publication: browser only, HCG's publication permission, exactly the reviewed draft revision.
    expect((await call(owner, "POST", `${base}/page/publish`, { draftRevision: 1 })).body.error.code).toBe("not_publication");
    const desktop = await h.idp.accessToken(REVIEWER, MAKER);
    expect((await fetch(`${h.origin}${base}/page/publish`, { method: "POST", headers: { authorization: `Bearer ${desktop}`, "content-type": "application/json" }, body: JSON.stringify({ draftRevision: 1 }) })).status).toBe(403);
    expect((await call(reviewer, "POST", `${base}/page/publish`, { draftRevision: 2 })).body.error.code).toBe("draft_changed");
    const pub = await call(reviewer, "POST", `${base}/page/publish`, { draftRevision: 1 });
    expect(pub.status, JSON.stringify(pub.body)).toBe(200);
    expect(pub.body).toMatchObject({ published: { revision: 1 }, draft: null });
    const f1 = (await feed()).products[PRODUCT];
    expect(f1).toMatchObject({ revision: 1, icon: { mode: "custom", image: { src: icon.src } }, hero: { mode: "custom" } });
    expect(f1.screenshots).toHaveLength(3);
    const img = await fetch(`${h.origin}/${icon.src}`);
    expect(img.status).toBe(200);
    expect(img.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(img.headers.get("content-type")).toBe("image/png");

    // Edit: reorder, caption, remove one, replace the icon. The public page keeps revision 1 until published.
    const icon2 = (await uploadImage(owner, PRODUCT, "icon", png(1024, 1024, [255, 200, 0]))).body.asset;
    const d2 = { ...d1, icon: { mode: "custom", image: { assetId: icon2.id, alt: "", crop: null } }, screenshots: [{ ...shots[2], caption: "Updated caption." }, shots[0]] };
    const s2 = await call(owner, "PUT", `${base}/page/draft`, { document: d2 }, { "if-match": '"0"' });
    expect(s2.status, JSON.stringify(s2.body)).toBe(200);
    expect(s2.body.changes.map((c: J) => c.change)).toEqual(expect.arrayContaining(["App icon replaced with a new image", "1 screenshot removed", "1 screenshot: caption, alt text or platform changed", "Gallery reordered"]));
    expect((await feed()).products[PRODUCT].icon.image.src).toBe(icon.src);
    expect((await call(reviewer, "POST", `${base}/page/publish`, { draftRevision: 1 })).status).toBe(200);
    const f2 = (await feed()).products[PRODUCT];
    expect(f2.revision).toBe(2);
    expect(f2.icon.image.src).toBe(icon2.src);
    expect(f2.icon.image.src).not.toBe(icon.src); // a new versioned path: no stale cache
    expect(f2.screenshots.map((s: J) => s.caption)).toEqual(["Updated caption.", "The main window on macOS."]);

    // Restore the previous published revision (as revision 3); history keeps all three.
    const r = await call(reviewer, "POST", `${base}/page/restore`, { revision: 1 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.history.map((x: J) => [x.revision, x.restoredFrom])).toEqual([[3, 1], [2, null], [1, null]]);
    const f3 = (await feed()).products[PRODUCT];
    expect(f3.revision).toBe(3);
    expect(f3.icon.image.src).toBe(icon.src);
    expect(f3.screenshots).toHaveLength(3);
    // Published revisions are immutable and kept.
    expect(() => h.db.prepare("UPDATE product_page_revisions SET document = '{}' WHERE product_id = ?").run(PRODUCT)).toThrow(/immutable/);
    expect(() => h.db.prepare("DELETE FROM product_page_revisions WHERE product_id = ?").run(PRODUCT)).toThrow(/kept/);
    // Every step is in the publishing audit chain, which Store Manager's change feed follows.
    const changes = (await call(reviewer, "GET", "/api/v1/publishing/changes?since=0")).body.changes.filter((c: J) => c.productId === PRODUCT).map((c: J) => c.action);
    expect(changes).toEqual(expect.arrayContaining(["product-page.media-uploaded", "product-page.draft-saved", "product-page.published", "product-page.restored"]));
  });

  it("keeps catalogue images when migrating: a gallery can reuse them; a failed upload leaves the draft as it was", async () => {
    const owner = await h.signIn(OWNER);
    const base = `/api/v1/publishing/products/${PRODUCT}`;
    const st = await call(owner, "GET", `${base}/page`);
    const media = st.body.catalogue.media as J[];
    const withCatalogue = doc({ screenshots: media.filter((m) => m.kind === "screenshot").slice(0, 1).map((m) => ({ id: newShotId(), source: { kind: "catalogue", src: m.src }, alt: m.alt, caption: m.caption, platform: m.platform ?? "shared" })) });
    if (((withCatalogue as J).screenshots as J[]).length) {
      expect((await call(owner, "PUT", `${base}/page/draft`, { document: withCatalogue })).status).toBe(200);
    }
    // A catalogue path that is not this product's is refused.
    const foreign = doc({ screenshots: [{ id: newShotId(), source: { kind: "catalogue", src: "media/products/hcg-mail/banner-2000.webp" }, alt: "x", caption: "", platform: "shared" }] });
    expect((await call(owner, "PUT", `${base}/page/draft`, { document: foreign })).body.error.code).toBe("invalid_page");
    const before = (await call(owner, "GET", `${base}/page`)).body.draft;
    expect((await uploadImage(owner, PRODUCT, "screenshot", Buffer.from("not an image"))).status).toBe(415);
    expect((await call(owner, "GET", `${base}/page`)).body.draft).toEqual(before);
  });

  it("one publisher cannot edit another publisher's product or use its media", async () => {
    const owner = await h.signIn(OWNER);
    const other = await h.signIn(OTHER);
    const reviewer = await h.signIn(REVIEWER);
    expect((await call(owner, "POST", "/api/v1/publishing/products", { id: "owner-tool", title: "Owner Tool" })).status).toBe(201);
    const mine = await uploadImage(owner, "owner-tool", "icon", png(512, 512));
    expect(mine.status).toBe(201);
    expect((await uploadImage(other, "owner-tool", "icon", png(512, 512, [1, 2, 3]))).body.error.code).toBe("another_publisher");
    expect((await call(other, "PUT", "/api/v1/publishing/products/owner-tool/page/draft", { document: doc() })).body.error.code).toBe("another_publisher");
    expect((await call(other, "GET", "/api/v1/publishing/products/owner-tool/page")).body.permissions.edit).toBe(false);
    // Another product's image can never be used here.
    expect((await call(other, "PUT", `/api/v1/publishing/products/${PRODUCT}/page/draft`, { document: doc({ icon: { mode: "custom", image: { assetId: mine.body.asset.id, alt: "", crop: null } } }) })).body.error.message).toMatch(/belongs to another product/);
    // HCG Store staff may (editing always needs store.publish; staff also hold approval or publication).
    (h.authority as TestLedgerAuthority).grant(REVIEWER.sub, "hcg.store", featureEdition("store.publish"), "test", null);
    (h.authority as TestLedgerAuthority).grant(REVIEWER.sub, "hcg.store", "feature:store.admin", "test", null); // HCG Store administration (browser Control Center)
    expect((await call(reviewer, "PUT", "/api/v1/publishing/products/owner-tool/page/draft", { document: doc() })).status).toBe(200);
    // A catalogue product owned by a third-party developer: staff only.
    h.db.prepare("INSERT INTO developers (id, display_name, status, onboarding, created_at, updated_at, updated_by) VALUES ('dev-x', 'Dev X', 'active', '{}', 0, 0, 'test')").run();
    h.db.prepare("INSERT INTO product_developers (product_id, developer_id, since, updated_by) VALUES (?, 'dev-x', 0, 'test')").run(PRODUCT);
    expect((await call(owner, "PUT", `/api/v1/publishing/products/${PRODUCT}/page/draft`, { document: doc() })).body.error.code).toBe("another_publisher");
  });

  it("apps attach images to a release for review: never applied to the page, and retries do not duplicate", async () => {
    const token = await h.idp.accessToken(OWNER, MAKER);
    const app = async (method: string, path: string, body?: unknown, raw?: Buffer) => {
      const r = await fetch(h.origin + path, { method, headers: { authorization: `Bearer ${token}`, ...(raw ? { "content-type": "image/png" } : body ? { "content-type": "application/json" } : {}) }, body: raw ? new Uint8Array(raw) : body ? JSON.stringify(body) : undefined });
      return { status: r.status, body: (await r.json()) as J };
    };
    const rel = await app("POST", "/api/v1/publishing/releases", { productId: PRODUCT, editionId: "standard", version: "9.0.0", build: "1", channel: "beta", distribution: "paid", eligibility: "private", releaseNotes: ["x"] });
    expect(rel.status).toBe(201);
    const shot = png(1280, 800);
    const up1 = await app("POST", `/api/v1/publishing/products/${PRODUCT}/media?role=screenshot`, undefined, shot);
    const up2 = await app("POST", `/api/v1/publishing/products/${PRODUCT}/media?role=screenshot`, undefined, shot);
    expect(up1.status).toBe(201);
    expect(up2.body).toMatchObject({ reused: true, asset: { id: up1.body.asset.id, source: "app-submission" } });
    const att = { assetId: up1.body.asset.id, role: "screenshot", platform: "windows", caption: "From Ship to Store", alt: "Quasar on Windows" };
    const a1 = await app("POST", `/api/v1/publishing/releases/${rel.body.id}/media`, att);
    const a2 = await app("POST", `/api/v1/publishing/releases/${rel.body.id}/media`, att);
    expect(a1.status).toBe(201);
    expect(a2).toMatchObject({ status: 200, body: { reused: true } });
    const st = await app("GET", `/api/v1/publishing/products/${PRODUCT}/page`);
    expect(st.body.submissions).toHaveLength(1);
    expect(st.body.submissions[0]).toMatchObject({ releaseId: rel.body.id, version: "9.0.0", role: "screenshot", platform: "windows" });
    expect(st.body).toMatchObject({ draft: null, published: null }); // nothing was applied
    expect(st.body.assets[up1.body.asset.id]).toBeTruthy();
  });

  it("removes uploads nothing refers to after the grace period; images in drafts, revisions and submissions stay", async () => {
    const owner = await h.signIn(OWNER);
    const reviewer = await h.signIn(REVIEWER);
    const base = `/api/v1/publishing/products/${PRODUCT}`;
    const kept = (await uploadImage(owner, PRODUCT, "icon", png(512, 512))).body.asset;
    const orphan = (await uploadImage(owner, PRODUCT, "icon", png(512, 512, [9, 9, 9]))).body.asset;
    await call(owner, "PUT", `${base}/page/draft`, { document: doc({ icon: { mode: "custom", image: { assetId: kept.id, alt: "", crop: null } } }) });
    expect((await call(reviewer, "POST", "/api/v1/publishing/media/gc")).body.removed).toEqual([]); // inside the grace period
    expect((await call(owner, "POST", "/api/v1/publishing/media/gc")).status).toBe(403);
    h.clock.advance(UNUSED_MEDIA_GRACE_MS / 1000 + 60);
    const gc = await call(reviewer, "POST", "/api/v1/publishing/media/gc");
    expect(gc.body.removed).toEqual([orphan.id]);
    const dir = resolve(h.cfg.artifactStorageDir);
    expect(existsSync(join(dir, "media", PRODUCT, `${kept.id}.png`))).toBe(true);
    expect(existsSync(join(dir, "media", PRODUCT, `${orphan.id}.png`))).toBe(false);
  });
});
