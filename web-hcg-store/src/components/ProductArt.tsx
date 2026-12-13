import { useState } from "react";
import type { ArtworkImage, Media, Product } from "../domain/schema";
import { layoutFor, type Surface } from "../domain/media-presentation";
import { assetUrl } from "../lib/format";
import { MediaImage } from "./MediaImage";

const ACCENTS: Record<Product["artwork"]["accent"], string> = {
  cyan: "var(--cyan)",
  violet: "var(--violet)",
  silver: "#d7dee8",
  mint: "var(--mint)",
  amber: "var(--amber)",
  crimson: "#ff4858",
};

/** Accent channels for v3 card illumination and holographic borders (space-separated RGB). */
export const ACCENT_RGB: Record<Product["artwork"]["accent"], string> = {
  cyan: "var(--accent-rgb)",
  violet: "169 150 255",
  silver: "205 214 226",
  mint: "94 234 212",
  amber: "255 198 107",
  crimson: "255 72 88",
};

/** True when the product has real cover artwork or a real screenshot to show. */
export function hasVisualArt(product: Product): boolean {
  return !!product.artwork.cover || !!firstScreenshot(product);
}

/** The product's first real screenshot, if any. */
export function firstScreenshot(product: Product): Media | undefined {
  return product.media.find((m) => m.kind === "screenshot");
}

function srcSet(art: ArtworkImage, ext: ".webp" | ".avif"): string {
  return [...art.variants, { src: art.src, width: art.width }]
    .sort((a, b) => a.width - b.width)
    .map((v) => `${assetUrl(ext === ".avif" ? v.src.replace(/\.webp$/, ".avif") : v.src)} ${v.width}w`)
    .join(", ");
}

/**
 * Responsive catalogue artwork: AVIF where the browser supports it, WebP otherwise, with the
 * intrinsic size set so nothing shifts while it loads. `priority` is for the one above-the-fold
 * image on a page; everything else is lazy-loaded. `decorative` gives an empty alt for art placed
 * next to the product name, so screen readers do not announce the name twice.
 */
function ArtImg({
  art,
  sizes,
  className,
  priority = false,
  decorative = false,
}: {
  art: ArtworkImage;
  sizes: string;
  className: string;
  priority?: boolean;
  decorative?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  if (art.crop) return <CroppedImg art={art} className={className} priority={priority} decorative={decorative} />;
  const img = (
    <img
      className={className}
      src={assetUrl(art.src)}
      srcSet={art.variants.length ? srcSet(art, ".webp") : undefined}
      sizes={art.variants.length ? sizes : undefined}
      width={art.width}
      height={art.height}
      alt={decorative ? "" : art.alt}
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : undefined}
      decoding={priority ? "auto" : "async"}
      onError={() => setFailed(true)}
    />
  );
  if (!art.avif) return img;
  return (
    <picture className="art-picture">
      <source type="image/avif" srcSet={srcSet(art, ".avif")} sizes={art.variants.length ? sizes : undefined} />
      {img}
    </picture>
  );
}

/**
 * `sizes` for an image drawn `scale` times wider than its slot (a zoomed crop): every length is divided by the visible
 * share, so the browser picks a rendition sharp enough for the enlarged image and never a blurry one.
 */
export function scaleSizes(sizes: string, share: number): string {
  if (share >= 0.999) return sizes;
  return sizes.split(",").map((part) => {
    const t = part.trim();
    const m = /^(\(.*\))\s+(.+)$/.exec(t);
    return m ? `${m[1]} calc(${m[2]} / ${share.toFixed(4)})` : `calc(${t} / ${share.toFixed(4)})`;
  }).join(", ");
}

/**
 * Cover and banner artwork in its frame (STORE-MEDIA-002): the frame ratio and display mode set in the Control Center,
 * within the surface's layout limits at desktop and mobile widths (src/domain/media-presentation.ts). The image keeps
 * its own proportions: Cover shows the manager's crop, Contain and Adaptive the whole image, and a frame the layout
 * cannot take is narrowed or widened with neutral space around the content, never by cropping. Without a presentation
 * the frame is the crop's (or the image's) own shape, exactly as before.
 */
export function ArtFrame({ art, surface, sizes, className = "", priority = false, decorative = false, force }: {
  art: ArtworkImage; surface: Surface; sizes: string; className?: string; priority?: boolean; decorative?: boolean;
  /** Control Center previews: lay the frame out as on a desktop or a phone, whatever this window's width. */
  force?: "desktop" | "mobile";
}) {
  const [failed, setFailed] = useState(false);
  const laid = layoutFor(art, surface);
  const l = force ? { ...laid, desktop: laid[force], mobile: laid[force] } : laid;
  const fit = art.presentation?.fit ?? "legacy";
  const style = {
    ["--ar" as string]: String(l.desktop.frame),
    ["--ar-m" as string]: String(l.mobile.frame),
    ["--cw" as string]: `${(l.desktop.contentWidth * 100).toFixed(3)}%`,
    ["--cw-m" as string]: `${(l.mobile.contentWidth * 100).toFixed(3)}%`,
    ["--content-ar" as string]: String(l.content),
  };
  const c = l.crop;
  const set = art.variants.length ? srcSet(art, ".webp") : undefined;
  const img = (
    <img
      className={c ? "art-frame__img art-frame__img--crop" : "art-frame__img"}
      src={assetUrl(art.src)}
      srcSet={set}
      sizes={set ? scaleSizes(sizes, c ? c.w : 1) : undefined}
      width={art.width}
      height={art.height}
      alt=""
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : undefined}
      decoding={priority ? "auto" : "async"}
      onError={() => setFailed(true)}
      style={c ? { width: `${100 / c.w}%`, height: `${100 / c.h}%`, left: `${(-c.x / c.w) * 100}%`, top: `${(-c.y / c.h) * 100}%` } : undefined}
    />
  );
  return (
    <span className={`art-frame ${className}`} style={style} data-fit={fit} role={decorative ? undefined : "img"} aria-label={decorative ? undefined : art.alt}>
      {!failed && (
        <span className="art-frame__content">
          {art.avif && !c ? (
            <picture className="art-picture">
              <source type="image/avif" srcSet={srcSet(art, ".avif")} sizes={set ? sizes : undefined} />
              {img}
            </picture>
          ) : img}
        </span>
      )}
    </span>
  );
}

/** The displayed aspect ratio of artwork: its crop's (set in the Control Center), or the whole image's. */
export function artAspect(art: ArtworkImage): number {
  return art.crop ? (art.crop.w * art.width) / (art.crop.h * art.height) : art.width / art.height;
}

/**
 * Artwork shown through its crop rectangle: the image keeps its own proportions and is positioned and scaled inside a
 * box of the crop's aspect ratio, so nothing is ever stretched. The crop's aspect ratio is the slot's (enforced when it
 * is set in the Control Center).
 */
export function CroppedImg({ art, className, priority = false, decorative = false }: { art: ArtworkImage; className: string; priority?: boolean; decorative?: boolean }) {
  const c = art.crop!;
  return (
    <span className={`${className} art-crop`} style={{ aspectRatio: String(artAspect(art)) }} role={decorative ? undefined : "img"} aria-label={decorative ? undefined : art.alt}>
      <img
        className="art-crop__img"
        src={assetUrl(art.src)}
        width={art.width}
        height={art.height}
        alt=""
        loading={priority ? "eager" : "lazy"}
        decoding={priority ? "auto" : "async"}
        style={{ width: `${100 / c.w}%`, height: `${100 / c.h}%`, left: `${(-c.x / c.w) * 100}%`, top: `${(-c.y / c.h) * 100}%` }}
      />
    </span>
  );
}

/**
 * The product's icon, or (only when no approved icon exists) its monogram in brushed metal on
 * smoked glass. Decorative: the product name is always shown next to it.
 * App icons get the platform's rounded mask; "framed" icons already draw their own frame, so they
 * are shown whole, with no mask or extra ring.
 */
export function ProductMark({ product, size = "md" }: { product: Product; size?: "sm" | "md" | "lg" }) {
  const icon = product.artwork.icon;
  const accent = ACCENTS[product.artwork.accent];
  const framed = !!icon && product.artwork.iconStyle === "framed";
  return (
    <span
      className={`product-mark product-mark--${size}${icon ? " product-mark--icon" : ""}${framed ? " product-mark--framed" : ""}`}
      style={{ ["--accent" as string]: accent }}
      aria-hidden="true"
    >
      {icon ? (
        <ArtImg art={icon} sizes={size === "lg" ? "96px" : size === "md" ? "56px" : "44px"} className="product-mark__img" decorative />
      ) : (
        <span className="product-mark__monogram">{product.monogram}</span>
      )}
    </span>
  );
}

/**
 * Cover art for product cards, in order of preference:
 *   1. the product's approved banner, shown whole at its own aspect ratio (never cropped),
 *   2. a real screenshot in a consistent device frame (labelled "Screenshot"),
 *   3. the product icon or branded mark on a composed panel.
 * Invented interface imagery is never shown as a screenshot.
 */
export function ProductCover({ product, sizes, eager = false, showLabel = true }: { product: Product; sizes: string; eager?: boolean; showLabel?: boolean }) {
  const accent = ACCENTS[product.artwork.accent];
  const cover = product.artwork.cover;
  const shot = firstScreenshot(product);
  const style = { ["--accent" as string]: accent };

  if (cover) {
    return (
      <div className="product-cover product-cover--art" style={style} data-fit={cover.presentation?.fit ?? "legacy"}>
        <ArtFrame art={cover} surface="card" sizes={sizes} priority={eager} className="product-cover__frame" decorative />
        {showLabel && cover.kind === "concept" && <span className="art-label">Illustration</span>}
      </div>
    );
  }
  if (shot) {
    return (
      <div className="product-cover product-cover--shot" style={style}>
        <div className="screen-frame">
          <MediaImage media={shot} sizes={sizes} eager={eager} />
        </div>
        {showLabel && <span className="art-label">Screenshot</span>}
      </div>
    );
  }
  return (
    <div className="product-cover product-cover--mark" style={style}>
      <ProductMark product={product} size="lg" />
    </div>
  );
}

/**
 * The product's banner across the top of its detail page: the page's one high-priority image, in the frame and display
 * mode chosen for it (3:1 by default). Decorative, because it repeats the heading below it.
 */
export function ProductBanner({ product }: { product: Product }) {
  const { heroMode, hero } = product.artwork;
  // The hero banner set in the Control Center; otherwise the cover; or none at all when the page says so.
  const cover = heroMode === "none" ? null : heroMode === "custom" && hero ? hero : product.artwork.cover;
  if (!cover) return null;
  return (
    <div className="product-banner" data-fit={cover.presentation?.fit ?? "legacy"}>
      <ArtFrame art={cover} surface="banner" sizes="(max-width: 1240px) calc(100vw - 32px), 1180px" priority decorative className="product-banner__frame" />
      {cover.kind === "concept" && <span className="art-label">Illustration</span>}
    </div>
  );
}
