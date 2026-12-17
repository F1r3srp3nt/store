#!/usr/bin/env python3
"""
Publishable renditions of the HCG LifeOS commercial screenshots (LIFEOS-MEDIA-001).

Input: the LIFEOS-MEDIA-001 package (screenshots/<theme>/<NN-screen>.png, 2880×1800 window captures of the 1.0.0
release candidate with an invented demonstration dataset, and SHA256SUMS.txt). The originals are NOT kept in this
repository: the package stays in HCG's private storage until the founder approves publication.

What this script does, and nothing else:
  1. verifies every source file against the package's SHA256SUMS.txt (stops on any mismatch);
  2. CROPS each chosen screen to the box recorded below (no retouching, no redrawing, no colour change). The boxes
     leave out the app's sidebar and window toolbar, and the internal release-candidate wording LifeOS listed in the
     package's "Known limitations" (AI briefing chip, sync note, "district of HCG work", Import Pack / Connections);
  3. resizes and encodes WebP + AVIF (full and 960 px wide) into public/media/products/hcg-lifeos/screens/.

Usage: python3 scripts/lifeos-screenshots.py <path to media-001 package>
"""
import hashlib
import json
import sys
from pathlib import Path

from PIL import Image

OUT = Path(__file__).resolve().parent.parent / "public" / "media" / "products" / "hcg-lifeos" / "screens"

# (theme, file, crop box (left, top, right, bottom) in source pixels, output width)
X0 = 484  # right edge of the sidebar at 2×
TOP = 112  # below the window toolbar
CROPS = [
    ("cyber-empire", "01-command-deck.png", (X0, 650, 2880, 1800)),
    ("cyber-empire", "02-daily-missions.png", (X0, TOP, 2880, 1372)),
    ("cyber-empire", "03-quest-board.png", (X0, TOP, 2880, 1800)),
    ("cyber-empire", "04-realm-map.png", (X0, 284, 2880, 1326)),
    ("cyber-empire", "05-progression.png", (X0, TOP, 2880, 1800)),
    ("cyber-empire", "06-priority-planning.png", (X0, 318, 2200, 1800)),
    ("cyber-empire", "07-projects-and-goals.png", (X0, TOP, 2880, 1000)),
    ("executive", "03-quest-board.png", (X0, TOP, 2880, 1800)),
    ("fantasy-kingdom", "03-quest-board.png", (X0, TOP, 2880, 1800)),
]
FULL_WIDTH = 1600
SMALL_WIDTH = 960


def sha256(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()


def main(pkg: Path) -> None:
    sums = {}
    for line in (pkg / "SHA256SUMS.txt").read_text().splitlines():
        if line.strip():
            digest, name = line.split(maxsplit=1)
            sums[name.strip().lstrip("*")] = digest
    OUT.mkdir(parents=True, exist_ok=True)
    report = []
    for theme, name, box in CROPS:
        rel = f"screenshots/{theme}/{name}"
        src = pkg / rel
        if sums.get(rel) != sha256(src):
            sys.exit(f"Checksum mismatch or missing entry: {rel}")
        im = Image.open(src).convert("RGB")
        if im.size != (2880, 1800):
            sys.exit(f"Unexpected size {im.size} for {rel}")
        crop = im.crop(box)
        stem = f"{theme}-{name[:-4]}"
        sizes = {}
        for width in (FULL_WIDTH, SMALL_WIDTH):
            w = min(width, crop.width)
            h = round(crop.height * w / crop.width)
            r = crop.resize((w, h), Image.LANCZOS)
            suffix = "" if width == FULL_WIDTH else f"-{SMALL_WIDTH}"
            r.save(OUT / f"{stem}{suffix}.webp", "WEBP", quality=86, method=6)
            r.save(OUT / f"{stem}{suffix}.avif", "AVIF", quality=70)
            sizes[width] = (w, h)
        report.append({"source": rel, "sha256": sums[rel], "crop": box, "out": f"media/products/hcg-lifeos/screens/{stem}.webp", "size": sizes[FULL_WIDTH]})
    print(json.dumps(report, indent=1))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(Path(sys.argv[1]))
