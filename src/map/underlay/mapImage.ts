/**
 * Built-in underlay presets (served from `public/`).
 * Master W×H must match calibration.json (5120×2976).
 */
export interface UnderlayPreset {
  id: string
  label: string
  url: string
}

export const UNDERLAY_PRESETS: UnderlayPreset[] = [
  { id: 'map-webp', label: 'Map (Карта)', url: '/map/map.webp?v=31' },
]

/** Game underlay — lossless WebP from Файлы/Карта/map.jpg, long edge 5120. */
export const DEFAULT_MAP_IMAGE_URL = UNDERLAY_PRESETS[0]!.url

/** Same sheet if the cache-busted URL fails. */
export const FALLBACK_MAP_IMAGE_URL = '/map/map.webp'

/** No alternate sheets shipped. */
export const SECONDARY_FALLBACK_MAP_IMAGE_URL = '/map/map.webp'

/**
 * Optional cap used only by fast-underlay mode.
 * Full quality (default) never applies this — prefer lag over silent downscale.
 */
export const FAST_MAP_TEXTURE_EDGE = 4096

/** Safari/iOS soft cap; calib is retargeted when applied. */
export const WEBKIT_MAP_TEXTURE_EDGE = 8192

function isWebKitUnderlayCap(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent
  if (/iPhone|iPad|iPod/i.test(ua)) return true
  return /Safari/i.test(ua) && !/Chrome|CriOS|Chromium|Edg|Android/i.test(ua)
}

/**
 * Additional tile URLs (loaded one-by-one). Put files in `public/map/` and list
 * them here when splitting a huge source into tiles.
 */
export const MAP_TILE_URLS: string[] = []

export type MapLayerMode = 'both' | 'map' | 'grid'

export interface MapImageAlign {
  /**
   * Horizontal underlay scale vs hex field.
   * With fitWidth: multiplier on (fieldWidth / imageWidth); without: canvas-px per image-px.
   */
  scaleX: number
  /**
   * Vertical underlay scale (independent of scaleX — fixes printed-grid aspect drift).
   * Same units as scaleX.
   */
  scaleY: number
  offsetX: number
  offsetY: number
  /**
   * Affine shear: canvas Δx from image y (`local_x += shearX * iy`).
   * Corrects mild scan tilt / non-orthogonal printed grid.
   */
  shearX?: number
  /**
   * Affine shear: canvas Δy from image x (`local_y += shearY * ix`).
   */
  shearY?: number
  /**
   * 3×3 row-major homography: image px → hex-local (axialToPixel space).
   * Used when `warpMesh` is absent; Canvas draws a subdivided approximation.
   */
  perspective?: number[]
  /**
   * Inverse of `perspective` (hex-local → image). Optional; for 2-point calib.
   */
  perspectiveInv?: number[]
  /**
   * Baked TPS/mesh warp: image control points → hex-local. Preferred over
   * affine/perspective when present (pins corners + mids + center).
   */
  warpMesh?: {
    cols: number
    rows: number
    src: number[]
    dst: number[]
  }
  /**
   * When true, underlay width matches hex field width (calibration vs grid).
   * Independent of viewport framing (Whole map / Fit width).
   * Manual scaleX/Y or 2-point calib turn this off (fit is a starting point only).
   */
  fitWidth: boolean
}

export interface MapImageLoadOptions {
  /**
   * When true, may downscale to FAST_MAP_TEXTURE_EDGE for GPU/memory.
   * Default false = keep natural pixels (master quality).
   */
  fast?: boolean
  /** 0..1 for this image: file bytes, then decode. */
  onProgress?: (fraction: number) => void
}

export interface LoadedMapImage {
  /** Drawable source — HTMLImageElement at natural size unless `fast` downscaled. */
  source: CanvasImageSource
  /** Pixel size of `source` (natural unless fast-downscaled). */
  naturalWidth: number
  naturalHeight: number
  /** True only when optional fast mode resized the bitmap. */
  downscaled: boolean
  url: string
}

function imageFromBlob(blob: Blob, url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(blob)
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => {
      URL.revokeObjectURL(objectUrl)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      reject(new Error(`Could not load map: ${url}`))
    }
    img.src = objectUrl
  })
}

/** Download with byte progress, then decode. `onDownload` is 0..1 of the file. */
async function loadHtmlImage(
  url: string,
  onDownload?: (fraction: number) => void,
): Promise<HTMLImageElement> {
  const res = await fetch(url)
  if (!res.ok || !res.body) throw new Error(`Could not load map: ${url}`)
  const total = Number(res.headers.get('content-length')) || 0
  const reader = res.body.getReader()
  const chunks: BlobPart[] = []
  let received = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    chunks.push(value)
    received += value.byteLength
    if (total > 0) onDownload?.(Math.min(1, received / total))
  }
  onDownload?.(1)
  return imageFromBlob(new Blob(chunks), url)
}

/**
 * Prefer ImageBitmap for repeated canvas draws (warp triangles / underlay cache).
 * Falls back to the original source when createImageBitmap is unavailable.
 * Never resizes — full natural pixels unless the caller already downscaled.
 */
export async function toDrawableBitmap(
  source: CanvasImageSource,
): Promise<CanvasImageSource> {
  if (typeof createImageBitmap !== 'function') return source
  try {
    return await createImageBitmap(source as ImageBitmapSource)
  } catch {
    return source
  }
}

/**
 * Optional downscale for fast underlay. Not used by default.
 * Returns the original image when already within maxEdge.
 */
export function limitTextureSize(
  img: HTMLImageElement,
  maxEdge = FAST_MAP_TEXTURE_EDGE,
): { source: CanvasImageSource; width: number; height: number; downscaled: boolean } {
  const w = img.naturalWidth
  const h = img.naturalHeight
  const edge = Math.max(w, h)
  if (edge <= maxEdge) {
    return { source: img, width: w, height: h, downscaled: false }
  }
  const scale = maxEdge / edge
  const tw = Math.max(1, Math.round(w * scale))
  const th = Math.max(1, Math.round(h * scale))
  const canvas = document.createElement('canvas')
  canvas.width = tw
  canvas.height = th
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    return { source: img, width: w, height: h, downscaled: false }
  }
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, tw, th)
  return { source: canvas, width: tw, height: th, downscaled: true }
}

function textureCap(fast: boolean): number | null {
  if (fast) return FAST_MAP_TEXTURE_EDGE
  if (isWebKitUnderlayCap()) return WEBKIT_MAP_TEXTURE_EDGE
  return null
}

/** Load one map URL at natural resolution unless `options.fast` / WebKit cap applies. */
export async function loadMapImage(
  url: string,
  options: MapImageLoadOptions = {},
): Promise<LoadedMapImage> {
  const report = options.onProgress
  const img = await loadHtmlImage(url, (loaded) => report?.(loaded * 0.62))
  report?.(0.62)
  const cap = textureCap(!!options.fast)
  if (cap) {
    const limited = limitTextureSize(img, cap)
    const source = await toDrawableBitmap(limited.source)
    report?.(1)
    return {
      source,
      naturalWidth: limited.width,
      naturalHeight: limited.height,
      downscaled: limited.downscaled,
      url,
    }
  }
  const source = await toDrawableBitmap(img)
  report?.(1)
  return {
    source,
    naturalWidth: img.naturalWidth,
    naturalHeight: img.naturalHeight,
    downscaled: false,
    url,
  }
}

const PRIMARY_FALLBACK_CHAIN = [
  FALLBACK_MAP_IMAGE_URL,
  SECONDARY_FALLBACK_MAP_IMAGE_URL,
] as const

/**
 * Load primary map, then optional tiles sequentially (never all at once).
 */
export async function loadMapImagesProgressive(
  primaryUrl = DEFAULT_MAP_IMAGE_URL,
  tileUrls: string[] = MAP_TILE_URLS,
  onProgress?: (loaded: LoadedMapImage, index: number, total: number) => void,
  options: MapImageLoadOptions = {},
): Promise<LoadedMapImage[]> {
  const urls = [primaryUrl, ...tileUrls]
  const results: LoadedMapImage[] = []
  const fallbacks = [...PRIMARY_FALLBACK_CHAIN] as const

  for (let i = 0; i < urls.length; i++) {
    const url = urls[i]!
    try {
      const loaded = await loadMapImage(url, {
        ...options,
        onProgress: options.onProgress
          ? (fraction) => options.onProgress!((i + fraction) / urls.length)
          : undefined,
      })
      results.push(loaded)
      onProgress?.(loaded, i, urls.length)
    } catch (err) {
      if (i === 0) {
        let recovered: LoadedMapImage | null = null
        for (const fallbackUrl of fallbacks) {
          if (fallbackUrl === primaryUrl) continue
          try {
            recovered = await loadMapImage(fallbackUrl, {
              ...options,
              onProgress: options.onProgress
                ? (fraction) => options.onProgress!((i + fraction) / urls.length)
                : undefined,
            })
            break
          } catch {
            // try next fallback
          }
        }
        if (recovered) {
          results.push(recovered)
          onProgress?.(recovered, i, urls.length)
          continue
        }
        throw err
      }
      console.warn(err)
    }
  }

  return results
}
