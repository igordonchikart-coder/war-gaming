import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { HEX_SIZE, effectiveUnderlayScales } from '../underlay/calibrate'
import { hexPastSheet, visibleSheetHexSpan } from '../underlay/sheetSpan'
import { weatherLabel, unitRemaining, type MoveOverlay } from '../../game/move'
import {
  hexSideLabelI18n,
  terrainLabelI18n,
  t,
} from '../../i18n'
import {
  SIDE_COLORS,
  SIDE_FRAME,
  SIDE_FRAME_SELECTED,
  SIDE_HEX_OUTLINE,
  unitById,
  type Side,
} from '../../game/roster'
import { equipmentById } from '../../game/equipment'
import { tokenDef, type TokenKind } from '../../game/tokens'
import { attackAimAt } from '../../game/combat'
import { stukaAimAt } from '../../game/tokenOps'
import {
  UNIT_DRAG_MIME,
  currentUnitDrag,
  endUnitDrag,
  parseUnitDragPayload,
  subscribeUnitDrag,
} from '../../game/unitDrag'
import { axialToPixel, hexCorners, nearestHexEdge, oddqNeighbors, pixelToAxial, sharedSideCorners } from '../../hex/math'
import { markedBridgeCenter, pontoonReachableNeighbors, tokenOnEdge } from '../../game/tokenEdge'
import { activeSideOf } from '../../game/turn'
import { markedTownCenter, townHexes, townKey } from '../../game/towns'
import { getTerrain, inBounds, orderedSide, sideBetween } from '../model/map'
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
  HEX_SIDE_COLORS,
  TERRAIN_COLORS,
  type HexSideKind,
  type MapData,
  type Terrain,
  type ViewportFitMode,
} from '../model/types'
import {
  CHIP_FRAME,
  CHIP_FRAME_REF,
  chipFrameBorderScale,
  chipFrameEdge,
  chipFrameStroke,
  type ChipFrameTone,
} from '../../game/chipFrame'
import {
  applyMarkFont,
  counterFontCss,
  drawCounterOpDigit,
  drawCounterStats,
  ensureCounterArt,
  ensureCounterFont,
  ensureMarkFont,
} from '../../game/counterFont'

const PADDING = 24
/** Floor for the whole-sheet overview only. Normal zoom cannot go below screen width. */
const MIN_VIEW_SCALE = 0.05
const MAX_VIEW_SCALE = 4

export type CanvasTool = 'paint' | 'pan' | 'points' | 'cities' | 'bridges'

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
  onPaint: (q: number, r: number, edgeNeighbor?: { q: number; r: number } | null) => void
  /**
   * Pontoon placement: soft-highlight free river edges of the hovered hex and
   * pass the nearest river neighbor on click.
   */
  riverEdgePick?: boolean
  /** Neighbor across the highlighted river edge while riverEdgePick is on. */
  onRiverEdgeHover?: (neighbor: { q: number; r: number } | null) => void
  /** Armed mark from the left tray — drives aim zone + ghost at final size. */
  armedTokenKind?: TokenKind | null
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
  /** Mark or remove a printed city's visual center. */
  onCityCenter?: (point: CalibMapClick) => void
  /** Mark or remove a printed bridge symbol's visual center. */
  onBridgeCenter?: (point: CalibMapClick) => void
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
  /**
   * Armed Tokens mark tip — same floating card as movement cost.
   * Shown instead of the route card while a mark is armed.
   */
  tokenHint?: {
    title: string
    src: string
    detail: string
    ok: boolean
    /** Declared attack under the pointer — click cancels. */
    cancel?: boolean
    /** Hovering your own chip before arming an Attack — large face preview. */
    unitPick?: {
      id: string
      step: 0 | 1
      ap: number
      op: number
      badge: string
      name: string
      formation: string
      bonuses: Array<{
        badge: string
        name: string
        effect: string
        condition: string
        cost: string
        rules: string
      }>
    }
  } | null
  /** Target, attackers, and retreat choices for the open combat panel. */
  combatOverlay?: CombatMapOverlay | null
  /** Counter march request. HexCanvas runs a smooth rAF; call onMoveAnimComplete when done. */
  moveAnim?: MoveAnim | null
  /** Fired once after the counter finishes sliding to the last hex. */
  onMoveAnimComplete?: () => void
  /** Combat casualties to play (B&W → fade). Parallel; call onCasualtyAnimComplete when all finish. */
  casualtyAnims?: readonly CasualtyAnim[] | null
  onCasualtyAnimComplete?: () => void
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

/** Combat loss: "Destroyed" floater then fade (eliminate), or card-flip to reduced face. */
export type CasualtyAnim = {
  id: string
  q: number
  r: number
  /** Sprite face at the start of the hit. */
  fromStep: 0 | 1
  kind: 'eliminate' | 'flip'
  /** Reduced face after a flip. Ignored for eliminate. */
  toStep?: 0 | 1
  nonce: number
}

type CasualtyLive = {
  id: string
  q: number
  r: number
  fromStep: 0 | 1
  kind: 'eliminate' | 'flip'
  toStep: 0 | 1
  /** 0..1 overall progress. */
  t: number
}

export type CombatMapOverlay = {
  target: { q: number; r: number }
  attackers: readonly { q: number; r: number }[]
  /** Legal retreat hexes; `unitIds` are who may step here (map-click picks them). */
  retreatHexes: readonly {
    q: number
    r: number
    riverDamage?: boolean
    unitIds: readonly string[]
  }[]
  selectedRetreats: readonly { q: number; r: number }[]
  phase: 'setup' | 'outcome'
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

/** Unmoved pioneers of the phasing side — pontoon edges must touch one of these hexes. */
function phasingPioneerHexKeys(map: MapData): Set<string> {
  const side = activeSideOf(map)
  const keys = new Set<string>()
  for (const unit of map.units ?? []) {
    const def = unitById(unit.id)
    if (def?.side === side && def.perk === 'pioneer' && !unit.spent && !unit.attacked) {
      keys.add(`${unit.q},${unit.r}`)
    }
  }
  return keys
}

function buildablePontoonEdges(
  map: MapData,
  q: number,
  r: number,
): { q: number; r: number }[] {
  return pontoonReachableNeighbors(map, q, r, phasingPioneerHexKeys(map))
}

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
/** Extra redraw hooks while a counter sheet is still decoding (main + overlay). */
const counterSpriteWaiters = new Map<string, Set<() => void>>()

/** Original counter art from public/units. Null until the file has loaded. */
function counterSprite(id: string, step: 0 | 1, onLoad: () => void): HTMLImageElement | null {
  const key = `${id}-${step}`
  let img = counterSprites.get(key)
  if (!img) {
    img = new Image()
    img.decoding = 'async'
    img.onload = () => {
      const waiters = counterSpriteWaiters.get(key)
      counterSpriteWaiters.delete(key)
      waiters?.forEach((notify) => notify())
    }
    img.onerror = () => {
      counterSpriteWaiters.delete(key)
    }
    img.src = `/units/${key}.webp`
    counterSprites.set(key, img)
  }
  if (!(img.complete && img.naturalWidth > 0)) {
    let waiters = counterSpriteWaiters.get(key)
    if (!waiters) {
      waiters = new Set()
      counterSpriteWaiters.set(key, waiters)
    }
    waiters.add(onLoad)
    return null
  }
  return img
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

type FrameTint = { stroke: string; edge: string }

function chipFrameMetrics(
  w: number,
  h: number,
  tone: ChipFrameTone = 'idle',
  borderBoost = 1,
) {
  const scale = Math.min(w, h) / CHIP_FRAME_REF
  const b = Math.max(
    0.35,
    CHIP_FRAME.borderPx * scale * chipFrameBorderScale(tone) * borderBoost,
  )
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
  tint?: FrameTint | null,
  borderBoost = 1,
) {
  const { b, rad } = chipFrameMetrics(w, h, tone, borderBoost)
  // Faction cardboard (tint); without tint, kraft fallback.
  const stroke = tint ? tint.stroke : chipFrameStroke(tone)
  ctx.save()
  ctx.strokeStyle = stroke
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
  opts?: {
    alpha?: number
    frame?: ChipFrameTone
    tint?: FrameTint | null
    borderBoost?: number
  },
) {
  const alpha = opts?.alpha ?? 1
  const tone = opts?.frame
  const tint = opts?.tint
  const borderBoost = opts?.borderBoost ?? 1
  const metrics = tone ? chipFrameMetrics(w, h, tone, borderBoost) : null
  const rad = metrics?.rad ?? 0

  ctx.save()
  ctx.globalAlpha = alpha
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  if (tone) {
    const depth = metrics!.depth
    const edge = tint ? tint.edge : chipFrameEdge(tone)
    ctx.save()
    ctx.shadowColor = CHIP_FRAME.shadow
    ctx.shadowBlur = metrics!.shadowBlur
    ctx.shadowOffsetX = depth * 0.7
    ctx.shadowOffsetY = depth * 1.15
    ctx.fillStyle = edge
    ctx.beginPath()
    ctx.roundRect(left + depth * 0.55, top + depth * 0.8, w, h, rad)
    ctx.fill()
    ctx.restore()

    // Clip + draw only the art. Do not flood-fill kraft under the sprite:
    // many counters have intentional transparency (Fenrir black plates, cut
    // corners); a full-rect panel showed through as empty parchment cards.
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(left, top, w, h, rad)
    ctx.clip()
    ctx.drawImage(sprite, left, top, w, h)
    ctx.restore()
    drawSoftFrame(ctx, left, top, w, h, tone, tint, borderBoost)
  } else {
    ctx.drawImage(sprite, left, top, w, h)
  }
  ctx.restore()
}

/** Same pixel size for placed marks and placement ghosts. */
const TOKEN_MARK_SIZE = HEX_SIZE * 0.72

/** Pixel anchor for a token: hex center, or midpoint of a bridge edge when q2/r2 set. */
function tokenAnchor(
  tok: { q: number; r: number; q2?: number; r2?: number },
  map?: MapData,
  kind?: TokenKind,
): { x: number; y: number } {
  if (tok.q2 != null && tok.r2 != null) {
    const marked = map ? markedBridgeCenter(map, tok) : null
    if (marked) return marked
    const a = axialToPixel(tok.q, tok.r, HEX_SIZE)
    const b = axialToPixel(tok.q2, tok.r2, HEX_SIZE)
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  }
  if (map && (kind === 'stuka' || kind === 'destroy' || kind === 'mines' || kind === 'repair')) {
    const marked = markedTownCenter(map, tok.q, tok.r)
    if (marked) return marked
    const city = townHexes(map, tok.q, tok.r)
    if (city.length > 1) {
      const points = city.map((hex) => axialToPixel(hex.q, hex.r, HEX_SIZE))
      return {
        x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
        y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
      }
    }
  }
  return axialToPixel(tok.q, tok.r, HEX_SIZE)
}

/** Art points east; rotate so the tip faces from (q2,r2) toward (q,r). */
function tokenAimAngle(tok: { q: number; r: number; q2?: number; r2?: number }): number | null {
  if (tok.q2 == null || tok.r2 == null) return null
  const from = axialToPixel(tok.q2, tok.r2, HEX_SIZE)
  const to = axialToPixel(tok.q, tok.r, HEX_SIZE)
  return Math.atan2(to.y - from.y, to.x - from.x)
}

function drawTokenMark(
  ctx: CanvasRenderingContext2D,
  src: string,
  anchor: { q: number; r: number; q2?: number; r2?: number },
  originX: number,
  originY: number,
  onLoad: () => void,
  opts?: { alpha?: number; rotate?: boolean; map?: MapData; kind?: TokenKind; scale?: number },
) {
  const sprite = markSprite(src, onLoad)
  if (!sprite) return
  const { x, y } = tokenAnchor(anchor, opts?.map, opts?.kind)
  const size = TOKEN_MARK_SIZE * (opts?.scale ?? 1)
  const cx = x + originX
  const cy = y + originY
  const angle = opts?.rotate ? tokenAimAngle(anchor) : null
  if (angle == null) {
    drawThickSprite(ctx, sprite, cx - size / 2, cy - size / 2, size, size, {
      alpha: opts?.alpha ?? 1,
    })
    return
  }
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(angle)
  drawThickSprite(ctx, sprite, -size / 2, -size / 2, size, size, {
    alpha: opts?.alpha ?? 1,
  })
  ctx.restore()
}

function drawTokenGhost(
  ctx: CanvasRenderingContext2D,
  src: string,
  anchor: { q: number; r: number; q2?: number; r2?: number },
  originX: number,
  originY: number,
  onLoad: () => void,
  opts?: { alpha?: number; rotate?: boolean; map?: MapData; kind?: TokenKind; scale?: number },
) {
  drawTokenMark(ctx, src, anchor, originX, originY, onLoad, {
    alpha: opts?.alpha ?? 0.78,
    rotate: opts?.rotate,
    map: opts?.map,
    kind: opts?.kind,
    scale: opts?.scale,
  })
}

function fillHexAim(
  ctx: CanvasRenderingContext2D,
  q: number,
  r: number,
  originX: number,
  originY: number,
  fill: string,
  stroke: string,
) {
  const { x, y } = axialToPixel(q, r, HEX_SIZE)
  const corners = hexCorners(x + originX, y + originY, HEX_SIZE - 1.2)
  ctx.save()
  ctx.beginPath()
  ctx.moveTo(corners[0]!.x, corners[0]!.y)
  for (let i = 1; i < corners.length; i++) ctx.lineTo(corners[i]!.x, corners[i]!.y)
  ctx.closePath()
  ctx.fillStyle = fill
  ctx.fill()
  ctx.strokeStyle = stroke
  ctx.lineWidth = 2.2
  ctx.stroke()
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
  const size = TOKEN_MARK_SIZE
  // Group by hex (or edge) for slight fan-out when several sit together.
  const bySlot = new Map<string, typeof tokens>()
  for (const tok of tokens) {
    const k =
      tok.q2 != null && tok.r2 != null
        ? (() => {
            const s = orderedSide({ q: tok.q, r: tok.r }, { q: tok.q2, r: tok.r2 })
            return `edge:${s.q1},${s.r1}|${s.q2},${s.r2}`
          })()
        : (tok.kind === 'stuka' || tok.kind === 'destroy' || tok.kind === 'mines' || tok.kind === 'repair')
          ? `town:${townKey(map, tok.q, tok.r) ?? `${tok.q},${tok.r}`}`
          : `${tok.q},${tok.r}`
    const list = bySlot.get(k)
    if (list) list.push(tok)
    else bySlot.set(k, [tok])
  }
  for (const group of bySlot.values()) {
    group.forEach((tok, index) => {
      const def = tokenDef(tok.kind)
      if (!def) return
      // Attack arrows are painted on the top (move) canvas so they sit above hex outlines.
      if (tok.kind === 'attack') return
      const sprite = markSprite(def.src, onLoad)
      if (!sprite) return
      const citySize = tok.q2 == null && (tok.kind === 'stuka' || tok.kind === 'destroy' || tok.kind === 'mines' || tok.kind === 'repair')
        ? townHexes(map, tok.q, tok.r).length
        : 0
      const markSize = size * (citySize > 0 ? (citySize > 1 ? 1.42 : 1.32) : 1)
      const { x, y } = tokenAnchor(tok, map, tok.kind)
      const fan = (index - (group.length - 1) / 2) * (size * 0.35)
      const ox = tok.unitId ? HEX_SIZE * 0.42 : fan
      const oy = tok.unitId ? -HEX_SIZE * 0.35 : fan * 0.2
      const cx = x + originX + ox
      const cy = y + originY + oy
      drawThickSprite(ctx, sprite, cx - markSize / 2, cy - markSize / 2, markSize, markSize)
    })
  }
}

/** One arrow per attacker hex → defender (two attackers → two arrows). */
function attackEdgeAnchors(
  map: MapData,
  tok: { q: number; r: number; q2?: number; r2?: number; attackerIds?: string[] },
): { q: number; r: number; q2: number; r2: number }[] {
  const edges: { q: number; r: number; q2: number; r2: number }[] = []
  const seen = new Set<string>()
  const push = (q2: number, r2: number) => {
    const key = `${q2},${r2}`
    if (seen.has(key)) return
    seen.add(key)
    edges.push({ q: tok.q, r: tok.r, q2, r2 })
  }
  for (const id of tok.attackerIds ?? []) {
    const unit = (map.units ?? []).find((u) => u.id === id)
    if (unit) push(unit.q, unit.r)
  }
  if (!edges.length && tok.q2 != null && tok.r2 != null) push(tok.q2, tok.r2)
  return edges
}

/** Attack marks on the top canvas — above hover outline and combat washes. */
function drawAttackMarks(
  ctx: CanvasRenderingContext2D,
  map: MapData,
  originX: number,
  originY: number,
  onLoad: () => void,
  ghostEdges?: { q: number; r: number; q2: number; r2: number }[] | null,
) {
  const def = tokenDef('attack')
  if (!def) return
  for (const tok of map.tokens ?? []) {
    if (tok.kind !== 'attack') continue
    for (const anchor of attackEdgeAnchors(map, tok)) {
      drawTokenMark(ctx, def.src, anchor, originX, originY, onLoad, { rotate: true })
    }
  }
  for (const edge of ghostEdges ?? []) {
    drawTokenGhost(ctx, def.src, edge, originX, originY, onLoad, { rotate: true })
  }
}

/** Small equipment cards riding next to one regiment counter (host center in canvas space). */
function drawUnitGearAt(
  ctx: CanvasRenderingContext2D,
  map: MapData,
  unitId: string,
  hostCx: number,
  hostCy: number,
  onLoad: () => void,
) {
  const list = (map.gear ?? []).filter((g) => g.unitId === unitId)
  if (!list.length) return
  const w = HEX_SIZE * 0.38
  const h = w * 2.1
  const sorted = list.slice().sort((a, b) => (a.slot ?? 9) - (b.slot ?? 9))
  sorted.forEach((g, index) => {
    const def = equipmentById(g.tokenId)
    if (!def) return
    const sprite = markSprite(def.src, onLoad)
    if (!sprite) return
    const ox = -HEX_SIZE * 0.55 - index * (w * 0.55)
    const oy = HEX_SIZE * 0.05
    const cx = hostCx + ox
    const cy = hostCy + oy
    drawThickSprite(ctx, sprite, cx - w / 2, cy - h / 2, w, h)
  })
}

/** Small equipment cards riding next to regiment counters. */
function drawGear(
  ctx: CanvasRenderingContext2D,
  map: MapData,
  originX: number,
  originY: number,
  onLoad: () => void,
  opts?: { skipUnitIds?: ReadonlySet<string> | null },
) {
  const gear = map.gear
  if (!gear?.length) return
  const skip = opts?.skipUnitIds
  const seen = new Set<string>()
  for (const g of gear) {
    if (seen.has(g.unitId) || skip?.has(g.unitId)) continue
    seen.add(g.unitId)
    const host = (map.units ?? []).find((u) => u.id === g.unitId)
    if (!host) continue
    const { x, y } = axialToPixel(host.q, host.r, HEX_SIZE)
    drawUnitGearAt(ctx, map, g.unitId, x + originX, y + originY, onLoad)
  }
}

function chipFrameTone(
  unitId: string,
  armedUnitId: string | null,
): ChipFrameTone {
  if (armedUnitId === unitId) return 'selected'
  return 'idle'
}

/** Last known remaining OP per unit — drives ± floaters (DOM above FloatingAid). */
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
/** Imperative DOM painter — set from HexCanvas so ± chips clear FloatingAid sheets. */
let paintOpFloatersDom: (() => void) | null = null
let opFloaterDomRaf = 0

function opFloatersActive(): boolean {
  const now = performance.now()
  return opFloaters.some((f) => now - f.started < OP_FLOAT_MS)
}

function scheduleOpFloaterDom() {
  paintOpFloatersDom?.()
  if (opFloaterDomRaf || !opFloatersActive()) return
  const tick = () => {
    opFloaterDomRaf = 0
    paintOpFloatersDom?.()
    if (opFloatersActive()) opFloaterDomRaf = requestAnimationFrame(tick)
  }
  opFloaterDomRaf = requestAnimationFrame(tick)
}

function syncOpFloaters(map: MapData) {
  let spawned = false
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
      spawned = true
    }
    opSeenRef.set(placed.id, rem)
  }
  for (const id of [...opSeenRef.keys()]) {
    if (!live.has(id)) opSeenRef.delete(id)
  }
  if (spawned) scheduleOpFloaterDom()
}

/** Bake current OP into the seen map without spawning ± floaters (turn restore). */
function absorbOpSeen(map: MapData) {
  opFloaters.length = 0
  if (opFloaterDomRaf) {
    cancelAnimationFrame(opFloaterDomRaf)
    opFloaterDomRaf = 0
  }
  paintOpFloatersDom?.()
  const live = new Set<string>()
  for (const placed of map.units ?? []) {
    live.add(placed.id)
    opSeenRef.set(placed.id, unitRemaining(placed, map))
  }
  for (const id of [...opSeenRef.keys()]) {
    if (!live.has(id)) opSeenRef.delete(id)
  }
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

function drawCounterSprite(
  ctx: CanvasRenderingContext2D,
  sprite: HTMLImageElement,
  cx: number,
  cy: number,
  alpha = 1,
  frame: ChipFrameTone = 'idle',
  stats?: { ap: number; op: number },
  opts?: {
    grayscale?: number
    /** Pre-baked B&W chip — avoids per-frame `ctx.filter` during death FX. */
    graySprite?: HTMLCanvasElement | null
    tint?: FrameTint | null
    borderBoost?: number
  },
) {
  const h = counterSheetHeight()
  const w = h * (sprite.naturalWidth / Math.max(1, sprite.naturalHeight))
  const left = cx - w / 2
  const top = cy - h / 2
  const gray = opts?.grayscale ?? 0
  const frameOpts = {
    alpha,
    frame,
    tint: opts?.tint,
    borderBoost: opts?.borderBoost,
  }
  if (gray > 0.5 && opts?.graySprite) {
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.drawImage(opts.graySprite, left, top, w, h)
    ctx.restore()
  } else if (gray > 0.001 && !opts?.graySprite) {
    // Rare path (no bake) — filter only the chip.
    ctx.save()
    ctx.filter = `grayscale(${Math.min(1, Math.max(0, gray))})`
    drawThickSprite(ctx, sprite, left, top, w, h, frameOpts)
    ctx.restore()
  } else {
    drawThickSprite(ctx, sprite, left, top, w, h, frameOpts)
  }
  if (stats && alpha > 0.15 && gray < 0.85) {
    drawCounterStats(ctx, left, top, w, h, stats.ap, stats.op)
  }
  // Ability / character chips stay in the hover tip — not painted on the kraft card.
}

/** One-time B&W bake for eliminate FX — `ctx.filter` only here, not every frame. */
function bakeGrayCounterSprite(
  sprite: HTMLImageElement,
  tint: FrameTint | null | undefined,
): HTMLCanvasElement {
  const h = counterSheetHeight()
  const w = h * (sprite.naturalWidth / Math.max(1, sprite.naturalHeight))
  const canvas = document.createElement('canvas')
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  canvas.width = Math.max(1, Math.ceil(w * dpr))
  canvas.height = Math.max(1, Math.ceil(h * dpr))
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.filter = 'grayscale(1)'
  drawThickSprite(ctx, sprite, 0, 0, w, h, { alpha: 1, frame: 'idle', tint: tint ?? undefined })
  ctx.filter = 'none'
  return canvas
}

type AnimDirty = { x: number; y: number; w: number; h: number }

function unionAnimDirty(a: AnimDirty | null, b: AnimDirty): AnimDirty {
  if (!a) return b
  const left = Math.min(a.x, b.x)
  const top = Math.min(a.y, b.y)
  const right = Math.max(a.x + a.w, b.x + b.w)
  const bottom = Math.max(a.y + a.h, b.y + b.h)
  return { x: left, y: top, w: right - left, h: bottom - top }
}

function clampAnimDirty(d: AnimDirty, maxW: number, maxH: number): AnimDirty | null {
  const left = Math.max(0, Math.floor(d.x))
  const top = Math.max(0, Math.floor(d.y))
  const right = Math.min(maxW, Math.ceil(d.x + d.w))
  const bottom = Math.min(maxH, Math.ceil(d.y + d.h))
  if (right <= left || bottom <= top) return null
  return { x: left, y: top, w: right - left, h: bottom - top }
}

/** March / casualty sprites only. `progress < 0` / `t < 0` = hide slot, do not draw. */
function drawUnitMotionSprites(
  ctx: CanvasRenderingContext2D,
  map: MapData,
  originX: number,
  originY: number,
  armedUnitId: string | null,
  spriteFor: (id: string, step: 0 | 1) => HTMLImageElement | null,
  moveAnim: { id: string; step: 0 | 1; path: readonly { q: number; r: number }[]; progress: number } | null,
  casualties: readonly CasualtyLive[] | null,
  grayBake?: ReadonlyMap<string, HTMLCanvasElement> | null,
): AnimDirty | null {
  let dirty: AnimDirty | null = null
  const pad = counterSheetHeight() * 0.85
  const mark = (cx: number, cy: number, scaleX = 1) => {
    const halfW = pad / Math.max(0.2, scaleX)
    const halfH = pad
    dirty = unionAnimDirty(dirty, {
      x: cx - halfW,
      y: cy - halfH,
      w: halfW * 2,
      h: halfH * 2,
    })
  }
  if (moveAnim && moveAnim.path.length > 0 && moveAnim.progress >= 0) {
    const point = pointAlongHexPath(moveAnim.path, moveAnim.progress)
    const sprite = spriteFor(moveAnim.id, moveAnim.step)
    const marching = (map.units ?? []).find((u) => u.id === moveAnim.id)
    const rem = marching ? unitRemaining(marching, map) : undefined
    const cx = point.x + originX
    const cy = point.y + originY
    if (sprite) {
      const def = unitById(moveAnim.id)
      const selected = armedUnitId === moveAnim.id
      drawCounterSprite(
        ctx,
        sprite,
        cx,
        cy,
        1,
        selected ? 'selected' : 'idle',
        def ? { ap: def.ap[moveAnim.step], op: rem ?? def.op[moveAnim.step] } : undefined,
        def
          ? {
              tint: selected ? SIDE_FRAME_SELECTED[def.side] : SIDE_FRAME[def.side],
            }
          : undefined,
      )
    }
    // Keep equipment cards glued to the marching counter.
    drawUnitGearAt(ctx, map, moveAnim.id, cx, cy, () => undefined)
    mark(cx, cy)
  }
  for (const hit of casualties ?? []) {
    if (hit.t < 0) continue
    const look = casualtyVisual(hit.kind, hit.t)
    const step = look.stepPhase === 'to' ? hit.toStep : hit.fromStep
    const sprite = spriteFor(hit.id, step)
    const { x, y } = axialToPixel(hit.q, hit.r, HEX_SIZE)
    const cx = x + originX
    const cy = y + originY
    if (sprite && look.alpha >= 0.02) {
      const def = unitById(hit.id)
      const stats = def ? { ap: def.ap[step], op: def.op[step] } : undefined
      const tint = def ? SIDE_FRAME[def.side] : null
      const baked = grayBake?.get(`${hit.id}:${step}`) ?? null
      ctx.save()
      ctx.translate(cx, cy)
      ctx.scale(look.scaleX * look.scale, look.scale)
      drawCounterSprite(ctx, sprite, 0, 0, look.alpha, 'idle', stats, {
        grayscale: look.grayscale,
        graySprite: baked,
        tint,
      })
      ctx.restore()
      mark(cx, cy, look.scaleX * look.scale)
    }
    if (hit.kind === 'eliminate' && look.labelT >= 0) {
      drawDestroyedFloater(ctx, cx, cy, look.labelT)
      // Floater rises above the counter — keep the dirty rect tall enough.
      const lift = HEX_SIZE * 0.4 + look.labelT * HEX_SIZE * 0.7
      dirty = unionAnimDirty(dirty, {
        x: cx - HEX_SIZE * 1.8,
        y: cy - lift - HEX_SIZE * 0.6,
        w: HEX_SIZE * 3.6,
        h: lift + HEX_SIZE * 1.2,
      })
    }
  }
  return dirty
}

/**
 * Eliminate: snap to baked B&W → "Destroyed" rises → soft dissolve.
 * Wound (flip): Y-axis card flip, full face → reduced face, short settle.
 */
function casualtyVisual(kind: 'eliminate' | 'flip', t: number): {
  stepPhase: 'from' | 'to'
  grayscale: number
  alpha: number
  /** Horizontal squash for the wound flip (1 = face-on, ~0 = edge-on). */
  scaleX: number
  /** Uniform shrink on dissolve (eliminate only). */
  scale: number
  /** 0..1 rising "Destroyed" floater; <0 = none. */
  labelT: number
} {
  const u = Math.min(1, Math.max(0, t))
  if (kind === 'eliminate') {
    // Snap B&W (baked sprite) · label 0.10..0.68 · dissolve 0.42..1.00
    const labelT = u < 0.1 ? -1 : u < 0.68 ? (u - 0.1) / 0.58 : -1
    const dissolve = u < 0.42 ? 0 : easeInOutSine((u - 0.42) / 0.58)
    return {
      stepPhase: 'from',
      grayscale: u < 0.04 ? 0 : 1,
      alpha: 1 - dissolve,
      scaleX: 1,
      scale: 1 - dissolve * 0.16,
      labelT,
    }
  }
  // Card flip with a short settle on the reduced face (avoids a hard cut into retreat).
  if (u >= 0.9) {
    return { stepPhase: 'to', grayscale: 0, alpha: 1, scaleX: 1, scale: 1, labelT: -1 }
  }
  const spin = easeInOutSine(u / 0.9)
  const scaleX = Math.max(0.06, Math.abs(Math.cos(spin * Math.PI)))
  return {
    stepPhase: spin < 0.5 ? 'from' : 'to',
    grayscale: 0,
    alpha: 1,
    scaleX,
    scale: 1,
    labelT: -1,
  }
}

/** Same stroke/fill language as the −OP floater chips. */
function drawDestroyedFloater(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  labelT: number,
) {
  const lift = HEX_SIZE * 0.4 + labelT * HEX_SIZE * 0.65
  ctx.save()
  // Soft rise: hold readable mid-flight, ease out near the top.
  const fade = labelT < 0.7 ? 1 : 1 - easeInOutSine((labelT - 0.7) / 0.3)
  ctx.globalAlpha = Math.max(0, fade)
  ctx.font = counterFontCss(13)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 3.4
  ctx.strokeStyle = 'rgba(255, 250, 240, 0.96)'
  ctx.strokeText('Destroyed', cx, cy - lift)
  ctx.fillStyle = '#a8342c'
  ctx.fillText('Destroyed', cx, cy - lift)
  ctx.restore()
}

/**
 * Draw only the phasing side at `breathScale` (dirty-rect pulse). Returns CSS-space
 * bounds covering the max swell so the previous frame can be restored from the still.
 */
function drawPhasingBreathSprites(
  ctx: CanvasRenderingContext2D,
  map: MapData,
  originX: number,
  originY: number,
  phasingSide: Side,
  breathScale: number,
  spriteFor: (id: string, step: 0 | 1) => HTMLImageElement | null,
): AnimDirty | null {
  let dirty: AnimDirty | null = null
  const pad = counterSheetHeight() * 0.55
  for (const placed of map.units ?? []) {
    const def = unitById(placed.id)
    if (!def || def.side !== phasingSide) continue
    const step: 0 | 1 = placed.step === 1 ? 1 : 0
    const sprite = spriteFor(placed.id, step)
    if (!sprite) continue
    const { x, y } = axialToPixel(placed.q, placed.r, HEX_SIZE)
    const cx = x + originX
    const cy = y + originY
    const rem = unitRemaining(placed, map)
    const tint = SIDE_FRAME[def.side]
    ctx.save()
    ctx.translate(cx, cy)
    ctx.scale(breathScale, breathScale)
    ctx.translate(-cx, -cy)
    drawCounterSprite(ctx, sprite, cx, cy, 1, 'idle', {
      ap: def.ap[step],
      op: rem,
    }, {
      tint,
    })
    ctx.restore()
    dirty = unionAnimDirty(dirty, {
      x: cx - pad,
      y: cy - pad,
      w: pad * 2,
      h: pad * 2,
    })
  }
  return dirty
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
  casualties: readonly CasualtyLive[] | null,
  opts?: {
    /** Only counters on these `q,r` keys (e.g. above hatch washes). */
    onlyKeys?: ReadonlySet<string> | null
    /** Skip OP sync/floaters + motion — overlay pass above hatches. */
    overlayPass?: boolean
  },
) {
  const overlayPass = !!opts?.overlayPass
  if (!overlayPass) syncOpFloaters(map)
  const chipW = 18
  const chipH = 22
  const hideIds = new Set<string>()
  if (preview?.id) hideIds.add(preview.id)
  if (moveAnim?.id) hideIds.add(moveAnim.id)
  for (const hit of casualties ?? []) hideIds.add(hit.id)
  const onlyKeys = opts?.onlyKeys ?? null
  for (const placed of map.units ?? []) {
    if (hideIds.has(placed.id)) continue
    if (onlyKeys && !onlyKeys.has(`${placed.q},${placed.r}`)) continue
    const def = unitById(placed.id)
    if (!def) continue
    const step: 0 | 1 = placed.step === 1 ? 1 : 0
    const { x, y } = axialToPixel(placed.q, placed.r, HEX_SIZE)
    const cx = x + originX
    const cy = y + originY
    const frame = chipFrameTone(placed.id, armedUnitId)
    const rem = unitRemaining(placed, map)
    // Cardboard = faction color; selected = same, just darker.
    const tint =
      frame === 'selected' ? SIDE_FRAME_SELECTED[def.side] : SIDE_FRAME[def.side]
    const sprite = spriteFor(placed.id, step)
    if (sprite) {
      drawCounterSprite(ctx, sprite, cx, cy, 1, frame, {
        ap: def.ap[step],
        op: rem,
      }, {
        tint,
      })
      continue
    }
    // Overlay sits above the main sheet; never paint badge placeholders there or
    // they stick on top of the real kraft art after the sprite finishes loading.
    if (overlayPass) continue
    const left = cx - chipW / 2
    const top = cy - chipH / 2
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
    drawSoftFrame(ctx, left, top, chipW, chipH, frame, tint)
    ctx.restore()
    drawOpBadge(ctx, left, top, chipW, chipH, rem)
  }
  if (!overlayPass && preview && preview.id !== moveAnim?.id) {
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
  if (!overlayPass) {
    drawUnitMotionSprites(
      ctx,
      map,
      originX,
      originY,
      armedUnitId,
      spriteFor,
      moveAnim,
      casualties,
    )
    // ±OP floaters render in the DOM layer above FloatingAid sheets.
  }
}

function traceHex(ctx: CanvasRenderingContext2D, q: number, r: number, originX: number, originY: number, inset: number) {
  const { x, y } = axialToPixel(q, r, HEX_SIZE)
  const corners = hexCorners(x + originX, y + originY, HEX_SIZE - inset)
  ctx.beginPath()
  ctx.moveTo(corners[0]!.x, corners[0]!.y)
  for (let i = 1; i < corners.length; i++) ctx.lineTo(corners[i]!.x, corners[i]!.y)
  ctx.closePath()
}

/**
 * One hatch master, tinted per kind.
 * Designer bases: move #797b33, zoc #8d4645, leave-ZoC #487f5f, unavailable #6c567b.
 */
type OverlayMarkKind =
  | 'move'
  | 'zoc'
  | 'disengage'
  | 'risky'
  | 'path'
  | 'blocked'
  | 'attack'

const OVERLAY_ART_VER = 'v4'
/** White ink hatch on transparent — painted at draw time. */
const OVERLAY_HATCH_SRC = `/marks/zoc-hatch.png?${OVERLAY_ART_VER}`

/**
 * Hatch tints — keep hues apart so reach / leave-ZoC / route don’t melt together:
 * olive reach · dusty ZoC · teal leave · violet risk · kraft-gold path · brown deny.
 */
const OVERLAY_HEX_COLOR: Record<OverlayMarkKind, string> = {
  move: '#797b33',
  zoc: '#8d4645',
  disengage: '#487f5f',
  /** Risky ZOC→ZOC — still derived until designer sends one. */
  risky: '#6e4558',
  /** Drawn path — warm kraft gold (not green: avoids reach + leave-ZoC). */
  path: '#b89a42',
  blocked: '#41352d',
  /** Attack aim / target — still derived. */
  attack: '#8d5a40',
}

const hatchTintCache = new Map<string, HTMLCanvasElement>()

/** Bahnschrift Condensed mark — same narrow face as the hatch digit art. */
function drawMarkLabel(
  ctx: CanvasRenderingContext2D,
  label: string,
  cx: number,
  cy: number,
  fontSize: number,
  fill = '#ffffff',
) {
  void ensureMarkFont()
  ctx.save()
  applyMarkFont(ctx, fontSize)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  ctx.lineJoin = 'round'
  ctx.miterLimit = 2
  const metrics = ctx.measureText(label)
  const ascent = metrics.actualBoundingBoxAscent || fontSize * 0.72
  const descent = metrics.actualBoundingBoxDescent || fontSize * 0.18
  const ty = cy + (ascent - descent) / 2
  ctx.lineWidth = Math.max(1.1, fontSize * 0.055)
  ctx.strokeStyle = '#e5d4b5'
  ctx.strokeText(label, cx, ty)
  ctx.fillStyle = fill
  ctx.fillText(label, cx, ty)
  ctx.restore()
}

/** Same size as a one-digit OP cost on a hatch hex. */
function markDigitFontSize(labelLen = 1): number {
  return HEX_SIZE * (labelLen > 2 ? 0.52 : labelLen > 1 ? 0.62 : 0.72)
}

function overlayHexSize() {
  return { w: HEX_SIZE * 2, h: HEX_SIZE * Math.sqrt(3) }
}

function tintedHatch(master: HTMLImageElement, color: string): HTMLCanvasElement {
  const key = `${master.src}|${color}|${master.naturalWidth}x${master.naturalHeight}`
  const hit = hatchTintCache.get(key)
  if (hit) return hit
  const c = document.createElement('canvas')
  c.width = Math.max(1, master.naturalWidth)
  c.height = Math.max(1, master.naturalHeight)
  const x = c.getContext('2d')!
  x.clearRect(0, 0, c.width, c.height)
  x.drawImage(master, 0, 0)
  x.globalCompositeOperation = 'source-in'
  x.fillStyle = color
  x.fillRect(0, 0, c.width, c.height)
  hatchTintCache.set(key, c)
  return c
}

function drawOverlayHexSprite(
  ctx: CanvasRenderingContext2D,
  tinted: HTMLCanvasElement,
  q: number,
  r: number,
  originX: number,
  originY: number,
) {
  const { x, y } = axialToPixel(q, r, HEX_SIZE)
  const cx = x + originX
  const cy = y + originY
  const { w, h } = overlayHexSize()
  const corners = hexCorners(cx, cy, HEX_SIZE)
  ctx.save()
  ctx.beginPath()
  ctx.moveTo(corners[0]!.x, corners[0]!.y)
  for (let i = 1; i < corners.length; i++) ctx.lineTo(corners[i]!.x, corners[i]!.y)
  ctx.closePath()
  ctx.clip()
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(tinted, cx - w / 2, cy - h / 2, w, h)
  ctx.restore()
}

function reachMarkKind(
  cell: { kind?: string; stops?: boolean },
  inEnemyZone: boolean,
): OverlayMarkKind {
  if (cell.kind === 'risky') return 'risky'
  if (cell.kind === 'disengage') return 'disengage'
  if (cell.stops || inEnemyZone) return 'zoc'
  return 'move'
}

function drawOverlayDigits(
  ctx: CanvasRenderingContext2D,
  q: number,
  r: number,
  originX: number,
  originY: number,
  kind: OverlayMarkKind,
  value: number,
  _onSpriteLoad: () => void,
  opts?: { minus?: boolean },
) {
  const n = Math.max(0, Math.min(99, value | 0))
  const label = `${opts?.minus ? '−' : ''}${n}`
  const { x, y } = axialToPixel(q, r, HEX_SIZE)
  drawMarkLabel(
    ctx,
    label,
    x + originX,
    y + originY + HEX_SIZE * 0.02,
    markDigitFontSize(label.length),
    OVERLAY_HEX_COLOR[kind],
  )
  return true
}

function drawOverlayHexOrFallback(
  ctx: CanvasRenderingContext2D,
  kind: OverlayMarkKind,
  q: number,
  r: number,
  originX: number,
  originY: number,
  onSpriteLoad: () => void,
) {
  const master = markSprite(OVERLAY_HATCH_SRC, onSpriteLoad)
  const color = OVERLAY_HEX_COLOR[kind]
  if (master) {
    drawOverlayHexSprite(ctx, tintedHatch(master, color), q, r, originX, originY)
    return
  }
  traceHex(ctx, q, r, originX, originY, 1.4)
  ctx.fillStyle = color
  ctx.globalAlpha = 0.4
  ctx.fill()
  ctx.globalAlpha = 1
}

/** Bahnschrift X — same size/center as a one-digit OP cost. */
function drawBlockedX(
  ctx: CanvasRenderingContext2D,
  q: number,
  r: number,
  originX: number,
  originY: number,
) {
  const { x, y } = axialToPixel(q, r, HEX_SIZE)
  drawMarkLabel(
    ctx,
    'X',
    x + originX,
    y + originY + HEX_SIZE * 0.02,
    markDigitFontSize(1),
    OVERLAY_HEX_COLOR.blocked,
  )
}

/** Blocked / illegal destination wash (X is drawn on the labels layer above counters). */
function drawDeniedHover(
  ctx: CanvasRenderingContext2D,
  q: number,
  r: number,
  originX: number,
  originY: number,
  onSpriteLoad: () => void = () => undefined,
) {
  drawOverlayHexOrFallback(ctx, 'blocked', q, r, originX, originY, onSpriteLoad)
}

/** OP costs + unavailable X — painted above kraft counters. */
function drawMoveOverlayLabels(
  ctx: CanvasRenderingContext2D,
  overlay: MoveOverlay,
  originX: number,
  originY: number,
  sheet: { top: number; bottom: number } | null = null,
  onSpriteLoad: () => void = () => undefined,
) {
  const zoneKeys = new Set(overlay.zones.map((z) => `${z.q},${z.r}`))
  const pathKeys = new Set(overlay.path.map((cell) => `${cell.q},${cell.r}`))
  if (overlay.blockedAt && !hexPastSheet(overlay.blockedAt.q, overlay.blockedAt.r, sheet)) {
    drawBlockedX(ctx, overlay.blockedAt.q, overlay.blockedAt.r, originX, originY)
  }
  for (const cell of overlay.reach) {
    if (hexPastSheet(cell.q, cell.r, sheet)) continue
    if (pathKeys.has(`${cell.q},${cell.r}`)) continue
    const kind = reachMarkKind(cell, zoneKeys.has(`${cell.q},${cell.r}`))
    const cost = Math.max(0, Math.min(99, cell.cost | 0))
    drawOverlayDigits(ctx, cell.q, cell.r, originX, originY, kind, cost, onSpriteLoad)
  }
  for (const cell of overlay.path) {
    if (hexPastSheet(cell.q, cell.r, sheet)) continue
    const step = Math.max(0, Math.min(99, cell.stepCost | 0))
    drawOverlayDigits(ctx, cell.q, cell.r, originX, originY, 'path', step, onSpriteLoad, {
      minus: true,
    })
  }
}

/** Zones, reachable hexes, and the hovered path (washes only). */
function drawMoveOverlay(
  ctx: CanvasRenderingContext2D,
  overlay: MoveOverlay,
  originX: number,
  originY: number,
  sheet: { top: number; bottom: number } | null = null,
  onSpriteLoad: () => void = () => undefined,
) {
  ctx.save()
  ctx.lineJoin = 'round'
  const zoneKeys = new Set(overlay.zones.map((z) => `${z.q},${z.r}`))
  const pathKeys = new Set(overlay.path.map((cell) => `${cell.q},${cell.r}`))

  for (const cell of overlay.reach) {
    if (hexPastSheet(cell.q, cell.r, sheet)) continue
    if (pathKeys.has(`${cell.q},${cell.r}`)) continue
    const kind = reachMarkKind(cell, zoneKeys.has(`${cell.q},${cell.r}`))
    drawOverlayHexOrFallback(ctx, kind, cell.q, cell.r, originX, originY, onSpriteLoad)
  }

  // Enemy ZOC not in reach list — still show the red hatched tile.
  for (const zone of overlay.zones) {
    if (hexPastSheet(zone.q, zone.r, sheet)) continue
    if (overlay.reach.some((c) => c.q === zone.q && c.r === zone.r)) continue
    if (pathKeys.has(`${zone.q},${zone.r}`)) continue
    drawOverlayHexOrFallback(ctx, 'zoc', zone.q, zone.r, originX, originY, onSpriteLoad)
  }

  if (overlay.blockedAt && !hexPastSheet(overlay.blockedAt.q, overlay.blockedAt.r, sheet)) {
    drawDeniedHover(ctx, overlay.blockedAt.q, overlay.blockedAt.r, originX, originY, onSpriteLoad)
  }

  // Selected route — kraft-gold hatched hexes (step costs drawn on the labels layer).
  for (const cell of overlay.path) {
    if (hexPastSheet(cell.q, cell.r, sheet)) continue
    drawOverlayHexOrFallback(ctx, 'path', cell.q, cell.r, originX, originY, onSpriteLoad)
  }

  ctx.restore()
}

/** Combat focus stays on the board while the player works in the battle panel. */
function drawCombatOverlay(
  ctx: CanvasRenderingContext2D,
  overlay: CombatMapOverlay,
  originX: number,
  originY: number,
  sheet: { top: number; bottom: number } | null = null,
  onSpriteLoad: () => void = () => undefined,
) {
  ctx.save()
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'

  // Attacker hexes: no wash — Attack arrow already marks the link.

  // Retreat picks — same hatch master, colors from the two bases (safe / river / chosen).
  const selected = new Set(overlay.selectedRetreats.map((hex) => `${hex.q},${hex.r}`))
  for (const hex of overlay.retreatHexes) {
    if (hexPastSheet(hex.q, hex.r, sheet)) continue
    const kind: OverlayMarkKind = selected.has(`${hex.q},${hex.r}`)
      ? 'move'
      : hex.riverDamage
        ? 'blocked'
        : 'disengage'
    drawOverlayHexOrFallback(ctx, kind, hex.q, hex.r, originX, originY, onSpriteLoad)
  }

  // Defender hex: no hatch — Attack arrow already marks the target.

  ctx.restore()
}

/** Large preview: same paint path as map chips (panel under alpha + live AP/OP). */
function UnitPickFace({
  pick,
}: {
  pick: { id: string; step: 0 | 1; ap: number; op: number; badge: string; name: string }
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let cancelled = false
    const paint = () => {
      if (cancelled) return
      const sprite = counterSprite(pick.id, pick.step, paint)
      if (!sprite) return
      const cssH = 168
      const cssW = Math.round(
        cssH * (sprite.naturalWidth / Math.max(1, sprite.naturalHeight)),
      )
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      canvas.width = Math.max(1, Math.round(cssW * dpr))
      canvas.height = Math.max(1, Math.round(cssH * dpr))
      canvas.style.width = `${cssW}px`
      canvas.style.height = `${cssH}px`
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, cssW, cssH)
      // Same stack as map: cream panel under AA holes, faction cardboard, live digits.
      const def = unitById(pick.id)
      drawThickSprite(ctx, sprite, 0, 0, cssW, cssH, {
        frame: 'idle',
        tint: def ? SIDE_FRAME[def.side] : null,
      })
      drawCounterStats(ctx, 0, 0, cssW, cssH, pick.ap, pick.op)
    }
    void ensureCounterArt().then(paint)
    paint()
    return () => {
      cancelled = true
    }
  }, [pick.ap, pick.id, pick.op, pick.step])
  return <canvas ref={canvasRef} className="move-route-card__unit-canvas" aria-hidden />
}

/** Same chrome as movement cost — explains an armed mark under the pointer. */
function TokenHintCard({
  hint,
}: {
  hint: {
    title: string
    src: string
    detail: string
    ok: boolean
    cancel?: boolean
    unitPick?: {
      id: string
      step: 0 | 1
      ap: number
      op: number
      badge: string
      name: string
      formation: string
      bonuses: Array<{
        badge: string
        name: string
        effect: string
        condition: string
        cost: string
        rules: string
      }>
    }
  }
}) {
  const cancel = !!hint.cancel
  const pick = hint.unitPick
  if (pick) {
    const clear = !!hint.cancel || hint.detail.includes('clear selection')
    return (
      <aside className="move-route-card move-route-card--unit-pick" aria-label={pick.name}>
        <div className="move-route-card__unit-face">
          <UnitPickFace pick={pick} />
        </div>
        <div className="move-route-card__unit-copy">
          <strong>{pick.badge} {pick.name}</strong>
          <span>{pick.formation}{pick.formation ? ' · ' : ''}{pick.ap} AP · {pick.op} OP</span>
        </div>
        {pick.bonuses.length ? (
          <div className="move-route-card__unit-bonuses">
            {pick.bonuses.map((bonus, index) => (
              <section key={`${bonus.name}:${index}`} className="move-route-card__unit-bonus">
                <div><b>{bonus.badge}</b><strong>{bonus.name}</strong></div>
                <p>{bonus.effect}</p>
                <small><em>{t('route.when')}</em> {bonus.condition}</small>
                <small><em>{t('route.cost')}</em> {bonus.cost}</small>
                <small>{bonus.rules}</small>
              </section>
            ))}
          </div>
        ) : (
          <p className="move-route-card__unit-none">{t('route.noBonuses')}</p>
        )}
        <div className="move-route-card__footer">
          <strong>{t('route.click')}</strong>
          <span className={clear ? 'is-empty' : undefined}>{clear ? t('route.clear') : t('route.select')}</span>
        </div>
      </aside>
    )
  }
  return (
    <aside
      className={`move-route-card${hint.ok ? '' : ' move-route-card--blocked'}${cancel ? ' move-route-card--cancel' : ''}`}
      aria-label={cancel ? t('route.cancelAttack') : hint.ok ? t('route.markOk') : t('route.markNo')}
    >
      <div className="move-route-card__header">
        <span>{cancel ? t('route.cancel') : t('route.mark')}</span>
        <span className="move-route-card__weather">
          <img src={hint.src} alt="" draggable={false} />
          <span>{hint.title}</span>
        </span>
      </div>
      {hint.ok ? (
        <div className="move-route-card__steps">
          <div className="move-route-card__step">
            <img className="move-route-card__art" src={hint.src} alt="" draggable={false} />
            <span className="move-route-card__description">
              <strong>{cancel ? t('route.cancelAttack') : hint.title}</strong>
              <small>{hint.detail}</small>
            </span>
          </div>
        </div>
      ) : (
        <div className="move-route-card__blocked-state">
          <strong>{t('route.cannotPlace')}</strong>
          <span>{hint.detail}</span>
        </div>
      )}
      <div className="move-route-card__footer">
        <strong>{cancel ? t('route.undo') : hint.ok ? t('route.ready') : t('route.blocked')}</strong>
        <span className={hint.ok ? undefined : 'is-empty'}>
          {cancel ? t('route.clickTarget') : hint.ok ? t('route.clickHex') : t('route.seeTip')}
        </span>
      </div>
    </aside>
  )
}

/** Fixed, screen-sized explanation of the route under the pointer. */
function MoveRouteCard({ overlay }: { overlay: MoveOverlay }) {
  const destination = overlay.path.at(-1)
  if (!destination) {
    const blocked = overlay.blocked
    const reason =
      blocked?.detail ??
      (overlay.remaining <= 0
        ? t('route.pointsSpent')
        : overlay.stopped
          ? t('route.stoppedZoc')
          : t('route.noDest'))
    const title = blocked?.title ?? t('route.noMoves')
    return (
      <aside className="move-route-card move-route-card--blocked" aria-label={t('route.unavailable')}>
        <div className="move-route-card__header">
          <span>{t('route.movement')}</span>
          <span className="move-route-card__weather">
            <img src={`/weather/${overlay.weather}.webp?v=5`} alt="" draggable={false} />
            <span>{weatherLabel(overlay.weather)}</span>
          </span>
        </div>
        <div className="move-route-card__blocked-state">
          <strong>{title}</strong>
          <span>{reason}</span>
        </div>
        <div className="move-route-card__footer">
          <strong>{t('route.cannotMove')}</strong>
          <span className="is-empty">{t('route.remaining', { n: overlay.remaining })}</span>
        </div>
      </aside>
    )
  }
  const maxRows = 5
  const hidden = Math.max(0, overlay.path.length - maxRows)
  const rows = overlay.path.slice(-maxRows)
  const left = Math.max(0, overlay.remaining - destination.totalCost)
  const zocExtra = overlay.path.reduce((sum, step) => sum + (step.zocPenalty ?? 0), 0)
  const zocKind = overlay.path.find((step) => (step.zocPenalty ?? 0) > 0)?.kind

  return (
    <aside className="move-route-card" aria-label={t('route.movementCost')}>
      <div className="move-route-card__header">
        <span>{t('route.movementCost')}</span>
        <span className="move-route-card__weather">
          <img src={`/weather/${overlay.weather}.webp?v=5`} alt="" draggable={false} />
          <span>{weatherLabel(overlay.weather)}</span>
        </span>
      </div>
      {hidden > 0 ? (
        <div className="move-route-card__earlier">
          {t('route.earlier', {
            n: hidden,
            steps: hidden === 1 ? t('route.step') : t('route.steps'),
          })}
        </div>
      ) : null}
      <div className="move-route-card__steps">
        {rows.map((step, index) => {
          const parts = [`${step.terrainCost}`]
          if (step.edge) parts.push(`${hexSideLabelI18n(step.edge).toLowerCase()} ${step.edgeCost}`)
          if (step.zocPenalty) {
            parts.push(
              step.kind === 'risky'
                ? t('route.stillZoc', { n: step.zocPenalty })
                : t('route.leaveZoc', { n: step.zocPenalty }),
            )
          }
          return (
            <div className="move-route-card__step" key={`${step.q},${step.r},${index}`}>
              <img
                className="move-route-card__art"
                src={`/terrain/${step.terrain}.webp?v=3`}
                alt=""
                draggable={false}
              />
              <span className="move-route-card__description">
                <strong>{terrainLabelI18n(step.terrain)}</strong>
                <small>{parts.join(' + ')} OP</small>
              </span>
              <strong className="move-route-card__cost">−{step.stepCost}</strong>
            </div>
          )
        })}
      </div>
      {zocExtra > 0 ? (
        <div className="move-route-card__earlier">
          {zocKind === 'risky'
            ? t('route.includesRisk', { n: zocExtra })
            : t('route.includesLeave', { n: zocExtra })}
        </div>
      ) : null}
      <div className="move-route-card__footer">
        <strong>{t('route.spent', { n: destination.totalCost })}</strong>
        <span>{t('route.remaining', { n: left })}</span>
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

function strokeHexAt(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  color: string,
) {
  const corners = hexCorners(cx, cy, HEX_SIZE)
  ctx.beginPath()
  ctx.moveTo(corners[0]!.x, corners[0]!.y)
  for (let i = 1; i < corners.length; i++) {
    ctx.lineTo(corners[i]!.x, corners[i]!.y)
  }
  ctx.closePath()
  ctx.strokeStyle = color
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

function drawCityCenterMarks(
  ctx: CanvasRenderingContext2D,
  map: MapData,
  originX: number,
  originY: number,
) {
  for (const point of map.cityCenters ?? []) {
    const x = point.x + originX
    const y = point.y + originY
    ctx.save()
    ctx.beginPath()
    ctx.arc(x, y, 9, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(205, 42, 39, 0.88)'
    ctx.fill()
    ctx.strokeStyle = '#fff3cf'
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(x - 14, y)
    ctx.lineTo(x + 14, y)
    ctx.moveTo(x, y - 14)
    ctx.lineTo(x, y + 14)
    ctx.strokeStyle = '#7c1716'
    ctx.lineWidth = 2.5
    ctx.stroke()
    ctx.restore()
  }
}

function drawBridgeCenterMarks(
  ctx: CanvasRenderingContext2D,
  map: MapData,
  originX: number,
  originY: number,
) {
  for (const point of map.bridgeCenters ?? []) {
    const x = point.x + originX
    const y = point.y + originY
    ctx.save()
    ctx.beginPath()
    ctx.arc(x, y, 9, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(38, 98, 174, 0.9)'
    ctx.fill()
    ctx.strokeStyle = '#f6edcf'
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(x - 14, y)
    ctx.lineTo(x + 14, y)
    ctx.moveTo(x, y - 14)
    ctx.lineTo(x, y + 14)
    ctx.strokeStyle = '#163e79'
    ctx.lineWidth = 2.5
    ctx.stroke()
    ctx.restore()
  }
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
  riverEdgePick = false,
  onRiverEdgeHover,
  armedTokenKind = null,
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
  onCityCenter,
  onBridgeCenter,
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
  tokenHint = null,
  combatOverlay = null,
  moveAnim = null,
  onMoveAnimComplete,
  casualtyAnims = null,
  onCasualtyAnimComplete,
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
  const casualtyLiveRef = useRef<CasualtyLive[] | null>(null)
  const onMoveAnimCompleteRef = useRef(onMoveAnimComplete)
  onMoveAnimCompleteRef.current = onMoveAnimComplete
  const onCasualtyAnimCompleteRef = useRef(onCasualtyAnimComplete)
  onCasualtyAnimCompleteRef.current = onCasualtyAnimComplete
  /** 1..~1.06 — one swell when the active side changes (after End turn). */
  const turnBreathRef = useRef(1)
  const turnBreathRafRef = useRef(0)
  /** True while the turn pulse owns the canvas — blocks OP-floater full composites. */
  const turnBreathLiveRef = useRef(false)
  /** Last side we already announced with a breath; null = not yet (skip first). */
  const turnBreathSideRef = useRef<Side | null>(null)
  /** Reach, zones, and path. Same sheet transform as the map, no underlay blit. */
  const moveCanvasRef = useRef<HTMLCanvasElement>(null)
  /** Counters above hatch washes — separate layer so kraft never sits under hex tint. */
  const unitsOverlayCanvasRef = useRef<HTMLCanvasElement>(null)
  /** One hex outline. Moved with CSS; never resamples the sheet. */
  const hoverCanvasRef = useRef<HTMLCanvasElement>(null)
  const spacerRef = useRef<HTMLDivElement>(null)
  const hoverCellRef = useRef<{ q: number; r: number } | null>(null)
  const opFloaterLayerRef = useRef<HTMLDivElement | null>(null)
  const sideHoverRef = useRef<{ q: number; r: number } | null>(null)
  const onSideHoverRef = useRef(onSideHover)
  onSideHoverRef.current = onSideHover
  const onRiverEdgeHoverRef = useRef(onRiverEdgeHover)
  onRiverEdgeHoverRef.current = onRiverEdgeHover
  const riverEdgePickRef = useRef(riverEdgePick)
  riverEdgePickRef.current = riverEdgePick
  const armedTokenKindRef = useRef(armedTokenKind)
  armedTokenKindRef.current = armedTokenKind
  const riverEdgeHoverRef = useRef<{ q: number; r: number } | null>(null)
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
  const onCityCenterRef = useRef(onCityCenter)
  onCityCenterRef.current = onCityCenter
  const onBridgeCenterRef = useRef(onBridgeCenter)
  onBridgeCenterRef.current = onBridgeCenter
  const dragPinRef = useRef<number | null>(null)
  const armedUnitIdRef = useRef(armedUnitId)
  armedUnitIdRef.current = armedUnitId
  const mapRef = useRef(map)
  mapRef.current = map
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
  moveReachRef.current = new Set([
    ...(moveOverlay?.reach ?? []).map((cell) => `${cell.q},${cell.r}`),
    ...(moveOverlay?.zones ?? []).map((cell) => `${cell.q},${cell.r}`),
    ...(moveOverlay?.path ?? []).map((cell) => `${cell.q},${cell.r}`),
    ...(moveOverlay?.blockedAt
      ? [`${moveOverlay.blockedAt.q},${moveOverlay.blockedAt.r}`]
      : []),
  ])
  /** Combat retreat hexes — pointer cursor while choosing a destination on the map. */
  const combatRetreatRef = useRef<Set<string>>(new Set())
  combatRetreatRef.current = new Set(
    (combatOverlay?.retreatHexes ?? []).map((cell) => `${cell.q},${cell.r}`),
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
  /**
   * Frozen board during march / casualty rAF — avoids re-blitting the full underlay
   * every frame. Only a dirty rect around the moving counter is refreshed.
   */
  const animStillRef = useRef<HTMLCanvasElement | null>(null)
  const animDirtyRef = useRef<AnimDirty | null>(null)
  const paintAnimFrameRef = useRef<() => void>(() => {})
  const paintBreathFrameRef = useRef<(side: Side, scale: number) => void>(() => {})
  const captureAnimStillRef = useRef<() => boolean>(() => false)
  /** Pre-baked B&W chips for eliminate FX (`id:step` → canvas). */
  const casualtyGrayRef = useRef<Map<string, HTMLCanvasElement>>(new Map())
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
    const retreatHex =
      cell != null && combatRetreatRef.current.has(`${cell.q},${cell.r}`)
    if (panningRef.current) {
      canvas.style.cursor = 'grabbing'
    } else if (toolRef.current === 'pan' || spaceHeldRef.current) {
      canvas.style.cursor = 'grab'
    } else if (calibPhaseRef.current) {
      canvas.style.cursor = 'crosshair'
    } else if (retreatHex) {
      canvas.style.cursor = 'pointer'
    } else if (overUnit) {
      // Select / deselect another counter (or the mover).
      canvas.style.cursor = 'pointer'
    } else if (moverArmed && inReach) {
      canvas.style.cursor = 'pointer'
    } else if (moverArmed && cell != null) {
      // Outside reach — click clears the selection (not a hard deny).
      canvas.style.cursor = 'pointer'
    } else if (unitModeRef.current || moveModeRef.current) {
      canvas.style.cursor = 'pointer'
    } else {
      canvas.style.cursor = 'crosshair'
    }
  }

  /** Faction-colored hex ring on the hover chip. */
  function paintHoverChip(color: string) {
    const overlay = hoverCanvasRef.current
    if (!overlay || overlay.width <= 0 || overlay.height <= 0) return
    const ctx = overlay.getContext('2d')
    if (!ctx) return
    const css = HOVER_PAD * 2
    const sx = overlay.width / css
    const sy = overlay.height / css
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, overlay.width, overlay.height)
    ctx.setTransform(sx, 0, 0, sy, 0, 0)
    strokeHexAt(ctx, HOVER_PAD, HOVER_PAD, color)
  }

  function placeHoverChip(scale: number, q: number, r: number, color: string) {
    const overlay = hoverCanvasRef.current
    if (!overlay) return
    const { x: ox, y: oy } = layoutOriginRef.current
    const { x, y } = axialToPixel(q, r, HEX_SIZE)
    paintHoverChip(color)
    overlay.style.visibility = 'visible'
    overlay.style.transform = `scale(${scale}) translate(${x + ox - HOVER_PAD}px, ${y + oy - HOVER_PAD}px)`
  }

  /** Stick the faction hex ring to the unit under the pointer only. */
  function positionHover(scale: number) {
    const overlay = hoverCanvasRef.current
    if (!overlay) return
    const hide = () => {
      overlay.style.visibility = 'hidden'
      syncMapCursor()
    }
    const cell = hoverCellRef.current
    if (!cell || calibPhaseRef.current) {
      hide()
      return
    }
    // Edge marks (pontoon / stuka): ghost only — no hex outline over the edge.
    const armedMark = armedTokenKindRef.current
    if (armedMark && armedMark !== 'attack') {
      hide()
      return
    }
    const under = (mapUnitsRef.current ?? []).find((u) => u.q === cell.q && u.r === cell.r)
    const underSide = under ? unitById(under.id)?.side : null
    if (!under || !underSide) {
      hide()
      return
    }
    const armed = armedUnitIdRef.current
    // Enemy under a mover — no outline (attack uses the arrow).
    if (armed && moveModeRef.current && underSide !== activeSideOf(mapRef.current)) {
      hide()
      return
    }
    // Hatched move / retreat tiles already fill the hex — no hover stroke on top.
    const key = `${cell.q},${cell.r}`
    if (
      (armed && moveReachRef.current.has(key) && under.id !== armed) ||
      combatRetreatRef.current.has(key)
    ) {
      hide()
      return
    }
    placeHoverChip(scale, cell.q, cell.r, SIDE_HEX_OUTLINE[underSide])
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
    if (unitsOverlayCanvasRef.current) unitsOverlayCanvasRef.current.style.transform = sheetScale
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
    if (unitsOverlayCanvasRef.current) unitsOverlayCanvasRef.current.style.transform = sheetScale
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
    armedTokenKind,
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
    // Pontoon pick: ghost only (no green edge wash) — size matches the placed mark.
    const pontoonPickHex = armedTokenKindRef.current === 'pontoon' ? hoverCellRef.current : null
    let pontoonPreviewEdge: { q: number; r: number } | null = null
    if (pontoonPickHex && !vertexPins && !pointBrush) {
      const free = buildablePontoonEdges(map, pontoonPickHex.q, pontoonPickHex.r)
      const edgeHover = riverEdgeHoverRef.current
      pontoonPreviewEdge =
        edgeHover && free.some((n) => n.q === edgeHover.q && n.r === edgeHover.r)
          ? edgeHover
          : free.length === 1
            ? free[0]!
            : null
    }
    // Stuka aim: highlight target city / bridge / pontoon under the pointer.
    const stukaPickHex =
      armedTokenKind === 'stuka' && !vertexPins && !pointBrush ? hoverCellRef.current : null
    const stukaAim = stukaPickHex
      ? stukaAimAt(map, stukaPickHex.q, stukaPickHex.r, riverEdgeHoverRef.current)
      : null
    // Stuka: ghost only (no blue aim wash). Flak still warns in red.
    if (stukaAim?.mode === 'flak') {
      fillHexAim(
        ctx,
        stukaAim.q,
        stukaAim.r,
        layout.originX,
        layout.originY,
        'rgba(168, 52, 44, 0.34)',
        'rgba(200, 70, 55, 0.95)',
      )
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
    const spriteFor = (id: string, step: 0 | 1) =>
      counterSprite(id, step, () => compositeRef.current())
    drawUnits(
      ctx,
      map,
      layout.originX,
      layout.originY,
      armedUnitId,
      spriteFor,
      dropPreviewRef.current,
      marchLiveRef.current,
      casualtyLiveRef.current,
    )
    drawTokens(ctx, map, layout.originX, layout.originY, () => compositeRef.current())
    // Ghost marks at the same size as after placement.
    if (pontoonPickHex && pontoonPreviewEdge) {
      const def = tokenDef('pontoon')
      if (def) {
        drawTokenGhost(
          ctx,
          def.src,
          {
            q: pontoonPickHex.q,
            r: pontoonPickHex.r,
            q2: pontoonPreviewEdge.q,
            r2: pontoonPreviewEdge.r,
          },
          layout.originX,
          layout.originY,
          () => compositeRef.current(),
        )
      }
    }
    if (stukaAim && stukaAim.mode !== 'flak') {
      const def = tokenDef('stuka')
      if (def) {
        drawTokenGhost(
          ctx,
          def.src,
          {
            q: stukaAim.q,
            r: stukaAim.r,
            ...(stukaAim.q2 != null && stukaAim.r2 != null
              ? { q2: stukaAim.q2, r2: stukaAim.r2 }
              : {}),
          },
          layout.originX,
          layout.originY,
          () => compositeRef.current(),
          {
            map,
            kind: 'stuka',
            // Edge targets are always bridge-sized. Do not let the first
            // endpoint being a town enlarge the ghost when q/r order flips.
            scale: stukaAim.q2 == null && townHexes(map, stukaAim.q, stukaAim.r).length > 0
              ? (townHexes(map, stukaAim.q, stukaAim.r).length > 1 ? 1.42 : 1.32)
              : 1,
          },
        )
      }
    }
    const minesPickHex =
      armedTokenKind === 'mines' && !vertexPins && !pointBrush ? hoverCellRef.current : null
    if (minesPickHex) {
      const def = tokenDef('mines')
      if (def) {
        const edgeHover = riverEdgeHoverRef.current
        const bridgeEdge = edgeHover && sideBetween(map, minesPickHex, edgeHover)?.bridge
          ? edgeHover
          : null
        drawTokenGhost(
          ctx,
          def.src,
          {
            q: minesPickHex.q,
            r: minesPickHex.r,
            ...(bridgeEdge ? { q2: bridgeEdge.q, r2: bridgeEdge.r } : {}),
          },
          layout.originX,
          layout.originY,
          () => compositeRef.current(),
          {
            map,
            kind: 'mines',
            scale: !bridgeEdge && townHexes(map, minesPickHex.q, minesPickHex.r).length > 0
              ? (townHexes(map, minesPickHex.q, minesPickHex.r).length > 1 ? 1.42 : 1.32)
              : 1,
          },
        )
      }
    }
    drawGear(ctx, map, layout.originX, layout.originY, () => compositeRef.current(), {
      // Marching counter draws its own gear at the live path point.
      skipUnitIds: marchLiveRef.current ? new Set([marchLiveRef.current.id]) : null,
    })
    if (pointBrush) {
      drawPointBrush(ctx, layout.originX, layout.originY, pointBrush)
    }
    if (tool === 'cities' || tool === 'bridges') {
      drawCityCenterMarks(ctx, map, layout.originX, layout.originY)
      drawBridgeCenterMarks(ctx, map, layout.originX, layout.originY)
    }
    // Keep the hatch-above counter layer in sync when kraft art finishes loading.
    paintUnitsOverlayRef.current()
    // ±OP floaters animate on a DOM layer (scheduleOpFloaterDom) — no full composite loop.
  }

  captureAnimStillRef.current = () => {
    const canvas = canvasRef.current
    if (!canvas || layout.width <= 0 || layout.height <= 0) return false
    const savedMarch = marchLiveRef.current
    const savedHits = casualtyLiveRef.current
    // Hide movers without drawing their live sprites, then snapshot the board.
    if (savedMarch) marchLiveRef.current = { ...savedMarch, progress: -1 }
    if (savedHits) {
      casualtyLiveRef.current = savedHits.map((hit) => ({ ...hit, t: -1 }))
    }
    compositeRef.current()
    let still = animStillRef.current
    if (!still || still.width !== canvas.width || still.height !== canvas.height) {
      still = document.createElement('canvas')
      still.width = canvas.width
      still.height = canvas.height
      animStillRef.current = still
    }
    const sctx = still.getContext('2d')
    if (!sctx) {
      marchLiveRef.current = savedMarch
      casualtyLiveRef.current = savedHits
      return false
    }
    sctx.setTransform(1, 0, 0, 1, 0, 0)
    sctx.clearRect(0, 0, still.width, still.height)
    sctx.drawImage(canvas, 0, 0)
    animDirtyRef.current = null
    marchLiveRef.current = savedMarch
    casualtyLiveRef.current = savedHits
    return true
  }

  paintAnimFrameRef.current = () => {
    const canvas = canvasRef.current
    const still = animStillRef.current
    if (!canvas || !still || still.width !== canvas.width || still.height !== canvas.height) {
      compositeRef.current()
      return
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const pixelScaleX = canvas.width / layout.width
    const pixelScaleY = canvas.height / layout.height
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    const prev = animDirtyRef.current
    if (prev) {
      ctx.drawImage(still, prev.x, prev.y, prev.w, prev.h, prev.x, prev.y, prev.w, prev.h)
    } else {
      ctx.drawImage(still, 0, 0)
    }
    ctx.setTransform(pixelScaleX, 0, 0, pixelScaleY, 0, 0)
    ctx.imageSmoothingEnabled = true
    const dirtyCss = drawUnitMotionSprites(
      ctx,
      map,
      layout.originX,
      layout.originY,
      armedUnitId,
      (id, step) => counterSprite(id, step, () => paintAnimFrameRef.current()),
      marchLiveRef.current,
      casualtyLiveRef.current,
      casualtyGrayRef.current,
    )
    if (!dirtyCss) {
      animDirtyRef.current = null
      return
    }
    // Only the current sprite bounds — next frame restores this rect from the still.
    animDirtyRef.current = clampAnimDirty(
      {
        x: dirtyCss.x * pixelScaleX,
        y: dirtyCss.y * pixelScaleY,
        w: dirtyCss.w * pixelScaleX,
        h: dirtyCss.h * pixelScaleY,
      },
      canvas.width,
      canvas.height,
    )
  }

  /**
   * Turn-start pulse: full still blit (cheap) + redraw phasing chips.
   * Avoids dirty-AABB spanning the whole board fighting OP-floater composites.
   */
  paintBreathFrameRef.current = (side, scale) => {
    const canvas = canvasRef.current
    const still = animStillRef.current
    if (!canvas || !still || still.width !== canvas.width || still.height !== canvas.height) {
      return
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.drawImage(still, 0, 0)
    animDirtyRef.current = null
    if (Math.abs(scale - 1) < 0.002) return
    const pixelScaleX = canvas.width / layout.width
    const pixelScaleY = canvas.height / layout.height
    ctx.setTransform(pixelScaleX, 0, 0, pixelScaleY, 0, 0)
    ctx.imageSmoothingEnabled = true
    drawPhasingBreathSprites(
      ctx,
      map,
      layout.originX,
      layout.originY,
      side,
      scale,
      (id, step) => counterSprite(id, step, () => paintBreathFrameRef.current(side, turnBreathRef.current)),
    )
  }

  // Counter face (Brown Beige) + map marks (Bahnschrift) — redraw once fonts are ready.
  useEffect(() => {
    let alive = true
    void ensureCounterArt().then(() => {
      if (!alive) return
      compositeRef.current()
      paintTopOverlayRef.current()
    })
    return () => {
      alive = false
    }
  }, [])

  // Smooth march: dirty-rect rAF over a frozen board (no full underlay blit per frame).
  useEffect(() => {
    if (!moveAnim || moveAnim.path.length < 2) {
      // Drop the live sprite only after the parent cleared the request — by then
      // the map commit should already place the counter on the destination hex.
      marchLiveRef.current = null
      animDirtyRef.current = null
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
    captureAnimStillRef.current()
    paintAnimFrameRef.current()
    const tick = (now: number) => {
      const t = Math.min(1, (now - started) / durationMs)
      const progress = easeInOutSine(t)
      marchLiveRef.current = {
        id: moveAnim.id,
        step: moveAnim.step,
        path: moveAnim.path,
        progress,
      }
      paintAnimFrameRef.current()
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
      paintAnimFrameRef.current()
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

  // Combat loss: dirty-rect over frozen still — no full-sheet blit, no per-frame filters.
  useEffect(() => {
    const list = casualtyAnims
    if (!list?.length) {
      casualtyLiveRef.current = null
      casualtyGrayRef.current = new Map()
      animDirtyRef.current = null
      compositeRef.current()
      return
    }
    const durationMs = list.some((c) => c.kind === 'eliminate') ? 2600 : 1200
    const started = performance.now()
    let raf = 0
    let finished = false
    let last = started
    let sincePaint = 0
    const seed = (): CasualtyLive[] =>
      list.map((c) => ({
        id: c.id,
        q: c.q,
        r: c.r,
        fromStep: c.fromStep,
        kind: c.kind,
        toStep: c.toStep ?? 1,
        t: 0,
      }))
    // Claim the canvas before a map-driven composite can paint post-hit faces.
    casualtyLiveRef.current = seed()
    absorbOpSeen(map)
    // Bake B&W chips once (filter cost paid here, not every frame).
    const gray = new Map<string, HTMLCanvasElement>()
    for (const hit of list) {
      if (hit.kind !== 'eliminate') continue
      const steps: (0 | 1)[] = [hit.fromStep]
      for (const step of steps) {
        const sprite = counterSprite(hit.id, step, () => paintAnimFrameRef.current())
        if (!sprite) continue
        const def = unitById(hit.id)
        const key = `${hit.id}:${step}`
        gray.set(key, bakeGrayCounterSprite(sprite, def ? SIDE_FRAME[def.side] : null))
      }
    }
    casualtyGrayRef.current = gray
    captureAnimStillRef.current()
    paintAnimFrameRef.current()
    const tick = (now: number) => {
      const dt = Math.min(64, now - last)
      last = now
      const t = Math.min(1, (now - started) / durationMs)
      casualtyLiveRef.current = list.map((c) => ({
        id: c.id,
        q: c.q,
        r: c.r,
        fromStep: c.fromStep,
        kind: c.kind,
        toStep: c.toStep ?? 1,
        t,
      }))
      sincePaint += dt
      // ~30fps dirty paints — enough for bleach/dissolve without sheet thrash.
      if (sincePaint >= 33 || t >= 1) {
        sincePaint = 0
        paintAnimFrameRef.current()
      }
      if (t < 1) {
        raf = requestAnimationFrame(tick)
        return
      }
      finished = true
      // Hold the last FX frame until the parent clears casualtyAnims / starts retreat.
      onCasualtyAnimCompleteRef.current?.()
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      if (!finished) casualtyLiveRef.current = null
    }
    // map is sampled once when FX starts (absorb OP / still); do not restart mid-pulse.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional
  }, [casualtyAnims])

  useEffect(() => {
    // March / casualty / turn-breath own the canvas — do not wipe their still.
    if (
      marchLiveRef.current ||
      casualtyLiveRef.current ||
      (casualtyAnims && casualtyAnims.length > 0) ||
      turnBreathLiveRef.current
    ) {
      return
    }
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
    // Hover / river-edge ghosts paint from refs in reportHover / reportRiverEdgeHover —
    // do not full-composite the sheet on every hex under the pointer.
    riverEdgePick,
    armedTokenKind,
    dropPreview,
    moveAnim?.id,
    moveAnim?.nonce,
    counterRevision,
    casualtyAnims,
  ])

  useEffect(() => {
    return subscribeUnitDrag(() => {
      if (!currentUnitDrag()) setDropPreview(null)
    })
  }, [])

  const paintTopOverlay = useCallback(() => {
    const canvas = moveCanvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const hasAttackMarks = (map.tokens ?? []).some((t) => t.kind === 'attack')
    const attackArmed = armedTokenKind === 'attack'
    const attackPick = attackArmed ? hoverCellRef.current : null
    // Gray ghost: every eligible adjacent regiment (combined attack preview).
    const attackGhost =
      attackPick && armedUnitId
        ? (() => {
            const aim = attackAimAt(map, attackPick.q, attackPick.r)
            return aim?.attackerIds.includes(armedUnitId) ? aim : null
          })()
        : null
    if (!moveOverlay && !combatOverlay && !hasAttackMarks && !attackGhost) {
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
    if (moveOverlay) {
      drawMoveOverlay(ctx, moveOverlay, layout.originX, layout.originY, sheetSpan, () =>
        paintTopOverlayRef.current(),
      )
    }
    if (combatOverlay) {
      drawCombatOverlay(
        ctx,
        combatOverlay,
        layout.originX,
        layout.originY,
        sheetSpan,
        () => paintTopOverlayRef.current(),
      )
    }
    paintUnitsOverlayRef.current()
  }, [
    armedTokenKind,
    armedUnitId,
    combatOverlay,
    // Attack ghost tracks pointer via hoverCellRef + reportHover → paintTopOverlayRef.
    layout.height,
    layout.originX,
    layout.originY,
    layout.width,
    map,
    moveOverlay,
    sheetSpan,
  ])
  const paintTopOverlayRef = useRef(paintTopOverlay)
  paintTopOverlayRef.current = paintTopOverlay

  /** Kraft counters (+ attack arrows) above hatch washes. */
  const paintUnitsOverlay = useCallback(() => {
    const canvas = unitsOverlayCanvasRef.current
    if (!canvas) return
    const hasAttackMarks = (map.tokens ?? []).some((t) => t.kind === 'attack')
    const attackArmed = armedTokenKind === 'attack'
    const attackPick = attackArmed ? hoverCellRef.current : null
    const attackGhost =
      attackPick && armedUnitId
        ? (() => {
            const aim = attackAimAt(map, attackPick.q, attackPick.r)
            return aim?.attackerIds.includes(armedUnitId) ? aim : null
          })()
        : null
    const wantUnits =
      !!(moveOverlay || combatOverlay) &&
      !marchLiveRef.current &&
      !casualtyLiveRef.current
    const wantArrows = hasAttackMarks || !!attackGhost
    if (!wantUnits && !wantArrows) {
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
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.setTransform(canvas.width / layout.width, 0, 0, canvas.height / layout.height, 0, 0)
    if (wantUnits) {
      drawUnits(
        ctx,
        map,
        layout.originX,
        layout.originY,
        armedUnitId,
        (id, step) => counterSprite(id, step, () => paintUnitsOverlayRef.current()),
        dropPreviewRef.current,
        null,
        null,
        { overlayPass: true },
      )
      // Gear must ride above hatch washes with the kraft counters (move / combat).
      drawGear(ctx, map, layout.originX, layout.originY, () => paintUnitsOverlayRef.current())
    }
    // OP spend digits / X above kraft cards.
    if (moveOverlay) {
      drawMoveOverlayLabels(
        ctx,
        moveOverlay,
        layout.originX,
        layout.originY,
        sheetSpan,
        () => paintUnitsOverlayRef.current(),
      )
    }
    if (wantArrows) {
      drawAttackMarks(
        ctx,
        map,
        layout.originX,
        layout.originY,
        () => paintUnitsOverlayRef.current(),
        attackGhost
          ? attackGhost.edges.map((edge) => ({
              q: attackGhost.q,
              r: attackGhost.r,
              q2: edge.q2,
              r2: edge.r2,
            }))
          : null,
      )
    }
  }, [
    armedTokenKind,
    armedUnitId,
    combatOverlay,
    layout.height,
    layout.originX,
    layout.originY,
    layout.width,
    map,
    moveOverlay,
    sheetSpan,
  ])
  const paintUnitsOverlayRef = useRef(paintUnitsOverlay)
  paintUnitsOverlayRef.current = paintUnitsOverlay

  useEffect(() => {
    paintTopOverlay()
  }, [paintTopOverlay])

  useEffect(() => {
    paintUnitsOverlay()
  }, [paintUnitsOverlay])

  const phasingSide = moveMode ? activeSideOf(map) : null

  // One soft swell when activeSide changes after End turn — still blit only (no underlay rebuild).
  useEffect(() => {
    const finish = () => {
      if (turnBreathRafRef.current) {
        cancelAnimationFrame(turnBreathRafRef.current)
        turnBreathRafRef.current = 0
      }
      turnBreathRef.current = 1
      turnBreathLiveRef.current = false
      if (animStillRef.current) {
        paintBreathFrameRef.current(phasingSide ?? 'free', 1)
      }
      animDirtyRef.current = null
    }

    if (!moveMode || !phasingSide) {
      turnBreathSideRef.current = null
      finish()
      return finish
    }

    const prev = turnBreathSideRef.current
    turnBreathSideRef.current = phasingSide
    // First time we see a side this Play session — no pulse.
    if (prev === null || prev === phasingSide) return finish

    // Claim the canvas before OP-floater rAF from the map composite can fight us.
    turnBreathLiveRef.current = true
    // New-turn OP is already on the chips — skip ± floaters so pulse stays smooth.
    absorbOpSeen(map)
    turnBreathRef.current = 1
    if (!captureAnimStillRef.current()) {
      turnBreathLiveRef.current = false
      return finish
    }

    let last = performance.now()
    let phase = 0
    let sincePaint = 0
    const side = phasingSide
    const tick = (now: number) => {
      turnBreathRafRef.current = 0
      if (marchLiveRef.current || casualtyLiveRef.current) {
        // March/casualty own the still — abort pulse cleanly.
        turnBreathRef.current = 1
        turnBreathLiveRef.current = false
        animDirtyRef.current = null
        return
      }
      const dt = Math.min(64, now - last)
      last = now
      phase = Math.min(1, phase + dt / 900)
      turnBreathRef.current = 1 + 0.055 * Math.sin(phase * Math.PI)
      sincePaint += dt
      if (sincePaint >= 32) {
        sincePaint = 0
        paintBreathFrameRef.current(side, turnBreathRef.current)
      }
      if (phase >= 1) {
        turnBreathRef.current = 1
        paintBreathFrameRef.current(side, 1)
        turnBreathLiveRef.current = false
        animDirtyRef.current = null
        return
      }
      turnBreathRafRef.current = requestAnimationFrame(tick)
    }
    turnBreathRafRef.current = requestAnimationFrame(tick)
    return finish
    // map is read when the side changes; do not re-bind on every map tick mid-pulse.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional
  }, [moveMode, phasingSide])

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

  // Space = temporary pan in edit; in Play, Space advances the turn (MapEditor owns it).
  useEffect(() => {
    if (moveMode) {
      spaceHeldRef.current = false
      setSpaceHeld(false)
      return
    }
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
  }, [moveMode])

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

  /** Visual city/bridge marks override the raw printed-grid hex under the pointer. */
  function markedTargetAtEvent(e: { clientX: number; clientY: number }): {
    hex: { q: number; r: number }
    edgeNeighbor: { q: number; r: number } | null
  } | null {
    if (armedTokenKindRef.current !== 'stuka' && armedTokenKindRef.current !== 'mines') return null
    const local = eventToLocal(e)
    if (!local) return null
    const candidates = [
      ...(map.bridgeCenters ?? []).map((point) => ({
        kind: 'bridge' as const,
        point,
        distance: Math.hypot(point.x - local.x, point.y - local.y),
        radius: HEX_SIZE * 0.78,
      })),
      ...(map.cityCenters ?? []).map((point) => ({
        kind: 'city' as const,
        point,
        distance: Math.hypot(point.x - local.x, point.y - local.y),
        radius: HEX_SIZE * 1.08,
      })),
    ]
      .filter((row) => row.distance <= row.radius)
      .sort((a, b) => a.distance - b.distance)
    const closest = candidates[0]
    if (!closest) return null
    if (closest.kind === 'bridge') {
      return {
        hex: { q: closest.point.q, r: closest.point.r },
        edgeNeighbor: { q: closest.point.q2, r: closest.point.r2 },
      }
    }
    return { hex: { q: closest.point.q, r: closest.point.r }, edgeNeighbor: null }
  }

  function paintAt(e: { clientX: number; clientY: number }) {
    let hex = eventToHex(e)
    let fixedBridgeNeighbor: { q: number; r: number } | null = null
    const marked = markedTargetAtEvent(e)
    if (marked) {
      hex = marked.hex
      fixedBridgeNeighbor = marked.edgeNeighbor
    }
    if (!hex) return
    onPaint(hex.q, hex.r, fixedBridgeNeighbor)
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
    if (tool === 'cities') {
      if (e.detail > 1) return
      const local = eventToLocal(e)
      if (local) onCityCenterRef.current?.(local)
      return
    }
    if (tool === 'bridges') {
      if (e.detail > 1) return
      const local = eventToLocal(e)
      if (local) onBridgeCenterRef.current?.(local)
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
      // Same target resolution as hover ghosts (city/bridge marks + river edge).
      let hex = eventToHex(e)
      let fixedBridgeNeighbor: { q: number; r: number } | null = null
      const marked = markedTargetAtEvent(e)
      if (marked) {
        hex = marked.hex
        fixedBridgeNeighbor = marked.edgeNeighbor
      }
      if (hex) {
        if (riverEdgePickRef.current) {
          onPaint(hex.q, hex.r, fixedBridgeNeighbor ?? riverEdgeAtEvent(e, hex))
        } else {
          onPaint(hex.q, hex.r)
        }
      }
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

  function riverEdgeAtEvent(
    e: { clientX: number; clientY: number },
    hex: { q: number; r: number },
  ) {
    if (armedTokenKindRef.current === 'stuka' || armedTokenKindRef.current === 'mines') {
      const targets = oddqNeighbors(hex.q, hex.r).filter((neighbor) => {
        if (!inBounds(map, neighbor.q, neighbor.r)) return false
        if (sideBetween(map, hex, neighbor)?.bridge) return true
        return armedTokenKindRef.current === 'stuka' && (map.tokens ?? []).some(
          (token) => token.kind === 'pontoon' && tokenOnEdge(token, hex, neighbor),
        )
      })
      if (!targets.length) return null
      const local = eventToLocal(e)
      if (!local) return null
      const markedTarget = targets
        .map((neighbor) => ({
          neighbor,
          center: markedBridgeCenter(map, { q: hex.q, r: hex.r, q2: neighbor.q, r2: neighbor.r }),
        }))
        .filter((row): row is { neighbor: { q: number; r: number }; center: { x: number; y: number } } => !!row.center)
        .map((row) => ({ ...row, distance: Math.hypot(row.center.x - local.x, row.center.y - local.y) }))
        .filter((row) => row.distance <= HEX_SIZE * 0.78)
        .sort((a, b) => a.distance - b.distance)[0]
      if (markedTarget) return markedTarget.neighbor
      return nearestHexEdge(
        hex.q,
        hex.r,
        local.x,
        local.y,
        HEX_SIZE,
        // The printed circular bridge art is wider than the geometric side.
        // A generous hit area keeps the Stuka target on the bridge while the
        // pointer is visibly over that art, including at high zoom levels.
        EDGE_HIT_DISTANCE * 2.15,
        (neighbor) => targets.some((target) => target.q === neighbor.q && target.r === neighbor.r),
      )
    }
    const free = buildablePontoonEdges(map, hex.q, hex.r)
    if (!free.length) return null
    const local = eventToLocal(e)
    if (!local) return free.length === 1 ? free[0]! : null
    return nearestHexEdge(
      hex.q,
      hex.r,
      local.x,
      local.y,
      HEX_SIZE,
      EDGE_HIT_DISTANCE * 1.35,
      (neighbor) => free.some((n) => n.q === neighbor.q && n.r === neighbor.r),
    )
  }

  function reportSideHover(neighbor: { q: number; r: number } | null) {
    if (sameCell(sideHoverRef.current, neighbor)) return
    sideHoverRef.current = neighbor
    onSideHoverRef.current?.(neighbor)
  }

  function reportRiverEdgeHover(neighbor: { q: number; r: number } | null) {
    if (sameCell(riverEdgeHoverRef.current, neighbor)) return
    riverEdgeHoverRef.current = neighbor
    onRiverEdgeHoverRef.current?.(neighbor)
    // Ghosts only — full sheet blit once from refs (not on every React hover tick).
    compositeRef.current()
  }

  function reportHover(hex: { q: number; r: number } | null) {
    if (sameCell(hoverCellRef.current, hex)) return
    hoverCellRef.current = hex
    positionHover(liveScaleRef.current)
    // Mark ghosts track the pointer from refs.
    if (riverEdgePickRef.current || armedTokenKindRef.current === 'stuka' || armedTokenKindRef.current === 'mines') compositeRef.current()
    if (armedTokenKindRef.current === 'attack') paintTopOverlayRef.current()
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
    let hex = eventToHex(e)
    let fixedBridgeNeighbor: { q: number; r: number } | null = null
    const marked = markedTargetAtEvent(e)
    if (marked) {
      hex = marked.hex
      fixedBridgeNeighbor = marked.edgeNeighbor
    }
    if (sideMode) {
      reportSideHover(edgeAtEvent(e))
      reportRiverEdgeHover(null)
      reportHover(hex)
      return
    }
    reportSideHover(null)
    if (riverEdgePickRef.current && hex) {
      reportRiverEdgeHover(fixedBridgeNeighbor ?? riverEdgeAtEvent(e, hex))
    } else {
      reportRiverEdgeHover(null)
    }
    // Update the edge first, then the hex. This keeps the React tooltip/status
    // in the same target state as the canvas ghost at a city/bridge boundary.
    reportHover(hex)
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

  const routeTip = tokenHint ? (
    <div className="move-route-card-layer">
      <TokenHintCard hint={tokenHint} />
    </div>
  ) : moveOverlay && (moveOverlay.path.length > 0 || moveOverlay.blocked) ? (
    <div className="move-route-card-layer">
      <MoveRouteCard overlay={moveOverlay} />
    </div>
  ) : null
  // Portal above FloatingAid sheets (z≈30–38); keep a local fallback if body is missing.
  const tipHost =
    typeof document !== 'undefined' ? document.querySelector('.editor__body') : null

  const paintOpFloaterDomLayer = useCallback(() => {
    const layer = opFloaterLayerRef.current
    const canvas = canvasRef.current
    if (!layer) return
    const now = performance.now()
    const alive = new Set<string>()
    const map = mapRef.current
    const { x: ox, y: oy } = layoutOriginRef.current
    const { width: lw, height: lh } = layoutSizeRef.current
    const rect = canvas?.getBoundingClientRect()
    void ensureCounterFont()

    for (let i = opFloaters.length - 1; i >= 0; i--) {
      const f = opFloaters[i]!
      const t = (now - f.started) / OP_FLOAT_MS
      const key = `${f.id}:${f.started}`
      if (t >= 1) {
        opFloaters.splice(i, 1)
        for (const node of [...layer.children]) {
          if ((node as HTMLElement).dataset.floater === key) node.remove()
        }
        continue
      }
      alive.add(key)
      if (!rect || lw <= 0 || lh <= 0) continue
      const placed = (map.units ?? []).find((u) => u.id === f.id)
      const q = placed?.q ?? f.q
      const r = placed?.r ?? f.r
      const { x, y } = axialToPixel(q, r, HEX_SIZE)
      const localX = x + ox
      const localY = y + oy - HEX_SIZE * 0.4 - t * HEX_SIZE * 0.6
      const screenX = rect.left + (localX / lw) * rect.width
      const screenY = rect.top + (localY / lh) * rect.height
      const fontSize = Math.max(11, (HEX_SIZE * 0.42 * rect.width) / lw)
      let el: HTMLElement | null = null
      for (const node of layer.children) {
        if ((node as HTMLElement).dataset.floater === key) {
          el = node as HTMLElement
          break
        }
      }
      if (!el) {
        el = document.createElement('div')
        el.dataset.floater = key
        el.className = `op-floater ${f.delta > 0 ? 'op-floater--gain' : 'op-floater--spend'}`
        el.textContent = f.delta > 0 ? `+${f.delta}` : `−${Math.abs(f.delta)}`
        layer.appendChild(el)
      }
      el.style.fontSize = `${fontSize}px`
      el.style.opacity = String(Math.max(0, 1 - t))
      el.style.transform = `translate(${screenX}px, ${screenY}px) translate(-50%, -50%)`
    }

    for (const node of [...layer.children]) {
      const key = (node as HTMLElement).dataset.floater
      if (key && !alive.has(key)) node.remove()
    }
    // Also clear expired nodes when the array was emptied by absorbOpSeen.
    if (opFloaters.length === 0 && layer.childElementCount) layer.replaceChildren()
  }, [])

  useLayoutEffect(() => {
    paintOpFloatersDom = paintOpFloaterDomLayer
    if (opFloatersActive()) scheduleOpFloaterDom()
    return () => {
      if (paintOpFloatersDom === paintOpFloaterDomLayer) paintOpFloatersDom = null
    }
  }, [paintOpFloaterDomLayer])

  const floaterLayer = (
    <div ref={opFloaterLayerRef} className="op-floater-layer" aria-hidden />
  )

  return (
    <div className="hex-viewport-shell">
      {tipHost ? createPortal(floaterLayer, tipHost) : floaterLayer}
      {routeTip ? (tipHost ? createPortal(routeTip, tipHost) : routeTip) : null}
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
            zIndex: 1,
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
          ref={hoverCanvasRef}
          className="hex-canvas"
          aria-hidden
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            zIndex: 2,
            pointerEvents: 'none',
            transformOrigin: '0 0',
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
            zIndex: 3,
            pointerEvents: 'none',
            transformOrigin: '0 0',
            visibility: 'hidden',
          }}
        />
        <canvas
          ref={unitsOverlayCanvasRef}
          className="hex-canvas"
          aria-hidden
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            zIndex: 4,
            pointerEvents: 'none',
            transformOrigin: '0 0',
            visibility: 'hidden',
          }}
        />
        </div>
      </div>
    </div>
  )
}

export { MIN_VIEW_SCALE, MAX_VIEW_SCALE }
