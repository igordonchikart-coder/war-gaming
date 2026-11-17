/**
 * Underlay warp: map image pixels → hex-local (axialToPixel) space via
 * perspective (3×3) or a bilinear mesh (TPS baked offline).
 *
 * Canvas2D cannot do true perspective in one drawImage call, so we subdivide
 * the source into quads and approximate each with two textured triangles.
 */

export interface WarpMesh {
  cols: number
  rows: number
  /** Row-major image-space control points: [x0,y0, x1,y1, ...] length cols*rows*2 */
  src: number[]
  /** Same layout in hex-local (axialToPixel) space. */
  dst: number[]
}

function meshPoint(
  coords: number[],
  cols: number,
  i: number,
  j: number,
): { x: number; y: number } {
  const idx = (j * cols + i) * 2
  return { x: coords[idx]!, y: coords[idx + 1]! }
}

export interface PreparedUnderlay {
  source: CanvasImageSource
  width: number
  height: number
  /** Multiply full-image X by this to land in `source` pixels. */
  coordScaleX: number
  /** Multiply full-image Y by this to land in `source` pixels. */
  coordScaleY: number
}

interface CachedUnderlay extends PreparedUnderlay {
  owned: boolean
}

const preparedCache = new WeakMap<CanvasImageSource, CachedUnderlay>()

interface InflightPrepare {
  destW: number
  destH: number
  promise: Promise<PreparedUnderlay>
}

const inflightPrepare = new WeakMap<CanvasImageSource, InflightPrepare>()

/**
 * Working copy long edge. Large sheets: staged shrink keeps ink art sharper.
 * 16k stays within common GPU limits and keeps linework sharp at max zoom.
 */
const MAX_SOURCE_EDGE = 16384
/** Source tiles stay under typical GPU texture limits. */
const SOURCE_TILE = 4096

function closeOwned(entry: CachedUnderlay | undefined): void {
  if (entry?.owned && entry.source instanceof ImageBitmap) entry.source.close()
}

function covers(
  width: number,
  height: number,
  destW: number,
  destH: number,
): boolean {
  return width + 0.5 >= destW && height + 0.5 >= destH
}

function drawableSize(source: CanvasImageSource): { width: number; height: number } | null {
  if (source instanceof HTMLImageElement) {
    return source.naturalWidth > 0
      ? { width: source.naturalWidth, height: source.naturalHeight }
      : null
  }
  if (source instanceof SVGImageElement) return null
  if ('width' in source && 'height' in source) {
    const width = Number(source.width)
    const height = Number(source.height)
    if (width > 0 && height > 0) return { width, height }
  }
  return null
}

/**
 * Downsample with ~2× steps. One-shot 23k→8k from createImageBitmap looks soft on
 * map ink; halving keeps more detail. Tiles are a fallback and overdraw edges.
 */
async function buildWorkingCopy(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  targetW: number,
  targetH: number,
): Promise<CanvasImageSource> {
  if (targetW >= srcW && targetH >= srcH) return source

  let cur: CanvasImageSource = source
  let curW = srcW
  let curH = srcH
  let owned: ImageBitmap | null = null

  const release = (next: CanvasImageSource) => {
    if (owned && owned !== next) {
      owned.close()
      owned = null
    }
    if (next instanceof ImageBitmap) owned = next
    cur = next
  }

  while (curW > targetW * 2 + 1 || curH > targetH * 2 + 1) {
    const stepW = Math.max(targetW, Math.round(curW / 2))
    const stepH = Math.max(targetH, Math.round(curH / 2))
    const step = await resizeOnce(cur, curW, curH, stepW, stepH)
    release(step)
    curW = stepW
    curH = stepH
    /* Let the boot RAF / UI breathe between heavy mip steps (esp. Safari). */
    await new Promise<void>((r) => requestAnimationFrame(() => r()))
  }

  if (curW !== targetW || curH !== targetH) {
    const final = await resizeOnce(cur, curW, curH, targetW, targetH)
    release(final)
    return final
  }
  return cur
}

async function resizeOnce(
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  targetW: number,
  targetH: number,
): Promise<CanvasImageSource> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(source as ImageBitmapSource, {
        resizeWidth: targetW,
        resizeHeight: targetH,
        resizeQuality: 'high',
      })
      if (bmp.width === targetW && bmp.height === targetH) return bmp
      bmp.close()
    } catch {
      // Fall through to overlapped tiles.
    }
  }

  const canvas = document.createElement('canvas')
  canvas.width = targetW
  canvas.height = targetH
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'

  const scale = Math.min(targetW / srcW, targetH / srcH)
  // Small shrinks: one drawImage is fine. Large: tile to stay under GPU limits.
  if (scale >= 0.5 && srcW <= SOURCE_TILE && srcH <= SOURCE_TILE) {
    ctx.drawImage(source, 0, 0, srcW, srcH, 0, 0, targetW, targetH)
    return canvas
  }

  for (let sy = 0; sy < srcH; sy += SOURCE_TILE) {
    const sh = Math.min(SOURCE_TILE, srcH - sy)
    const y0 = Math.floor((sy * targetH) / srcH)
    const y1 = Math.floor(((sy + sh) * targetH) / srcH)
    let dy = y0
    let dh = Math.max(1, y1 - y0)
    if (sy + sh < srcH) dh += 1
    for (let sx = 0; sx < srcW; sx += SOURCE_TILE) {
      const sw = Math.min(SOURCE_TILE, srcW - sx)
      const x0 = Math.floor((sx * targetW) / srcW)
      const x1 = Math.floor(((sx + sw) * targetW) / srcW)
      let dx = x0
      let dw = Math.max(1, x1 - x0)
      if (sx + sw < srcW) dw += 1
      if (typeof createImageBitmap === 'function') {
        const tile = await createImageBitmap(source as ImageBitmapSource, sx, sy, sw, sh, {
          resizeWidth: dw,
          resizeHeight: dh,
          resizeQuality: 'high',
        })
        try {
          ctx.drawImage(tile, dx, dy)
        } finally {
          tile.close()
        }
      } else {
        ctx.drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh)
      }
    }
  }
  return canvas
}

/**
 * One working bitmap for this image. Later zooms reuse it; nothing is rebuilt.
 */
export async function prepareUnderlaySource(
  source: CanvasImageSource,
  fullWidth: number,
  fullHeight: number,
  destWidth: number,
  destHeight: number,
): Promise<PreparedUnderlay> {
  const destW = Math.max(1, destWidth)
  const destH = Math.max(1, destHeight)
  if (!(fullWidth > 0) || !(fullHeight > 0)) {
    return { source, width: fullWidth, height: fullHeight, coordScaleX: 1, coordScaleY: 1 }
  }

  const cached = preparedCache.get(source)
  if (cached && covers(cached.width, cached.height, destW, destH)) return cached

  const pending = inflightPrepare.get(source)
  if (pending && covers(pending.destW, pending.destH, destW, destH)) return pending.promise

  const actual = drawableSize(source)
  const srcW = actual?.width ?? fullWidth
  const srcH = actual?.height ?? fullHeight
  // Always bake a sharp working copy up to MAX_SOURCE_EDGE (not only the
  // smaller size the current sheet bake asks for — that locked in a soft mip).
  const srcLong = Math.max(srcW, srcH)
  const targetLong = Math.min(srcLong, MAX_SOURCE_EDGE)
  const scale = targetLong / srcLong
  let targetW = Math.max(1, Math.round(srcW * scale))
  let targetH = Math.max(1, Math.round(srcH * scale))
  if (targetW >= srcW && targetH >= srcH) {
    const asIs: PreparedUnderlay = {
      source,
      width: srcW,
      height: srcH,
      coordScaleX: srcW / fullWidth,
      coordScaleY: srcH / fullHeight,
    }
    return asIs
  }

  const promise = (async () => {
    const copy = await buildWorkingCopy(source, srcW, srcH, targetW, targetH)
    const copyW = copy instanceof HTMLCanvasElement || copy instanceof ImageBitmap ? copy.width : targetW
    const copyH = copy instanceof HTMLCanvasElement || copy instanceof ImageBitmap ? copy.height : targetH
    const prepared: CachedUnderlay = {
      source: copy,
      width: copyW,
      height: copyH,
      coordScaleX: copyW / fullWidth,
      coordScaleY: copyH / fullHeight,
      owned: copy instanceof ImageBitmap,
    }
    const previous = preparedCache.get(source)
    if (previous && covers(previous.width, previous.height, prepared.width, prepared.height)) {
      return previous
    }
    if (previous && previous.source !== prepared.source) closeOwned(previous)
    preparedCache.set(source, prepared)
    return prepared
  })()
  inflightPrepare.set(source, { destW: targetW, destH: targetH, promise })
  try {
    return await promise
  } finally {
    if (inflightPrepare.get(source)?.promise === promise) inflightPrepare.delete(source)
  }
}

/**
 * Draw `img` warped so mesh src (image px) lands on mesh dst (hex-local),
 * then shifted by (originX, originY) in canvas space.
 * origin = hex field origin where hex-local (0,0) is drawn.
 * `coordScaleX/Y` map full-image mesh coords into `img` when `img` is a mip.
 */
export async function drawWarpedImage(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource,
  mesh: WarpMesh,
  originX: number,
  originY: number,
  coordScaleX = 1,
  coordScaleY = 1,
  onRow?: (done: number, total: number) => void,
): Promise<void> {
  const { cols, rows, src, dst } = mesh
  if (cols < 2 || rows < 2) return
  if (src.length < cols * rows * 2 || dst.length < cols * rows * 2) return

  ctx.save()
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'

  const rowCount = rows - 1
  for (let j = 0; j < rowCount; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const s00 = meshPoint(src, cols, i, j)
      const s10 = meshPoint(src, cols, i + 1, j)
      const s01 = meshPoint(src, cols, i, j + 1)
      const s11 = meshPoint(src, cols, i + 1, j + 1)
      s00.x *= coordScaleX
      s00.y *= coordScaleY
      s10.x *= coordScaleX
      s10.y *= coordScaleY
      s01.x *= coordScaleX
      s01.y *= coordScaleY
      s11.x *= coordScaleX
      s11.y *= coordScaleY
      const d00 = meshPoint(dst, cols, i, j)
      const d10 = meshPoint(dst, cols, i + 1, j)
      const d01 = meshPoint(dst, cols, i, j + 1)
      const d11 = meshPoint(dst, cols, i + 1, j + 1)

      // Two triangles: (00,10,11) and (00,11,01)
      drawTexturedTriangle(
        ctx,
        img,
        s00.x,
        s00.y,
        s10.x,
        s10.y,
        s11.x,
        s11.y,
        originX + d00.x,
        originY + d00.y,
        originX + d10.x,
        originY + d10.y,
        originX + d11.x,
        originY + d11.y,
      )
      drawTexturedTriangle(
        ctx,
        img,
        s00.x,
        s00.y,
        s11.x,
        s11.y,
        s01.x,
        s01.y,
        originX + d00.x,
        originY + d00.y,
        originX + d11.x,
        originY + d11.y,
        originX + d01.x,
        originY + d01.y,
      )
    }
    onRow?.(j + 1, rowCount)
    if (onRow && j + 1 < rowCount) await new Promise((resolve) => setTimeout(resolve, 0))
  }
  ctx.restore()
}

/**
 * Affine-texture a triangle. Based on the standard canvas triangle mapping trick:
 * transform so destination triangle maps from unit source triangle over the image crop.
 */
function drawTexturedTriangle(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource,
  sx0: number,
  sy0: number,
  sx1: number,
  sy1: number,
  sx2: number,
  sy2: number,
  dx0: number,
  dy0: number,
  dx1: number,
  dy1: number,
  dx2: number,
  dy2: number,
): void {
  // Skip degenerate
  const sArea = (sx1 - sx0) * (sy2 - sy0) - (sx2 - sx0) * (sy1 - sy0)
  const dArea = (dx1 - dx0) * (dy2 - dy0) - (dx2 - dx0) * (dy1 - dy0)
  if (Math.abs(sArea) < 1e-6 || Math.abs(dArea) < 1e-6) return

  // Overlap the clip by a fraction of a device pixel so shared edges do not
  // leave a hairline of the background between triangles.
  const m = ctx.getTransform()
  const device = Math.hypot(m.a, m.b) || 1
  const outset = 0.85 / device
  const cx = (dx0 + dx1 + dx2) / 3
  const cy = (dy0 + dy1 + dy2) / 3
  const push = (x: number, y: number) => {
    const dx = x - cx
    const dy = y - cy
    const len = Math.hypot(dx, dy) || 1
    return { x: x + (dx / len) * outset, y: y + (dy / len) * outset }
  }
  const p0 = push(dx0, dy0)
  const p1 = push(dx1, dy1)
  const p2 = push(dx2, dy2)
  dx0 = p0.x
  dy0 = p0.y
  dx1 = p1.x
  dy1 = p1.y
  dx2 = p2.x
  dy2 = p2.y

  ctx.save()
  ctx.beginPath()
  ctx.moveTo(dx0, dy0)
  ctx.lineTo(dx1, dy1)
  ctx.lineTo(dx2, dy2)
  ctx.closePath()
  ctx.clip()

  // Pad the crop so the edge filter sees neighboring texels, not empty pixels.
  // That empty sample is what drew the thin seams between cells.
  const pad = 2
  const cropX = Math.floor(Math.min(sx0, sx1, sx2)) - pad
  const cropY = Math.floor(Math.min(sy0, sy1, sy2)) - pad
  const cropR = Math.ceil(Math.max(sx0, sx1, sx2)) + pad
  const cropB = Math.ceil(Math.max(sy0, sy1, sy2)) + pad
  const cropW = Math.max(1, cropR - cropX)
  const cropH = Math.max(1, cropB - cropY)
  sx0 -= cropX
  sy0 -= cropY
  sx1 -= cropX
  sy1 -= cropY
  sx2 -= cropX
  sy2 -= cropY

  // Solve affine: [dx]   [a c e] [sx]
  //               [dy] = [b d f] [sy]
  //               [1 ]   [0 0 1] [1 ]
  // from the three corners.
  const denom =
    sx0 * (sy1 - sy2) + sx1 * (sy2 - sy0) + sx2 * (sy0 - sy1)
  if (Math.abs(denom) < 1e-9) {
    ctx.restore()
    return
  }

  const a = (dx0 * (sy1 - sy2) + dx1 * (sy2 - sy0) + dx2 * (sy0 - sy1)) / denom
  const b = (dy0 * (sy1 - sy2) + dy1 * (sy2 - sy0) + dy2 * (sy0 - sy1)) / denom
  const c = (dx0 * (sx2 - sx1) + dx1 * (sx0 - sx2) + dx2 * (sx1 - sx0)) / denom
  const d = (dy0 * (sx2 - sx1) + dy1 * (sx0 - sx2) + dy2 * (sx1 - sx0)) / denom
  const e =
    (dx0 * (sx1 * sy2 - sx2 * sy1) +
      dx1 * (sx2 * sy0 - sx0 * sy2) +
      dx2 * (sx0 * sy1 - sx1 * sy0)) /
    denom
  const f =
    (dy0 * (sx1 * sy2 - sx2 * sy1) +
      dy1 * (sx2 * sy0 - sx0 * sy2) +
      dy2 * (sx0 * sy1 - sx1 * sy0)) /
    denom

  // Multiply into current CTM (keeps DPR / scene scale).
  ctx.transform(a, b, c, d, e, f)
  ctx.drawImage(img, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH)
  ctx.restore()
}

/** Apply 3×3 row-major homography: image → hex-local. */
export function applyHomography(
  H: number[],
  x: number,
  y: number,
): { x: number; y: number } {
  const a = H[0]!,
    b = H[1]!,
    c = H[2]!,
    d = H[3]!,
    e = H[4]!,
    f = H[5]!,
    g = H[6]!,
    h = H[7]!,
    i = H[8]!
  const w = g * x + h * y + i
  if (!(Math.abs(w) > 1e-12)) return { x: 0, y: 0 }
  return { x: (a * x + b * y + c) / w, y: (d * x + e * y + f) / w }
}

/**
 * Build a regular image→hex-local mesh from a 3×3 perspective matrix.
 * Used when only `perspective` is present (no pre-baked TPS mesh).
 */
export function meshFromPerspective(
  H: number[],
  imageWidth: number,
  imageHeight: number,
  cols = 16,
  rows = 12,
): WarpMesh {
  const src: number[] = []
  const dst: number[] = []
  for (let j = 0; j < rows; j++) {
    const v = j / (rows - 1)
    for (let i = 0; i < cols; i++) {
      const u = i / (cols - 1)
      const ix = u * imageWidth
      const iy = v * imageHeight
      const p = applyHomography(H, ix, iy)
      src.push(ix, iy)
      dst.push(p.x, p.y)
    }
  }
  return { cols, rows, src, dst }
}

export function isWarpMesh(raw: unknown): raw is WarpMesh {
  if (!raw || typeof raw !== 'object') return false
  const o = raw as Record<string, unknown>
  return (
    typeof o.cols === 'number' &&
    typeof o.rows === 'number' &&
    Array.isArray(o.src) &&
    Array.isArray(o.dst) &&
    o.cols >= 2 &&
    o.rows >= 2 &&
    o.src.length >= o.cols * o.rows * 2 &&
    o.dst.length >= o.cols * o.rows * 2
  )
}
