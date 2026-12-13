/**
 * Responsive sizes of a cover or hero image (STORE-MEDIA-002), made in the editor's browser from the ORIGINAL file and
 * uploaded as images linked to it. HCG Store's server decodes no images (it reads only their headers, image-probe.ts),
 * so it checks each size instead: same product, narrower than the original, the original's exact proportions, a smaller
 * file, at most four. The original is never changed and is always the largest size served.
 *
 * Quality: downscaling is done in halving steps with high-quality smoothing and encoded as WebP at quality 0.9. A size
 * is kept only when its file is smaller than the original's; otherwise the original serves that width.
 */
import { VARIANT_WIDTHS } from "../domain/product-page";
import { uploadVariant, type PageAsset, type PageVariant } from "./product-page-api";

export const WEBP_QUALITY = 0.9;

export function canMakeVariants(): boolean {
  return typeof window !== "undefined" && typeof createImageBitmap === "function" && typeof document !== "undefined" && !!document.createElement("canvas").getContext;
}

/** The widths worth making for an image of this width (each clearly smaller than the original). */
export function variantWidths(width: number): number[] {
  return VARIANT_WIDTHS.filter((w) => w <= width * 0.85);
}

const toBlob = (c: HTMLCanvasElement, type: string, q: number) => new Promise<Blob | null>((r) => c.toBlob(r, type, q));

async function scaleTo(bitmap: ImageBitmap, width: number, height: number): Promise<HTMLCanvasElement> {
  let src: CanvasImageSource = bitmap;
  let sw = bitmap.width, sh = bitmap.height;
  // Halve until within 2× of the target: one large step in a single drawImage loses detail in some browsers.
  while (sw / 2 >= width) {
    const c = document.createElement("canvas");
    c.width = Math.round(sw / 2);
    c.height = Math.round(sh / 2);
    const ctx = c.getContext("2d")!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, 0, 0, c.width, c.height);
    src = c; sw = c.width; sh = c.height;
  }
  const out = document.createElement("canvas");
  out.width = width;
  out.height = height;
  const ctx = out.getContext("2d")!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, width, height);
  return out;
}

export type VariantResult = { made: PageVariant[]; skipped: { width: number; reason: string }[] };

/** Makes and uploads the responsive sizes of `asset` that do not exist yet. */
export async function createVariants(productId: string, asset: PageAsset, original: Blob, signal?: AbortSignal): Promise<VariantResult> {
  const have = new Set((asset.variants ?? []).map((v) => v.width));
  const widths = variantWidths(asset.width).filter((w) => !have.has(w));
  const result: VariantResult = { made: [], skipped: [] };
  if (!widths.length) return result;
  const bitmap = await createImageBitmap(original);
  try {
    for (const w of widths) {
      if (signal?.aborted) break;
      const h = Math.round((w * asset.height) / asset.width);
      const canvas = await scaleTo(bitmap, w, h);
      const blob = await toBlob(canvas, "image/webp", WEBP_QUALITY);
      if (!blob || blob.type !== "image/webp") { result.skipped.push({ width: w, reason: "this browser cannot encode WebP" }); continue; }
      if (blob.size >= asset.sizeBytes) { result.skipped.push({ width: w, reason: "no smaller than the original, which is served instead" }); continue; }
      const { asset: v } = await uploadVariant(productId, asset.id, blob, `${asset.fileName.replace(/\.[^.]+$/, "")}-${w}.webp`, signal);
      result.made.push({ id: v.id, src: v.src, width: v.width, height: v.height, sizeBytes: v.sizeBytes, contentType: v.contentType });
    }
  } finally {
    bitmap.close?.();
  }
  return result;
}
