#!/usr/bin/env python3
"""
Builds the web renditions of approved product artwork.

Source: the full-resolution originals in the repository's `assets/products/<product-id>/`
(`banner.webp`, `icon.webp`, `showcase.png`, `pip.png`, stored losslessly; never published). Output:
`web-hcg-store/public/media/products/<product-id>/`:

    banner-640 / banner-1200 / banner-2000   (3:1 promotional banners; .avif + .webp)
    icon-128 / icon-256                        (square icons; .avif + .webp)
    showcase-640 / -1080 / -1672               (founder-supplied promotional artwork; .avif + .webp)
    pip-240 / pip-480                          (official mascot frame, transparent; .avif + .webp)
    promo-640 / -1080 / -1672                  (the corrected promotional artwork, scripts/lifeos-promo-correction.py)
    founding-pip-360 / -720                    (Founding PIP, a crop of the same artwork, from that script)
    og-1200x630.jpg                            (social card: the corrected promo artwork if present, else the showcase
                                                artwork, fitted whole, see below)

Images are only resized (Lanczos) and re-encoded. They are never cropped or edited. The one exception is the social
card: platforms require 1200×630, so the whole showcase artwork is scaled to 630 px high and centred on its own
edge colour (sampled from the artwork's border). Nothing of the artwork is cut, covered or redrawn. The
catalogue (`catalogue/products.json`) is the single place that says which product uses which file.

Usage (from web-hcg-store/):  python3 scripts/product-art.py [product-id ...]
Requires Pillow with AVIF and WebP support.
"""

import sys
from pathlib import Path

from PIL import Image, features

ROOT = Path(__file__).resolve().parents[1]
SOURCES = ROOT.parent / "assets" / "products"
OUT = ROOT / "public" / "media" / "products"

WIDTHS = {"banner": (640, 1200, 2000), "icon": (128, 256), "showcase": (640, 1080, 1672), "pip": (240, 480), "promo": (640, 1080, 1672), "founding-pip": (360, 720)}
WEBP_QUALITY = 82
AVIF_QUALITY = 60


def build(product_dir: Path) -> None:
    for kind, widths in WIDTHS.items():
        src = next((p for p in (product_dir / f"{kind}.webp", product_dir / f"{kind}.png") if p.exists()), None)
        if src is None:
            continue
        if kind == "showcase" and (product_dir / "promo.png").exists():
            # The uncorrected artwork shows an unapproved price; only its corrected derivative is published.
            continue
        image = Image.open(src)
        image = image.convert("RGBA" if kind == "pip" else "RGB")
        out_dir = OUT / product_dir.name
        out_dir.mkdir(parents=True, exist_ok=True)
        # The social card shows the corrected artwork when there is one (no unapproved price is ever shared).
        if kind == "promo" or (kind == "showcase" and not (product_dir / "promo.png").exists()):
            social_card(image, out_dir / "og-1200x630.jpg")
        for width in widths:
            height = round(width * image.height / image.width)
            resized = image.resize((width, height), Image.LANCZOS)
            resized.save(out_dir / f"{kind}-{width}.webp", "WEBP", quality=WEBP_QUALITY, method=6)
            resized.save(out_dir / f"{kind}-{width}.avif", "AVIF", quality=AVIF_QUALITY, speed=4)
            print(f"{product_dir.name}/{kind}-{width}  {width}x{height}")


def border_colour(image: Image.Image) -> tuple[int, int, int]:
    """Median colour of the artwork's outer 4 px border."""
    w, h = image.size
    px = image.load()
    edge = [px[x, y] for x in range(w) for y in (0, 1, 2, 3, h - 4, h - 3, h - 2, h - 1)]
    edge += [px[x, y] for y in range(h) for x in (0, 1, 2, 3, w - 4, w - 3, w - 2, w - 1)]
    return tuple(sorted(c[i] for c in edge)[len(edge) // 2] for i in range(3))


def social_card(image: Image.Image, dest: Path, size: tuple[int, int] = (1200, 630)) -> None:
    scale = min(size[0] / image.width, size[1] / image.height)
    fitted = image.resize((round(image.width * scale), round(image.height * scale)), Image.LANCZOS)
    card = Image.new("RGB", size, border_colour(image))
    card.paste(fitted, ((size[0] - fitted.width) // 2, (size[1] - fitted.height) // 2))
    card.save(dest, "JPEG", quality=88, optimize=True, progressive=True)
    print(f"{dest.parent.name}/{dest.name}  {size[0]}x{size[1]} (artwork {fitted.width}x{fitted.height}, whole)")


def main() -> int:
    if not (features.check("avif") and features.check("webp")):
        print("Pillow needs AVIF and WebP support.", file=sys.stderr)
        return 1
    wanted = set(sys.argv[1:])
    dirs = sorted(d for d in SOURCES.iterdir() if d.is_dir() and (not wanted or d.name in wanted))
    if not dirs:
        print("No matching product artwork in assets/products/.", file=sys.stderr)
        return 1
    for d in dirs:
        build(d)
    return 0


if __name__ == "__main__":
    sys.exit(main())
