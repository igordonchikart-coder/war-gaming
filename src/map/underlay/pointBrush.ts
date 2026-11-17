import { hexCorners } from '../../hex/math'
import { HEX_SIZE, effectiveUnderlayScales } from './calibrate'
import type { MapImageAlign } from './mapImage'

/**
 * Points the user drops on printed hex corners, stored in natural image pixels.
 * A single even flat-top lattice is fit through them; missing corners are filled in.
 * Seat applies one scale and one shift — no stretch, no warp.
 */
export interface BrushPoint {
  id: number
  ix: number
  iy: number
}

export interface EvenGridFit {
  /** Printed hex side, in image pixels. */
  side: number
  /** Image position of game hex (0,0) center. */
  originX: number
  originY: number
  /** Median distance from a placed point to the nearest lattice vertex. */
  residual: number
  /** Placed points that landed on the fitted 28×15 grid. */
  matched: number
}

const SQRT3 = Math.sqrt(3)

/** Distance / side for nearby triangular-lattice pairs. */
const LATTICE_RADII = [
  1,
  SQRT3,
  2,
  Math.sqrt(7),
  3,
  2 * SQRT3,
  Math.sqrt(13),
  4,
  Math.sqrt(19),
  Math.sqrt(21),
  5,
  3 * SQRT3,
  6,
]

interface VertexHit {
  i: number
  j: number
  x: number
  y: number
  d: number
}

function expectedSide(imageWidth: number, cols: number): number {
  const span = 1.5 * Math.max(1, cols - 1) + 2
  return imageWidth > 0 ? imageWidth / span : 120
}

function nearestVertex(x: number, y: number, side: number, ox: number, oy: number): VertexHit {
  const h = (side * SQRT3) / 2
  const j0 = Math.round((y - oy) / h)
  const i0 = Math.round((x - ox - (j0 * side) / 2) / side)
  let bestD = Infinity
  let bestI = i0
  let bestJ = j0
  let bestX = ox
  let bestY = oy
  for (let j = j0 - 1; j <= j0 + 1; j++) {
    const py = oy + h * j
    for (let i = i0 - 1; i <= i0 + 1; i++) {
      const px = ox + side * (i + j / 2)
      const dx = px - x
      const dy = py - y
      const d2 = dx * dx + dy * dy
      if (d2 < bestD) {
        bestD = d2
        bestI = i
        bestJ = j
        bestX = px
        bestY = py
      }
    }
  }
  return { i: bestI, j: bestJ, x: bestX, y: bestY, d: Math.sqrt(bestD) }
}

function median(values: number[]): number {
  if (values.length === 0) return Infinity
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) return sorted[mid]!
  return (sorted[mid - 1]! + sorted[mid]!) / 2
}

function sideCandidates(points: BrushPoint[], imageWidth: number, cols: number): number[] {
  const dists: number[] = []
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const d = Math.hypot(points[i]!.ix - points[j]!.ix, points[i]!.iy - points[j]!.iy)
      if (d >= 8) dists.push(d)
    }
  }
  dists.sort((a, b) => a - b)
  const gaps: number[] = []
  for (const d of dists) {
    const prev = gaps[gaps.length - 1]
    if (prev === undefined || d > prev * 1.06) gaps.push(d)
    if (gaps.length >= 8) break
  }
  const expected = expectedSide(imageWidth, cols)
  const out: number[] = []
  const push = (side: number) => {
    if (!(side > 12) || side > imageWidth / 3) return
    if (out.some((have) => Math.abs(have - side) / side < 0.03)) return
    out.push(side)
  }
  for (const gap of gaps) {
    for (const radius of LATTICE_RADII) push(gap / radius)
  }
  push(expected)
  return out
}

function phaseResidual(
  points: BrushPoint[],
  side: number,
  ox: number,
  oy: number,
): { median: number; matched: number; hits: VertexHit[] } {
  const hits = points.map((p) => nearestVertex(p.ix, p.iy, side, ox, oy))
  const tol = 0.35 * side
  const inliers = hits.filter((hit) => hit.d <= tol)
  const medianDist = inliers.length > 0 ? median(inliers.map((hit) => hit.d)) : median(hits.map((hit) => hit.d))
  return { median: medianDist, matched: inliers.length, hits }
}

function bestPhase(
  points: BrushPoint[],
  side: number,
): { ox: number; oy: number; residual: number; matched: number; hits: VertexHit[] } {
  const h = (side * SQRT3) / 2
  let best = { ox: 0, oy: 0, residual: Infinity, matched: -1, hits: [] as VertexHit[] }
  const consider = (ox: number, oy: number) => {
    const found = phaseResidual(points, side, ox, oy)
    if (
      found.matched > best.matched ||
      (found.matched === best.matched && found.median < best.residual)
    ) {
      best = { ox, oy, residual: found.median, matched: found.matched, hits: found.hits }
    }
  }
  const scan = (ox0: number, oy0: number, spanX: number, spanY: number, steps: number) => {
    for (let a = 0; a < steps; a++) {
      for (let b = 0; b < steps; b++) {
        consider(ox0 + (spanX * a) / steps, oy0 + (spanY * b) / steps)
      }
    }
  }
  scan(0, 0, side, h, 14)
  const fine = side / 14
  scan(best.ox - fine, best.oy - (fine * SQRT3) / 2, fine * 2, fine * SQRT3, 8)
  const shifted = snapPhase(points, side, best.ox, best.oy)
  const snapped = phaseResidual(points, side, shifted.ox, shifted.oy)
  if (
    snapped.matched > best.matched ||
    (snapped.matched === best.matched && snapped.median <= best.residual)
  ) {
    return {
      ox: shifted.ox,
      oy: shifted.oy,
      residual: snapped.median,
      matched: snapped.matched,
      hits: snapped.hits,
    }
  }
  return best
}

/**
 * One side and one origin for every click. A fit that only hugs the nearest
 * corner leaves the far corner off the printed hexes, so the side is solved
 * from the whole set, not from the local cluster.
 */
function solveLattice(
  points: BrushPoint[],
  hits: VertexHit[],
): { side: number; ox: number; oy: number } | null {
  const n = points.length
  if (n < 2 || hits.length !== n) return null
  let sumA = 0
  let sumB = 0
  let sumX = 0
  let sumY = 0
  let sumA2 = 0
  let sumB2 = 0
  let sumProj = 0
  for (let k = 0; k < n; k++) {
    const point = points[k]!
    const hit = hits[k]!
    const a = hit.i + hit.j / 2
    const b = (hit.j * SQRT3) / 2
    sumA += a
    sumB += b
    sumX += point.ix
    sumY += point.iy
    sumA2 += a * a
    sumB2 += b * b
    sumProj += point.ix * a + point.iy * b
  }
  const denom = sumA2 + sumB2 - (sumA * sumA + sumB * sumB) / n
  if (!(Math.abs(denom) > 1e-6)) return null
  const side = (sumProj - (sumA * sumX) / n - (sumB * sumY) / n) / denom
  if (!(side > 12)) return null
  return {
    side,
    ox: (sumX - sumA * side) / n,
    oy: (sumY - sumB * side) / n,
  }
}

function refineLattice(
  points: BrushPoint[],
  side0: number,
  ox0: number,
  oy0: number,
): { side: number; ox: number; oy: number; matched: number; median: number; max: number } {
  let side = side0
  let ox = ox0
  let oy = oy0
  for (let iter = 0; iter < 6; iter++) {
    const hits = points.map((point) => nearestVertex(point.ix, point.iy, side, ox, oy))
    const solved = solveLattice(points, hits)
    if (!solved) break
    if (solved.side < side0 * 0.82 || solved.side > side0 * 1.18) break
    const moved = Math.abs(solved.side - side) > 0.05 || Math.hypot(solved.ox - ox, solved.oy - oy) > 0.05
    side = solved.side
    ox = solved.ox
    oy = solved.oy
    if (!moved) break
  }
  const found = phaseResidual(points, side, ox, oy)
  const max = found.hits.reduce((peak, hit) => Math.max(peak, hit.d), 0)
  return { side, ox, oy, matched: found.matched, median: found.median, max }
}

/** Slide the lattice so inlier clicks sit on vertices, without changing the side. */
function snapPhase(
  points: BrushPoint[],
  side: number,
  ox: number,
  oy: number,
): { ox: number; oy: number } {
  const dxs: number[] = []
  const dys: number[] = []
  const tol = 0.35 * side
  for (const point of points) {
    const hit = nearestVertex(point.ix, point.iy, side, ox, oy)
    if (hit.d > tol) continue
    dxs.push(point.ix - hit.x)
    dys.push(point.iy - hit.y)
  }
  if (dxs.length === 0) return { ox, oy }
  return { ox: ox + median(dxs), oy: oy + median(dys) }
}

function centerAt(
  q: number,
  r: number,
  side: number,
  cx: number,
  cy: number,
): { x: number; y: number } {
  return {
    x: cx + 1.5 * side * q,
    y: cy + side * SQRT3 * (r + 0.5 * (q & 1)),
  }
}

function nearestCorner(
  x: number,
  y: number,
  side: number,
  cx: number,
  cy: number,
): { dist: number; dx: number; dy: number } {
  const qGuess = Math.round((x - cx) / (1.5 * side))
  let best = Infinity
  let dx = 0
  let dy = 0
  for (let q = qGuess - 2; q <= qGuess + 2; q++) {
    const rGuess = Math.round((y - cy) / (side * SQRT3) - 0.5 * (q & 1))
    for (let r = rGuess - 2; r <= rGuess + 2; r++) {
      const center = centerAt(q, r, side, cx, cy)
      for (let k = 0; k < 6; k++) {
        const angle = (Math.PI / 3) * k
        const ox = x - (center.x + side * Math.cos(angle))
        const oy = y - (center.y + side * Math.sin(angle))
        const d2 = ox * ox + oy * oy
        if (d2 < best) {
          best = d2
          dx = ox
          dy = oy
        }
      }
    }
  }
  return { dist: Math.sqrt(best), dx, dy }
}

/**
 * Place the flat-top center lattice so clicked corners land on hex corners.
 * Hex centers are a coarser lattice than the vertices, so this is searched on its own.
 */
function bestCenter(
  points: BrushPoint[],
  side: number,
): { cx: number; cy: number; residual: number } {
  const spanX = 1.5 * side
  const spanY = side * SQRT3
  const tol = 0.35 * side
  let best = { cx: 0, cy: 0, matched: -1, residual: Infinity, max: Infinity }
  const consider = (cx: number, cy: number) => {
    const hits = points.map((point) => nearestCorner(point.ix, point.iy, side, cx, cy))
    const inliers = hits.filter((hit) => hit.dist <= tol)
    const matched = inliers.length
    const residual = matched > 0 ? median(inliers.map((hit) => hit.dist)) : median(hits.map((hit) => hit.dist))
    const max = hits.reduce((peak, hit) => Math.max(peak, hit.dist), 0)
    const betterMatch = matched > best.matched
    const sameMatch = matched === best.matched
    const betterSpread = max < best.max - 0.25
    const sameSpread = Math.abs(max - best.max) <= 0.25 && residual < best.residual
    if (betterMatch || (sameMatch && (betterSpread || sameSpread))) {
      best = { cx, cy, matched, residual, max }
    }
  }
  const steps = 12
  for (let a = 0; a < steps; a++) {
    for (let b = 0; b < steps; b++) consider((spanX * a) / steps, (spanY * b) / steps)
  }
  const fineX = spanX / steps
  const fineY = spanY / steps
  const baseX = best.cx
  const baseY = best.cy
  for (let a = -4; a <= 4; a++) {
    for (let b = -4; b <= 4; b++) consider(baseX + (fineX * a) / 4, baseY + (fineY * b) / 4)
  }
  const dxs: number[] = []
  const dys: number[] = []
  for (const point of points) {
    const hit = nearestCorner(point.ix, point.iy, side, best.cx, best.cy)
    if (hit.dist <= tol) {
      dxs.push(hit.dx)
      dys.push(hit.dy)
    }
  }
  if (dxs.length > 0) consider(best.cx + median(dxs), best.cy + median(dys))
  return { cx: best.cx, cy: best.cy, residual: best.residual }
}

function sheetScore(
  q0: number,
  r0: number,
  side: number,
  cx: number,
  cy: number,
  cols: number,
  rows: number,
  imageWidth: number,
  imageHeight: number,
): number {
  const topLeft = centerAt(q0, r0, side, cx, cy)
  const topRight = centerAt(q0 + cols - 1, r0, side, cx, cy)
  const left = topLeft.x - side
  const right = topRight.x + side
  const top = topLeft.y - (side * SQRT3) / 2
  const lastR = r0 + rows - 1
  const bottomCenter =
    cols > 1
      ? Math.max(centerAt(q0, lastR, side, cx, cy).y, centerAt(q0 + 1, lastR, side, cx, cy).y)
      : centerAt(q0, lastR, side, cx, cy).y
  const bottom = bottomCenter + (side * SQRT3) / 2
  const edgeError =
    Math.abs(left) +
    Math.abs(right - imageWidth) +
    Math.abs(top) +
    Math.abs(bottom - imageHeight)
  const centerError =
    Math.abs((left + right) / 2 - imageWidth / 2) + Math.abs((top + bottom) / 2 - imageHeight / 2)
  return -(edgeError * 10 + centerError)
}

function nearestHexIndex(
  x: number,
  y: number,
  side: number,
  cx: number,
  cy: number,
): { q: number; r: number } {
  const qGuess = Math.round((x - cx) / (1.5 * side))
  let bestQ = qGuess
  let bestR = 0
  let bestD = Infinity
  for (let q = qGuess - 2; q <= qGuess + 2; q++) {
    const rGuess = Math.round((y - cy) / (side * SQRT3) - 0.5 * (q & 1))
    for (let r = rGuess - 2; r <= rGuess + 2; r++) {
      const center = centerAt(q, r, side, cx, cy)
      const d = Math.hypot(center.x - x, center.y - y)
      if (d < bestD) {
        bestD = d
        bestQ = q
        bestR = r
      }
    }
  }
  return { q: bestQ, r: bestR }
}

function windowCornerHits(
  points: BrushPoint[],
  q0: number,
  r0: number,
  cols: number,
  rows: number,
  side: number,
  cx: number,
  cy: number,
): number {
  const tol = 0.35 * side
  let matched = 0
  for (const point of points) {
    const qGuess = Math.round((point.ix - cx) / (1.5 * side))
    let best = Infinity
    for (let q = qGuess - 1; q <= qGuess + 1; q++) {
      if (q < q0 || q >= q0 + cols) continue
      const rGuess = Math.round((point.iy - cy) / (side * SQRT3) - 0.5 * (q & 1))
      for (let r = rGuess - 1; r <= rGuess + 1; r++) {
        if (r < r0 || r >= r0 + rows) continue
        const center = centerAt(q, r, side, cx, cy)
        for (let k = 0; k < 6; k++) {
          const angle = (Math.PI / 3) * k
          const d = Math.hypot(
            center.x + side * Math.cos(angle) - point.ix,
            center.y + side * Math.sin(angle) - point.iy,
          )
          if (d < best) best = d
        }
      }
    }
    if (best <= tol) matched++
  }
  return matched
}

function chooseWindow(
  points: BrushPoint[],
  side: number,
  cx: number,
  cy: number,
  cols: number,
  rows: number,
  imageWidth: number,
  imageHeight: number,
): { q0: number; r0: number; matched: number } {
  const qMid = Math.round((imageWidth / 2 - cx) / (1.5 * side))
  let qFill = qMid - Math.floor((cols - 1) / 2)
  if (qFill & 1) qFill -= 1
  const rMid = Math.round((imageHeight / 2 - cy) / (side * SQRT3))
  const rFill = rMid - Math.floor((rows - 1) / 2)

  let minQ = qFill
  let maxQ = qFill
  let minR = rFill
  let maxR = rFill
  for (const point of points) {
    const hex = nearestHexIndex(point.ix, point.iy, side, cx, cy)
    minQ = Math.min(minQ, hex.q - 1)
    maxQ = Math.max(maxQ, hex.q + 1)
    minR = Math.min(minR, hex.r - 1)
    maxR = Math.max(maxR, hex.r + 1)
  }

  const qList: number[] = []
  for (let q0 = maxQ - (cols - 1); q0 <= minQ; q0++) {
    if ((q0 & 1) === 0) qList.push(q0)
  }
  if (qList.length === 0) qList.push(qFill)
  for (let d = -4; d <= 4; d++) {
    const q0 = qFill + d * 2
    if (!qList.includes(q0)) qList.push(q0)
  }
  const rList: number[] = []
  for (let r0 = maxR - (rows - 1); r0 <= minR; r0++) rList.push(r0)
  if (rList.length === 0) rList.push(rFill)
  for (let d = -2; d <= 2; d++) {
    const r0 = rFill + d
    if (!rList.includes(r0)) rList.push(r0)
  }

  let bestQ = qFill
  let bestR = rFill
  let bestHits = -1
  let bestSheet = -Infinity
  for (const q0 of qList) {
    for (const r0 of rList) {
      const matched = windowCornerHits(points, q0, r0, cols, rows, side, cx, cy)
      const sheet = sheetScore(q0, r0, side, cx, cy, cols, rows, imageWidth, imageHeight)
      if (matched > bestHits || (matched === bestHits && sheet > bestSheet)) {
        bestHits = matched
        bestSheet = sheet
        bestQ = q0
        bestR = r0
      }
    }
  }
  return { q0: bestQ, r0: bestR, matched: Math.max(0, bestHits) }
}

/** Fit one axis-aligned even flat-top grid. Two points are enough; the rest is calculated. */
export function fitEvenGrid(
  points: BrushPoint[],
  imageWidth: number,
  imageHeight: number,
  cols: number,
  rows: number,
): EvenGridFit | null {
  if (points.length < 2 || !(imageWidth > 0) || cols < 1 || rows < 1) return null
  const scored: Array<{
    side: number
    matched: number
    median: number
    max: number
  }> = []
  for (const side of sideCandidates(points, imageWidth, cols)) {
    const phase = bestPhase(points, side)
    const refined = refineLattice(points, side, phase.ox, phase.oy)
    scored.push({
      side: refined.side,
      matched: refined.matched,
      median: refined.median,
      max: refined.max,
    })
  }
  if (scored.length === 0) return null
  const bestMatched = scored.reduce((max, item) => Math.max(max, item.matched), 0)
  const tight = scored.filter(
    (item) => item.matched === bestMatched && item.max <= Math.max(2, item.side * 0.05),
  )
  const pool = tight.length > 0 ? tight : scored.filter((item) => item.matched === bestMatched)
  // The hex side is the coarsest lattice that still hits every click.
  // A finer divisor also passes through the same corners and would draw tiny hexes.
  const chosen = pool.reduce((a, b) => (b.side > a.side ? b : a))
  const center = bestCenter(points, chosen.side)
  const window = chooseWindow(
    points,
    chosen.side,
    center.cx,
    center.cy,
    cols,
    rows,
    imageWidth,
    imageHeight,
  )
  const origin = centerAt(window.q0, window.r0, chosen.side, center.cx, center.cy)
  return {
    side: chosen.side,
    originX: origin.x,
    originY: origin.y,
    residual: center.residual,
    matched: window.matched,
  }
}

/** Image-space corners of every game hex on the fitted even grid. */
export function fittedHexes(
  fit: EvenGridFit,
  cols: number,
  rows: number,
): Array<Array<{ x: number; y: number }>> {
  const hexes: Array<Array<{ x: number; y: number }>> = []
  for (let q = 0; q < cols; q++) {
    for (let r = 0; r < rows; r++) {
      const center = centerAt(q, r, fit.side, fit.originX, fit.originY)
      hexes.push(hexCorners(center.x, center.y, fit.side))
    }
  }
  return hexes
}

/**
 * One scale, no shear, no warp. Game hex (0,0) center lands on the fitted origin.
 */
export function alignFromEvenGrid(fit: EvenGridFit): MapImageAlign {
  const scale = HEX_SIZE / fit.side
  return {
    scaleX: scale,
    scaleY: scale,
    offsetX: HEX_SIZE - scale * fit.originX,
    offsetY: HEX_SIZE - scale * fit.originY,
    shearX: 0,
    shearY: 0,
    fitWidth: false,
  }
}

/** Project a natural-image pixel into hex-local canvas space (axialToPixel origin). */
export function imagePxToHexLocal(
  ix: number,
  iy: number,
  align: MapImageAlign,
  fieldWidth: number,
  imageNaturalWidth: number,
): { x: number; y: number } {
  const { sx, sy } = effectiveUnderlayScales(align, fieldWidth, imageNaturalWidth)
  const shearX = align.shearX ?? 0
  const shearY = align.shearY ?? 0
  return {
    x: -HEX_SIZE + align.offsetX + sx * ix + shearX * iy,
    y: -HEX_SIZE + align.offsetY + sy * iy + shearY * ix,
  }
}
