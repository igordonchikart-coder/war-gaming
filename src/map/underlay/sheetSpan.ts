import { axialToPixel } from '../../hex/math'
import { HEX_SIZE, effectiveUnderlayScales } from './calibrate'
import type { LoadedMapImage, MapImageAlign } from './mapImage'
import { isWarpMesh, meshFromPerspective, type WarpMesh } from './warp'

/** Flat-top hexes extend this far above and below the center. */
const HEX_VERT_RADIUS = (HEX_SIZE * Math.sqrt(3)) / 2

/** Hex-local y where a vertical mesh column crosses an image row. */
function meshHexYAtImageY(mesh: WarpMesh, imageY: number): number | null {
  const ys: number[] = []
  for (let c = 0; c < mesh.cols; c++) {
    for (let row = 0; row < mesh.rows - 1; row++) {
      const i0 = (row * mesh.cols + c) * 2
      const i1 = ((row + 1) * mesh.cols + c) * 2
      const y0 = mesh.src[i0 + 1]!
      const y1 = mesh.src[i1 + 1]!
      if (y0 === y1) continue
      const lo = Math.min(y0, y1)
      const hi = Math.max(y0, y1)
      if (imageY < lo || imageY > hi) continue
      const t = (imageY - y0) / (y1 - y0)
      ys.push(mesh.dst[i0 + 1]! + t * (mesh.dst[i1 + 1]! - mesh.dst[i0 + 1]!))
      break
    }
  }
  if (ys.length === 0) return null
  return ys.reduce((a, b) => a + b, 0) / ys.length
}

export type SheetHexSpan = { top: number; bottom: number }

/**
 * Vertical span of the printed sheet in hex-field coordinates.
 * Hexes that cross either edge are outside the sheet.
 */
export function visibleSheetHexSpan(
  images: LoadedMapImage[],
  align: MapImageAlign,
  fieldWidth: number,
): SheetHexSpan | null {
  const primary = images[0]
  if (!primary || primary.naturalHeight <= 0) return null
  const mesh = isWarpMesh(align.warpMesh)
    ? align.warpMesh
    : Array.isArray(align.perspective) && align.perspective.length === 9
      ? meshFromPerspective(align.perspective, primary.naturalWidth, primary.naturalHeight)
      : null
  if (mesh) {
    const top = meshHexYAtImageY(mesh, 0)
    const bottom = meshHexYAtImageY(mesh, primary.naturalHeight)
    if (top == null || bottom == null) return null
    return { top: Math.min(top, bottom), bottom: Math.max(top, bottom) }
  }
  const { sy } = effectiveUnderlayScales(align, fieldWidth, primary.naturalWidth)
  const top = align.offsetY - HEX_SIZE
  return { top, bottom: top + primary.naturalHeight * sy }
}

/** True when the hex body crosses above or below the visible sheet. */
export function hexPastSheet(q: number, r: number, span: SheetHexSpan | null): boolean {
  if (!span) return false
  const { y } = axialToPixel(q, r, HEX_SIZE)
  return y - HEX_VERT_RADIUS < span.top - 1 || y + HEX_VERT_RADIUS > span.bottom + 1
}
