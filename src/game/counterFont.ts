/** Printed counter digits — Brown Beige for live values on the original counter art. */
export const COUNTER_FONT_FAMILY = 'Brown Beige'
export const COUNTER_FONT_URL = '/fonts/BrownBeige.ttf'

const STAT_OUTER_RADIUS = 0.113
const STAT_RING_RADIUS = 0.101
const STAT_FILL_RADIUS = 0.092

let fontPromise: Promise<boolean> | null = null

export function ensureCounterFont(): Promise<boolean> {
  if (typeof document === 'undefined') return Promise.resolve(false)
  if (fontPromise) return fontPromise
  fontPromise = (async () => {
    try {
      const face = new FontFace(COUNTER_FONT_FAMILY, `url(${COUNTER_FONT_URL})`, {
        style: 'normal',
        weight: '400',
        display: 'swap',
      })
      const loaded = await face.load()
      document.fonts.add(loaded)
      await document.fonts.load(`24px "${COUNTER_FONT_FAMILY}"`)
      return document.fonts.check(`24px "${COUNTER_FONT_FAMILY}"`)
    } catch {
      return false
    }
  })()
  return fontPromise
}

export function ensureCounterArt(): Promise<void> {
  return ensureCounterFont().then(() => undefined)
}

export function counterFontCss(sizePx: number): string {
  return `${Math.max(1, sizePx)}px "${COUNTER_FONT_FAMILY}", Georgia, serif`
}

function drawPrintedStat(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  minSide: number,
  text: string,
  fill: string,
) {
  const empty = text === '0'
  const badgeFill = empty ? '#c9c7bc' : fill
  const ring = empty ? '#716c68' : '#4a3630'
  const ink = empty ? '#77736d' : '#3b2a26'

  // Repaint the complete printed badge so the old value cannot show through.
  // White outer keyline + dark inner keyline match the printed counter badge.
  ctx.beginPath()
  ctx.arc(cx, cy, minSide * STAT_OUTER_RADIUS, 0, Math.PI * 2)
  ctx.fillStyle = '#fffdf7'
  ctx.fill()

  ctx.beginPath()
  ctx.arc(cx, cy, minSide * STAT_RING_RADIUS, 0, Math.PI * 2)
  ctx.fillStyle = ring
  ctx.fill()

  ctx.beginPath()
  ctx.arc(cx, cy, minSide * STAT_FILL_RADIUS, 0, Math.PI * 2)
  ctx.fillStyle = badgeFill
  ctx.fill()

  // Keep every dimension proportional. Scale-dependent minimums made the map
  // glyph heavier than the same badge in the counter tray.
  const fontSize = Math.max(4, minSide * 0.175)
  ctx.font = counterFontCss(fontSize)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.lineJoin = 'round'
  ctx.miterLimit = 2
  // Centre the visible glyph bounds rather than the font's em box. This keeps
  // every numeral optically centred even when its ascender/descender differs.
  const metrics = ctx.measureText(text)
  const ascent = metrics.actualBoundingBoxAscent || fontSize * 0.72
  const descent = metrics.actualBoundingBoxDescent || fontSize * 0.18
  const ty = cy + (ascent - descent) / 2

  // Dark printed glyph with the white backing visible in the supplied sample.
  ctx.lineWidth = Math.max(0.7, minSide * 0.026)
  ctx.strokeStyle = '#fffdf7'
  ctx.strokeText(text, cx, ty)
  ctx.fillStyle = ink
  ctx.fillText(text, cx, ty)
}

/** Draw one standalone badge using the exact renderer used on map counters. */
export function drawCounterStatBadge(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  diameter: number,
  value: number,
  fill: string,
) {
  const minSide = diameter / (2 * STAT_OUTER_RADIUS)
  const digit = Math.max(0, Math.min(9, Math.floor(value)))
  ctx.save()
  drawPrintedStat(ctx, cx, cy, minSide, String(digit), fill)
  ctx.restore()
}

/**
 * Live values embedded into the two printed stat positions. AP is already ready
 * for future runtime changes; OP is the value currently spent by movement.
 */
export function drawCounterStats(
  ctx: CanvasRenderingContext2D,
  left: number,
  top: number,
  w: number,
  h: number,
  ap: number,
  op: number,
) {
  const cx = left + w * 0.114
  const minSide = Math.min(w, h)
  const topValue = Math.max(0, Math.min(9, Math.floor(ap)))
  const bottomValue = Math.max(0, Math.min(9, Math.floor(op)))

  ctx.save()
  drawPrintedStat(ctx, cx, top + h * 0.151, minSide, String(topValue), '#b48885')
  drawPrintedStat(ctx, cx, top + h * 0.846, minSide, String(bottomValue), '#f3f0c7')
  ctx.restore()
}

/** Backward-compatible OP-only painter for non-unit fallback chips. */
export function drawCounterOpDigit(
  ctx: CanvasRenderingContext2D,
  left: number,
  top: number,
  w: number,
  h: number,
  remaining: number,
) {
  const cx = left + w * 0.114
  const cy = top + h * 0.846
  const minSide = Math.min(w, h)
  const value = Math.max(0, Math.min(9, Math.floor(remaining)))
  ctx.save()
  drawPrintedStat(ctx, cx, cy, minSide, String(value), '#f3f0c7')
  ctx.restore()
}
