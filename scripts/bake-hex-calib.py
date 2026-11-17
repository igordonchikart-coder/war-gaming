#!/usr/bin/env python3
"""Calibration for map.webp → even 28×15 flat-top grid (affine only, no warpMesh)."""
from __future__ import annotations
import json, math
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
WEB_PATH = ROOT / "public/map/map.webp"
OUT_CALIB = ROOT / "src/map/underlay/calibration.json"
OUT_PUBLIC = ROOT / "public/map/calibration.json"
OUT_OVERLAY = ROOT / ".tmp-inspect/overlay-calib.jpg"
GRID_W, GRID_H = 28, 15
HEX_SIZE = 22.0
WEB_W, WEB_H = 5120, 2976
# Locked from printed-line correlation (must fit sheet; no gutters/warpMesh).
DX, DY, R = 175.500000, 196.500000, 117.000000
x0, y0 = 174.692308, 98.594828

def axial_to_pixel(q, r, size):
    return size * (1.5 * q), size * math.sqrt(3) * (r + 0.5 * (q & 1))

def flat_corners(cx, cy, width, height):
    return [
        (cx + width / 2, cy), (cx + width / 4, cy + height / 2),
        (cx - width / 4, cy + height / 2), (cx - width / 2, cy),
        (cx - width / 4, cy - height / 2), (cx + width / 4, cy - height / 2),
    ]

def main() -> int:
    web = Image.open(WEB_PATH)
    assert web.size == (WEB_W, WEB_H), web.size
    Whex, Hhex = 2 * R, DY
    print(f"webp {web.size} DX={DX:.4f} DY={DY:.4f} R={R:.2f} origin=({x0:.2f},{y0:.2f})")
    print(f"  L={x0-R:.1f} Rg={x0+27*DX+R:.1f} T={y0-DY/2:.1f} B={y0+14.5*DY:.1f}")
    anchors = {}
    src, dst = [], []
    for r in range(GRID_H):
        for q in range(GRID_W):
            cx = x0 + DX * q
            cy = y0 + DY * (r + 0.5 * (q & 1))
            anchors[f"{q},{r}"] = {"cx": float(cx), "cy": float(cy), "R": float(R), "q": q, "r": r, "kind": "hard"}
            src.append([cx, cy]); dst.append(list(axial_to_pixel(q, r, HEX_SIZE)))
    src, dst = np.asarray(src), np.asarray(dst)
    sx, ox = np.polyfit(src[:, 0], dst[:, 0], 1)
    sy, oy = np.polyfit(src[:, 1], dst[:, 1], 1)
    map_align = {"scaleX": float(sx), "scaleY": float(sy), "shearX": 0.0, "shearY": 0.0,
                 "offsetX": float(ox), "offsetY": float(oy), "fitWidth": False}
    calib = {
        "version": 1,
        "source": "map.webp · locked line-corr affine (no warpMesh)",
        "orientation": "flat-top-odd-q",
        "imageWidth": WEB_W, "imageHeight": WEB_H, "hexSize": HEX_SIZE,
        "gridWidth": GRID_W, "gridHeight": GRID_H,
        "errorNote": "Even 28×15 from printed-line correlation; affine only (no edge smear).",
        "stats": {"DX": DX, "DY": DY, "R": R, "x0": x0, "y0": y0, "method": "locked line-corr affine"},
        "anchors": {k: anchors[f"{q},{r}"] for k,(q,r) in {"TL":(0,0),"TR":(27,0),"BL":(0,14),"BR":(27,14),"C":(14,7)}.items()},
        "allAnchors": anchors, "mapAlign": map_align,
    }
    text = json.dumps(calib, ensure_ascii=False, indent=2) + "\n"
    OUT_CALIB.write_text(text); OUT_PUBLIC.write_text(text)
    print("wrote", OUT_CALIB)
    print("affine", round(sx,6), round(sy,6), round(ox,4), round(oy,4))
    OUT_OVERLAY.parent.mkdir(parents=True, exist_ok=True)
    im = web.convert("RGB"); draw = ImageDraw.Draw(im)
    for a in anchors.values():
        pts = flat_corners(a["cx"], a["cy"], Whex, Hhex)
        draw.line(pts + [pts[0]], fill=(0, 220, 70), width=2)
    im.save(OUT_OVERLAY, "JPEG", quality=90)
    for name, box in [("left",(0,0,1000,900)),("gundel",(350,100,1300,900)),("center",(2000,1100,3000,1900)),("br",(4200,2000,5119,2975))]:
        im.crop(box).save(OUT_OVERLAY.with_name(f"overlay-{name}.jpg"), "JPEG", quality=95)
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
