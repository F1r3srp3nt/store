// @vitest-environment node
/**
 * STORE-MEDIA-002, adaptive product media: frame ratio and display mode for cover and hero images, responsive sizes
 * linked to the original, draft isolation and publication. Real server code and real PNG files.
 */
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { featureEdition, type TestLedgerAuthority } from "../src/entitlements";
import { UNUSED_MEDIA_GRACE_MS } from "../src/product-pages";
import { PRODUCT_PAGE_FORMAT } from "../../src/domain/product-page";
import { baseCrop } from "../../src/domain/media-presentation";
import { startHarness, type Client, type Harness } from "./harness";
import { png } from "./png";

const OWNER = { sub: "user-owner", email: "owner@example.test", name: "Owner" };
const OTHER = { sub: "user-other", email: "other@example.test", name: "Other publisher" };
const REVIEWER = { sub: "user-reviewer", email: "reviewer@example.test", name: "Reviewer" };
const CUSTOMER = { sub: "user-customer", email: "customer@example.test", name: "Customer" };
const PRODUCT = "fixture-quasar-shell";
const OTHER_PRODUCT = "fixture-orbit-notes";
const base = `/api/v1/publishing/products/${PRODUCT}`;

let h: Harness;
beforeEach(async () => {
  h = await startHarness({
    env: {
      HCG_STORE_PUBLISHING: "enabled",
      HCG_STORE_PUBLISHER_CENTRAL_ID: "store.publish",
      HCG_STORE_RELEASE_APPROVER_CENTRAL_ID: "store.release.approve",
      HCG_STORE_RELEASE_PUBLICATION_CENTRAL_ID: "store.release.publish",
    },
  });
  const ledger = h.authority as TestLedgerAuthority;
  for (const u of [OWNER, OTHER, REVIEWER]) {
    ledger.grant(u.sub, "hcg.store", featureEdition("store.publish"), "test", null);
    ledger.grant(u.sub, "hcg.store", "feature:store.admin", "test", null);
  }
  ledger.grant(REVIEWER.sub, "hcg.store", featureEdition("store.release.approve"), "test", null);
  ledger.grant(REVIEWER.sub, "hcg.store", featureEdition("store.release.publish"), "test", null);
});
afterEach(async () => {
  await h.stop();
});

type J = Record<string, any>;
async function call(c: Client, method: string, path: string, body?: unknown) {
  const r = await c.request(path, { method, ...(body !== undefined ? { json: body } : {}) });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as J };
}
async function upload(c: Client, query: string, bytes: Buffer, productId = PRODUCT) {
  const r = await c.request(`/api/v1/publishing/products/${productId}/media?${query}`, { method: "POST", headers: { "content-type": "image/png", "x-hcg-file-name": "art.png" }, body: new Uint8Array(bytes) });
  return { status: r.status, body: (await r.json()) as J };
}
const feed = async () => (await (await fetch(`${h.origin}/api/public/v1/product-pages`)).json()) as J;
const doc = (over: J = {}) => ({ format: PRODUCT_PAGE_FORMAT, details: { summary: null, description: null }, icon: { mode: "default" }, cover: { mode: "default" }, hero: { mode: "default" }, screenshots: null, ...over });
const save = (c: Client, d: J) => call(c, "PUT", `${base}/page/draft`, { document: d });

/** The LifeOS Founding Player artwork's size (1672 × 941, about 16:9), as a stand-in image. */
const W = 1672, H = 941;

describe("adaptive product media (STORE-MEDIA-002)", () => {
  it("accepts artwork of any shape for covers and heroes, by longest and shortest side; icons stay as they were", async () => {
    const owner = await h.signIn(OWNER);
    expect((await upload(owner, "role=cover", png(W, H))).status).toBe(201);
    expect((await upload(owner, "role=cover", png(1080, 1350))).status).toBe(201); // 4:5 portrait
    expect((await upload(owner, "role=hero", png(1080, 1920))).status).toBe(201); // 9:16
    const small = await upload(owner, "role=cover", png(1000, 500));
    expect(small.body.error).toMatchObject({ code: "too_small" });
    expect(small.body.error.message).toContain("longest side of at least 1200 px");
    expect((await upload(owner, "role=cover", png(1600, 300))).body.error.code).toBe("too_small"); // shortest side
    expect((await upload(owner, "role=icon", png(200, 200))).body.error.code).toBe("too_small");
  });

  it("validates each display mode: Adaptive and Contain show the whole image; Cover needs a crop of the frame's shape", async () => {
    const owner = await h.signIn(OWNER);
    const art = (await upload(owner, "role=cover", png(W, H))).body.asset;
    const img = (over: J) => ({ mode: "custom", image: { assetId: art.id, alt: "HCG LifeOS Founding Player artwork", crop: null, presentation: null, ...over } });

    // Backward-compatible default: without a presentation a non-3:1 image still needs a 3:1 crop, as before.
    expect((await save(owner, doc({ cover: img({}) }))).body.error.message).toContain("set a crop");
    // The whole artwork, nothing cut off.
    expect((await save(owner, doc({ cover: img({ presentation: { ratio: "original", fit: "adaptive" } }) }))).status).toBe(200);
    expect((await save(owner, doc({ cover: img({ presentation: { ratio: "1:1", fit: "contain" } }) }))).status).toBe(200);
    // Cover at the image's own ratio needs no crop; at 4:3 it needs a 4:3 crop, and a 3:1 crop is refused.
    expect((await save(owner, doc({ cover: img({ presentation: { ratio: "original", fit: "cover" } }) }))).status).toBe(200);
    expect((await save(owner, doc({ cover: img({ presentation: { ratio: "4:3", fit: "cover" } }) }))).body.error.message).toContain("set a crop, or choose Contain or Adaptive");
    expect((await save(owner, doc({ cover: img({ presentation: { ratio: "4:3", fit: "cover" }, crop: baseCrop(W, H, 3) }) }))).body.error.message).toContain("frame's shape");
    expect((await save(owner, doc({ cover: img({ presentation: { ratio: "4:3", fit: "cover" }, crop: baseCrop(W, H, 4 / 3) }) }))).status).toBe(200);
    expect((await save(owner, doc({ cover: img({ presentation: { ratio: { w: 21, h: 9 }, fit: "cover" }, crop: baseCrop(W, H, 21 / 9) }) }))).status).toBe(200);
    // Refused by the shared schema: a crop with Contain, Adaptive with a fixed ratio, an out-of-range custom ratio, an icon presentation.
    expect((await save(owner, doc({ cover: img({ presentation: { ratio: "16:9", fit: "contain" }, crop: baseCrop(W, H, 16 / 9) }) }))).status).toBe(400);
    expect((await save(owner, doc({ cover: img({ presentation: { ratio: "16:9", fit: "adaptive" } }) }))).status).toBe(400);
    expect((await save(owner, doc({ cover: img({ presentation: { ratio: { w: 10, h: 1 }, fit: "contain" } }) }))).status).toBe(400);
    const icon = (await upload(owner, "role=icon", png(1024, 1024))).body.asset;
    expect((await save(owner, doc({ icon: { mode: "custom", image: { assetId: icon.id, alt: "", crop: null, presentation: { ratio: "original", fit: "adaptive" } } } }))).status).toBe(400);
  });

  it("switches an existing published 3:1-cropped cover to its original ratio without a new upload; the feed carries the choice", async () => {
    const owner = await h.signIn(OWNER);
    const reviewer = await h.signIn(REVIEWER);
    const art = (await upload(owner, "role=cover", png(W, H))).body.asset;
    const legacy = { mode: "custom", image: { assetId: art.id, alt: "Founding Player artwork", crop: baseCrop(W, H, 3) } }; // an older client: no presentation field
    expect((await save(owner, doc({ cover: legacy }))).status).toBe(200);
    let st = await call(reviewer, "POST", `${base}/page/publish`, { draftRevision: 1 });
    expect(st.status, JSON.stringify(st.body)).toBe(200);
    expect((await feed()).products[PRODUCT].cover.image).toMatchObject({ src: art.src, crop: baseCrop(W, H, 3), presentation: null });

    const switched = { mode: "custom", image: { assetId: art.id, alt: "Founding Player artwork", crop: null, presentation: { ratio: "original", fit: "adaptive" } } };
    const saved = await save(owner, { ...doc({ cover: switched }) });
    expect(saved.body.changes).toEqual([{ area: "cover", change: "Cover / card image display changed to Adaptive (original aspect ratio)" }]);
    // Draft isolation: the public feed is unchanged until publication.
    expect((await feed()).products[PRODUCT].cover.image.presentation).toBeNull();
    st = await call(reviewer, "POST", `${base}/page/publish`, { draftRevision: saved.body.draft.revision });
    expect(st.status).toBe(200);
    expect((await feed()).products[PRODUCT].cover.image).toMatchObject({ src: art.src, width: W, height: H, crop: null, presentation: { ratio: "original", fit: "adaptive" } });
    // Restoring revision 1 brings the 3:1 crop back, exactly.
    st = await call(reviewer, "POST", `${base}/page/restore`, { revision: 1 });
    expect((await feed()).products[PRODUCT].cover.image).toMatchObject({ crop: baseCrop(W, H, 3), presentation: null });
  });

  it("responsive sizes: linked to the original, checked, private while only in a draft, public with the original", async () => {
    const owner = await h.signIn(OWNER);
    const reviewer = await h.signIn(REVIEWER);
    const original = (await upload(owner, "role=cover", png(2560, 1440))).body.asset;
    const v = (w: number, hgt: number, parent = original.id, c: Client = owner, productId = PRODUCT) => upload(c, `role=variant&parent=${parent}`, png(w, hgt), productId);

    const v1280 = await v(1280, 720);
    expect(v1280.status, JSON.stringify(v1280.body)).toBe(201);
    expect(v1280.body.asset).toMatchObject({ width: 1280, height: 720, role: `variant:${original.id}`, public: false });
    expect((await v(640, 360)).status).toBe(201);
    // Refused: not narrower, different proportions, the same width twice, too small, a size of a size, another product's
    // original, an icon, no original at all.
    expect((await v(2560, 1440)).body.error.code).toBe("bad_variant");
    expect((await v(1280, 800)).body.error.code).toBe("bad_variant");
    expect(await v(1280, 720)).toMatchObject({ status: 200, body: { reused: true, asset: { id: v1280.body.asset.id } } }); // a retry is one image
    expect((await upload(owner, `role=variant&parent=${original.id}`, png(1280, 720, [1, 2, 3]))).body.error.code).toBe("variant_exists");
    expect((await v(300, 169)).body.error.code).toBe("bad_variant");
    expect((await v(320, 180, v1280.body.asset.id)).body.error.code).toBe("bad_parent");
    const icon = (await upload(owner, "role=icon", png(1024, 1024))).body.asset;
    expect((await v(512, 512, icon.id)).body.error.code).toBe("bad_parent");
    expect((await v(640, 360, original.id, owner, OTHER_PRODUCT)).body.error.code).toBe("bad_parent");
    expect((await upload(owner, "role=variant&parent=med-0000000000000000", png(640, 360))).body.error.code).toBe("bad_parent");
    expect((await upload(owner, "role=variant", png(640, 360))).status).toBe(400);
    // Authorisation is the page editor's: a signed-in customer cannot add sizes.
    expect((await v(960, 540, original.id, await h.signIn(CUSTOMER))).status).toBe(403);

    // A size cannot be chosen in a document; only its original can.
    expect((await save(owner, doc({ cover: { mode: "custom", image: { assetId: v1280.body.asset.id, alt: "x", crop: null, presentation: { ratio: "original", fit: "adaptive" } } } }))).body.error.message).toContain("responsive size");

    const d = doc({ cover: { mode: "custom", image: { assetId: original.id, alt: "Artwork", crop: null, presentation: { ratio: "original", fit: "adaptive" } } } });
    const saved = await save(owner, d);
    expect(saved.body.assets[original.id].variants.map((x: J) => x.width)).toEqual([640, 1280]);
    const preview = await call(owner, "GET", `${base}/page/preview`);
    expect(preview.body.products[PRODUCT].cover.image.variants.map((x: J) => x.width)).toEqual([640, 1280]);
    // Draft only: sizes are private like their original.
    expect((await fetch(`${h.origin}/${v1280.body.asset.src}`)).status).toBe(404);
    expect((await owner.request(`/${v1280.body.asset.src}`)).status).toBe(200);
    await call(reviewer, "POST", `${base}/page/publish`, { draftRevision: saved.body.draft.revision });
    const pub = await fetch(`${h.origin}/${v1280.body.asset.src}`);
    expect(pub.status).toBe(200);
    expect(pub.headers.get("cache-control")).toContain("immutable");
    expect((await feed()).products[PRODUCT].cover.image.variants).toEqual([
      { src: expect.stringMatching(/\.png$/), width: 640 },
      { src: v1280.body.asset.src, width: 1280 },
    ]);
    // A size added after publication of its original is public at once (it is served only with it).
    const late = await v(1920, 1080);
    expect(late.body.asset.public).toBe(true);
    // The original itself is unchanged.
    const orig = await fetch(`${h.origin}/${original.src}`);
    expect(Buffer.from(await orig.arrayBuffer()).equals(png(2560, 1440))).toBe(true);
  });

  it("responsive sizes live exactly as long as their original", async () => {
    const owner = await h.signIn(OWNER);
    const reviewer = await h.signIn(REVIEWER);
    const kept = (await upload(owner, "role=cover", png(2560, 1440))).body.asset;
    const keptSize = (await upload(owner, `role=variant&parent=${kept.id}`, png(1280, 720))).body.asset;
    const dropped = (await upload(owner, "role=cover", png(2560, 1440, [5, 5, 5]))).body.asset;
    const droppedSize = (await upload(owner, `role=variant&parent=${dropped.id}`, png(1280, 720, [5, 5, 5]))).body.asset;
    await save(owner, doc({ cover: { mode: "custom", image: { assetId: kept.id, alt: "Kept", crop: null, presentation: { ratio: "original", fit: "contain" } } } }));
    h.clock.advance(UNUSED_MEDIA_GRACE_MS / 1000 + 60);
    const gc = await call(reviewer, "POST", "/api/v1/publishing/media/gc");
    expect(gc.body.removed.sort()).toEqual([dropped.id, droppedSize.id].sort());
    const dir = resolve(h.cfg.artifactStorageDir);
    expect(existsSync(join(dir, "media", PRODUCT, `${keptSize.id}.png`))).toBe(true);
    expect(existsSync(join(dir, "media", PRODUCT, `${droppedSize.id}.png`))).toBe(false);
    // The Media library reports a size as used where its original is.
    const lib = await call(reviewer, "GET", "/api/v1/admin/media");
    expect(lib.status).toBe(200);
    expect((lib.body.assets as J[]).find((a) => a.id === keptSize.id)).toMatchObject({ role: "variant", variantOf: kept.id, usage: { draft: true } });
  });
});
