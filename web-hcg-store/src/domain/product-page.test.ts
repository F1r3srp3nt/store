import { describe, expect, it } from "vitest";
import { fixtureCatalogue } from "../test/fixtures";
import { applyProductPages, diffDocuments, EMPTY_DOCUMENT, PageDocument, type ProductPagesFeed } from "./product-page";

const product = () => fixtureCatalogue().products.find((p) => p.visibility !== "draft")!;

describe("product pages: storefront overlay", () => {
  it("applies a published page's images, gallery and text, never identity", () => {
    const c = fixtureCatalogue();
    const p = product();
    const feed: ProductPagesFeed = {
      format: "hcg.store.product-pages/1",
      products: {
        [p.id]: {
          productId: p.id, revision: 4, publishedAt: 1,
          details: { summary: "A summary presented from the Control Center.", description: null },
          icon: { mode: "custom", image: { src: "media/v1/med-0000000000000001/abcdef0123456789.png", width: 1024, height: 1024, alt: "", crop: null } },
          cover: { mode: "none" },
          hero: { mode: "custom", image: { src: "media/v1/med-0000000000000002/abcdef0123456789.png", width: 3000, height: 1200, alt: "Banner", crop: { x: 0, y: 0.1, w: 1, h: 0.8333 } } },
          screenshots: [
            { id: "shot-aaaaaaaa", src: "media/v1/med-0000000000000003/abcdef0123456789.png", width: 1440, height: 900, alt: "On macOS", caption: "", platform: "macos", kind: "screenshot", origin: "upload", variants: [] },
            { id: "shot-bbbbbbbb", src: "media/v1/med-0000000000000004/abcdef0123456789.png", width: 600, height: 1300, alt: "Shared", caption: "Everywhere", platform: "shared", kind: "screenshot", origin: "upload", variants: [] },
          ],
        },
        "not-in-catalogue": { productId: "not-in-catalogue", revision: 1, publishedAt: 1, details: { summary: null, description: null }, icon: { mode: "none" }, cover: { mode: "none" }, hero: { mode: "none" }, screenshots: null },
      },
    };
    const out = applyProductPages(c, feed);
    const q = out.products.find((x) => x.id === p.id)!;
    expect(q.id).toBe(p.id);
    expect(q.name).toBe(p.name);
    expect(q.editions).toEqual(p.editions);
    expect(q.summary).toBe("A summary presented from the Control Center.");
    expect(q.description).toEqual(p.description);
    expect(q.artwork.icon).toMatchObject({ src: "media/v1/med-0000000000000001/abcdef0123456789.png", provenance: "HCG Store product page, revision 4" });
    expect(q.artwork.cover).toBeNull();
    expect(q.artwork.heroMode).toBe("custom");
    expect(q.artwork.hero?.crop).toEqual({ x: 0, y: 0.1, w: 1, h: 0.8333 });
    expect(q.media.map((m) => [m.platform, m.alt])).toEqual([["macos", "On macOS"], [null, "Shared"]]);
    expect(out.products).toHaveLength(c.products.length); // never adds a product
    expect(applyProductPages(c, null)).toBe(c);
  });
});

describe("product pages: changes before publication", () => {
  it("names what changes", () => {
    const shot = (id: string, over = {}) => ({ id, source: { kind: "asset" as const, assetId: "med-0000000000000003" }, alt: "x", caption: "", platform: "macos" as const, kind: "screenshot" as const, ...over });
    const a = PageDocument.parse({ ...EMPTY_DOCUMENT, screenshots: [shot("shot-aaaaaaaa"), shot("shot-bbbbbbbb"), shot("shot-cccccccc")] });
    const b = PageDocument.parse({ ...EMPTY_DOCUMENT, icon: { mode: "none" }, screenshots: [shot("shot-cccccccc", { caption: "New" }), shot("shot-aaaaaaaa"), shot("shot-dddddddd")] });
    expect(diffDocuments(a, b).map((c) => c.change)).toEqual([
      "App icon removed", "1 screenshot added", "1 screenshot removed", "1 screenshot: caption, alt text or platform changed", "Gallery reordered",
    ]);
    expect(diffDocuments(a, a)).toEqual([]);
  });

  it("refuses a screenshot without alt text and a crop outside the image", () => {
    expect(PageDocument.safeParse({ ...EMPTY_DOCUMENT, screenshots: [{ id: "shot-aaaaaaaa", source: { kind: "asset", assetId: "med-0000000000000003" }, alt: " ", caption: "", platform: "ios" }] }).success).toBe(false);
    expect(PageDocument.safeParse({ ...EMPTY_DOCUMENT, icon: { mode: "custom", image: { assetId: "med-0000000000000003", alt: "", crop: { x: 0.5, y: 0, w: 0.8, h: 1 } } } }).success).toBe(false);
  });
});
