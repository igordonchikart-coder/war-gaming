"""Cut the six faces of each monthly weather die out of Кубики погодный.psd.

The Photoshop file stays outside the repo. Pass its path as the first argument.
Faces are numbered the way the net is drawn: 1 top, 2 left, 3 center, 4 right, 5 far, 6 bottom.
"""

from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image

# Centers of the six squares, measured on the August net and shared by the other three.
FACES = (
    (343, 155),
    (152, 346),
    (343, 346),
    (534, 346),
    (725, 346),
    (343, 537),
)
# Top-left of each net on the sheet. August, September, October, November.
ORIGINS = {
    8: (55, 252),
    9: (1004, 252),
    10: (55, 998),
    11: (1004, 998),
}
HALF = 88


def main() -> None:
    src = Path(sys.argv[1] if len(sys.argv) > 1 else "/Users/Pavel/Downloads/Кубики погодный.psd")
    out = Path(__file__).resolve().parents[1] / "public" / "weather"
    out.mkdir(parents=True, exist_ok=True)
    sheet = Image.open(src).convert("RGBA")
    for month, (x0, y0) in ORIGINS.items():
        for index, (cx, cy) in enumerate(FACES, start=1):
            box = (x0 + cx - HALF, y0 + cy - HALF, x0 + cx + HALF, y0 + cy + HALF)
            sheet.crop(box).save(out / f"{month}-{index}.webp", "WEBP", quality=90, method=6)
    print(f"wrote 24 faces to {out}")


if __name__ == "__main__":
    main()
