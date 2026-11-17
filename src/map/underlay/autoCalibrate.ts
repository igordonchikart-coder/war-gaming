import { evenUnderlayAlign } from './calibrate'
import type { MapImageAlign } from './mapImage'
import { isWarpMesh } from './warp'
import calibrationFile from './calibration.json'

/**
 * Starting align for map.webp (5120×2976).
 * Shipped from `scripts/bake-hex-calib.py` (fill-sheet affine; no warpMesh).
 */
const baked = evenUnderlayAlign(
  calibrationFile.mapAlign as MapImageAlign,
  calibrationFile.imageHeight,
)

export const AUTO_CALIBRATION: MapImageAlign = {
  scaleX: baked.scaleX,
  scaleY: baked.scaleY,
  offsetX: baked.offsetX,
  offsetY: baked.offsetY,
  shearX: 0,
  shearY: 0,
  fitWidth: !!baked.fitWidth,
  ...(isWarpMesh(baked.warpMesh) ? { warpMesh: baked.warpMesh } : {}),
}

/** Image size the shipped `AUTO_CALIBRATION` / calibration.json was authored for. */
export const AUTO_CALIB_IMAGE_WIDTH = calibrationFile.imageWidth
export const AUTO_CALIB_IMAGE_HEIGHT = calibrationFile.imageHeight

/**
 * Retarget absolute (fitWidth=false) calib + warpMesh.src when the underlay
 * bitmap is a uniform scale of the calibrated master (e.g. 22k PNG → 8k WebP).
 * Hex-local dst / offsets stay put — only image-space numbers change.
 */
export function alignForNaturalWidth(
  align: MapImageAlign,
  naturalWidth: number,
  fromWidth: number,
): MapImageAlign {
  if (!(naturalWidth > 0) || !(fromWidth > 0)) return align
  const f = naturalWidth / fromWidth
  if (Math.abs(f - 1) < 1e-6) return align

  const next: MapImageAlign = {
    ...align,
    scaleX: align.fitWidth ? align.scaleX : align.scaleX / f,
    scaleY: align.fitWidth ? align.scaleY : align.scaleY / f,
  }
  if (isWarpMesh(align.warpMesh)) {
    next.warpMesh = {
      cols: align.warpMesh.cols,
      rows: align.warpMesh.rows,
      src: align.warpMesh.src.map((v) => v * f),
      dst: align.warpMesh.dst.slice(),
    }
  }
  if (Array.isArray(align.perspective) && align.perspective.length === 9) {
    // Homography image→hex: scale image axes in the matrix columns for x,y.
    const m = align.perspective.map(Number)
    next.perspective = [
      m[0]! / f,
      m[1]! / f,
      m[2]!,
      m[3]! / f,
      m[4]! / f,
      m[5]!,
      m[6]! / f,
      m[7]! / f,
      m[8]!,
    ]
  }
  if (Array.isArray(align.perspectiveInv) && align.perspectiveInv.length === 9) {
    const m = align.perspectiveInv.map(Number)
    next.perspectiveInv = [
      m[0]! * f,
      m[1]! * f,
      m[2]! * f,
      m[3]! * f,
      m[4]! * f,
      m[5]! * f,
      m[6]!,
      m[7]!,
      m[8]!,
    ]
  }
  return next
}

/** Shipped calib scaled to the loaded underlay width. */
export function shippedAlignForImage(naturalWidth: number): MapImageAlign {
  return alignForNaturalWidth(AUTO_CALIBRATION, naturalWidth, AUTO_CALIB_IMAGE_WIDTH)
}

/** Printed hexes, flat-top odd-q. Counts come from calibration.json. */
export const AUTO_CALIB_GRID_WIDTH = calibrationFile.gridWidth
export const AUTO_CALIB_GRID_HEIGHT = calibrationFile.gridHeight

/** Human-readable uncertainty for status / docs. */
export const AUTO_CALIB_ERROR_NOTE =
  `Even ${AUTO_CALIB_GRID_WIDTH}×${AUTO_CALIB_GRID_HEIGHT} fill-sheet affine (no warp smear)`

/** Optional runtime override URL (same numbers shipped in-repo). */
export const CALIBRATION_JSON_URL = '/map/calibration.json'

export interface CalibrationFile {
  version: 2 | 3 | 4
  source: string
  imageWidth: number
  imageHeight: number
  hexSize: number
  gridWidth: number
  gridHeight: number
  mapAlign: MapImageAlign
  errorNote?: string
}

export function isMapImageAlign(raw: unknown): raw is MapImageAlign {
  if (!raw || typeof raw !== 'object') return false
  const o = raw as Record<string, unknown>
  return [o.scaleX, o.scaleY, o.offsetX, o.offsetY].every(
    (n) => typeof n === 'number' && Number.isFinite(n),
  )
}

function pickAlign(a: MapImageAlign): MapImageAlign {
  const out: MapImageAlign = {
    scaleX: a.scaleX,
    scaleY: a.scaleY,
    offsetX: a.offsetX,
    offsetY: a.offsetY,
    shearX: typeof a.shearX === 'number' && Number.isFinite(a.shearX) ? a.shearX : 0,
    shearY: typeof a.shearY === 'number' && Number.isFinite(a.shearY) ? a.shearY : 0,
    fitWidth: a.fitWidth === undefined ? false : Boolean(a.fitWidth),
  }
  if (Array.isArray(a.perspective) && a.perspective.length === 9) {
    out.perspective = a.perspective.map(Number)
  }
  if (Array.isArray(a.perspectiveInv) && a.perspectiveInv.length === 9) {
    out.perspectiveInv = a.perspectiveInv.map(Number)
  }
  if (isWarpMesh(a.warpMesh)) {
    out.warpMesh = {
      cols: a.warpMesh.cols,
      rows: a.warpMesh.rows,
      src: a.warpMesh.src.map(Number),
      dst: a.warpMesh.dst.map(Number),
    }
  }
  return out
}

/** Parse `/map/calibration.json` body (or a bare mapAlign object). */
export function parseCalibrationFile(raw: unknown): MapImageAlign | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  const align = obj.mapAlign ?? obj
  if (!isMapImageAlign(align)) return null
  return pickAlign(align as MapImageAlign)
}

/** Fetch shipped calibration; falls back to baked-in AUTO_CALIBRATION. */
export async function loadShippedCalibration(
  url = CALIBRATION_JSON_URL,
): Promise<{ align: MapImageAlign; fromFile: boolean }> {
  try {
    const res = await fetch(url, { cache: 'no-cache' })
    if (!res.ok) return { align: { ...AUTO_CALIBRATION }, fromFile: false }
    const json: unknown = await res.json()
    const parsed = parseCalibrationFile(json)
    if (!parsed) return { align: { ...AUTO_CALIBRATION }, fromFile: false }
    return { align: parsed, fromFile: true }
  } catch {
    return { align: { ...AUTO_CALIBRATION }, fromFile: false }
  }
}
