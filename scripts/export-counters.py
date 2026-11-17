"""Cut the 30 counters out of Юниты_готовые.psd into public/units.

Each piece is two files: `{id}-0.webp` is the full face, `{id}-1.webp` the reduced face.
The Photoshop file stays outside the repo; pass its path as the first argument.
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
from PIL import Image

# Left to right, top band to bottom band. A full row is followed by its reduced row.
FULL_ROWS: list[list[str]] = [
    ["brb-4", "brb-5", "brb-6"],
    ["fenrir-1", "fenrir-2", "fenrir-3"],
    ["5pg-5", "5pg-55", "5pg-56", "90pg-190", "90pg-155", "90pg-200"],
    ["2gd-136", "2gd-137", "2gd-111", "1sich-mindelheim", "1sich-augsburg", "1sich-landsberg"],
    ["17gd-17", "17gd-18", "17gd-19", "133-landsberg", "133-augsburg", "133-muenchen"],
    ["gd-tiger", "gd-hummel", "gd-pj", "33rpd-33", "33rpd-104", "33rpd-105"],
]


def runs(flags: np.ndarray, min_len: int, gap: int) -> list[tuple[int, int]]:
    closed = flags.copy()
    i = 0
    n = len(closed)
    while i < n:
        if not closed[i]:
            j = i
            while j < n and not closed[j]:
                j += 1
            if i > 0 and j < n and j - i <= gap:
                closed[i:j] = True
            i = j
        else:
            i += 1
    out: list[tuple[int, int]] = []
    start = 0
    inside = False
    for i, value in enumerate(closed):
        if value and not inside:
            start = i
            inside = True
        elif not value and inside:
            if i - start >= min_len:
                out.append((start, i))
            inside = False
    if inside and n - start >= min_len:
        out.append((start, n))
    return out


def counter_boxes(mask: np.ndarray) -> list[list[tuple[int, int, int, int]]]:
    boxes: list[tuple[int, int, int, int]] = []
    for y0, y1 in runs(mask.any(axis=1), 40, 6):
        splits = [(y0, y1)]
        if y1 - y0 > 420:
            band = mask[y0:y1]
            mid0, mid1 = int((y1 - y0) * 0.35), int((y1 - y0) * 0.65)
            cut = y0 + mid0 + int(np.argmin(band[mid0:mid1].sum(axis=1)))
            splits = [(y0, cut), (cut, y1)]
        for sy0, sy1 in splits:
            for x0, x1 in runs(mask[sy0:sy1].any(axis=0), 30, 8):
                col = mask[sy0:sy1, x0:x1]
                ys = np.where(col.any(axis=1))[0]
                xs = np.where(col.any(axis=0))[0]
                boxes.append((x0 + int(xs[0]), sy0 + int(ys[0]), x0 + int(xs[-1]) + 1, sy0 + int(ys[-1]) + 1))
    boxes.sort(key=lambda box: (box[1], box[0]))
    rows: list[list[tuple[int, int, int, int]]] = []
    for box in boxes:
        if not rows or box[1] - rows[-1][0][1] > 80:
            rows.append([box])
        else:
            rows[-1].append(box)
    for row in rows:
        row.sort(key=lambda box: box[0])
    return rows


def knock_out_background(crop: Image.Image, bg: np.ndarray) -> Image.Image:
    rgba = np.array(crop.convert("RGBA"))
    dist = np.abs(rgba[:, :, :3].astype(np.int16) - bg.astype(np.int16)).sum(axis=2)
    alpha = rgba[:, :, 3]
    alpha = np.where(dist < 28, 0, alpha)
    soft = (dist >= 28) & (dist < 72)
    alpha = np.where(soft, ((dist - 28) / 44 * 255).astype(np.uint8), alpha)
    rgba[:, :, 3] = alpha
    return Image.fromarray(rgba)


def main() -> None:
    src = Path(sys.argv[1] if len(sys.argv) > 1 else "/Users/Pavel/Downloads/Юниты_готовые.psd")
    out_dir = Path(__file__).resolve().parents[1] / "public" / "units"
    out_dir.mkdir(parents=True, exist_ok=True)
    Image.MAX_IMAGE_PIXELS = None
    sheet = Image.open(src).convert("RGB")
    arr = np.asarray(sheet)
    bg = arr[10, 10]
    mask = np.abs(arr.astype(np.int16) - bg.astype(np.int16)).sum(axis=2) > 40
    rows = counter_boxes(mask)
    if len(rows) != len(FULL_ROWS) * 2:
        raise SystemExit(f"expected {len(FULL_ROWS) * 2} rows, found {len(rows)}")
    written = 0
    for block, ids in enumerate(FULL_ROWS):
        full = rows[block * 2]
        reduced = rows[block * 2 + 1]
        if len(full) != len(ids) or len(reduced) != len(ids):
            raise SystemExit(f"block {block}: expected {len(ids)} counters, found {len(full)} and {len(reduced)}")
        for step, row in ((0, full), (1, reduced)):
            for unit_id, box in zip(ids, row):
                sprite = knock_out_background(sheet.crop(box), bg)
                sprite.save(out_dir / f"{unit_id}-{step}.webp", "WEBP", quality=82, method=6)
                written += 1
    print(f"wrote {written} sprites to {out_dir}")


if __name__ == "__main__":
    main()
