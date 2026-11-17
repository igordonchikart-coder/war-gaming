import { axialToPixel, hexCorners } from '../../hex/math'
import {
  HEX_SIZE,
  canvasLocalToImagePx,
  effectiveUnderlayScales,
  evenUnderlayAlign,
  type CalibPoint,
} from './calibrate'
import type { MapImageAlign } from './mapImage'
import type { WarpMesh } from './warp'

/** One corner of the flat-top grid. `hx/hy` stay on the regular hex; `x/y` is where you dragged it. */
export interface VertexPin {
  id: number
  hx: number
  hy: number
  x: number
  y: number
}

export interface VertexLayout {
  pins: VertexPin[]
  /** Per hex, row-major, six pin ids in corner order. */
  hexPins: number[][]
}

export function buildVertexLayout(width: number, height: number): VertexLayout {
  const pins: VertexPin[] = []
  const index = new Map<string, number>()
  const hexPins: number[][] = []
  for (let r = 0; r < height; r++) {
    for (let q = 0; q < width; q++) {
      const center = axialToPixel(q, r, HEX_SIZE)
      const ids: number[] = []
      for (const corner of hexCorners(center.x, center.y, HEX_SIZE)) {
        const key = `${corner.x.toFixed(2)},${corner.y.toFixed(2)}`
        let id = index.get(key)
        if (id === undefined) {
          id = pins.length
          index.set(key, id)
          pins.push({ id, hx: corner.x, hy: corner.y, x: corner.x, y: corner.y })
        }
        ids.push(id)
      }
      hexPins.push(ids)
    }
  }
  return { pins, hexPins }
}

function affineLocal(ix: number, iy: number, align: MapImageAlign, sx: number, sy: number): CalibPoint {
  const shearX = align.shearX ?? 0
  const shearY = align.shearY ?? 0
  return {
    x: -HEX_SIZE + align.offsetX + sx * ix + shearX * iy,
    y: -HEX_SIZE + align.offsetY + shearY * ix + sy * iy,
  }
}

/**
 * Seat the picture with one scale and a shift. Printed hexes stay regular.
 * Moved pins pull that scale; if none moved, only the stretch is removed.
 */
export function uniformAlignFromPins(
  pins: VertexPin[],
  align: MapImageAlign,
  imageWidth: number,
  imageHeight: number,
  fieldWidth: number,
): MapImageAlign {
  const even = evenUnderlayAlign(align, imageHeight)
  const { sx, sy } = effectiveUnderlayScales(align, fieldWidth, imageWidth)
  const rows: { ix: number; iy: number; tx: number; ty: number }[] = []
  for (const pin of pins) {
    if (Math.hypot(pin.x - pin.hx, pin.y - pin.hy) <= 0.75) continue
    const img = canvasLocalToImagePx({ x: pin.x, y: pin.y }, align, sx, sy)
    if (!img) continue
    rows.push({
      ix: img.x,
      iy: img.y,
      tx: pin.hx + HEX_SIZE,
      ty: pin.hy + HEX_SIZE,
    })
  }
  if (rows.length === 0) return even
  if (rows.length === 1) {
    const s = even.scaleX
    const p = rows[0]!
    return {
      ...even,
      offsetX: p.tx - s * p.ix,
      offsetY: p.ty - s * p.iy,
      fitWidth: false,
    }
  }

  let m00 = 0
  let m01 = 0
  let m02 = 0
  let m11 = 0
  let m22 = 0
  let r0 = 0
  let r1 = 0
  let r2 = 0
  for (const p of rows) {
    m00 += p.ix * p.ix + p.iy * p.iy
    m01 += p.ix
    m02 += p.iy
    m11 += 1
    m22 += 1
    r0 += p.ix * p.tx + p.iy * p.ty
    r1 += p.tx
    r2 += p.ty
  }
  const solved = solveScaleShift(m00, m01, m02, m11, m22, r0, r1, r2)
  if (!solved || !(solved.s > 0)) return even
  return {
    scaleX: solved.s,
    scaleY: solved.s,
    offsetX: solved.ox,
    offsetY: solved.oy,
    shearX: 0,
    shearY: 0,
    fitWidth: false,
  }
}

/** [s, ox, oy] for s*ix + ox = tx and s*iy + oy = ty. */
function solveScaleShift(
  m00: number,
  m01: number,
  m02: number,
  m11: number,
  m22: number,
  r0: number,
  r1: number,
  r2: number,
): { s: number; ox: number; oy: number } | null {
  const A = [
    [m00, m01, m02],
    [m01, m11, 0],
    [m02, 0, m22],
  ]
  const b = [r0, r1, r2]
  for (let col = 0; col < 3; col++) {
    let pivot = col
    for (let row = col + 1; row < 3; row++) {
      if (Math.abs(A[row]![col]!) > Math.abs(A[pivot]![col]!)) pivot = row
    }
    if (Math.abs(A[pivot]![col]!) < 1e-12) return null
    if (pivot !== col) {
      const tmp = A[col]!
      A[col] = A[pivot]!
      A[pivot] = tmp
      const tb = b[col]!
      b[col] = b[pivot]!
      b[pivot] = tb
    }
    const div = A[col]![col]!
    for (let k = col; k < 3; k++) A[col]![k] = A[col]![k]! / div
    b[col] = b[col]! / div
    for (let row = 0; row < 3; row++) {
      if (row === col) continue
      const f = A[row]![col]!
      if (f === 0) continue
      for (let k = col; k < 3; k++) A[row]![k] = A[row]![k]! - f * A[col]![k]!
      b[row] = b[row]! - f * b[col]!
    }
  }
  return { s: b[0]!, ox: b[1]!, oy: b[2]! }
}

/**
 * Even image grid (no edge gutters) plus a local shift from pins you moved.
 * Unmoved pins leave the picture affine — nothing is smeared.
 */
export function meshFromPins(
  pins: VertexPin[],
  align: MapImageAlign,
  imageWidth: number,
  imageHeight: number,
  fieldWidth: number,
): WarpMesh {
  const { sx, sy } = effectiveUnderlayScales(align, fieldWidth, imageWidth)
  const samples: { ix: number; iy: number; dx: number; dy: number }[] = []
  for (const pin of pins) {
    const img = canvasLocalToImagePx({ x: pin.x, y: pin.y }, align, sx, sy)
    if (!img) continue
    samples.push({
      ix: img.x,
      iy: img.y,
      dx: pin.hx - pin.x,
      dy: pin.hy - pin.y,
    })
  }

  const cols = 33
  const rows = 21
  const src: number[] = []
  const dst: number[] = []
  const maxX = Math.max(1, imageWidth - 1)
  const maxY = Math.max(1, imageHeight - 1)
  for (let j = 0; j < rows; j++) {
    const iy = (j / (rows - 1)) * maxY
    for (let i = 0; i < cols; i++) {
      const ix = (i / (cols - 1)) * maxX
      const base = affineLocal(ix, iy, align, sx, sy)
      let dx = 0
      let dy = 0
      let weight = 0
      for (const sample of samples) {
        const ddx = ix - sample.ix
        const ddy = iy - sample.iy
        const dist2 = ddx * ddx + ddy * ddy
        const w = dist2 < 1 ? 1e6 : 1 / dist2
        dx += w * sample.dx
        dy += w * sample.dy
        weight += w
      }
      if (weight > 0) {
        dx /= weight
        dy /= weight
      }
      src.push(ix, iy)
      dst.push(base.x + dx, base.y + dy)
    }
  }
  return { cols, rows, src, dst }
}
