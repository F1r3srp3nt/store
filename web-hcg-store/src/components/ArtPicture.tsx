import type { Product } from "../domain/schema";
import { assetUrl } from "../lib/format";
import { ProductMark } from "./ProductArt";

/** Approved product artwork (catalogue `artwork`), AVIF first with a WebP fallback, never cropped or stretched. */
export function ArtPicture({ image, sizes, eager, className }: { image: NonNullable<Product["artwork"]["cover"]>; sizes: string; eager?: boolean; className?: string }) {
  const srcs = [...image.variants, { src: image.src, width: image.width }].sort((a, b) => a.width - b.width);
  const set = (avif: boolean) => srcs.map((v) => `${assetUrl(avif ? v.src.replace(/\.webp$/, ".avif") : v.src)} ${v.width}w`).join(", ");
  return (
    <picture className={className}>
      {image.avif && <source type="image/avif" srcSet={set(true)} sizes={sizes} />}
      <img
        src={assetUrl(image.src)}
        srcSet={set(false)}
        sizes={sizes}
        width={image.width}
        height={image.height}
        alt={image.alt}
        decoding="async"
        loading={eager ? "eager" : "lazy"}
        {...(eager ? { fetchPriority: "high" as const } : {})}
      />
    </picture>
  );
}

/** The product's official icon at 64 px, or its mark when it has none. */
export function ShowcaseIcon({ product }: { product: Product }) {
  const icon = product.artwork.icon;
  if (!icon || icon.crop) return <ProductMark product={product} size="sm" />;
  const srcs = [...icon.variants, { src: icon.src, width: icon.width }].sort((a, b) => a.width - b.width);
  return (
    <img className="lx-hero__icon" src={assetUrl(icon.src)} srcSet={srcs.map((v) => `${assetUrl(v.src)} ${v.width}w`).join(", ")} sizes="64px" width={64} height={64} alt="" decoding="async" />
  );
}
