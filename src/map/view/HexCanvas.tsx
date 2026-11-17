import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react'
import { HEX_SIZE, effectiveUnderlayScales } from '../underlay/calibrate'
import { hexPastSheet, visibleSheetHexSpan } from '../underlay/sheetSpan'
import { WEATHER_LABELS, unitRemaining, type MoveOverlay } from '../../game/move'
import { SIDE_COLORS, unitById } from '../../game/roster'
import { equipmentById } from '../../game/equipment'
import { tokenDef } from '../../game/tokens'
import {
  UNIT_DRAG_MIME,
  currentUnitDrag,
  endUnitDrag,
  parseUnitDragPayload,
  subscribeUnitDrag,
} from '../../game/unitDrag'
import { axialToPixel, hexCorners, nearestHexEdge, oddqNeighbors, pixelToAxial, sharedSideCorners } from '../../hex/math'
import { getTerrain, inBounds, sideBetween } from '../model/map'
import {
  type LoadedMapImage,
  type MapImageAlign,
  type MapLayerMode,
} from '../underlay/mapImage'
import {
  drawWarpedImage,
  isWarpMesh,
  meshFromPerspective,
  prepareUnderlaySource,
} from '../underlay/warp'
import { buildVertexLayout, type VertexPin } from '../underlay/vertexPins'
import {
  HEX_SIDE_LABELS,
  HEX_SIDE_COLORS,
  TERRAIN_LABELS,
  TERRAIN_COLORS,
  type HexSideKind,
  type MapData,
  type Terrain,
  type ViewportFitMode,
} from '../model/types'
import {
  CHIP_FRAME,
  CHIP_FRAME_PANEL,
  CHIP_FRAME_REF,
  chipFrameBorderScale,
  chipFrameEdge,
  chipFrameStroke,
  type ChipFrameTone,
} from '../../game/chipFrame'
import { counterFontCss, drawCounterOpDigit, drawCounterStats, ensureCounterArt } from '../../game/counterFont'

const PADDING = 24
/** Floor for the whole-sheet overview only. Normal zoom cannot go below screen width. */
const MIN_VIEW_SCALE = 0.05
const MAX_VIEW_SCALE = 4

export type CanvasTool = 'paint' | 'pan' | 'points'

/** User dots and the even hex grid calculated from them, in hex-local pixels. */
export interface PointBrushOverlay {
  points: { id: number; x: number; y: number }[]
  hexes: { x: number; y: number }[][]
}

/** 2-point underlay calibration: map clicks then matching overlay hexes. */
export type CalibPhase = 'map1' | 'map2' | 'hex1' | 'hex2'

export interface CalibMapClick {
  /** Canvas-local coords (relative to hex origin, same as axialToPixel). */
  x: number
  y: number
}

export interface CalibSessionMarkers {
  map1?: CalibMapClick | null
  map2?: CalibMapClick | null
  hex1?: { q: number; r: number } | null
  hex2?: { q: number; r: number } | null
}

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

interface HexCanvasProps {
  map: MapData
  /** Forces counter art to repaint after persisted AP/OP definitions change. */
  counterRevision?: number
  selectedTerrain: Terrain
  /**
   * Which terrain fills to show. `null` = all terrains including field.
   * A set means only those types (multi-select filter in Both/Grid).
   */
  visibleTerrains?: ReadonlySet<Terrain> | null
  /**
   * Which side marks to show. `null` = rivers and bridges.
   * A set means only those kinds.
   */
  visibleSides?: ReadonlySet<HexSideKind> | null
  hover: { q: number; r: number } | null
  onHover: (hex: { q: number; r: number } | null) => void
  onPaint: (q: number, r: number) => void
  mapImages?: LoadedMapImage[]
  layerMode?: MapLayerMode
  align?: MapImageAlign
  /** Opacity of terrain fill when both map and grid are shown (0–1). */
  gridOpacity?: number
  /** Controlled scene zoom (pinch / ctrl+wheel). */
  viewScale?: number
  /** Called when view zoom changes (pinch / ctrl+wheel / fit). */
  onViewScaleChange?: (scale: number) => void
  /** Active tool: paint brush or hand (pan). */
  tool?: CanvasTool
  /**
   * Viewport framing of the map sheet:
   * - contain: entire sheet visible (overview; may be narrower than the screen)
   * - width: sheet width equals the viewport — the minimum working size
   * - free: manual zoom at or above screen width; no auto-refit on resize
   */
  viewportFit?: ViewportFitMode
  /** Fired when the user leaves an auto-fit mode (pinch / manual zoom). */
  onViewportFitChange?: (mode: ViewportFitMode) => void
  /** Sheet-width scale for the current viewport. This is the zoom floor. */
  onWidthFitScaleChange?: (scale: number) => void
  /** Active 2-point calibration step (disables paint). */
  calibPhase?: CalibPhase | null
  /** Markers for in-progress calibration. */
  calibMarkers?: CalibSessionMarkers
  /** Printed-grid click in canvas-local space (map1 / map2). */
  onCalibMapClick?: (point: CalibMapClick) => void
  /** Overlay hex pick (hex1 / hex2). */
  onCalibHexClick?: (hex: { q: number; r: number }) => void
  /**
   * Hex-corner handles. While set, the regular grid is hidden and these
   * corners (and the edges between them) can be dragged onto the print.
   */
  vertexPins?: VertexPin[] | null
  onVertexPin?: (id: number, x: number, y: number) => void
  /**
   * Points brush. While set, the game grid is hidden and these dots plus the
   * calculated even hexes are drawn on the print.
   */
  pointBrush?: PointBrushOverlay | null
  /** Click on the print while the points brush is active (hex-local). */
  onPointBrush?: (point: CalibMapClick) => void
  /**
   * Double-click a hex (paint tool, not calibrating) → open terrain picker.
   * `clientX`/`clientY` are viewport coords for anchoring a popover.
   */
  onDoubleClickHex?: (hex: { q: number; r: number }, clientX: number, clientY: number) => void
  /** Hex whose borders can be marked. The border is drawn, not the hex fill. */
  sideAnchor?: { q: number; r: number } | null
  /** River/bridge brush is on: double-click does not open the terrain menu. */
  sideMode?: boolean
  /** Which mark the brush will toggle on the hovered border. */
  sideKind?: HexSideKind | null
  /** Neighbor across the border currently under the pointer. */
  sideHover?: { q: number; r: number } | null
  /** Fired when the pointer moves onto another border of the selected hex. */
  onSideHover?: (neighbor: { q: number; r: number } | null) => void
  /** Click a border of the selected hex to toggle the current mark. */
  onSideEdge?: (anchor: { q: number; r: number }, neighbor: { q: number; r: number }) => void
  /** A counter is armed: clicks place it, and double-click does not open the terrain menu. */
  unitMode?: boolean
  /** Roster id of the armed counter. Its chip gets a gold edge. */
  armedUnitId?: string | null
  /** Movement: clicks step a piece, and double-click does not open the terrain menu. */
  moveMode?: boolean
  /** Reachable hexes, enemy zones, and the path under the pointer. */
  moveOverlay?: MoveOverlay | null
  /** Counter march request. HexCanvas runs a smooth rAF; call onMoveAnimComplete when done. */
  moveAnim?: MoveAnim | null
  /** Fired once after the counter finishes sliding to the last hex. */
  onMoveAnimComplete?: () => void
  /** Drop a roster counter from the tray onto a hex. */
  onDropUnit?: (id: string, q: number, r: number, step: 0 | 1) => void
  /** Fired after the underlay has been painted onto the sheet. */
  onSheetReady?: () => void
  /** 0..1 while the underlay bitmap is prepared and painted. */
  onSheetProgress?: (fraction: number) => void
}

/** Counter height in sheet pixels — matches drawUnits. */
export function counterSheetHeight(): number {
  return HEX_SIZE * Math.sqrt(3) * 0.92
}

/** March request. `path` includes the start hex. Progress is driven inside HexCanvas. */
export type MoveAnim = {
  id: string
  step: 0 | 1
  path: readonly { q: number; r: number }[]
  /** Change to restart a march even if path looks the same. */
  nonce: number
}

function easeInOutSine(t: number): number {
  return 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, t)))
}

/** Constant-speed glide between hex centers, with a light hop on each step. */
function pointAlongHexPath(
  path: readonly { q: number; r: number }[],
  progress: number,
): { x: number; y: number } {
  if (path.length === 0) return { x: 0, y: 0 }
  if (path.length === 1 || progress <= 0) {
    return axialToPixel(path[0]!.q, path[0]!.r, HEX_SIZE)
  }
  if (progress >= 1) {
    const last = path[path.length - 1]!
    return axialToPixel(last.q, last.r, HEX_SIZE)
  }
  const segments = path.length - 1
  const f = progress * segments
  const index = Math.min(segments - 1, Math.floor(f))
  const u = f - index
  const a = axialToPixel(path[index]!.q, path[index]!.r, HEX_SIZE)
  const b = axialToPixel(path[index + 1]!.q, path[index + 1]!.r, HEX_SIZE)
  const hop = Math.sin(u * Math.PI) * HEX_SIZE * 0.1
  return {
    x: a.x + (b.x - a.x) * u,
    y: a.y + (b.y - a.y) * u - hop,
  }
}

function clampViewScale(n: number, floor = MIN_VIEW_SCALE): number {
  return Math.min(MAX_VIEW_SCALE, Math.max(floor, n))
}

/** Flat-top odd-q center extents without O(W×H) scan. */
function oddqCenterExtents(map: MapData): { minX: number; maxX: number; minY: number; maxY: number } {
  const minX = 0
  const maxX = map.width <= 1 ? 0 : HEX_SIZE * 1.5 * (map.width - 1)
  const minY = 0
  const oddBump = map.width > 1 ? 0.5 : 0
  const maxY = HEX_SIZE * Math.sqrt(3) * (map.height - 1 + oddBump)
  return { minX, maxX, minY, maxY }
}

export function mapPixelSize(map: MapData): {
  width: number
  height: number
  originX: number
  originY: number
} {
  const { minX, maxX, minY, maxY } = oddqCenterExtents(map)
  const originX = PADDING - minX + HEX_SIZE
  const originY = PADDING - minY + HEX_SIZE
  const width = maxX - minX + HEX_SIZE * 2 + PADDING * 2
  const height = maxY - minY + HEX_SIZE * 2 + PADDING * 2
  return { width, height, originX, originY }
}

/** Hex field bounding box in canvas pixels (centers ± hex size). */
function hexFieldBounds(
  map: MapData,
  originX: number,
  originY: number,
): Rect {
  const { minX, maxX, minY, maxY } = oddqCenterExtents(map)
  return {
    x: minX + originX - HEX_SIZE,
    y: minY + originY - HEX_SIZE,
    width: maxX - minX + HEX_SIZE * 2,
    height: maxY - minY + HEX_SIZE * 2,
  }
}

/** Layout-pixel margin around a hex so the stroke and miter stay inside the chip. */
const HOVER_PAD = HEX_SIZE + 6

function sameCell(
  a: { q: number; r: number } | null,
  b: { q: number; r: number } | null,
): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.q === b.q && a.r === b.r
}

type EdgePoint = { x: number; y: number }

/** `from` and `to` are 0..1 along the full border. River uses the whole strip, bridge the middle half. */
function strokeEdgePortion(
  ctx: CanvasRenderingContext2D,
  a: EdgePoint,
  b: EdgePoint,
  originX: number,
  originY: number,
  from: number,
  to: number,
) {
  ctx.beginPath()
  ctx.moveTo(a.x + (b.x - a.x) * from + originX, a.y + (b.y - a.y) * from + originY)
  ctx.lineTo(a.x + (b.x - a.x) * to + originX, a.y + (b.y - a.y) * to + originY)
  ctx.stroke()
}

function strokeRiver(
  ctx: CanvasRenderingContext2D,
  a: EdgePoint,
  b: EdgePoint,
  originX: number,
  originY: number,
  emphasis: 'full' | 'dim' = 'full',
) {
  ctx.save()
  ctx.lineCap = 'butt'
  ctx.globalAlpha = emphasis === 'dim' ? 0.22 : 1
  ctx.strokeStyle = HEX_SIDE_COLORS.river
  ctx.lineWidth = emphasis === 'dim' ? 4 : 6.5
  strokeEdgePortion(ctx, a, b, originX, originY, 0.02, 0.98)
  ctx.restore()
}

function strokeBridge(
  ctx: CanvasRenderingContext2D,
  a: EdgePoint,
  b: EdgePoint,
  originX: number,
  originY: number,
  emphasis: 'full' | 'dim' = 'full',
) {
  ctx.save()
  ctx.lineCap = 'butt'
  ctx.globalAlpha = emphasis === 'dim' ? 0.22 : 1
  ctx.strokeStyle = '#6b5a42'
  ctx.lineWidth = emphasis === 'dim' ? 5 : 8
  strokeEdgePortion(ctx, a, b, originX, originY, 0.25, 0.75)
  ctx.strokeStyle = HEX_SIDE_COLORS.bridge
  ctx.lineWidth = emphasis === 'dim' ? 2.5 : 4
  strokeEdgePortion(ctx, a, b, originX, originY, 0.25, 0.75)
  ctx.restore()
}

/** Pointer must be this close to a border before that border can be marked. */
const EDGE_HIT_DISTANCE = HEX_SIZE * 0.42

function drawAnchorEdges(
  ctx: CanvasRenderingContext2D,
  anchor: { q: number; r: number },
  originX: number,
  originY: number,
  map: MapData,
) {
  ctx.save()
  ctx.lineCap = 'butt'
  ctx.setLineDash([])
  ctx.strokeStyle = 'rgba(226, 193, 107, 0.45)'
  ctx.lineWidth = 1.25
  for (const neighbor of oddqNeighbors(anchor.q, anchor.r)) {
    if (!inBounds(map, neighbor.q, neighbor.r)) continue
    const [p, c] = sharedSideCorners(anchor.q, anchor.r, neighbor.q, neighbor.r, HEX_SIZE)
    strokeEdgePortion(ctx, p, c, originX, originY, 0.04, 0.96)
  }
  ctx.restore()
}

const counterSprites = new Map<string, HTMLImageElement>()

/** Original counter art from public/units. Null until the file has loaded. */
function counterSprite(id: string, step: 0 | 1, onLoad: () => void): HTMLImageElement | null {
  const key = `${id}-${step}`
  let img = counterSprites.get(key)
  if (!img) {
    img = new Image()
    img.decoding = 'async'
    img.onload = onLoad
    img.src = `/units/${key}.webp`
    counterSprites.set(key, img)
  }
  return img.complete && img.naturalWidth > 0 ? img : null
}

const markSprites = new Map<string, HTMLImageElement>()

function markSprite(src: string, onLoad: () => void): HTMLImageElement | null {
  let img = markSprites.get(src)
  if (!img) {
    img = new Image()
    img.decoding = 'async'
    img.onload = onLoad
    img.src = src
    markSprites.set(src, img)
  }
  return img.complete && img.naturalWidth > 0 ? img : null
}

function chipFrameMetrics(w: number, h: number, tone: ChipFrameTone = 'idle') {
  const scale = Math.min(w, h) / CHIP_FRAME_REF
  const b = Math.max(0.35, CHIP_FRAME.borderPx * scale * chipFrameBorderScale(tone))
  const rad = Math.min(Math.min(w, h) / 2, CHIP_FRAME.radiusPx * scale)
  const depth = Math.max(0.4, CHIP_FRAME.depthPx * scale)
  const shadowBlur = Math.max(0.8, CHIP_FRAME.shadowBlurPx * scale)
  return { b, rad, depth, shadowBlur }
}

/** Full inset edge matching the tray face outline. */
function drawSoftFrame(
  ctx: CanvasRenderingContext2D,
  left: number,
  top: number,
  w: number,
  h: number,
  tone: ChipFrameTone = 'idle',
) {
  const { b, rad } = chipFrameMetrics(w, h, tone)
  ctx.save()
  ctx.strokeStyle = chipFrameStroke(tone)
  ctx.lineWidth = b
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.roundRect(
    left + b / 2,
    top + b / 2,
    Math.max(1, w - b),
    Math.max(1, h - b),
    Math.max(0, rad - b / 2),
  )
  ctx.stroke()

  const bevel = Math.max(0.25, b * 0.62)
  const inset = Math.max(b, 0.45)
  ctx.lineWidth = bevel
  ctx.lineCap = 'round'
  ctx.strokeStyle = CHIP_FRAME.highlight
  ctx.beginPath()
  ctx.moveTo(left + rad, top + inset)
  ctx.lineTo(left + w - rad, top + inset)
  ctx.moveTo(left + inset, top + rad)
  ctx.lineTo(left + inset, top + h - rad)
  ctx.stroke()

  ctx.strokeStyle = CHIP_FRAME.shade
  ctx.beginPath()
  ctx.moveTo(left + rad, top + h - inset)
  ctx.lineTo(left + w - rad, top + h - inset)
  ctx.moveTo(left + w - inset, top + rad)
  ctx.lineTo(left + w - inset, top + h - rad)
  ctx.stroke()
  ctx.restore()
}

/** Full-size sprite clipped to the printed counter shape, then a shared edge. */
function drawThickSprite(
  ctx: CanvasRenderingContext2D,
  sprite: HTMLImageElement,
  left: number,
  top: number,
  w: number,
  h: number,
  opts?: { alpha?: number; frame?: ChipFrameTone },
) {
  const alpha = opts?.alpha ?? 1
  const tone = opts?.frame
  const metrics = tone ? chipFrameMetrics(w, h, tone) : null
  const rad = metrics?.rad ?? 0

  ctx.save()
  ctx.globalAlpha = alpha
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  if (tone) {
    const depth = metrics!.depth
    ctx.save()
    ctx.shadowColor = CHIP_FRAME.shadow
    ctx.shadowBlur = metrics!.shadowBlur
    ctx.shadowOffsetX = depth * 0.7
    ctx.shadowOffsetY = depth * 1.15
    ctx.fillStyle = chipFrameEdge(tone)
    ctx.beginPath()
    ctx.roundRect(left + depth * 0.55, top + depth * 0.8, w, h, rad)
    ctx.fill()
    ctx.restore()

    ctx.save()
    ctx.beginPath()
    ctx.roundRect(left, top, w, h, rad)
    ctx.clip()
    ctx.fillStyle = CHIP_FRAME_PANEL
    ctx.fill()
    ctx.drawImage(sprite, left, top, w, h)
    ctx.restore()
    drawSoftFrame(ctx, left, top, w, h, tone)
  } else {
    ctx.drawImage(sprite, left, top, w, h)
  }
  ctx.restore()
}

function drawTokens(
  ctx: CanvasRenderingContext2D,
  map: MapData,
  originX: number,
  originY: number,
  onLoad: () => void,
) {
  const tokens = map.tokens
  if (!tokens?.length) return
  const size = HEX_SIZE * 0.72
  // Group by hex for slight fan-out when several sit on one cell.
  const byHex = new Map<string, typeof tokens>()
  for (const tok of tokens) {
    const k = `${tok.q},${tok.r}`
    const list = byHex.get(k)
    if (list) list.push(tok)
    else byHex.set(k, [tok])
  }
  for (const group of byHex.values()) {
    group.forEach((tok, index) => {
      const def = tokenDef(tok.kind)
      if (!def) return
      const sprite = markSprite(def.src, onLoad)
      if (!sprite) return
      const { x, y } = axialToPixel(tok.q, tok.r, HEX_SIZE)
      const fan = (index - (group.length - 1) / 2) * (size * 0.35)
      const ox = tok.unitId ? HEX_SIZE * 0.42 : fan
      const oy = tok.unitId ? -HEX_SIZE * 0.35 : fan * 0.2
      const cx = x + originX + ox
      const cy = y + originY + oy
      drawThickSprite(ctx, sprite, cx - size / 2, cy - size / 2, size, size)
    })
  }
}

/** Small equipment cards riding next to a regiment counter. */
function drawGear(
  ctx: CanvasRenderingContext2D,
  map: MapData,
  originX: number,
  originY: number,
  onLoad: () => void,
) {
  const gear = map.gear
  if (!gear?.length) return
  const byUnit = new Map<string, typeof gear>()
  for (const g of gear) {
    const list = byUnit.get(g.unitId)
    if (list) list.push(g)
    else byUnit.set(g.unitId, [g])
  }
  const w = HEX_SIZE * 0.38
  const h = w * 2.1
  for (const [unitId, list] of byUnit) {
    const host = (map.units ?? []).find((u) => u.id === unitId)
    if (!host) continue
    const { x, y } = axialToPixel(host.q, host.r, HEX_SIZE)
    const sorted = list.slice().sort((a, b) => (a.slot ?? 9) - (b.slot ?? 9))
    sorted.forEach((g, index) => {
      const def = equipmentById(g.tokenId)
      if (!def) return
      const sprite = markSprite(def.src, onLoad)
      if (!sprite) return
      const ox = -HEX_SIZE * 0.55 - index * (w * 0.55)
      const oy = HEX_SIZE * 0.05
      const cx = x + originX + ox
      const cy = y + originY + oy
      drawThickSprite(ctx, sprite, cx - w / 2, cy - h / 2, w, h)
    })
  }
}

function chipFrameTone(
  unitId: string,
  armedUnitId: string | null,
): ChipFrameTone {
  if (armedUnitId === unitId) return 'selected'
  return 'idle'
}

/** Last known remaining OP per unit — drives ± floaters. */
const opSeenRef = new Map<string, number>()
type OpFloater = {
  id: string
  q: number
  r: number
  delta: number
  started: number
}
const opFloaters: OpFloater[] = []
const OP_FLOAT_MS = 720

function syncOpFloaters(map: MapData) {
  const live = new Set<string>()
  for (const placed of map.units ?? []) {
    live.add(placed.id)
    const rem = unitRemaining(placed, map)
    const prev = opSeenRef.get(placed.id)
    if (prev !== undefined && prev !== rem) {
      opFloaters.push({
        id: placed.id,
        q: placed.q,
        r: placed.r,
        delta: rem - prev,
        started: performance.now(),
      })
    }
    opSeenRef.set(placed.id, rem)
  }
  for (const id of [...opSeenRef.keys()]) {
    if (!live.has(id)) opSeenRef.delete(id)
  }
}

function opFloatersActive(): boolean {
  const now = performance.now()
  return opFloaters.some((f) => now - f.started < OP_FLOAT_MS)
}

/** Cover the printed bottom-left OP circle with live remaining (0 when spent). */
function drawOpBadge(
  ctx: CanvasRenderingContext2D,
  left: number,
  top: number,
  w: number,
  h: number,
  remaining: number,
) {
  drawCounterOpDigit(ctx, left, top, w, h, remaining)
}

function drawOpFloaters(
  ctx: CanvasRenderingContext2D,
  map: MapData,
  originX: number,
  originY: number,
) {
  const now = performance.now()
  for (let i = opFloaters.length - 1; i >= 0; i--) {
    const f = opFloaters[i]!
    const t = (now - f.started) / OP_FLOAT_MS
    if (t >= 1) {
      opFloaters.splice(i, 1)
      continue
    }
    const placed = (map.units ?? []).find((u) => u.id === f.id)
    const q = placed?.q ?? f.q
    const r = placed?.r ?? f.r
    const { x, y } = axialToPixel(q, r, HEX_SIZE)
    const cx = x + originX
    const cy = y + originY - HEX_SIZE * 0.4 - t * HEX_SIZE * 0.6
    const label = f.delta > 0 ? `+${f.delta}` : String(f.delta)
    ctx.save()
    ctx.globalAlpha = 1 - t
    ctx.font = counterFontCss(12)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    ctx.lineWidth = 3.2
    ctx.strokeStyle = 'rgba(255, 250, 240, 0.95)'
    ctx.strokeText(label, cx, cy)
    ctx.fillStyle = f.delta > 0 ? '#2e7a4a' : '#a8342c'
    ctx.fillText(label, cx, cy)
    ctx.restore()
  }
}

function drawCounterSprite(
  ctx: CanvasRenderingContext2D,
  sprite: HTMLImageElement,
  cx: number,
  cy: number,
  alpha = 1,
  frame: ChipFrameTone = 'idle',
  stats?: { ap: number; op: number },
) {
  const h = counterSheetHeight()
  const w = h * (sprite.naturalWidth / Math.max(1, sprite.naturalHeight))
  const left = cx - w / 2
  const top = cy - h / 2
  drawThickSprite(ctx, sprite, left, top, w, h, { alpha, frame })
  if (stats) drawCounterStats(ctx, left, top, w, h, stats.ap, stats.op)
}

function drawUnits(
  ctx: CanvasRenderingContext2D,
  map: MapData,
  originX: number,
  originY: number,
  armedUnitId: string | null,
  spriteFor: (id: string, step: 0 | 1) => HTMLImageElement | null,
  preview: { id: string; step: 0 | 1; q: number; r: number } | null,
  moveAnim: { id: string; step: 0 | 1; path: readonly { q: number; r: number }[]; progress: number } | null,
) {
  syncOpFloaters(map)
  const chipW = 18
  const chipH = 22
  const hideIds = new Set<string>()
  if (preview?.id) hideIds.add(preview.id)
  if (moveAnim?.id) hideIds.add(moveAnim.id)
  for (const placed of map.units ?? []) {
    if (hideIds.has(placed.id)) continue
    const def = unitById(placed.id)
    if (!def) continue
    const step: 0 | 1 = placed.step === 1 ? 1 : 0
    const { x, y } = axialToPixel(placed.q, placed.r, HEX_SIZE)
    const frame = chipFrameTone(placed.id, armedUnitId)
    const rem = unitRemaining(placed, map)
    const sprite = spriteFor(placed.id, step)
    if (sprite) {
      drawCounterSprite(ctx, sprite, x + originX, y + originY, 1, frame, {
        ap: def.ap[step],
        op: rem,
      })
      continue
    }
    const left = x + originX - chipW / 2
    const top = y + originY - chipH / 2
    const colors = SIDE_COLORS[def.side]
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(left, top, chipW, chipH, 2)
    ctx.fillStyle = colors.fill
    ctx.fill()
    if (step === 1) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.28)'
      ctx.fill()
    }
    ctx.lineWidth = 1
    ctx.strokeStyle = 'rgba(90, 70, 45, 0.45)'
    ctx.stroke()
    ctx.fillStyle = colors.ink
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'center'
    ctx.font = `700 ${def.badge.length > 2 ? 6 : 8}px ui-sans-serif, sans-serif`
    ctx.fillText(def.badge, left + chipW / 2, top + chipH / 2)
    drawSoftFrame(ctx, left, top, chipW, chipH, frame)
    ctx.restore()
    drawOpBadge(ctx, left, top, chipW, chipH, rem)
  }
  if (preview && preview.id !== moveAnim?.id) {
    const { x, y } = axialToPixel(preview.q, preview.r, HEX_SIZE)
    const sprite = spriteFor(preview.id, preview.step)
    if (sprite) {
      drawCounterSprite(ctx, sprite, x + originX, y + originY, 0.88, 'selected')
    } else {
      const left = x + originX - chipW / 2
      const top = y + originY - chipH / 2
      ctx.save()
      ctx.globalAlpha = 0.75
      ctx.beginPath()
      ctx.roundRect(left, top, chipW, chipH, 2)
      ctx.fillStyle = '#e2c16b'
      ctx.fill()
      ctx.restore()
    }
  }
  if (moveAnim && moveAnim.path.length > 0) {
    const point = pointAlongHexPath(moveAnim.path, moveAnim.progress)
    const sprite = spriteFor(moveAnim.id, moveAnim.step)
    const marching = (map.units ?? []).find((u) => u.id === moveAnim.id)
    const rem = marching ? unitRemaining(marching, map) : undefined
    if (sprite) {
      const def = unitById(moveAnim.id)
      drawCounterSprite(
        ctx,
        sprite,
        point.x + originX,
        point.y + originY,
        1,
        armedUnitId === moveAnim.id ? 'selected' : 'idle',
        def ? { ap: def.ap[moveAnim.step], op: rem ?? def.op[moveAnim.step] } : undefined,
      )
    }
  }
  drawOpFloaters(ctx, map, originX, originY)
}

function traceHex(ctx: CanvasRenderingContext2D, q: number, r: number, originX: number, originY: number, inset: number) {
  const { x, y } = axialToPixel(q, r, HEX_SIZE)
  const corners = hexCorners(x + originX, y + originY, HEX_SIZE - inset)
  ctx.beginPath()
  ctx.moveTo(corners[0]!.x, corners[0]!.y)
  for (let i = 1; i < corners.length; i++) ctx.lineTo(corners[i]!.x, corners[i]!.y)
  ctx.closePath()
}

/** Zones, reachable hexes, and the hovered path. Drawn above the map, not into the underlay cache. */
function drawMoveOverlay(
  ctx: CanvasRenderingContext2D,
  overlay: MoveOverlay,
  originX: number,
  originY: number,
  sheet: { top: number; bottom: number } | null = null,
) {
  ctx.save()
  ctx.lineJoin = 'round'
  for (const zone of overlay.zones) {
    if (hexPastSheet(zone.q, zone.r, sheet)) continue
    traceHex(ctx, zone.q, zone.r, originX, originY, 3.2)
    ctx.strokeStyle = 'rgba(168, 52, 44, 0.9)'
    ctx.lineWidth = 2.4
    ctx.stroke()
  }
  for (const cell of overlay.reach) {
    if (hexPastSheet(cell.q, cell.r, sheet)) continue
    traceHex(ctx, cell.q, cell.r, originX, originY, 1.4)
    ctx.fillStyle = cell.stops ? 'rgba(186, 98, 42, 0.38)' : 'rgba(46, 122, 74, 0.34)'
    ctx.fill()
  }
  for (const cell of overlay.path) {
    if (hexPastSheet(cell.q, cell.r, sheet)) continue
    traceHex(ctx, cell.q, cell.r, originX, originY, 1.2)
    ctx.strokeStyle = '#e2c16b'
    ctx.lineWidth = 2.25
    ctx.stroke()
  }
  const pathKeys = new Set(overlay.path.map((cell) => `${cell.q},${cell.r}`))
  ctx.font = '700 12px ui-sans-serif, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineWidth = 3
  for (const cell of overlay.reach) {
    if (hexPastSheet(cell.q, cell.r, sheet)) continue
    if (pathKeys.has(`${cell.q},${cell.r}`)) continue
    const { x, y } = axialToPixel(cell.q, cell.r, HEX_SIZE)
    const text = String(cell.cost)
    const tx = x + originX
    const ty = y + originY + 1
    ctx.strokeStyle = 'rgba(255, 250, 240, 0.92)'
    ctx.strokeText(text, tx, ty)
    ctx.fillStyle = cell.stops ? '#7a2a18' : '#16382a'
    ctx.fillText(text, tx, ty)
  }

  // A chosen path teaches the price of each individual step. The other green
  // cells intentionally keep their cumulative destination cost.
  for (const cell of overlay.path) {
    if (hexPastSheet(cell.q, cell.r, sheet)) continue
    const { x, y } = axialToPixel(cell.q, cell.r, HEX_SIZE)
    const label = `−${cell.stepCost}`
    const badgeW = Math.max(22, ctx.measureText(label).width + 8)
    const badgeH = 16
    const left = x + originX - badgeW / 2
    const top = y + originY - badgeH / 2
    ctx.save()
    ctx.shadowColor = 'rgba(45, 34, 20, 0.28)'
    ctx.shadowBlur = 2
    ctx.shadowOffsetY = 1
    ctx.beginPath()
    ctx.roundRect(left, top, badgeW, badgeH, badgeH / 2)
    ctx.fillStyle = 'rgba(239, 221, 167, 0.88)'
    ctx.fill()
    ctx.shadowBlur = 0
    ctx.lineWidth = 1.1
    ctx.strokeStyle = 'rgba(91, 68, 37, 0.76)'
    ctx.stroke()
    ctx.fillStyle = '#513b22'
    ctx.font = '800 10px ui-sans-serif, sans-serif'
    ctx.fillText(label, x + originX, y + originY + 0.5)
    ctx.restore()
  }

  ctx.restore()
}

/** Fixed, screen-sized explanation of the route under the pointer. */
function MoveRouteCard({ overlay }: { overlay: MoveOverlay }) {
  const destination = overlay.path.at(-1)
  if (!destination) {
    const reason =
      overlay.remaining <= 0
        ? 'Movement points spent'
        : overlay.stopped
          ? 'Stopped in enemy zone of control'
          : 'No legal destination'
    return (
      <aside className="move-route-card move-route-card--blocked" aria-label="Movement unavailable">
        <div className="move-route-card__header">
          <span>Movement</span>
          <span className="move-route-card__weather">
            <img src={`/weather/${overlay.weather}.webp?v=5`} alt="" draggable={false} />
            <span>{WEATHER_LABELS[overlay.weather]}</span>
          </span>
        </div>
        <div className="move-route-card__blocked-state">
          <strong>No moves available</strong>
          <span>{reason}</span>
        </div>
        <div className="move-route-card__footer">
          <strong>Cannot move</strong>
          <span className="is-empty">Remaining {overlay.remaining} OP</span>
        </div>
      </aside>
    )
  }
  const maxRows = 5
  const hidden = Math.max(0, overlay.path.length - maxRows)
  const rows = overlay.path.slice(-maxRows)
  const left = Math.max(0, overlay.remaining - destination.totalCost)

  return (
    <aside className="move-route-card" aria-label="Movement cost">
      <div className="move-route-card__header">
        <span>Movement cost</span>
        <span className="move-route-card__weather">
          <img src={`/weather/${overlay.weather}.webp?v=5`} alt="" draggable={false} />
          <span>{WEATHER_LABELS[overlay.weather]}</span>
        </span>
      </div>
      {hidden > 0 ? (
        <div className="move-route-card__earlier">… {hidden} earlier {hidden === 1 ? 'step' : 'steps'}</div>
      ) : null}
      <div className="move-route-card__steps">
        {rows.map((step, index) => (
          <div className="move-route-card__step" key={`${step.q},${step.r},${index}`}>
            <img
              className="move-route-card__art"
              src={`/terrain/${step.terrain}.webp?v=3`}
              alt=""
              draggable={false}
            />
            <span className="move-route-card__description">
              <strong>{TERRAIN_LABELS[step.terrain]}</strong>
              <small>
                {step.edge
                  ? `${step.terrainCost} + ${HEX_SIDE_LABELS[step.edge].toLowerCase()} ${step.edgeCost}`
                  : `${step.terrainCost} OP`}
              </small>
            </span>
            <strong className="move-route-card__cost">−{step.stepCost}</strong>
          </div>
        ))}
      </div>
      <div className="move-route-card__footer">
        <strong>Spent {destination.totalCost} OP</strong>
        <span>Remaining {left} OP</span>
      </div>
    </aside>
  )
}

/**
 * Side marks for editing.
 * `visibleSides === null` → rivers and bridges.
 * Otherwise only kinds in the set (hidden kinds are skipped entirely).
 */
function drawHexSides(
  ctx: CanvasRenderingContext2D,
  map: MapData,
  originX: number,
  originY: number,
  visibleSides: ReadonlySet<HexSideKind> | null = null,
) {
  const showRiver = visibleSides == null || visibleSides.has('river')
  const showBridge = visibleSides == null || visibleSides.has('bridge')
  for (const side of map.sides ?? []) {
    const [p, c] = sharedSideCorners(side.q1, side.r1, side.q2, side.r2, HEX_SIZE)
    if (side.river && showRiver) strokeRiver(ctx, p, c, originX, originY, 'full')
    if (side.bridge && showBridge) strokeBridge(ctx, p, c, originX, originY, 'full')
  }
}

function strokeHexAt(ctx: CanvasRenderingContext2D, cx: number, cy: number) {
  const corners = hexCorners(cx, cy, HEX_SIZE)
  ctx.beginPath()
  ctx.moveTo(corners[0]!.x, corners[0]!.y)
  for (let i = 1; i < corners.length; i++) {
    ctx.lineTo(corners[i]!.x, corners[i]!.y)
  }
  ctx.closePath()
  ctx.strokeStyle = '#f5f0e6'
  ctx.lineWidth = 2
  ctx.lineJoin = 'miter'
  ctx.stroke()
}

/**
 * Paint terrain fills + strokes.
 * `visibleTerrains === null` → every terrain (including field).
 * Otherwise only types in the set.
 * `dimTerrain` → keep fills faint (while editing river/bridge sides).
 */
function paintHexGrid(
  ctx: CanvasRenderingContext2D,
  map: MapData,
  originX: number,
  originY: number,
  fillAlpha: number,
  sheet: { top: number; bottom: number } | null,
  visibleTerrains: ReadonlySet<Terrain> | null = null,
  dimTerrain = false,
) {
  const filtering = visibleTerrains != null
  // Empty filter → clean map (no fills, no hex outlines).
  if (filtering && visibleTerrains.size === 0) return

  for (let r = 0; r < map.height; r++) {
    for (let q = 0; q < map.width; q++) {
      if (hexPastSheet(q, r, sheet)) continue
      const terrain = getTerrain(map, q, r)!
      const inFilter = !filtering || visibleTerrains!.has(terrain)
      // Filtered view: only matching hexes; others stay clean underlay.
      if (!inFilter) continue

      const { x, y } = axialToPixel(q, r, HEX_SIZE)
      const cx = x + originX
      const cy = y + originY
      const corners = hexCorners(cx, cy, HEX_SIZE)

      ctx.beginPath()
      ctx.moveTo(corners[0]!.x, corners[0]!.y)
      for (let i = 1; i < corners.length; i++) {
        ctx.lineTo(corners[i]!.x, corners[i]!.y)
      }
      ctx.closePath()

      const isField = terrain === 'field'
      if (fillAlpha > 0) {
        let alpha = fillAlpha
        if (dimTerrain && !isField) alpha = Math.min(fillAlpha, 0.12)
        else if (filtering) alpha = Math.min(1, Math.max(fillAlpha, 0.72))
        ctx.globalAlpha = alpha
        ctx.fillStyle = TERRAIN_COLORS[terrain]
        ctx.fill()
        ctx.globalAlpha = 1
      }

      // Outlines only in show-all edit mode — not while a type filter is on.
      if (!filtering) {
        ctx.strokeStyle = dimTerrain ? 'rgba(0,0,0,0.22)' : 'rgba(0,0,0,0.45)'
        ctx.lineWidth = 1
        ctx.lineJoin = 'miter'
        ctx.stroke()
      }
    }
  }
}

/** Pixel rect of the drawn underlay (may extend past the hex field). */
function underlayRect(
  images: LoadedMapImage[],
  field: Rect,
  align: MapImageAlign,
): Rect | null {
  if (images.length === 0) return null

  // Mesh/perspective maps image → hex-local; drawn around the hex field origin.
  if (
    isWarpMesh(align.warpMesh) ||
    (Array.isArray(align.perspective) && align.perspective.length === 9)
  ) {
    const mesh = isWarpMesh(align.warpMesh)
      ? align.warpMesh
      : meshFromPerspective(
          align.perspective!,
          images[0]!.naturalWidth,
          images[0]!.naturalHeight,
        )
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (let i = 0; i < mesh.dst.length; i += 2) {
      const x = field.x + HEX_SIZE + mesh.dst[i]!
      const y = field.y + HEX_SIZE + mesh.dst[i + 1]!
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
    }
    if (!Number.isFinite(minX)) return { ...field }
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
  }

  let cursorX = field.x + align.offsetX
  const baseY = field.y + align.offsetY
  let minX = cursorX
  let minY = baseY
  let maxX = cursorX
  let maxY = baseY

  for (const img of images) {
    const { sx, sy } = effectiveUnderlayScales(align, field.width, img.naturalWidth)
    const dw = img.naturalWidth * sx
    const dh = img.naturalHeight * sy
    minX = Math.min(minX, cursorX)
    minY = Math.min(minY, baseY)
    maxX = Math.max(maxX, cursorX + dw)
    maxY = Math.max(maxY, baseY + dh)
    cursorX += dw
  }

  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

/**
 * Scene = hex bitmap ∪ underlay. Expands/shifts so the full map sheet is on-canvas
 * even when art is larger than the hex grid or offset outside it.
 */
function computeSceneLayout(
  map: MapData,
  images: LoadedMapImage[],
  align: MapImageAlign,
): {
  width: number
  height: number
  originX: number
  originY: number
  field: Rect
  underlay: Rect | null
} {
  const hex = mapPixelSize(map)
  const field = hexFieldBounds(map, hex.originX, hex.originY)
  const underlay = underlayRect(images, field, align)

  let minX = 0
  let minY = 0
  let maxX = hex.width
  let maxY = hex.height

  if (underlay) {
    minX = Math.min(minX, underlay.x)
    minY = Math.min(minY, underlay.y)
    maxX = Math.max(maxX, underlay.x + underlay.width)
    maxY = Math.max(maxY, underlay.y + underlay.height)
  }

  const shiftX = -minX
  const shiftY = -minY

  return {
    width: maxX - minX,
    height: maxY - minY,
    originX: hex.originX + shiftX,
    originY: hex.originY + shiftY,
    field: {
      x: field.x + shiftX,
      y: field.y + shiftY,
      width: field.width,
      height: field.height,
    },
    underlay: underlay
      ? {
          x: underlay.x + shiftX,
          y: underlay.y + shiftY,
          width: underlay.width,
          height: underlay.height,
        }
      : null,
  }
}

/**
 * One bake for every zoom. The bitmap is the sheet at max zoom × display density,
 * which is the most pixels the screen can show. Smaller zooms only scale it down.
 * Matches underlay MAX_SOURCE_EDGE (16k) so Map2 stays sharp on retina.
 */
const SHEET_EDGE_CAP = 16384

function sheetBackingSize(
  layoutWidth: number,
  layoutHeight: number,
  dpr: number,
): { width: number; height: number } {
  const rawW = Math.max(1, layoutWidth * MAX_VIEW_SCALE * dpr)
  const rawH = Math.max(1, layoutHeight * MAX_VIEW_SCALE * dpr)
  const edge = Math.max(rawW, rawH)
  const cap = edge > SHEET_EDGE_CAP ? SHEET_EDGE_CAP / edge : 1
  return {
    width: Math.max(1, Math.round(rawW * cap)),
    height: Math.max(1, Math.round(rawH * cap)),
  }
}

async function drawMapUnderlay(
  ctx: CanvasRenderingContext2D,
  images: LoadedMapImage[],
  field: Rect,
  align: MapImageAlign,
  pixelScaleX: number,
  pixelScaleY: number,
  onProgress?: (fraction: number) => void,
) {
  if (images.length === 0) return

  // Primary image: prefer TPS/perspective mesh (image → hex-local), else affine.
  // Hex-local (0,0) is drawn at (field.x + HEX_SIZE, field.y + HEX_SIZE).
  const originX = field.x + HEX_SIZE
  const originY = field.y + HEX_SIZE
  const primary = images[0]!
  const mesh = isWarpMesh(align.warpMesh)
    ? align.warpMesh
    : Array.isArray(align.perspective) && align.perspective.length === 9
      ? meshFromPerspective(
          align.perspective,
          primary.naturalWidth,
          primary.naturalHeight,
        )
      : null

  if (mesh) {
    const { sx, sy } = effectiveUnderlayScales(align, field.width, primary.naturalWidth)
    onProgress?.(0.04)
    const prepared = await prepareUnderlaySource(
      primary.source,
      primary.naturalWidth,
      primary.naturalHeight,
      Math.max(1, primary.naturalWidth * sx * pixelScaleX),
      Math.max(1, primary.naturalHeight * sy * pixelScaleY),
    )
    onProgress?.(0.58)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    await drawWarpedImage(
      ctx,
      prepared.source,
      mesh,
      originX,
      originY,
      prepared.coordScaleX,
      prepared.coordScaleY,
      (done, total) => onProgress?.(0.58 + 0.42 * (done / total)),
    )
    return
  }

  // Affine fallback: independent scaleX/scaleY + optional shearX/shearY.
  const shearX = align.shearX ?? 0
  const shearY = align.shearY ?? 0
  let cursorX = field.x + align.offsetX
  const baseY = field.y + align.offsetY

  for (let i = 0; i < images.length; i++) {
    const img = images[i]!
    const { sx, sy } = effectiveUnderlayScales(align, field.width, img.naturalWidth)
    const dw = img.naturalWidth * sx
    const dh = img.naturalHeight * sy
    const prepared = await prepareUnderlaySource(
      img.source,
      img.naturalWidth,
      img.naturalHeight,
      Math.max(1, dw * pixelScaleX),
      Math.max(1, dh * pixelScaleY),
    )
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'

    if (shearX !== 0 || shearY !== 0) {
      ctx.save()
      ctx.transform(
        sx / prepared.coordScaleX,
        shearY / prepared.coordScaleX,
        shearX / prepared.coordScaleY,
        sy / prepared.coordScaleY,
        cursorX,
        baseY,
      )
      ctx.drawImage(prepared.source, 0, 0)
      ctx.restore()
    } else {
      ctx.drawImage(
        prepared.source,
        0,
        0,
        prepared.width,
        prepared.height,
        cursorX,
        baseY,
        dw,
        dh,
      )
    }
    cursorX += dw
    onProgress?.((i + 1) / images.length)
  }
}

function hitVertexPin(pins: VertexPin[], x: number, y: number): number | null {
  let best: number | null = null
  let bestD = 18 * 18
  for (const pin of pins) {
    const d = (pin.x - x) * (pin.x - x) + (pin.y - y) * (pin.y - y)
    if (d <= bestD) {
      bestD = d
      best = pin.id
    }
  }
  return best
}

function drawVertexPins(
  ctx: CanvasRenderingContext2D,
  originX: number,
  originY: number,
  map: MapData,
  pins: VertexPin[],
) {
  const layout = buildVertexLayout(map.width, map.height)
  const byId = new Map(pins.map((pin) => [pin.id, pin]))
  ctx.save()
  ctx.strokeStyle = 'rgba(80, 255, 120, 0.95)'
  ctx.lineWidth = 1.5
  ctx.lineJoin = 'round'
  for (const ids of layout.hexPins) {
    ctx.beginPath()
    let started = false
    for (const id of ids) {
      const pin = byId.get(id)
      if (!pin) continue
      const x = pin.x + originX
      const y = pin.y + originY
      if (!started) {
        ctx.moveTo(x, y)
        started = true
      } else ctx.lineTo(x, y)
    }
    ctx.closePath()
    ctx.stroke()
  }
  for (const pin of pins) {
    const moved = Math.hypot(pin.x - pin.hx, pin.y - pin.hy) > 0.75
    ctx.beginPath()
    ctx.fillStyle = moved ? '#ffb454' : '#d7ffe4'
    ctx.arc(pin.x + originX, pin.y + originY, moved ? 7 : 5.5, 0, Math.PI * 2)
    ctx.fill()
    ctx.lineWidth = 1
    ctx.strokeStyle = '#102016'
    ctx.stroke()
  }
  ctx.restore()
}

function drawPointBrush(
  ctx: CanvasRenderingContext2D,
  originX: number,
  originY: number,
  overlay: PointBrushOverlay,
) {
  ctx.save()
  ctx.strokeStyle = 'rgba(186, 255, 210, 0.32)'
  ctx.lineWidth = 0.65
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  const drawn = new Set<string>()
  for (const corners of overlay.hexes) {
    for (let i = 0; i < corners.length; i++) {
      const a = corners[i]
      const b = corners[(i + 1) % corners.length]
      if (!a || !b) continue
      const ax = Math.round(a.x * 10)
      const ay = Math.round(a.y * 10)
      const bx = Math.round(b.x * 10)
      const by = Math.round(b.y * 10)
      const key =
        ax < bx || (ax === bx && ay <= by) ? `${ax},${ay},${bx},${by}` : `${bx},${by},${ax},${ay}`
      if (drawn.has(key)) continue
      drawn.add(key)
      ctx.beginPath()
      ctx.moveTo(a.x + originX, a.y + originY)
      ctx.lineTo(b.x + originX, b.y + originY)
      ctx.stroke()
    }
  }
  for (const point of overlay.points) {
    ctx.beginPath()
    ctx.fillStyle = '#ffb454'
    ctx.arc(point.x + originX, point.y + originY, 6, 0, Math.PI * 2)
    ctx.fill()
    ctx.lineWidth = 1.5
    ctx.strokeStyle = '#102016'
    ctx.stroke()
  }
  ctx.restore()
}

function drawCalibMarkers(
  ctx: CanvasRenderingContext2D,
  originX: number,
  originY: number,
  markers: CalibSessionMarkers,
) {
  const drawCross = (lx: number, ly: number, color: string, label: string) => {
    const x = lx + originX
    const y = ly + originY
    const arm = 10
    ctx.strokeStyle = color
    ctx.fillStyle = color
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(x - arm, y)
    ctx.lineTo(x + arm, y)
    ctx.moveTo(x, y - arm)
    ctx.lineTo(x, y + arm)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(x, y, 4, 0, Math.PI * 2)
    ctx.stroke()
    ctx.font = '11px ui-monospace, monospace'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'bottom'
    ctx.fillText(label, x + 8, y - 6)
  }

  if (markers.map1) drawCross(markers.map1.x, markers.map1.y, '#ffb454', 'A print')
  if (markers.map2) drawCross(markers.map2.x, markers.map2.y, '#ffb454', 'B print')
  if (markers.hex1) {
    const p = axialToPixel(markers.hex1.q, markers.hex1.r, HEX_SIZE)
    drawCross(p.x, p.y, '#7dd3fc', `A ${markers.hex1.q},${markers.hex1.r}`)
  }
  if (markers.hex2) {
    const p = axialToPixel(markers.hex2.q, markers.hex2.r, HEX_SIZE)
    drawCross(p.x, p.y, '#7dd3fc', `B ${markers.hex2.q},${markers.hex2.r}`)
  }
}

function touchDistance(a: Touch, b: Touch): number {
  const dx = a.clientX - b.clientX
  const dy = a.clientY - b.clientY
  return Math.hypot(dx, dy)
}

function touchMidpoint(a: Touch, b: Touch): { x: number; y: number } {
  return { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 }
}

function clampScroll(viewport: HTMLElement, left: number, top: number) {
  const maxLeft = Math.max(0, viewport.scrollWidth - viewport.clientWidth)
  const maxTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight)
  viewport.scrollLeft = Math.min(maxLeft, Math.max(0, left))
  viewport.scrollTop = Math.min(maxTop, Math.max(0, top))
}

/** Commit React zoom state at most this often during a continuous gesture. */
const ZOOM_COMMIT_MS = 120
/** After last trackpad-pinch wheel event, bake viewZoom. */
const WHEEL_GESTURE_END_MS = 140

export function HexCanvas({
  map,
  counterRevision = 0,
  selectedTerrain = 'field',
  visibleTerrains = null,
  visibleSides = null,
  hover,
  onHover,
  onPaint,
  mapImages = [],
  layerMode = 'both',
  align = { scaleX: 1, scaleY: 1, offsetX: 0, offsetY: 0, fitWidth: true },
  gridOpacity = 0.45,
  viewScale: viewScaleProp,
  onViewScaleChange,
  tool = 'paint',
  viewportFit = 'width',
  onViewportFitChange,
  onWidthFitScaleChange,
  calibPhase = null,
  calibMarkers,
  onCalibMapClick,
  onCalibHexClick,
  vertexPins = null,
  onVertexPin,
  pointBrush = null,
  onPointBrush,
  onDoubleClickHex,
  sideAnchor = null,
  sideMode = false,
  sideKind = null,
  sideHover = null,
  onSideHover,
  onSideEdge,
  unitMode = false,
  armedUnitId = null,
  moveMode = false,
  moveOverlay = null,
  moveAnim = null,
  onMoveAnimComplete,
  onDropUnit,
  onSheetReady,
  onSheetProgress,
}: HexCanvasProps) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  /** Live march frame — updated in rAF without React re-renders. */
  const marchLiveRef = useRef<{
    id: string
    step: 0 | 1
    path: readonly { q: number; r: number }[]
    progress: number
  } | null>(null)
  const onMoveAnimCompleteRef = useRef(onMoveAnimComplete)
  onMoveAnimCompleteRef.current = onMoveAnimComplete
  /** Reach, zones, and path. Same sheet transform as the map, no underlay blit. */
  const moveCanvasRef = useRef<HTMLCanvasElement>(null)
  /** One hex outline. Moved with CSS; never resamples the sheet. */
  const hoverCanvasRef = useRef<HTMLCanvasElement>(null)
  const spacerRef = useRef<HTMLDivElement>(null)
  const hoverCellRef = useRef<{ q: number; r: number } | null>(null)
  const sideHoverRef = useRef<{ q: number; r: number } | null>(null)
  const onSideHoverRef = useRef(onSideHover)
  onSideHoverRef.current = onSideHover
  /** Latest cell waiting to be published to React. `undefined` means nothing pending. */
  const hoverNotifyRef = useRef<{ q: number; r: number } | null | undefined>(undefined)
  const hoverTimerRef = useRef<number | null>(null)
  const layoutOriginRef = useRef({ x: 0, y: 0 })
  const calibPhaseRef = useRef(calibPhase)
  const vertexPinsRef = useRef(vertexPins)
  vertexPinsRef.current = vertexPins
  const onVertexPinRef = useRef(onVertexPin)
  onVertexPinRef.current = onVertexPin
  const onPointBrushRef = useRef(onPointBrush)
  onPointBrushRef.current = onPointBrush
  const dragPinRef = useRef<number | null>(null)
  const armedUnitIdRef = useRef(armedUnitId)
  armedUnitIdRef.current = armedUnitId
  const mapUnitsRef = useRef(map.units)
  mapUnitsRef.current = map.units
  const unitModeRef = useRef(unitMode)
  unitModeRef.current = unitMode
  const moveModeRef = useRef(moveMode)
  moveModeRef.current = moveMode
  const toolRef = useRef(tool)
  toolRef.current = tool
  /** Reachable hex keys (`q,r`) for the armed mover — drives not-allowed cursor. */
  const moveReachRef = useRef<Set<string>>(new Set())
  moveReachRef.current = new Set(
    (moveOverlay?.reach ?? []).map((cell) => `${cell.q},${cell.r}`),
  )
  const onSheetReadyRef = useRef(onSheetReady)
  onSheetReadyRef.current = onSheetReady
  const onSheetProgressRef = useRef(onSheetProgress)
  onSheetProgressRef.current = onSheetProgress
  const paintingRef = useRef(false)
  /** Committed React zoom (navbar / persist). */
  const viewScaleRef = useRef(1)
  /** Live DOM zoom during pinch/wheel — may lead committed state. */
  const liveScaleRef = useRef(1)
  const layoutSizeRef = useRef({ width: 0, height: 0 })
  const spaceHeldRef = useRef(false)
  const viewportFitRef = useRef(viewportFit)
  const panRef = useRef<{
    pointerId: number
    lastX: number
    lastY: number
  } | null>(null)
  const pinchRef = useRef<{
    startDist: number
    startScale: number
    midX: number
    midY: number
  } | null>(null)
  const zoomRafRef = useRef<number | null>(null)
  const pendingZoomRef = useRef<{ clientX: number; clientY: number; scale: number } | null>(
    null,
  )
  const commitTimerRef = useRef<number | null>(null)
  const wheelEndTimerRef = useRef<number | null>(null)
  const gestureActiveRef = useRef(false)
  const [internalViewScale, setInternalViewScale] = useState(1)
  const [spaceHeld, setSpaceHeld] = useState(false)
  const [panning, setPanning] = useState(false)
  const panningRef = useRef(panning)
  panningRef.current = panning
  const [dropPreview, setDropPreview] = useState<{
    id: string
    step: 0 | 1
    q: number
    r: number
  } | null>(null)
  const dropPreviewRef = useRef(dropPreview)
  dropPreviewRef.current = dropPreview
  /** Warped sheet, built once. Zoom only changes the CSS scale. */
  const underlayCacheRef = useRef<HTMLCanvasElement | null>(null)
  const compositeRef = useRef<() => void>(() => {})
  /** Hex fills/strokes/labels — rebuilt on paint, not on zoom. */
  const gridCacheRef = useRef<HTMLCanvasElement | null>(null)
  const viewScale = viewScaleProp ?? internalViewScale
  const layout = computeSceneLayout(map, mapImages, align)
  const sheetSpan = visibleSheetHexSpan(mapImages, align, layout.field.width)
  layoutSizeRef.current = { width: layout.width, height: layout.height }
  layoutOriginRef.current = { x: layout.originX, y: layout.originY }
  calibPhaseRef.current = calibPhase
  const showMap = layerMode === 'map' || layerMode === 'both'
  const showGrid = layerMode === 'grid' || layerMode === 'both'
  const wantPanCursor = tool === 'pan' || spaceHeld || panning
  /**
   * Frame the whole scene, including the equal dark margins around the sheet.
   * Fitting only the artwork leaves those margins in the horizontal scroll.
   */
  const fitTarget: Rect = {
    x: 0,
    y: 0,
    width: layout.width,
    height: layout.height,
  }
  const fitTargetRef = useRef(fitTarget)
  fitTargetRef.current = fitTarget

  useLayoutEffect(() => {
    viewportFitRef.current = viewportFit
  }, [viewportFit])

  /** Scale at which the scene, margins included, is exactly as wide as the viewport. */
  function sheetWidthScale(): number {
    const viewport = viewportRef.current
    const width = fitTargetRef.current.width
    if (!viewport || width <= 0) return MIN_VIEW_SCALE
    const available = viewport.clientWidth
    let scale = clampViewScale(available / width)
    // A rounded CSS width must not open a horizontal scrollbar.
    if (Math.ceil(width * scale - 1e-6) > available) {
      scale = clampViewScale(Math.max(0, available - 1) / width)
    }
    return scale
  }

  /** Whole-sheet overview may be narrower than the screen. Every other zoom may not. */
  function activeFloor(): number {
    return viewportFitRef.current === 'contain' ? MIN_VIEW_SCALE : sheetWidthScale()
  }

  function commitViewScale(scale = liveScaleRef.current) {
    const clamped = clampViewScale(scale, activeFloor())
    liveScaleRef.current = clamped
    viewScaleRef.current = clamped
    if (viewScaleProp === undefined) setInternalViewScale(clamped)
    onViewScaleChange?.(clamped)
  }

  function setViewScale(next: number) {
    gestureActiveRef.current = false
    commitViewScale(next)
  }

  function markFreeFit() {
    if (viewportFitRef.current === 'free') return
    viewportFitRef.current = 'free'
    onViewportFitChange?.('free')
  }

  /** Pinch / ctrl-wheel. Returns the scale to apply, or null when snapped to screen width. */
  function resolveGestureScale(nextScale: number): number | null {
    const widthFloor = sheetWidthScale()
    const zoomingOutOfOverview =
      viewportFitRef.current === 'contain' && nextScale <= liveScaleRef.current + 1e-6
    if (zoomingOutOfOverview) return clampViewScale(nextScale, MIN_VIEW_SCALE)

    if (nextScale <= widthFloor + 1e-4) {
      pendingZoomRef.current = null
      if (zoomRafRef.current != null) {
        cancelAnimationFrame(zoomRafRef.current)
        zoomRafRef.current = null
      }
      gestureActiveRef.current = false
      if (viewportFitRef.current !== 'width') {
        viewportFitRef.current = 'width'
        onViewportFitChange?.('width')
      }
      if (Math.abs(liveScaleRef.current - widthFloor) > 1e-3) fitWidth()
      return null
    }

    gestureActiveRef.current = true
    markFreeFit()
    return clampViewScale(nextScale, widthFloor)
  }

  /** Map cursor hints: pointer over units / reach; not-allowed when mover cannot enter. */
  function syncMapCursor() {
    const canvas = canvasRef.current
    if (!canvas) return
    const cell = hoverCellRef.current
    const overUnit =
      cell != null && (mapUnitsRef.current ?? []).some((u) => u.q === cell.q && u.r === cell.r)
    const moverArmed = moveModeRef.current && armedUnitIdRef.current != null
    const inReach =
      cell != null && moveReachRef.current.has(`${cell.q},${cell.r}`)
    if (panningRef.current) {
      canvas.style.cursor = 'grabbing'
    } else if (toolRef.current === 'pan' || spaceHeldRef.current) {
      canvas.style.cursor = 'grab'
    } else if (calibPhaseRef.current) {
      canvas.style.cursor = 'crosshair'
    } else if (overUnit) {
      // Select / deselect another counter (or the mover).
      canvas.style.cursor = 'pointer'
    } else if (moverArmed && inReach) {
      canvas.style.cursor = 'pointer'
    } else if (moverArmed && cell != null) {
      // No OP, stopped, or out of reach — hex move unavailable here.
      canvas.style.cursor = 'not-allowed'
    } else if (unitModeRef.current || moveModeRef.current) {
      canvas.style.cursor = 'pointer'
    } else {
      canvas.style.cursor = 'crosshair'
    }
  }

  /** Stick the hex chip to the cell under the pointer. Hidden while calibrating. */
  function positionHover(scale: number) {
    const overlay = hoverCanvasRef.current
    if (!overlay) return
    const cell = hoverCellRef.current
    if (!cell || calibPhaseRef.current) {
      overlay.style.visibility = 'hidden'
      syncMapCursor()
      return
    }
    // Armed counter already shows kraft selection — don't stack a hex outline on its cell.
    const armed = armedUnitIdRef.current
    if (armed) {
      const placed = (mapUnitsRef.current ?? []).find((u) => u.id === armed)
      if (placed && placed.q === cell.q && placed.r === cell.r) {
        overlay.style.visibility = 'hidden'
        syncMapCursor()
        return
      }
    }
    const { x: ox, y: oy } = layoutOriginRef.current
    const { x, y } = axialToPixel(cell.q, cell.r, HEX_SIZE)
    overlay.style.visibility = 'visible'
    overlay.style.transform = `scale(${scale}) translate(${x + ox - HOVER_PAD}px, ${y + oy - HOVER_PAD}px)`
    syncMapCursor()
  }

  /** Apply spacer + CSS scale + scroll in the same frame (no React). */
  function applyLiveZoom(clientX: number, clientY: number, nextScale: number) {
    const viewport = viewportRef.current
    const spacer = spacerRef.current
    const canvas = canvasRef.current
    const { width: lw, height: lh } = layoutSizeRef.current
    if (!viewport || !spacer || !canvas || lw <= 0 || lh <= 0) return

    const oldScale = liveScaleRef.current
    const clamped = clampViewScale(nextScale, activeFloor())
    if (Math.abs(clamped - oldScale) < 1e-9) return

    const parentRect = viewport.getBoundingClientRect()
    const relX = clientX - parentRect.left
    const relY = clientY - parentRect.top
    const contentX = (viewport.scrollLeft + relX) / oldScale
    const contentY = (viewport.scrollTop + relY) / oldScale

    liveScaleRef.current = clamped
    spacer.style.width = `${lw * clamped}px`
    spacer.style.height = `${lh * clamped}px`
    const sheetScale = `scale(${clamped})`
    canvas.style.transform = sheetScale
    if (moveCanvasRef.current) moveCanvasRef.current.style.transform = sheetScale
    positionHover(clamped)

    clampScroll(viewport, contentX * clamped - relX, contentY * clamped - relY)
  }

  function scheduleZoomCommit() {
    if (commitTimerRef.current != null) return
    commitTimerRef.current = window.setTimeout(() => {
      commitTimerRef.current = null
      commitViewScale()
    }, ZOOM_COMMIT_MS)
  }

  function flushZoomCommit() {
    if (commitTimerRef.current != null) {
      window.clearTimeout(commitTimerRef.current)
      commitTimerRef.current = null
    }
    gestureActiveRef.current = false
    commitViewScale()
  }

  /** Coalesce wheel/pinch scale updates to one DOM write per animation frame. */
  function scheduleLiveZoom(clientX: number, clientY: number, nextScale: number) {
    pendingZoomRef.current = { clientX, clientY, scale: nextScale }
    if (zoomRafRef.current != null) return
    zoomRafRef.current = requestAnimationFrame(() => {
      zoomRafRef.current = null
      const pending = pendingZoomRef.current
      if (!pending) return
      pendingZoomRef.current = null
      applyLiveZoom(pending.clientX, pending.clientY, pending.scale)
      scheduleZoomCommit()
    })
  }

  /** Keep spacer/canvas transform in sync after React re-renders (navbar zoom). */
  useLayoutEffect(() => {
    viewScaleRef.current = viewScale
    // External fit / navbar zoom: adopt as live scale when not mid-gesture.
    if (!gestureActiveRef.current) {
      liveScaleRef.current = viewScale
    }
    const spacer = spacerRef.current
    const canvas = canvasRef.current
    if (!spacer || !canvas) return
    const s = liveScaleRef.current
    spacer.style.width = `${layout.width * s}px`
    spacer.style.height = `${layout.height * s}px`
    const sheetScale = `scale(${s})`
    canvas.style.transform = sheetScale
    if (moveCanvasRef.current) moveCanvasRef.current.style.transform = sheetScale
    positionHover(s)
  }, [layout.width, layout.height, viewScale])

  // One hex chip at the sheet's pixel density. Hover only moves it.
  useLayoutEffect(() => {
    const overlay = hoverCanvasRef.current
    if (!overlay || layout.width <= 0 || layout.height <= 0) return
    const dpr = window.devicePixelRatio || 1
    const sheet = sheetBackingSize(layout.width, layout.height, dpr)
    const sx = sheet.width / layout.width
    const sy = sheet.height / layout.height
    const css = HOVER_PAD * 2
    const bw = Math.max(1, Math.round(css * sx))
    const bh = Math.max(1, Math.round(css * sy))
    if (overlay.width !== bw || overlay.height !== bh) {
      overlay.width = bw
      overlay.height = bh
    }
    overlay.style.width = `${css}px`
    overlay.style.height = `${css}px`
    const ctx = overlay.getContext('2d')
    if (!ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, overlay.width, overlay.height)
    ctx.setTransform(sx, 0, 0, sy, 0, 0)
    strokeHexAt(ctx, HOVER_PAD, HOVER_PAD)
    positionHover(liveScaleRef.current)
  }, [layout.width, layout.height])

  useLayoutEffect(() => {
    // The pointer handler owns hoverCellRef. This only repositions after zoom,
    // calibration, or an origin change — it must not copy a stale React cell back.
    positionHover(liveScaleRef.current)
  }, [
    hover,
    calibPhase,
    layout.originX,
    layout.originY,
    armedUnitId,
    map.units,
    unitMode,
    moveMode,
    moveOverlay,
    tool,
    panning,
    spaceHeld,
  ])

  /** Scroll so `target` is centered in the viewport at the current scale. */
  function centerTargetInViewport(target: Rect, scale: number) {
    const viewport = viewportRef.current
    if (!viewport) return
    const scaledW = target.width * scale
    const scaledH = target.height * scale
    const left = target.x * scale - (viewport.clientWidth - scaledW) / 2
    const top = target.y * scale - (viewport.clientHeight - scaledH) / 2
    clampScroll(viewport, left, top)
  }

  /** Fit entire map sheet into the viewport (contain / letterbox). */
  function fitContain() {
    const viewport = viewportRef.current
    const target = fitTargetRef.current
    if (!viewport || target.width <= 0 || target.height <= 0) return
    const next = clampViewScale(
      Math.min(viewport.clientWidth / target.width, viewport.clientHeight / target.height),
      MIN_VIEW_SCALE,
    )
    setViewScale(next)
    requestAnimationFrame(() => centerTargetInViewport(target, next))
  }

  /** Fit the scene — sheet plus equal side margins — to the viewport width. */
  function fitWidth() {
    const viewport = viewportRef.current
    const target = fitTargetRef.current
    if (!viewport || target.width <= 0) return
    const next = sheetWidthScale()
    setViewScale(next)
    requestAnimationFrame(() => {
      const viewportNow = viewportRef.current
      if (!viewportNow) return
      // Scene width matches the window, so horizontal scroll stays at 0.
      // Vertical: top of the scene, including the margin above the sheet.
      clampScroll(viewportNow, 0, 0)
    })
  }

  function applyViewportFit(mode: ViewportFitMode) {
    if (mode === 'contain') fitContain()
    else if (mode === 'width') fitWidth()
  }

  // Fit before paint so the saved 100%/126% scale never flashes on first open.
  // Contain is the only mode allowed to show the sheet narrower than the viewport.
  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return

    const apply = () => {
      const floor = sheetWidthScale()
      onWidthFitScaleChange?.(floor)
      const mode = viewportFitRef.current
      if (mode === 'free') {
        if (!gestureActiveRef.current && liveScaleRef.current < floor - 1e-3) {
          viewportFitRef.current = 'width'
          onViewportFitChange?.('width')
          fitWidth()
        }
        return
      }
      applyViewportFit(mode)
    }

    apply()

    const ro = new ResizeObserver(() => apply())
    ro.observe(viewport)
    return () => ro.disconnect()
    // layout + images gate re-fit; apply reads live viewport / fitTarget.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional
  }, [
    viewportFit,
    layout.width,
    layout.height,
    fitTarget.width,
    fitTarget.height,
    fitTarget.x,
    fitTarget.y,
    map.width,
    map.height,
    mapImages,
    align.scaleX,
    align.scaleY,
    align.offsetX,
    align.offsetY,
    align.shearX,
    align.shearY,
    align.fitWidth,
    align.perspective,
    align.warpMesh,
  ])

  // Underlay is rasterized once. Pinch and the zoom field only scale this bitmap.
  useEffect(() => {
    let cancel = false
    const dpr = window.devicePixelRatio || 1
    const layoutWidth = layout.width
    const layoutHeight = layout.height
    const field = layout.field
    ;(async () => {
      /* Wait for layout + underlay — do not signal ready on empty images (that
         dismissed the splash while the map was still downloading). */
      if (layoutWidth <= 0 || layoutHeight <= 0) return
      if (mapImages.length === 0) return
      const { width, height } = sheetBackingSize(layoutWidth, layoutHeight, dpr)
      const cache = document.createElement('canvas')
      cache.width = width
      cache.height = height
      const ctx = cache.getContext('2d')
      if (!ctx || cancel) return
      const pixelScaleX = width / layoutWidth
      const pixelScaleY = height / layoutHeight
      ctx.setTransform(pixelScaleX, 0, 0, pixelScaleY, 0, 0)
      ctx.fillStyle = '#1a1f24'
      ctx.fillRect(0, 0, layoutWidth, layoutHeight)
      if (showMap) {
        await drawMapUnderlay(ctx, mapImages, field, align, pixelScaleX, pixelScaleY, (fraction) => {
          if (!cancel) onSheetProgressRef.current?.(fraction)
        })
      }
      if (cancel) return
      underlayCacheRef.current = cache
      compositeRef.current()
      onSheetReadyRef.current?.()
    })().catch((err: unknown) => {
      if (err instanceof DOMException && err.name === 'AbortError') return
      if (!cancel) onSheetReadyRef.current?.()
      // Keep the previous frame if a mip step fails.
    })
    return () => {
      cancel = true
    }
  }, [
    mapImages,
    layout.width,
    layout.height,
    layout.field.x,
    layout.field.y,
    layout.field.width,
    layout.field.height,
    align,
    showMap,
  ])

  // Hex grid layer: same backing size as the underlay so strokes stay on the sheet.
  useEffect(() => {
    const dpr = window.devicePixelRatio || 1
    const { width, height } = sheetBackingSize(layout.width, layout.height, dpr)
    let cache = gridCacheRef.current
    if (!cache || cache.width !== width || cache.height !== height) {
      cache = document.createElement('canvas')
      cache.width = width
      cache.height = height
      gridCacheRef.current = cache
    }
    const ctx = cache.getContext('2d')
    if (!ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, cache.width, cache.height)
    if (!showGrid) return
    const pixelScaleX = cache.width / layout.width
    const pixelScaleY = cache.height / layout.height
    ctx.setTransform(pixelScaleX, 0, 0, pixelScaleY, 0, 0)
    const fillAlpha = showMap && mapImages.length > 0 ? gridOpacity : 1
    paintHexGrid(
      ctx,
      map,
      layout.originX,
      layout.originY,
      fillAlpha,
      sheetSpan,
      visibleTerrains,
      sideKind != null,
    )
    compositeRef.current()
  }, [
    map,
    layout.width,
    layout.height,
    layout.originX,
    layout.originY,
    mapImages.length,
    gridOpacity,
    showMap,
    showGrid,
    visibleTerrains,
    visibleSides,
    sideKind,
    sheetSpan?.top,
    sheetSpan?.bottom,
  ])

  // Composite cached layers + calib markers. Hover is a separate chip.
  compositeRef.current = () => {
    const canvas = canvasRef.current
    if (!canvas || layout.width <= 0 || layout.height <= 0) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = window.devicePixelRatio || 1
    const { width: w, height: h } = sheetBackingSize(layout.width, layout.height, dpr)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    canvas.style.width = `${layout.width}px`
    canvas.style.height = `${layout.height}px`

    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    const blit = (layer: HTMLCanvasElement) => {
      const same = layer.width === canvas.width && layer.height === canvas.height
      ctx.imageSmoothingEnabled = !same
      if (!same) ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(layer, 0, 0, canvas.width, canvas.height)
    }
    const underlay = underlayCacheRef.current
    const grid = gridCacheRef.current
    if (underlay) blit(underlay)
    if (grid && showGrid && !vertexPins && !pointBrush) blit(grid)

    const pixelScaleX = canvas.width / layout.width
    const pixelScaleY = canvas.height / layout.height
    ctx.setTransform(pixelScaleX, 0, 0, pixelScaleY, 0, 0)
    if (calibMarkers && calibPhase) {
      drawCalibMarkers(ctx, layout.originX, layout.originY, calibMarkers)
    }
    // Map-only: underlay alone — no JSON side marks. Grid/Both: edit overlays.
    if (showGrid && !vertexPins && !pointBrush) {
      drawHexSides(ctx, map, layout.originX, layout.originY, visibleSides)
    }
    if (vertexPins && vertexPins.length > 0) {
      drawVertexPins(ctx, layout.originX, layout.originY, map, vertexPins)
    }
    if (sideAnchor && sideMode && showGrid) {
      const { x, y } = axialToPixel(sideAnchor.q, sideAnchor.r, HEX_SIZE)
      ctx.strokeStyle = '#e2c16b'
      ctx.lineWidth = 2
      ctx.beginPath()
      const corners = hexCorners(x + layout.originX, y + layout.originY, HEX_SIZE - 1)
      ctx.moveTo(corners[0]!.x, corners[0]!.y)
      for (let i = 1; i < corners.length; i++) ctx.lineTo(corners[i]!.x, corners[i]!.y)
      ctx.closePath()
      ctx.stroke()
      drawAnchorEdges(ctx, sideAnchor, layout.originX, layout.originY, map)
      if (sideHover && sideKind) {
        const [p, c] = sharedSideCorners(sideAnchor.q, sideAnchor.r, sideHover.q, sideHover.r, HEX_SIZE)
        const marked = sideKind === 'river'
          ? !!sideBetween(map, sideAnchor, sideHover)?.river
          : !!sideBetween(map, sideAnchor, sideHover)?.bridge
        ctx.save()
        ctx.globalAlpha = marked ? 1 : 0.9
        if (sideKind === 'river') strokeRiver(ctx, p, c, layout.originX, layout.originY)
        else strokeBridge(ctx, p, c, layout.originX, layout.originY)
        if (marked) {
          ctx.setLineDash([4, 3])
          ctx.strokeStyle = '#f5f0e6'
          ctx.lineWidth = 2
          strokeEdgePortion(
            ctx,
            p,
            c,
            layout.originX,
            layout.originY,
            sideKind === 'bridge' ? 0.25 : 0.02,
            sideKind === 'bridge' ? 0.75 : 0.98,
          )
        }
        ctx.restore()
      }
    }
    ctx.imageSmoothingEnabled = true
    drawUnits(
      ctx,
      map,
      layout.originX,
      layout.originY,
      armedUnitId,
      (id, step) => counterSprite(id, step, () => compositeRef.current()),
      dropPreviewRef.current,
      marchLiveRef.current,
    )
    drawTokens(ctx, map, layout.originX, layout.originY, () => compositeRef.current())
    drawGear(ctx, map, layout.originX, layout.originY, () => compositeRef.current())
    if (pointBrush) {
      drawPointBrush(ctx, layout.originX, layout.originY, pointBrush)
    }
    if (opFloatersActive()) {
      requestAnimationFrame(() => compositeRef.current())
    }
  }

  // Counter OP digits use Brown Beige — redraw once the face font is ready.
  useEffect(() => {
    let alive = true
    void ensureCounterArt().then(() => {
      if (alive) compositeRef.current()
    })
    return () => {
      alive = false
    }
  }, [])

  // Smooth march: rAF + canvas composite only (no React setState per frame).
  useEffect(() => {
    if (!moveAnim || moveAnim.path.length < 2) {
      // Drop the live sprite only after the parent cleared the request — by then
      // the map commit should already place the counter on the destination hex.
      marchLiveRef.current = null
      compositeRef.current()
      return
    }
    const segments = moveAnim.path.length - 1
    const durationMs = Math.min(2600, Math.max(480, segments * 340))
    const started = performance.now()
    let raf = 0
    let finished = false
    marchLiveRef.current = {
      id: moveAnim.id,
      step: moveAnim.step,
      path: moveAnim.path,
      progress: 0,
    }
    compositeRef.current()
    const tick = (now: number) => {
      const t = Math.min(1, (now - started) / durationMs)
      const progress = easeInOutSine(t)
      marchLiveRef.current = {
        id: moveAnim.id,
        step: moveAnim.step,
        path: moveAnim.path,
        progress,
      }
      compositeRef.current()
      if (t < 1) {
        raf = requestAnimationFrame(tick)
        return
      }
      finished = true
      // Hold on the last hex until moveAnim is cleared — clearing here flashes the
      // counter back to its old map cell for a frame before commit lands.
      marchLiveRef.current = {
        id: moveAnim.id,
        step: moveAnim.step,
        path: moveAnim.path,
        progress: 1,
      }
      compositeRef.current()
      onMoveAnimCompleteRef.current?.()
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      if (!finished) {
        marchLiveRef.current = null
      }
    }
  }, [moveAnim])

  useEffect(() => {
    compositeRef.current()
  }, [
    map,
    layout.width,
    layout.height,
    layout.originX,
    layout.originY,
    mapImages,
    align,
    gridOpacity,
    showMap,
    showGrid,
    selectedTerrain,
    visibleTerrains,
    visibleSides,
    calibMarkers,
    calibPhase,
    vertexPins,
    pointBrush,
    sideAnchor,
    sideMode,
    sideKind,
    sideHover,
    armedUnitId,
    hover,
    dropPreview,
    moveAnim?.id,
    moveAnim?.nonce,
    counterRevision,
  ])

  useEffect(() => {
    return subscribeUnitDrag(() => {
      if (!currentUnitDrag()) setDropPreview(null)
    })
  }, [])

  useEffect(() => {
    const canvas = moveCanvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    if (!moveOverlay) {
      canvas.width = 1
      canvas.height = 1
      canvas.style.visibility = 'hidden'
      return
    }
    const dpr = window.devicePixelRatio || 1
    const { width, height } = sheetBackingSize(layout.width, layout.height, dpr)
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    canvas.style.width = `${layout.width}px`
    canvas.style.height = `${layout.height}px`
    canvas.style.visibility = 'visible'
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.setTransform(canvas.width / layout.width, 0, 0, canvas.height / layout.height, 0, 0)
    drawMoveOverlay(ctx, moveOverlay, layout.originX, layout.originY, sheetSpan)
  }, [
    moveOverlay,
    layout.width,
    layout.height,
    layout.originX,
    layout.originY,
    sheetSpan?.top,
    sheetSpan?.bottom,
  ])

  useEffect(() => {
    sideHoverRef.current = null
    onSideHoverRef.current?.(null)
  }, [sideAnchor?.q, sideAnchor?.r, sideMode])

  function panBy(dx: number, dy: number) {
    const viewport = viewportRef.current
    if (!viewport) return
    // Native scroll already clamps to spacer bounds (= full scene including underlay).
    viewport.scrollLeft -= dx
    viewport.scrollTop -= dy
  }

  // Tear down gesture timers / rAF on unmount.
  useEffect(() => {
    return () => {
      if (zoomRafRef.current != null) cancelAnimationFrame(zoomRafRef.current)
      if (commitTimerRef.current != null) window.clearTimeout(commitTimerRef.current)
      if (wheelEndTimerRef.current != null) window.clearTimeout(wheelEndTimerRef.current)
      if (hoverTimerRef.current != null) window.clearTimeout(hoverTimerRef.current)
    }
  }, [])

  // Space = temporary pan (does not steal typing from number inputs).
  useEffect(() => {
    const isTypingTarget = (t: EventTarget | null) => {
      if (!(t instanceof HTMLElement)) return false
      const tag = t.tagName
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat) return
      if (isTypingTarget(e.target)) return
      e.preventDefault()
      spaceHeldRef.current = true
      setSpaceHeld(true)
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return
      spaceHeldRef.current = false
      setSpaceHeld(false)
      if (panRef.current) {
        panRef.current = null
        setPanning(false)
      }
    }
    const onBlur = () => {
      spaceHeldRef.current = false
      setSpaceHeld(false)
      panRef.current = null
      setPanning(false)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  // Wheel zoom (pinch / ctrl) + trackpad pan — live CSS scale, bake zoom throttled/end.
  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return

    const onWheel = (e: WheelEvent) => {
      // Trackpad pinch on Mac synthesizes wheel + ctrlKey; also support ctrl/meta+wheel.
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        const factor = Math.exp(-e.deltaY * 0.01)
        const base = pendingZoomRef.current?.scale ?? liveScaleRef.current
        const resolved = resolveGestureScale(base * factor)
        if (resolved != null) scheduleLiveZoom(e.clientX, e.clientY, resolved)
        if (wheelEndTimerRef.current != null) {
          window.clearTimeout(wheelEndTimerRef.current)
        }
        wheelEndTimerRef.current = window.setTimeout(() => {
          wheelEndTimerRef.current = null
          flushZoomCommit()
        }, WHEEL_GESTURE_END_MS)
        return
      }
      // Two-finger trackpad pan: apply deltas ourselves so the canvas under the
      // cursor does not swallow scroll (touch-action: none / nested scroll).
      if (e.deltaX !== 0 || e.deltaY !== 0) {
        e.preventDefault()
        panBy(-e.deltaX, -e.deltaY)
      }
    }

    viewport.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      viewport.removeEventListener('wheel', onWheel)
      if (wheelEndTimerRef.current != null) {
        window.clearTimeout(wheelEndTimerRef.current)
        wheelEndTimerRef.current = null
      }
    }
    // scheduleLiveZoom/panBy close over refs; rebind when layout size changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional
  }, [layout.width, layout.height])

  // Touch: two-finger pinch + pan — scale from gesture start (stable), DOM live.
  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        paintingRef.current = false
        gestureActiveRef.current = true
        const a = e.touches[0]!
        const b = e.touches[1]!
        const mid = touchMidpoint(a, b)
        pinchRef.current = {
          startDist: Math.max(1, touchDistance(a, b)),
          startScale: liveScaleRef.current,
          midX: mid.x,
          midY: mid.y,
        }
      }
    }

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || !pinchRef.current) return
      e.preventDefault()
      const a = e.touches[0]!
      const b = e.touches[1]!
      const dist = touchDistance(a, b)
      const mid = touchMidpoint(a, b)
      const prev = pinchRef.current

      // Pan by midpoint delta, then zoom around the new midpoint (same frame).
      panBy(mid.x - prev.midX, mid.y - prev.midY)
      const nextScale = prev.startScale * (dist / prev.startDist)
      const resolved = resolveGestureScale(nextScale)
      if (resolved != null) applyLiveZoom(mid.x, mid.y, resolved)
      scheduleZoomCommit()

      pinchRef.current = {
        startDist: prev.startDist,
        startScale: prev.startScale,
        midX: mid.x,
        midY: mid.y,
      }
    }

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        pinchRef.current = null
        flushZoomCommit()
      }
    }

    viewport.addEventListener('touchstart', onTouchStart, { passive: true })
    viewport.addEventListener('touchmove', onTouchMove, { passive: false })
    viewport.addEventListener('touchend', onTouchEnd)
    viewport.addEventListener('touchcancel', onTouchEnd)
    return () => {
      viewport.removeEventListener('touchstart', onTouchStart)
      viewport.removeEventListener('touchmove', onTouchMove)
      viewport.removeEventListener('touchend', onTouchEnd)
      viewport.removeEventListener('touchcancel', onTouchEnd)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional
  }, [layout.width, layout.height])

  /** Canvas-local point (relative to hex origin), accounting for CSS view zoom. */
  function eventToLocal(e: { clientX: number; clientY: number }): CalibMapClick | null {
    const canvas = canvasRef.current
    if (!canvas) return null
    const rect = canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    return {
      x: ((e.clientX - rect.left) / rect.width) * layout.width - layout.originX,
      y: ((e.clientY - rect.top) / rect.height) * layout.height - layout.originY,
    }
  }

  function eventToHex(e: { clientX: number; clientY: number }): { q: number; r: number } | null {
    const local = eventToLocal(e)
    if (!local) return null
    const hex = pixelToAxial(local.x, local.y, HEX_SIZE)
    if (!inBounds(map, hex.q, hex.r)) return null
    if (hexPastSheet(hex.q, hex.r, sheetSpan)) return null
    return hex
  }

  function paintAt(e: { clientX: number; clientY: number }) {
    const hex = eventToHex(e)
    if (!hex) return
    onPaint(hex.q, hex.r)
  }

  function readUnitDrag(dataTransfer: DataTransfer | null): { id: string; step: 0 | 1 } | null {
    if (!dataTransfer) return currentUnitDrag()
    const raw =
      dataTransfer.getData(UNIT_DRAG_MIME) ||
      dataTransfer.getData('text/plain')
    return parseUnitDragPayload(raw) ?? currentUnitDrag()
  }

  function onDragOverCanvas(e: ReactDragEvent<HTMLCanvasElement>) {
    if (!onDropUnit) return
    const drag = currentUnitDrag()
    if (!drag) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    const hex = eventToHex(e)
    reportHover(hex)
    setDropPreview((prev) => {
      if (!hex) return null
      if (prev && prev.id === drag.id && prev.step === drag.step && prev.q === hex.q && prev.r === hex.r) {
        return prev
      }
      return { id: drag.id, step: drag.step, q: hex.q, r: hex.r }
    })
  }

  function onDropCanvas(e: ReactDragEvent<HTMLCanvasElement>) {
    if (!onDropUnit) return
    e.preventDefault()
    const payload = readUnitDrag(e.dataTransfer)
    const hex = eventToHex(e)
    setDropPreview(null)
    endUnitDrag()
    if (!payload || !hex) return
    onDropUnit(payload.id, hex.q, hex.r, payload.step)
  }

  function shouldPan(e: ReactMouseEvent | PointerEvent): boolean {
    if (e.button === 1) return true // middle
    if (tool === 'pan' && e.button === 0) return true
    if (spaceHeldRef.current && e.button === 0) return true
    return false
  }

  function onPointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    if (shouldPan(e)) {
      e.preventDefault()
      paintingRef.current = false
      panRef.current = { pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY }
      setPanning(true)
      canvasRef.current?.setPointerCapture(e.pointerId)
      return
    }
    if (e.button !== 0) return

    if (tool === 'points') {
      if (e.detail > 1) return
      const local = eventToLocal(e)
      if (local) onPointBrushRef.current?.(local)
      return
    }

    if (vertexPinsRef.current) {
      const local = eventToLocal(e)
      const id = local ? hitVertexPin(vertexPinsRef.current, local.x, local.y) : null
      if (id != null) {
        dragPinRef.current = id
        canvasRef.current?.setPointerCapture(e.pointerId)
      }
      return
    }

    // 2-point calibration: map clicks (any spot) then overlay hex picks.
    if (calibPhase === 'map1' || calibPhase === 'map2') {
      const local = eventToLocal(e)
      if (local) onCalibMapClick?.(local)
      return
    }
    if (calibPhase === 'hex1' || calibPhase === 'hex2') {
      const hex = eventToHex(e)
      if (hex) onCalibHexClick?.(hex)
      return
    }

    if (tool !== 'paint') return
    // detail > 1 = 2nd+ click of a multi-click — leave paint to dblclick picker.
    if (e.detail > 1) return
    if (sideMode) {
      const edge = edgeAtEvent(e)
      if (sideAnchor && edge) onSideEdge?.(sideAnchor, edge)
      else {
        const hex = eventToHex(e)
        if (hex) onPaint(hex.q, hex.r)
      }
      return
    }
    if (unitMode || moveMode) {
      const hex = eventToHex(e)
      if (hex) onPaint(hex.q, hex.r)
      return
    }
    paintingRef.current = true
    paintAt(e)
  }

  function onDoubleClick(e: ReactMouseEvent<HTMLCanvasElement>) {
    e.preventDefault()
    if (calibPhase || sideMode || unitMode || moveMode || tool !== 'paint' || spaceHeldRef.current) return
    const hex = eventToHex(e)
    if (!hex) return
    onDoubleClickHex?.(hex, e.clientX, e.clientY)
  }

  function edgeAtEvent(e: { clientX: number; clientY: number }) {
    if (!sideAnchor) return null
    const local = eventToLocal(e)
    if (!local) return null
    return nearestHexEdge(
      sideAnchor.q,
      sideAnchor.r,
      local.x,
      local.y,
      HEX_SIZE,
      EDGE_HIT_DISTANCE,
      (neighbor) => inBounds(map, neighbor.q, neighbor.r),
    )
  }

  function reportSideHover(neighbor: { q: number; r: number } | null) {
    if (sameCell(sideHoverRef.current, neighbor)) return
    sideHoverRef.current = neighbor
    onSideHoverRef.current?.(neighbor)
  }

  function reportHover(hex: { q: number; r: number } | null) {
    if (sameCell(hoverCellRef.current, hex)) return
    hoverCellRef.current = hex
    positionHover(liveScaleRef.current)
    // Status text is coalesced onto a later turn so the outline paints before React.
    hoverNotifyRef.current = hex
    if (hoverTimerRef.current != null) return
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null
      const next = hoverNotifyRef.current
      if (next === undefined) return
      hoverNotifyRef.current = undefined
      onHover(next)
    }, 0)
  }

  function onPointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const pan = panRef.current
    if (dragPinRef.current != null) {
      const local = eventToLocal(e)
      if (local) onVertexPinRef.current?.(dragPinRef.current, local.x, local.y)
      return
    }
    if (pan && pan.pointerId === e.pointerId) {
      panBy(e.clientX - pan.lastX, e.clientY - pan.lastY)
      pan.lastX = e.clientX
      pan.lastY = e.clientY
      return
    }
    if (calibPhase || tool !== 'paint' || spaceHeldRef.current) {
      reportHover(calibPhase === 'hex1' || calibPhase === 'hex2' ? eventToHex(e) : null)
      reportSideHover(null)
      return
    }
    const hex = eventToHex(e)
    reportHover(hex)
    if (sideMode) {
      reportSideHover(edgeAtEvent(e))
      return
    }
    reportSideHover(null)
    if (unitMode) return
    if (paintingRef.current && hex) {
      onPaint(hex.q, hex.r)
    }
  }

  function endPan(e: React.PointerEvent<HTMLCanvasElement>) {
    if (panRef.current?.pointerId === e.pointerId) {
      panRef.current = null
      setPanning(false)
      try {
        canvasRef.current?.releasePointerCapture(e.pointerId)
      } catch {
        // already released
      }
    }
    paintingRef.current = false
    dragPinRef.current = null
  }

  return (
    <div className="hex-viewport-shell">
      {moveOverlay && (moveOverlay.path.length > 0 || moveOverlay.reach.length === 0) ? (
        <div className="move-route-card-layer">
          <MoveRouteCard overlay={moveOverlay} />
        </div>
      ) : null}
      <div ref={viewportRef} className="hex-viewport" aria-label="Map">
        <div
          ref={spacerRef}
          className="hex-canvas-spacer"
          style={{
            // Size driven by liveScaleRef (useLayoutEffect / applyLiveZoom) — not React zoom state.
            position: 'relative',
          }}
        >
        <canvas
          ref={canvasRef}
          className="hex-canvas"
          aria-label="Hex map"
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: layout.width,
            height: layout.height,
            transformOrigin: '0 0',
            willChange: 'transform',
            touchAction: 'none',
            cursor: vertexPins
              ? dragPinRef.current != null
                ? 'grabbing'
                : 'grab'
              : wantPanCursor
                ? panning
                  ? 'grabbing'
                  : 'grab'
                : 'crosshair',
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endPan}
          onPointerCancel={endPan}
          onPointerLeave={() => {
            if (!panRef.current) {
              paintingRef.current = false
              reportHover(null)
              reportSideHover(null)
            }
          }}
          onDragOver={onDragOverCanvas}
          onDragLeave={() => {
            reportHover(null)
            setDropPreview(null)
          }}
          onDrop={onDropCanvas}
          onDoubleClick={onDoubleClick}
          onAuxClick={(e) => {
            // Block middle-click default (autoscroll / open tab) while panning.
            if (e.button === 1) e.preventDefault()
          }}
          onContextMenu={(e) => {
            if (tool === 'pan' || spaceHeldRef.current) e.preventDefault()
          }}
        />
        <canvas
          ref={moveCanvasRef}
          className="hex-canvas"
          aria-hidden
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            pointerEvents: 'none',
            transformOrigin: '0 0',
            visibility: 'hidden',
          }}
        />
        <canvas
          ref={hoverCanvasRef}
          className="hex-canvas"
          aria-hidden
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            pointerEvents: 'none',
            transformOrigin: '0 0',
          }}
        />
        </div>
      </div>
    </div>
  )
}

export { MIN_VIEW_SCALE, MAX_VIEW_SCALE }
