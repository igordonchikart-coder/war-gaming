import { alignFromEvenGrid, fitEvenGrid, fittedHexes, imagePxToHexLocal } from '../src/map/underlay/pointBrush'

const S = 118
const SQRT3 = Math.sqrt(3)
const cx0 = 210
const cy0 = 160

function corner(q: number, r: number, k: number) {
  const cx = cx0 + 1.5 * S * q
  const cy = cy0 + S * SQRT3 * (r + 0.5 * (q & 1))
  const angle = (Math.PI / 180) * (60 * k)
  return { ix: cx + S * Math.cos(angle), iy: cy + S * Math.sin(angle) }
}

const samples: Array<[number, number, number]> = [
  [0, 0, 0],
  [0, 0, 1],
  [4, 2, 3],
  [9, 5, 0],
  [15, 1, 4],
  [20, 8, 2],
  [27, 14, 5],
  [12, 10, 1],
  [7, 13, 0],
  [3, 7, 2],
]
const points = samples.map(([q, r, k], index) => ({ id: index + 1, ...corner(q, r, k) }))
const fit = fitEvenGrid(points, 5120, 2976, 28, 15)
if (!fit) throw new Error('fit returned null')
if (Math.abs(fit.side - S) > 2) {
  throw new Error(`side ${fit.side} expected ${S}`)
}
if (fit.residual > 2) throw new Error(`residual ${fit.residual}`)
console.log('fit', fit)
const hexesEarly = fittedHexes(fit, 28, 15)
for (const point of points) {
  let best = Infinity
  for (const corners of hexesEarly) {
    for (const corner of corners) {
      best = Math.min(best, Math.hypot(corner.x - point.ix, corner.y - point.iy))
    }
  }
  console.log(point.id, point.ix.toFixed(1), point.iy.toFixed(1), 'dist', best.toFixed(2))
}
if (fit.matched < points.length - 1) {
  throw new Error(`matched ${fit.matched} of ${points.length}`)
}

const hexes = fittedHexes(fit, 28, 15)
for (const point of points) {
  let best = Infinity
  for (const corners of hexes) {
    for (const corner of corners) {
      best = Math.min(best, Math.hypot(corner.x - point.ix, corner.y - point.iy))
    }
  }
  if (best > 2) throw new Error(`point ${point.id} is ${best}px off the grid`)
}

const align = alignFromEvenGrid(fit)
if (align.scaleX !== align.scaleY || align.fitWidth || align.shearX || align.shearY) {
  throw new Error('align is not one even scale')
}
const origin = imagePxToHexLocal(fit.originX, fit.originY, align, 935, 5120)
if (Math.hypot(origin.x, origin.y) > 0.01) {
  throw new Error(`origin local ${origin.x}, ${origin.y}`)
}

const far = [
  { id: 1, ...corner(0, 0, 0) },
  { id: 2, ...corner(0, 0, 1) },
  { id: 3, ...corner(1, 0, 2) },
  { id: 4, ...corner(26, 14, 0) },
  { id: 5, ...corner(27, 14, 3) },
  { id: 6, ...corner(27, 13, 1) },
]
const farFit = fitEvenGrid(far, 5120, 2976, 28, 15)
if (!farFit) throw new Error('far fit null')
if (Math.abs(farFit.side - S) > 1.5) throw new Error(`far side ${farFit.side}`)
const farHexes = fittedHexes(farFit, 28, 15)
for (const point of far) {
  let best = Infinity
  for (const corners of farHexes) {
    for (const corner of corners) best = Math.min(best, Math.hypot(corner.x - point.ix, corner.y - point.iy))
  }
  if (best > 2) throw new Error(`far point ${point.id} is ${best}px off`)
}

const pair = [
  { id: 1, ...corner(4, 4, 0) },
  { id: 2, ...corner(4, 4, 1) },
]
const pairFit = fitEvenGrid(pair, 5120, 2976, 28, 15)
if (!pairFit) throw new Error('pair fit null')
if (Math.abs(pairFit.side - S) > 2) throw new Error(`pair side ${pairFit.side}`)

console.log(
  JSON.stringify(
    {
      side: fit.side,
      residual: fit.residual,
      matched: fit.matched,
      origin: [fit.originX, fit.originY],
      scale: align.scaleX,
      pairSide: pairFit.side,
    },
    null,
    2,
  ),
)
