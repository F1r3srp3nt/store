#!/usr/bin/env python3
"""
LIFEOS-PREORDER-001: the corrected derivative of the founder-supplied LifeOS promotional artwork.

The founder asked to "include the approved promotional artwork where appropriate, after correcting any unconfirmed
commercial claims". The original (`assets/products/hcg-lifeos/showcase.png`, SHA-256 9f790fb6…) is never changed. This
script writes two derivatives next to it, deterministically, which `scripts/product-art.py` then resizes like any other
artwork:

  promo.png         the artwork with three corrections and nothing else changed:
                      1. the "SUBSCRIPTION From 79 NOK/month" tile: subscription pricing is not approved and must stay
                         unpublished, so the tile now shows the platform ("PLATFORM / macOS / Native Mac app");
                      2. "LIFETIME LICENSE 999 NOK": its line "One-time license" now reads "After Founding offer",
                         because 999 NOK is the planned regular price after the introductory offer, not a price on offer
                         today. No date: the campaign's timing is HCG Payments' (founder direction, 16 Dec 2026: the
                         Store keeps no deadline of its own), and it is set only when the founder opens the campaign;
                      3. the footer line "Prices and offer details may be updated before the final commercial
                         release …" (a reservation that would undercut the stated prices) now states the product's real
                         status: "HCG LifeOS is in final qualification and not yet available. Prices in Norwegian
                         kroner (NOK)."
                      4. the banner "Introductory offer ends January 1, 2027" now reads "Introductory offer · limited
                         time", for the same reason as 2: the end follows from the recorded opening, never from artwork.
                    The characters, logo, the Founding Player tile (699 NOK, one-time licence) and the four feature
                    icons are left exactly as supplied.
  founding-pip.png  a square crop of the Founding PIP character as shown in the same artwork (white PIP in the black
                    HCG hoodie, cyan goggles and the golden die). It is a crop only: nothing is drawn or changed.

Text is set in Inter (the closest available match); erased text is filled from the pixels just above and below it, so
the tile frames and backgrounds stay the artwork's own.

Usage (from web-hcg-store/):  python3 scripts/lifeos-promo-correction.py && python3 scripts/product-art.py hcg-lifeos
"""

import hashlib
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
SRC_DIR = ROOT.parent / "assets" / "products" / "hcg-lifeos"
ORIGINAL_SHA256 = "9f790fb61cfdbbb6623e"  # prefix of the founder-supplied original

FONT_DIRS = [Path("/usr/share/fonts"), Path("/usr/local/share/fonts"), Path.home() / ".fonts"]


def font(name: str, size: int) -> ImageFont.FreeTypeFont:
    for d in FONT_DIRS:
        if not d.exists():
            continue
        for p in d.rglob(name):
            return ImageFont.truetype(str(p), size)
    raise SystemExit(f"Font {name} not found (install Inter).")


def erase(img: Image.Image, box: tuple[int, int, int, int]) -> None:
    """Fills `box` column by column, blending the row just above it into the row just below it."""
    x0, y0, x1, y1 = box
    px = img.load()
    for x in range(x0, x1):
        top, bottom = px[x, y0 - 1], px[x, y1]
        for y in range(y0, y1):
            t = (y - y0 + 1) / (y1 - y0 + 1)
            px[x, y] = tuple(round(top[i] * (1 - t) + bottom[i] * t) for i in range(3))


def centred(draw: ImageDraw.ImageDraw, cx: int, y: int, text: str, f: ImageFont.FreeTypeFont, fill: tuple[int, int, int]) -> None:
    w = draw.textlength(text, font=f)
    draw.text((cx - w / 2, y), text, font=f, fill=fill)


def main() -> int:
    src = SRC_DIR / "showcase.png"
    digest = hashlib.sha256(src.read_bytes()).hexdigest()
    if not digest.startswith(ORIGINAL_SHA256):
        print(f"{src} is not the founder-supplied original (SHA-256 {digest[:20]}…).", file=sys.stderr)
        return 1
    img = Image.open(src).convert("RGB")
    if img.size != (1672, 941):
        print("Unexpected artwork size.", file=sys.stderr)
        return 1
    draw = ImageDraw.Draw(img)
    white = (232, 238, 246)
    soft = (214, 222, 232)

    # 1. Subscription tile (frame x 652–911, y 517–696): keep the frame, replace the contents.
    erase(img, (660, 525, 904, 689))
    cx = (652 + 911) // 2
    centred(draw, cx, 544, "PLATFORM", font_semibold(25), white)
    centred(draw, cx, 590, "macOS", font_bold(54), white)
    centred(draw, cx, 652, "Native Mac app", font_medium(24), soft)

    # 2. Lifetime licence: "One-time license" → "After Founding offer" (no date: HCG Payments sets the campaign's end).
    erase(img, (392, 644, 608, 684))
    centred(draw, (376 + 623) // 2, 650, "After Founding offer", font_medium(22), soft)

    # 3. Footer reservation → the product's real status (inside the same gold-outlined pill).
    erase(img, (228, 879, 1484, 912))
    draw.text((234, 881), "HCG LifeOS is in final qualification and not yet available. Prices in Norwegian kroner (NOK).", font=font_medium(22), fill=(246, 204, 98))

    # 4. Banner (pill x 157–818, y 719–789): "Introductory offer ends January 1, 2027" → "Introductory offer · limited
    #    time", white and gold as in the original; the clock icon and the pill stay.
    erase(img, (240, 733, 790, 779))
    lead = "Introductory offer · "
    f = font_medium(31)
    draw.text((245, 738), lead, font=f, fill=(240, 240, 240))
    draw.text((245 + draw.textlength(lead, font=f), 738), "limited time", font=font_bold(31), fill=(246, 204, 98))

    img.save(SRC_DIR / "promo.png", optimize=True)
    Image.open(src).convert("RGB").crop((900, 40, 1672, 812)).save(SRC_DIR / "founding-pip.png", optimize=True)
    print("hcg-lifeos/promo.png and founding-pip.png written from the original artwork.")
    return 0


def _first(names: list[str], size: int) -> ImageFont.FreeTypeFont:
    for n in names:
        for d in FONT_DIRS:
            if d.exists() and any(d.rglob(n)):
                return font(n, size)
    raise SystemExit(f"None of {names} found (install Inter).")


def font_bold(size: int) -> ImageFont.FreeTypeFont:
    return _first(["Inter-Bold.otf", "Inter-Bold.ttf", "Inter.ttc"], size)


def font_semibold(size: int) -> ImageFont.FreeTypeFont:
    return _first(["Inter-SemiBold.otf", "Inter-SemiBold.ttf", "Inter.ttc"], size)


def font_medium(size: int) -> ImageFont.FreeTypeFont:
    return _first(["Inter-Medium.otf", "Inter-Medium.ttf", "Inter.ttc"], size)


if __name__ == "__main__":
    sys.exit(main())
