/**
 * Adaptive product media (STORE-MEDIA-002): how a product cover or hero image is framed. Shared by the HCG Store server
 * (validation), the Control Center editor and the storefront, so all three compute the same frame.
 *
 * Three rules hold everywhere:
 *   1. Artwork is never stretched or distorted. Every frame keeps the image's own pixel proportions.
 *   2. Only "cover" crops, and only through the crop the product manager set. "contain" and "adaptive" always show the
 *      whole image.
 *   3. Layout limits never crop more than the manager chose. When a surface (a store card or the page banner) cannot
 *      take a frame's shape, the frame is clamped and the content is shown whole inside it, with neutral space around
 *      it.
 *
 * A missing presentation (null) is the backward-compatible default: the slot's fixed 3:1 frame with its crop, exactly
 * as before STORE-MEDIA-002.
 */
import { z } from "zod";

/** Frame ratios a product manager can pick. "original" is the uploaded image's own aspect ratio. */
export const RATIO_PRESETS = ["original", "3:1", "16:9", "4:3", "1:1", "4:5", "9:16"] as const;
export type RatioPreset = (typeof RATIO_PRESETS)[number];
export const RATIO_LABELS: Record<RatioPreset, string> = {
  original: "Original aspect ratio",
  "3:1": "3:1 (wide banner)",
  "16:9": "16:9 (widescreen)",
  "4:3": "4:3",
  "1:1": "1:1 (square)",
  "4:5": "4:5 (portrait)",
  "9:16": "9:16 (tall portrait)",
};

/** A custom ratio must stay within these bounds (width ÷ height), so a frame can always be laid out sensibly. */
export const CUSTOM_RATIO = { min: 9 / 16, max: 4, maxTerm: 100 } as const;

export const FITS = ["adaptive", "contain", "cover"] as const;
export type Fit = (typeof FITS)[number];
export const FIT_LABELS: Record<Fit, { label: string; help: string }> = {
  adaptive: { label: "Adaptive", help: "The image's own shape, fitted to each layout's limits. Never cropped." },
  contain: { label: "Contain", help: "The whole image inside the chosen frame, with space around it if the shapes differ. Never cropped." },
  cover: { label: "Cover", help: "Fills the chosen frame. You choose what is shown with the crop tool." },
};

export const CustomRatio = z.strictObject({ w: z.number().int().min(1).max(CUSTOM_RATIO.maxTerm), h: z.number().int().min(1).max(CUSTOM_RATIO.maxTerm) })
  .refine((r) => r.w / r.h >= CUSTOM_RATIO.min - 1e-9 && r.w / r.h <= CUSTOM_RATIO.max + 1e-9, "A custom aspect ratio must be between 9:16 and 4:1.");
export type CustomRatio = z.infer<typeof CustomRatio>;
export const Ratio = z.union([z.enum(RATIO_PRESETS), CustomRatio]);
export type Ratio = z.infer<typeof Ratio>;

export const Presentation = z.strictObject({ ratio: Ratio, fit: z.enum(FITS) })
  .refine((p) => p.fit !== "adaptive" || p.ratio === "original", "Adaptive always uses the image's original aspect ratio.");
export type Presentation = z.infer<typeof Presentation>;

/** The pre-STORE-MEDIA-002 behaviour, stated explicitly (what null means for a cover or hero slot). */
export const LEGACY_PRESENTATION: Presentation = { ratio: "3:1", fit: "cover" };

export interface CropRect { x: number; y: number; w: number; h: number }

const PRESET_VALUES: Record<Exclude<RatioPreset, "original">, number> = { "3:1": 3, "16:9": 16 / 9, "4:3": 4 / 3, "1:1": 1, "4:5": 4 / 5, "9:16": 9 / 16 };

/** A ratio as width ÷ height, for an image of the given size. */
export function ratioValue(r: Ratio, width: number, height: number): number {
  if (r === "original") return width / height;
  if (typeof r === "string") return PRESET_VALUES[r];
  return r.w / r.h;
}

export function ratioLabel(r: Ratio): string {
  return typeof r === "string" ? RATIO_LABELS[r] : `Custom ${r.w}:${r.h}`;
}

/** The largest crop of `aspect` that fits an image of this size, centred (zoom 1). In the image's own 0–1 coordinates. */
export function baseCrop(width: number, height: number, aspect: number): CropRect {
  const imgAspect = width / height;
  const w = imgAspect >= aspect ? aspect / imgAspect : 1;
  const h = imgAspect >= aspect ? 1 : imgAspect / aspect;
  return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

/** The pixel aspect ratio of a crop on an image of this size. */
export function cropAspect(c: CropRect, width: number, height: number): number {
  return (c.w * width) / (c.h * height);
}

/** Two ratios count as equal within 2 % (the tolerance the editor and the server have always used). */
export const sameAspect = (a: number, b: number) => Math.abs(a - b) / b <= 0.02;

/**
 * What is shown of the image and in which frame, before any layout limit applies.
 *   content: the visible part (null crop = the whole image) and its aspect ratio;
 *   frame:   the aspect ratio of the box the content is placed in.
 * With `presentation` null (legacy), the frame is the content: the crop's shape, or the whole image's.
 */
export function framing(img: { width: number; height: number; crop: CropRect | null; presentation: Presentation | null }): { crop: CropRect | null; content: number; frame: number } {
  const whole = img.width / img.height;
  const p = img.presentation;
  if (!p) {
    const content = img.crop ? cropAspect(img.crop, img.width, img.height) : whole;
    return { crop: img.crop, content, frame: content };
  }
  if (p.fit === "adaptive") return { crop: null, content: whole, frame: whole };
  const frame = ratioValue(p.ratio, img.width, img.height);
  if (p.fit === "contain") return { crop: null, content: whole, frame };
  // cover: the manager's crop (always the frame's shape; the server checks), or the centred largest crop.
  const crop = img.crop && sameAspect(cropAspect(img.crop, img.width, img.height), frame) ? img.crop : sameAspect(whole, frame) ? null : baseCrop(img.width, img.height, frame);
  return { crop, content: crop ? cropAspect(crop, img.width, img.height) : whole, frame };
}

/** Where artwork is laid out, and the frame shapes each layout can take (width ÷ height) at desktop and mobile widths. */
export const SURFACES = {
  /** Store cards in grids, shelves and the featured row. */
  card: { desktop: { min: 4 / 5, max: 3 }, mobile: { min: 4 / 5, max: 3 } },
  /** The banner across the top of a product page. */
  banner: { desktop: { min: 4 / 3, max: 3 }, mobile: { min: 4 / 5, max: 3 } },
} as const;
export type Surface = keyof typeof SURFACES;
/** The storefront's mobile breakpoint for media frames (matches the CSS). */
export const MOBILE_MAX_WIDTH = 700;

export interface LaidOut {
  /** The frame's aspect ratio on this surface. */
  frame: number;
  /** The content's width as a share of the frame's width (1 = it fills the frame; less = space at the sides). */
  contentWidth: number;
}

/** Clamps a frame into a surface's limits; the content keeps its own shape and is shown whole inside the clamped frame. */
export function layOut(content: number, frame: number, limits: { min: number; max: number }): LaidOut {
  const f = Math.min(limits.max, Math.max(limits.min, frame));
  return { frame: f, contentWidth: Math.min(1, content / f) };
}

/** Desktop and mobile layout of one image on one surface. */
export function layoutFor(img: Parameters<typeof framing>[0], surface: Surface) {
  const f = framing(img);
  return { ...f, desktop: layOut(f.content, f.frame, SURFACES[surface].desktop), mobile: layOut(f.content, f.frame, SURFACES[surface].mobile) };
}

/** A short description of a presentation for change lists and audit records. */
export function describePresentation(p: Presentation | null): string {
  if (!p) return "3:1 frame (default)";
  return p.fit === "adaptive" ? "Adaptive (original aspect ratio)" : `${FIT_LABELS[p.fit].label}, ${ratioLabel(p.ratio)}`;
}
