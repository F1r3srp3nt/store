/**
 * Product pages (presentation and media) managed in HCG Store's Control Center, shared by the server, the Control
 * Center editor, HCG Executable Maker and HCG Store Manager.
 *
 * A product page document only PRESENTS a product: its icon, card cover, hero banner, screenshot gallery and the
 * summary/description text. Product identity (ID, name, central product ID, editions), permissions, prices and
 * releases stay with HCG ERP, the catalogue and HCG Store's release records; a document can never change them.
 *
 * Lifecycle: a persistent DRAFT per product → PUBLISHED as an immutable, numbered REVISION (all at once) → a previous
 * revision can be restored (as a new revision). The public storefront only ever reads the current published revision.
 */
import { z } from "zod";
import type { Catalogue } from "./catalogue";
import { describePresentation, Presentation } from "./media-presentation";
import type { ArtworkImage, Media, Product } from "./schema";

export const PRODUCT_PAGE_FORMAT = "hcg.store.product-page/1";
export const PRODUCT_PAGES_FEED_FORMAT = "hcg.store.product-pages/1";

/** Platforms a screenshot can be assigned to. "shared" screenshots appear in every platform's view. */
export const PAGE_PLATFORMS = ["macos", "windows", "ios", "ipados", "linux", "android", "shared"] as const;
export type PagePlatform = (typeof PAGE_PLATFORMS)[number];
export const PAGE_PLATFORM_LABELS: Record<PagePlatform, string> = {
  macos: "macOS", windows: "Windows", ios: "iOS", ipados: "iPadOS", linux: "Linux", android: "Android", shared: "All platforms (shared)",
};

/** Accepted image types, by content type. Checked against the file's own bytes on the server (never by name alone). */
export const IMAGE_TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as const;
export type ImageContentType = keyof typeof IMAGE_TYPES;

export type SlotId = "icon" | "cover" | "hero";
export type MediaRole = SlotId | "screenshot";

/** What each image accepts, shown to editors BEFORE they upload, and enforced by the server. */
export interface RoleSpec {
  label: string;
  /** The default (legacy) frame ratio; null: the image's own. Cover and hero can choose another (media-presentation.ts). */
  aspect: number | null;
  aspectLabel: string;
  minWidth: number;
  minHeight: number;
  /** Cover and hero: minimum longest and shortest side, whatever the image's shape (portrait artwork is accepted). */
  minLong?: number;
  minShort?: number;
  maxBytes: number;
  recommended: string;
  use: string;
}
export const ROLE_SPECS: Record<MediaRole, RoleSpec> = {
  icon: { label: "App icon", aspect: 1, aspectLabel: "1:1 (square)", minWidth: 256, minHeight: 256, maxBytes: 2 * 1024 * 1024, recommended: "1024 × 1024 px", use: "Store cards, search results, the product page heading" },
  cover: { label: "Product cover / card image", aspect: 3, aspectLabel: "any aspect ratio (3:1 frame by default; original, 16:9, 4:3, 1:1, 4:5, 9:16 or custom)", minWidth: 400, minHeight: 400, minLong: 1200, minShort: 400, maxBytes: 8 * 1024 * 1024, recommended: "2400 × 800 px for 3:1, 1920 × 1080 px for 16:9, or the artwork's full original resolution", use: "Store cards and listings" },
  hero: { label: "Hero / banner image", aspect: 3, aspectLabel: "any aspect ratio (3:1 frame by default; original, 16:9, 4:3, 1:1, 4:5, 9:16 or custom)", minWidth: 500, minHeight: 500, minLong: 1500, minShort: 500, maxBytes: 8 * 1024 * 1024, recommended: "3000 × 1000 px for 3:1, 2560 × 1440 px for 16:9, or the artwork's full original resolution", use: "The banner across the top of the product page (the cover is used when none is set)" },
  screenshot: { label: "Screenshot", aspect: null, aspectLabel: "original aspect ratio, never cropped", minWidth: 320, minHeight: 320, maxBytes: 10 * 1024 * 1024, recommended: "full-resolution captures, e.g. 2880 × 1800 (Mac), 1920 × 1080 (Windows), 1290 × 2796 (iPhone), 2048 × 2732 (iPad)", use: "The product page gallery, per platform" },
};
export const FORMATS_LABEL = "PNG, JPEG or WebP";

/** The minimum size, as editors read it. */
export function minSizeLabel(s: RoleSpec): string {
  return s.minLong ? `a longest side of at least ${s.minLong} px and a shortest side of at least ${s.minShort} px` : `at least ${s.minWidth} × ${s.minHeight} px`;
}

/** Why an image of this size is refused for a role, or null when it is large enough. */
export function sizeProblem(role: MediaRole, width: number, height: number): string | null {
  const s = ROLE_SPECS[role];
  const long = Math.max(width, height), short = Math.min(width, height);
  const small = s.minLong ? long < s.minLong || short < (s.minShort ?? 0) : width < s.minWidth || height < s.minHeight;
  return small ? `${s.label}: ${width} × ${height} px is too small; it needs ${minSizeLabel(s)} (recommended ${s.recommended}).` : null;
}

/**
 * Responsive sizes made from an uploaded cover or hero image (in the editor's browser, from the original), stored as
 * images of their own linked to the original. The original is kept unchanged and is always the largest size served.
 */
export const VARIANT_WIDTHS = [640, 1280, 1920, 2560] as const;
export const MAX_VARIANTS = VARIANT_WIDTHS.length;
export const VARIANT_ROLE_PREFIX = "variant:";
export const MAX_SCREENSHOTS = 40;

const hex = (n: number) => new RegExp(`^[a-f0-9]{${n}}$`);
export const ASSET_ID = /^med-[a-f0-9]{16}$/;
const assetId = z.string().regex(ASSET_ID, "Unknown media.");
const relativeAsset = z.string().max(300).regex(/^(?!\/)(?!.*\.\.)[A-Za-z0-9._\-/]+$/);

/** A crop rectangle in the image's own coordinates (0–1). Its pixel aspect ratio is the slot's: never stretched. */
export const Crop = z.strictObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().gt(0).max(1), h: z.number().gt(0).max(1) })
  .refine((c) => c.x + c.w <= 1.0001 && c.y + c.h <= 1.0001, "The crop must lie inside the image.");
export type Crop = z.infer<typeof Crop>;

export const ImageChoice = z.strictObject({
  assetId,
  alt: z.string().trim().max(300),
  /** Cover fit only: the visible part of the image. */
  crop: Crop.nullable().default(null),
  /** Cover and hero only (STORE-MEDIA-002). null: the slot's 3:1 frame with its crop, as before. */
  presentation: Presentation.nullable().default(null),
});
/** "default": the catalogue's approved image · "none": no image (generated mark / no banner) · "custom": an uploaded image. */
export const Slot = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("default") }),
  z.strictObject({ mode: z.literal("none") }),
  z.strictObject({ mode: z.literal("custom"), image: ImageChoice }),
]);
export type Slot = z.infer<typeof Slot>;

export const Shot = z.strictObject({
  id: z.string().regex(/^shot-[a-z0-9]{6,32}$/),
  /** An uploaded image, or one of the catalogue's existing images (kept as it is: migration never copies or drops it). */
  source: z.discriminatedUnion("kind", [z.strictObject({ kind: z.literal("asset"), assetId }), z.strictObject({ kind: z.literal("catalogue"), src: relativeAsset })]),
  alt: z.string().trim().min(1, "Every screenshot needs alt text.").max(300),
  caption: z.string().trim().max(300).default(""),
  platform: z.enum(PAGE_PLATFORMS),
  /** "concept": an illustration that does not depict the working app; labelled as such, never as a screenshot. */
  kind: z.enum(["screenshot", "concept"]).default("screenshot"),
});
export type Shot = z.infer<typeof Shot>;

export const PageDocument = z.strictObject({
  format: z.literal(PRODUCT_PAGE_FORMAT),
  /** Presentation text. null = the catalogue's own text. */
  details: z.strictObject({
    summary: z.string().trim().min(10).max(220).nullable().default(null),
    description: z.array(z.string().trim().min(1).max(2000)).min(1).max(20).nullable().default(null),
  }).default({ summary: null, description: null }),
  icon: Slot.default({ mode: "default" }),
  cover: Slot.default({ mode: "default" }),
  hero: Slot.default({ mode: "default" }),
  /** null = the catalogue's gallery, unchanged. A list replaces it entirely (order = display order). */
  screenshots: z.array(Shot).max(MAX_SCREENSHOTS).nullable().default(null),
}).superRefine((d, ctx) => {
  if (d.icon.mode === "custom" && d.icon.image.presentation) ctx.addIssue({ code: "custom", path: ["icon", "image", "presentation"], message: "The app icon is always square." });
  for (const k of ["cover", "hero"] as const) {
    const s = d[k];
    if (s.mode === "custom" && s.image.presentation && s.image.presentation.fit !== "cover" && s.image.crop) {
      ctx.addIssue({ code: "custom", path: [k, "image", "crop"], message: "A crop applies only to the Cover display mode; Contain and Adaptive show the whole image." });
    }
  }
  const ids = new Set<string>();
  d.screenshots?.forEach((s, i) => {
    if (ids.has(s.id)) ctx.addIssue({ code: "custom", path: ["screenshots", i, "id"], message: "Duplicate screenshot." });
    ids.add(s.id);
  });
});
export type PageDocument = z.infer<typeof PageDocument>;

export const EMPTY_DOCUMENT: PageDocument = { format: PRODUCT_PAGE_FORMAT, details: { summary: null, description: null }, icon: { mode: "default" }, cover: { mode: "default" }, hero: { mode: "default" }, screenshots: null };

/** Asset IDs a document refers to (kept while any draft or retained revision refers to them). */
export function referencedAssets(d: PageDocument): string[] {
  const out = new Set<string>();
  for (const s of [d.icon, d.cover, d.hero]) if (s.mode === "custom") out.add(s.image.assetId);
  for (const s of d.screenshots ?? []) if (s.source.kind === "asset") out.add(s.source.assetId);
  return [...out];
}

// ------------------------------------------------------------------ resolved (what the storefront renders)

/** An image as served: a versioned path (the content hash is in the name, so a replaced image never hits a stale cache). */
export interface ResolvedImage { src: string; width: number; height: number }
export type ResolvedSlot = { mode: "default" } | { mode: "none" } | { mode: "custom"; image: ResolvedImage & { alt: string; crop: Crop | null; presentation?: Presentation | null; variants?: { src: string; width: number }[] } };
export interface ResolvedShot extends ResolvedImage { id: string; alt: string; caption: string; platform: PagePlatform; kind: "screenshot" | "concept"; origin: "upload" | "catalogue"; variants: { src: string; width: number }[] }
export interface ResolvedPage {
  productId: string;
  revision: number | null;
  publishedAt: number | null;
  details: { summary: string | null; description: string[] | null };
  icon: ResolvedSlot; cover: ResolvedSlot; hero: ResolvedSlot;
  screenshots: ResolvedShot[] | null;
}
export interface ProductPagesFeed { format: typeof PRODUCT_PAGES_FEED_FORMAT; products: Record<string, ResolvedPage> }

/** Image path for an asset: `media/v1/<asset>/<sha256 prefix>.<ext>` (relative to the site base; immutable). */
export function mediaPath(id: string, sha256: string, contentType: string): string {
  return `media/v1/${id}/${sha256.slice(0, 16)}.${IMAGE_TYPES[contentType as ImageContentType] ?? "bin"}`;
}

// ------------------------------------------------------------------ storefront overlay

function asArtwork(r: Extract<ResolvedSlot, { mode: "custom" }>["image"], revision: number | null): ArtworkImage {
  return { src: r.src, width: r.width, height: r.height, alt: r.alt, provenance: `HCG Store product page${revision ? `, revision ${revision}` : " (draft preview)"}`, kind: "official", variants: r.variants ?? [], avif: false, crop: r.crop, presentation: r.presentation ?? null };
}

/**
 * Applies published (or, in preview, draft) product pages to the catalogue: icon, cover, hero banner, gallery and
 * presentation text. Product identity, editions, platforms, releases and prices are never touched; a product the
 * catalogue does not list is ignored (pages never create products).
 */
export function applyProductPages(c: Catalogue, feed: ProductPagesFeed | null, only?: string): Catalogue {
  if (!feed || feed.format !== PRODUCT_PAGES_FEED_FORMAT || !feed.products) return c;
  return {
    ...c,
    products: c.products.map((p) => {
      if (only && p.id !== only) return p;
      const page = feed.products[p.id];
      return page ? applyPage(p, page) : p;
    }),
  };
}

export function applyPage(p: Product, page: ResolvedPage): Product {
  const artwork = { ...p.artwork };
  if (page.icon.mode === "custom") artwork.icon = asArtwork(page.icon.image, page.revision);
  else if (page.icon.mode === "none") artwork.icon = null;
  if (page.cover.mode === "custom") artwork.cover = asArtwork(page.cover.image, page.revision);
  else if (page.cover.mode === "none") artwork.cover = null;
  if (page.hero.mode === "custom") { artwork.hero = asArtwork(page.hero.image, page.revision); artwork.heroMode = "custom"; }
  else if (page.hero.mode === "none") { artwork.hero = null; artwork.heroMode = "none"; }
  let media = p.media;
  if (page.screenshots) {
    media = page.screenshots.map((s): Media => ({
      kind: s.kind, src: s.src, alt: s.alt, width: s.width, height: s.height, caption: s.caption, variants: s.variants,
      provenance: s.origin === "catalogue" ? (p.media.find((m) => m.src === s.src)?.provenance ?? "HCG Store catalogue") : `HCG Store product page${page.revision ? `, revision ${page.revision}` : " (draft preview)"}`,
      platform: s.platform === "shared" ? null : s.platform,
      appVersion: p.media.find((m) => m.src === s.src)?.appVersion ?? null,
    }));
  }
  return {
    ...p,
    summary: page.details.summary ?? p.summary,
    description: page.details.description ?? p.description,
    artwork,
    media,
  };
}

// ------------------------------------------------------------------ changes (what publication would change)

export interface PageChange { area: "details" | "icon" | "cover" | "hero" | "screenshots"; change: string }

const slotLabel = { icon: "App icon", cover: "Cover / card image", hero: "Hero banner" } as const;
function slotKey(s: Slot): string {
  return s.mode === "custom" ? `custom:${s.image.assetId}:${JSON.stringify(s.image.crop)}:${JSON.stringify(s.image.presentation)}:${s.image.alt}` : s.mode;
}

/** Human-readable differences between the published document and the draft (empty: nothing to publish). */
export function diffDocuments(from: PageDocument, to: PageDocument): PageChange[] {
  const out: PageChange[] = [];
  if (from.details.summary !== to.details.summary) out.push({ area: "details", change: to.details.summary === null ? "Summary: back to the catalogue text" : "Summary changed" });
  if (JSON.stringify(from.details.description) !== JSON.stringify(to.details.description)) out.push({ area: "details", change: to.details.description === null ? "Description: back to the catalogue text" : "Description changed" });
  for (const k of ["icon", "cover", "hero"] as const) {
    const a = from[k], b = to[k];
    if (slotKey(a) === slotKey(b)) continue;
    const same = a.mode === "custom" && b.mode === "custom" && a.image.assetId === b.image.assetId;
    const presentationChanged = same && JSON.stringify(a.image.presentation) !== JSON.stringify(b.image.presentation);
    const what = b.mode === "default" ? "restored to the default" : b.mode === "none" ? "removed" : !same ? "replaced with a new image"
      : presentationChanged ? `display changed to ${describePresentation(b.image.presentation)}`
      : JSON.stringify(a.mode === "custom" && a.image.crop) !== JSON.stringify(b.image.crop) ? "re-cropped" : "alt text changed";
    out.push({ area: k, change: `${slotLabel[k]} ${what}` });
  }
  const key = (s: Shot) => (s.source.kind === "asset" ? s.source.assetId : s.source.src);
  if (from.screenshots === null && to.screenshots === null) return out;
  if (to.screenshots === null) { out.push({ area: "screenshots", change: "Gallery: back to the catalogue's screenshots" }); return out; }
  const before = from.screenshots ?? [];
  const after = to.screenshots;
  const bMap = new Map(before.map((s) => [s.id, s]));
  const aIds = new Set(after.map((s) => s.id));
  const added = after.filter((s) => !bMap.has(s.id));
  const removed = before.filter((s) => !aIds.has(s.id));
  if (from.screenshots === null) out.push({ area: "screenshots", change: `Gallery now managed in HCG Store (${after.length} image${after.length === 1 ? "" : "s"})` });
  if (added.length) out.push({ area: "screenshots", change: `${added.length} screenshot${added.length === 1 ? "" : "s"} added` });
  if (removed.length) out.push({ area: "screenshots", change: `${removed.length} screenshot${removed.length === 1 ? "" : "s"} removed` });
  let edited = 0;
  for (const s of after) {
    const b = bMap.get(s.id);
    if (b && (b.caption !== s.caption || b.alt !== s.alt || b.platform !== s.platform || key(b) !== key(s) || b.kind !== s.kind)) edited++;
  }
  if (edited) out.push({ area: "screenshots", change: `${edited} screenshot${edited === 1 ? "" : "s"}: caption, alt text or platform changed` });
  const order = (xs: Shot[]) => xs.filter((s) => bMap.has(s.id) && aIds.has(s.id)).map((s) => s.id).join(",");
  if (from.screenshots !== null && order(before) !== order(after)) out.push({ area: "screenshots", change: "Gallery reordered" });
  return out;
}

/** Short random IDs for new screenshots (client and server). */
export function newShotId(): string {
  const a = new Uint8Array(8);
  globalThis.crypto.getRandomValues(a);
  return `shot-${[...a].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export const isHex = (s: string, n: number) => hex(n).test(s);
