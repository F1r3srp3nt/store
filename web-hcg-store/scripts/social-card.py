#!/usr/bin/env python3
"""
Builds a 1200x630 social preview card (Open Graph / link previews) from a product's approved, published banner.

Input:  web-hcg-store/public/media/products/<product-id>/banner-2000.webp (already approved and published).
Output: web-hcg-store/public/media/products/<product-id>/og-1200x630.jpg

The banner is only resized (Lanczos) and centred on its own average edge colour, so link previews that crop to
1.91:1 show the whole banner. Nothing is drawn, written or added: no text, prices, dates or badges. A card is published
only after the founder approves it; then the product's catalogue entry points to it with `seo.image`
(src, width 1200, height 630, alt).

Usage (from web-hcg-store/):  python3 scripts/social-card.py <product-id> [--out <file>]
Requires Pillow with WebP support.
"""

import argparse
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
MEDIA = ROOT / "public" / "media" / "products"
WIDTH, HEIGHT = 1200, 630


def edge_colour(image: Image.Image) -> tuple[int, int, int]:
    w, h = image.size
    pixels = [image.getpixel((x, y)) for x in (0, w - 1) for y in range(0, h, 4)]
    return tuple(sum(p[i] for p in pixels) // len(pixels) for i in range(3))  # type: ignore[return-value]


def build(product_id: str, out: Path | None) -> Path:
    src = MEDIA / product_id / "banner-2000.webp"
    if not src.exists():
        raise SystemExit(f"No published banner at {src.relative_to(ROOT)}.")
    banner = Image.open(src).convert("RGB")
    scale = min(WIDTH / banner.width, HEIGHT / banner.height)
    resized = banner.resize((round(banner.width * scale), round(banner.height * scale)), Image.LANCZOS)
    card = Image.new("RGB", (WIDTH, HEIGHT), edge_colour(banner))
    card.paste(resized, ((WIDTH - resized.width) // 2, (HEIGHT - resized.height) // 2))
    target = out or MEDIA / product_id / "og-1200x630.jpg"
    target.parent.mkdir(parents=True, exist_ok=True)
    card.save(target, "JPEG", quality=86, optimize=True, progressive=True)
    return target


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("product_id")
    parser.add_argument("--out", type=Path, default=None, help="write here instead of the product's media folder")
    args = parser.parse_args()
    target = build(args.product_id, args.out)
    print(f"{target}  {WIDTH}x{HEIGHT}  {target.stat().st_size} bytes")
    print("Publish only after founder approval; then set seo.image in catalogue/products.json.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
