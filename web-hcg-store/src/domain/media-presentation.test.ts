import { describe, expect, it } from "vitest";
import { baseCrop, framing, layOut, layoutFor, Presentation, ratioValue, SURFACES } from "./media-presentation";
import { diffDocuments, EMPTY_DOCUMENT, PageDocument, sizeProblem } from "./product-page";

const W = 1672, H = 941; // the LifeOS Founding Player artwork
const img = (over: Partial<Parameters<typeof framing>[0]> = {}) => ({ width: W, height: H, crop: null, presentation: null, ...over });
/** The content box always has the content's own shape; the image inside it is never distorted. */
const undistorted = (l: ReturnType<typeof layoutFor>) => {
  for (const d of [l.desktop, l.mobile]) {
    expect(d.contentWidth).toBeGreaterThan(0);
    expect(d.contentWidth).toBeLessThanOrEqual(1);
    // content height as a share of the frame height never exceeds 1 (nothing overflows the frame, nothing is cut)
    expect((d.contentWidth * d.frame) / l.content).toBeLessThanOrEqual(1 + 1e-9);
  }
};

describe("media presentation geometry", () => {
  it("keeps the legacy behaviour when there is no presentation: the crop's shape, or the whole image's", () => {
    const c = baseCrop(W, H, 3);
    const l = layoutFor(img({ crop: c }), "card");
    expect(l.frame).toBeCloseTo(3, 6);
    expect(l.desktop).toEqual({ frame: l.frame, contentWidth: 1 });
    expect(layoutFor({ width: 2000, height: 667, crop: null, presentation: null }, "banner").desktop.contentWidth).toBe(1);
    // A 2:1 catalogue banner (hcg-server) is laid out at 2:1, as today.
    expect(layoutFor({ width: 2000, height: 1000, crop: null, presentation: null }, "card").desktop.frame).toBe(2);
  });

  it("Adaptive shows the whole LifeOS artwork at its own 16:9-ish shape on cards and the page banner", () => {
    for (const s of ["card", "banner"] as const) {
      const l = layoutFor(img({ presentation: { ratio: "original", fit: "adaptive" } }), s);
      expect(l.crop).toBeNull();
      expect(l.content).toBeCloseTo(W / H, 9);
      expect(l.desktop).toEqual({ frame: W / H, contentWidth: 1 });
      expect(l.mobile).toEqual({ frame: W / H, contentWidth: 1 });
    }
  });

  it("Contain puts the whole image in the chosen frame; layout limits only add space, never crop", () => {
    const l = layoutFor(img({ presentation: { ratio: "1:1", fit: "contain" } }), "banner");
    expect(l.crop).toBeNull();
    expect(l.desktop.frame).toBeCloseTo(4 / 3, 9); // the desktop banner is at least 4:3 tall-limit
    expect(l.mobile.frame).toBe(1);
    undistorted(l);
    const tall = layoutFor({ width: 1080, height: 1920, crop: null, presentation: { ratio: "original", fit: "adaptive" } }, "card");
    expect(tall.desktop.frame).toBe(SURFACES.card.desktop.min);
    expect(tall.desktop.contentWidth).toBeCloseTo((1080 / 1920) / 0.8, 9); // shown whole, narrower than the card
    undistorted(tall);
  });

  it("Cover uses the manager's crop of the frame's shape, or a centred one; it never shows outside the image", () => {
    const p: Presentation = { ratio: "4:3", fit: "cover" };
    const own = { x: 0, y: 0, w: (H * 4 / 3) / W, h: 1 };
    expect(framing(img({ presentation: p, crop: own })).crop).toEqual(own);
    const auto = framing(img({ presentation: p, crop: null }));
    expect(auto.crop).toEqual(baseCrop(W, H, 4 / 3));
    expect(auto.content).toBeCloseTo(4 / 3, 9);
    // A stale crop of another shape is not used (it would misframe); the centred crop is.
    expect(framing(img({ presentation: p, crop: baseCrop(W, H, 3) })).crop).toEqual(baseCrop(W, H, 4 / 3));
    // Cover at the original ratio shows the whole image.
    expect(framing(img({ presentation: { ratio: "original", fit: "cover" } })).crop).toBeNull();
  });

  it("clamps frames into each surface's limits", () => {
    expect(layOut(3.5, 3.5, { min: 0.8, max: 3 })).toEqual({ frame: 3, contentWidth: 1 });
    expect(layOut(0.5, 0.5, { min: 0.8, max: 3 })).toEqual({ frame: 0.8, contentWidth: 0.625 });
    expect(ratioValue({ w: 21, h: 9 }, 1, 1)).toBeCloseTo(21 / 9, 9);
    expect(ratioValue("original", 1080, 1350)).toBeCloseTo(0.8, 9);
  });

  it("validates presentations: Adaptive is always the original ratio; custom ratios stay between 9:16 and 4:1", () => {
    expect(Presentation.safeParse({ ratio: "original", fit: "adaptive" }).success).toBe(true);
    expect(Presentation.safeParse({ ratio: "16:9", fit: "adaptive" }).success).toBe(false);
    expect(Presentation.safeParse({ ratio: { w: 21, h: 9 }, fit: "cover" }).success).toBe(true);
    expect(Presentation.safeParse({ ratio: { w: 5, h: 1 }, fit: "contain" }).success).toBe(false);
    expect(Presentation.safeParse({ ratio: { w: 1, h: 2 }, fit: "contain" }).success).toBe(false);
    expect(Presentation.safeParse({ ratio: { w: 9.5, h: 16 }, fit: "contain" }).success).toBe(false);
    expect(Presentation.safeParse({ ratio: "2:1", fit: "contain" }).success).toBe(false);
  });
});

describe("product page documents with presentations", () => {
  const asset = "med-0123456789abcdef";
  it("are backward compatible: documents without a presentation parse to null", () => {
    const d = PageDocument.parse({ ...EMPTY_DOCUMENT, cover: { mode: "custom", image: { assetId: asset, alt: "x", crop: null } } });
    expect(d.cover).toEqual({ mode: "custom", image: { assetId: asset, alt: "x", crop: null, presentation: null } });
  });

  it("refuse a crop with Contain or Adaptive, and any presentation on the icon", () => {
    const crop = { x: 0, y: 0, w: 1, h: 0.5 };
    expect(PageDocument.safeParse({ ...EMPTY_DOCUMENT, cover: { mode: "custom", image: { assetId: asset, alt: "x", crop, presentation: { ratio: "16:9", fit: "contain" } } } }).success).toBe(false);
    expect(PageDocument.safeParse({ ...EMPTY_DOCUMENT, hero: { mode: "custom", image: { assetId: asset, alt: "x", crop, presentation: { ratio: "original", fit: "adaptive" } } } }).success).toBe(false);
    expect(PageDocument.safeParse({ ...EMPTY_DOCUMENT, hero: { mode: "custom", image: { assetId: asset, alt: "x", crop, presentation: { ratio: "3:1", fit: "cover" } } } }).success).toBe(true);
    expect(PageDocument.safeParse({ ...EMPTY_DOCUMENT, icon: { mode: "custom", image: { assetId: asset, alt: "", crop: null, presentation: { ratio: "original", fit: "adaptive" } } } }).success).toBe(false);
  });

  it("report a display change as such in the publication diff", () => {
    const a = PageDocument.parse({ ...EMPTY_DOCUMENT, hero: { mode: "custom", image: { assetId: asset, alt: "x", crop: { x: 0, y: 0.2, w: 1, h: 0.6 } } } });
    const b = PageDocument.parse({ ...EMPTY_DOCUMENT, hero: { mode: "custom", image: { assetId: asset, alt: "x", crop: null, presentation: { ratio: "4:5", fit: "contain" } } } });
    expect(diffDocuments(a, b)).toEqual([{ area: "hero", change: "Hero banner display changed to Contain, 4:5 (portrait)" }]);
  });

  it("measure covers by their longest and shortest side", () => {
    expect(sizeProblem("cover", W, H)).toBeNull();
    expect(sizeProblem("cover", 1080, 1350)).toBeNull();
    expect(sizeProblem("hero", 1400, 1000)).toContain("longest side of at least 1500 px");
    expect(sizeProblem("icon", 255, 255)).toContain("at least 256 × 256 px");
  });
});
