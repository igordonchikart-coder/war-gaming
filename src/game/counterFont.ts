/** Printed counter digits — Brown Beige for live values on the original counter art. */
export const COUNTER_FONT_FAMILY = 'Brown Beige'
export const COUNTER_FONT_URL = '/fonts/BrownBeige.ttf'

/**
 * Map mark glyphs (OP costs, unavailable X).
 * Designer: Bahnschrift Bold Condensed — wght 700, wdth 75.
 */
export const MARK_FONT_FAMILY = 'Bahnschrift Mark'
export const MARK_FONT_URL = '/fonts/Bahnschrift.ttf'
/** Bold Condensed axes from the variable face. */
export const MARK_FONT_WEIGHT = 700
export const MARK_FONT_WIDTH = 75

const STAT_OUTER_RADIUS = 0.113
const STAT_RING_RADIUS = 0.101
const STAT_FILL_RADIUS = 0.092

let fontPromise: Promise<boolean> | null = null
let markFontPromise: Promise<boolean> | null = null

async function loadFace(
  family: string,
  url: string,
  opts?: { weight?: string; stretch?: string },
): Promise<boolean> {
  try {
    const face = new FontFace(family, `url(${url})`, {
      style: 'normal',
      weight: opts?.weight ?? '400',
      stretch: opts?.stretch,
      display: 'swap',
    })
    const loaded = await face.load()
    document.fonts.add(loaded)
    const stretch = opts?.stretch ? `${opts.stretch} ` : ''
    await document.fonts.load(`${stretch}24px "${family}"`)
    return document.fonts.check(`${stretch}24px "${family}"`)
  } catch {
    return false
  }
}

export function ensureCounterFont(): Promise<boolean> {
  if (typeof document === 'undefined') return Promise.resolve(false)
  if (fontPromise) return fontPromise
  fontPromise = loadFace(COUNTER_FONT_FAMILY, COUNTER_FONT_URL)
  return fontPromise
}

export function ensureMarkFont(): Promise<boolean> {
  if (typeof document === 'undefined') return Promise.resolve(false)
  if (markFontPromise) return markFontPromise
  markFontPromise = loadFace(MARK_FONT_FAMILY, MARK_FONT_URL, {
    weight: String(MARK_FONT_WEIGHT),
    stretch: `${MARK_FONT_WIDTH}%`,
  })
  return markFontPromise
}

export function ensureCounterArt(): Promise<void> {
  return Promise.all([ensureCounterFont(), ensureMarkFont()]).then(() => undefined)
}

export function counterFontCss(sizePx: number): string {
  return `${Math.max(1, sizePx)}px "${COUNTER_FONT_FAMILY}", Georgia, serif`
}

export function markFontCss(sizePx: number): string {
  return `${MARK_FONT_WEIGHT} ${Math.max(1, sizePx)}px "${MARK_FONT_FAMILY}", "Segoe UI", sans-serif`
}

/** Apply Bahnschrift Bold Condensed on a canvas context. */
export function applyMarkFont(
  ctx: CanvasRenderingContext2D,
  sizePx: number,
): void {
  ctx.font = markFontCss(sizePx)
  const stretch = `${MARK_FONT_WIDTH}%`
  if ('fontStretch' in ctx) {
    ;(ctx as unknown as { fontStretch: string }).fontStretch = stretch
  }
  if ('fontVariationSettings' in ctx) {
    ;(ctx as CanvasRenderingContext2D & { fontVariationSettings: string }).fontVariationSettings =
      `"wght" ${MARK_FONT_WEIGHT}, "wdth" ${MARK_FONT_WIDTH}`
  }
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
