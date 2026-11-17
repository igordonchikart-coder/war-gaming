import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { applyChipFrameCss } from '../game/chipFrame'
import {
  AUTO_CALIB_IMAGE_HEIGHT,
  AUTO_CALIB_IMAGE_WIDTH,
  AUTO_CALIBRATION,
  alignForNaturalWidth,
} from '../map/underlay/autoCalibrate'
import {
  bakeFitWidthOff,
  canvasLocalToImagePx,
  effectiveUnderlayScales,
  evenUnderlayAlign,
  hexFieldPixelWidth,
  solveTwoPointAlign,
  type CalibHex,
  type CalibPoint,
} from '../map/underlay/calibrate'
import {
  alignFromEvenGrid,
  fitEvenGrid,
  fittedHexes,
  imagePxToHexLocal,
  type BrushPoint,
} from '../map/underlay/pointBrush'
import { buildVertexLayout, uniformAlignFromPins, type VertexPin } from '../map/underlay/vertexPins'
import { hexPastSheet, visibleSheetHexSpan } from '../map/underlay/sheetSpan'
import { oddqNeighbors } from '../hex/math'
import {
  clampSize,
  clearSpent,
  commitMove,
  createEmptyMap,
  getTerrain,
  newGameMap,
  parseMap,
  parseMapAlign,
  placeUnit,
  placedUnit,
  removeUnit,
  resizeMap,
  serializeMap,
  setCampaignDate,
  setTerrain,
  setUnitStep,
  setWeatherRoll,
  sideBetween,
  toggleHexSide,
  unitOnHex,
  suggestGridSizeForUnderlay,
} from '../map/model/map'
import {
  DEFAULT_MAP_IMAGE_URL,
  UNDERLAY_PRESETS,
  loadMapImage,
  loadMapImagesProgressive,
  type LoadedMapImage,
  type MapImageAlign,
  type MapLayerMode,
} from '../map/underlay/mapImage'
import {
  DEFAULT_MAP_WIDTH,
  MAX_MAP_SIZE,
  MIN_MAP_SIZE,
  HEX_SIDE_LABELS,
  TERRAIN_LABELS,
  TERRAINS,
  WARN_MAP_SIZE,
  type MapAlignPersist,
  type HexSideKind,
  type MapData,
  type Terrain,
  type ViewportFitMode,
} from '../map/model/types'
import {
  ALIGN_STORAGE_KEY,
  GAME_SAVE_KEY,
  STORAGE_KEY,
  migrateAndClearLegacyStorage,
} from './storage'
import bundledDefaultBoard from '../map/defaultBoard.json'
import {
  campaignDateOf,
  formatCampaignDate,
  formatCampaignShort,
  isSunday,
  nextCampaignDate,
  rollMonthDie,
  WEATHER_DICE,
  type DieFace,
} from '../game/calendar'
import {
  WEATHER_LABELS,
  explainHex,
  moverLine,
  pathHexes,
  pathSteps,
  planMove,
} from '../game/move'
import {
  getUnitStatOverrides,
  replaceUnitStatOverrides,
  unitById,
} from '../game/roster'
import {
  announceAdminBridgeReady,
  publishAdminSnapshot,
  subscribeAdminBridge,
  type AdminGameSnapshot,
} from '../game/adminBridge'
import type { Weather } from '../game/tables'
import { bonusAttackAp, bonusDefenseAp, type CharacterId } from '../game/characters'
import {
  advanceTokenDay,
  applyCombatStep,
  clearAttackTokens,
  pendingAttacks,
} from '../game/procedures'
import { equipmentById } from '../game/equipment'
import { gearOnUnit, placeOrToggleGear } from '../game/equipmentOps'
import { placeOrToggleToken, tokensOnUnit } from '../game/tokenOps'
import { tokenDef, type TokenKind } from '../game/tokens'
import { CalendarSheet } from './CalendarSheet'
import { CharactersSheet } from './CharactersSheet'
import { CountersSheet } from './CountersSheet'
import { CrtSheet } from './CrtSheet'
import { DivisionsSheet } from './DivisionsSheet'
import { EquipmentSheet } from './EquipmentSheet'
import { FloatingAid } from './FloatingAid'
import { RulesSheet } from './RulesSheet'
import { TokensSheet } from './TokensSheet'
import { WeatherSheet } from './WeatherSheet'
import { TerrainArt, TerrainGlyph } from './sheetIcons'
import {
  HexCanvas,
  MAX_VIEW_SCALE,
  MIN_VIEW_SCALE,
  type CalibPhase,
  type CalibSessionMarkers,
  type CanvasTool,
  type MoveAnim,
  type PointBrushOverlay,
} from '../map/view/HexCanvas'
import { NavMenu, useNavMenu } from './NavMenu'
import { PrecisionField } from './PrecisionField'

/** Drawn cells = width × height = tiles.length (odd-q rectangular grid). */
function formatGridSize(map: MapData): string {
  return `${map.width}×${map.height} (${map.tiles.length} hexes)`
}

const LAYER_OPTIONS: { id: MapLayerMode; label: string; title: string }[] = [
  { id: 'both', label: 'Both', title: 'Underlay + JSON marks (terrain, rivers, bridges)' },
  { id: 'map', label: 'Map', title: 'Underlay only — no terrain, rivers or bridges' },
  { id: 'grid', label: 'Grid', title: 'JSON marks only — no underlay art' },
]

/** Temporary: freeze splash at 100% + nudge pad. Set false when done; paste values into App.css `.boot-screen__loader`. */
const BOOT_LOADER_TUNE = false
const BOOT_LOADER_DEFAULT = {
  left: 31.5167,
  top: 57.0131,
  width: 39.0625,
  height: 7.4454,
}

function clampViewZoom(n: number): number {
  return Math.min(MAX_VIEW_SCALE, Math.max(MIN_VIEW_SCALE, n))
}

/**
 * Home frame: whole sheet in view (`contain`), not edge-to-edge width zoom.
 * A saved manual (`free`) zoom is kept.
 */
function frameOnOpen(saved: ViewportFitMode | undefined): ViewportFitMode {
  if (saved === 'free') return 'free'
  if (saved === 'width') return 'width'
  return 'contain'
}

function buildMapAlign(
  align: MapImageAlign,
  viewZoom: number,
  layerMode: MapLayerMode,
  gridOpacity: number,
  viewportFit: ViewportFitMode,
): MapAlignPersist {
  return {
    scaleX: align.scaleX,
    scaleY: align.scaleY,
    offsetX: align.offsetX,
    offsetY: align.offsetY,
    shearX: align.shearX ?? 0,
    shearY: align.shearY ?? 0,
    ...(align.perspective ? { perspective: align.perspective } : {}),
    ...(align.perspectiveInv ? { perspectiveInv: align.perspectiveInv } : {}),
    ...(align.warpMesh ? { warpMesh: align.warpMesh } : {}),
    fitWidth: align.fitWidth,
    viewZoom,
    viewportFit,
    layerMode,
    gridOpacity,
  }
}

function alignFromPersist(persist: MapAlignPersist): MapImageAlign {
  return evenUnderlayAlign(
    {
      scaleX: persist.scaleX,
      scaleY: persist.scaleY,
      offsetX: persist.offsetX,
      offsetY: persist.offsetY,
      shearX: persist.shearX ?? 0,
      shearY: persist.shearY ?? 0,
      fitWidth: persist.fitWidth,
    },
    AUTO_CALIB_IMAGE_HEIGHT,
  )
}

function mapWithAlign(
  map: MapData,
  align: MapImageAlign,
  viewZoom: number,
  layerMode: MapLayerMode,
  gridOpacity: number,
  viewportFit: ViewportFitMode,
): MapData {
  return {
    ...map,
    mapAlign: buildMapAlign(align, viewZoom, layerMode, gridOpacity, viewportFit),
  }
}

/** Minimal File System Access API surface (Chrome/Edge); not in all TS DOM libs. */
type SaveFilePickerHandle = {
  name: string
  createWritable: () => Promise<{
    write: (data: Blob | string) => Promise<void>
    close: () => Promise<void>
  }>
}

type ShowSaveFilePickerFn = (options?: {
  suggestedName?: string
  types?: Array<{ description?: string; accept: Record<string, string[]> }>
}) => Promise<SaveFilePickerHandle>

function getShowSaveFilePicker(): ShowSaveFilePickerFn | undefined {
  const w = window as Window & { showSaveFilePicker?: ShowSaveFilePickerFn }
  return typeof w.showSaveFilePicker === 'function' ? w.showSaveFilePicker.bind(w) : undefined
}

/** Full path when host exposes it (e.g. Electron); browsers usually only give the name. */
function resolveSavedPath(handle: SaveFilePickerHandle): string | undefined {
  const withPath = handle as SaveFilePickerHandle & { path?: unknown }
  return typeof withPath.path === 'string' && withPath.path.length > 0 ? withPath.path : undefined
}

function applyMapAlignToState(
  persist: MapAlignPersist | undefined,
  setters: {
    setAlign: (a: MapImageAlign) => void
    setViewScale: (n: number) => void
    setLayerMode: (m: MapLayerMode) => void
    setGridOpacity: (n: number) => void
    setViewportFit: (m: ViewportFitMode) => void
  },
) {
  if (!persist) return
  setters.setAlign(alignFromPersist(persist))
  // Open on screen width. A saved manual zoom stays above that floor.
  const frame = frameOnOpen(persist.viewportFit)
  setters.setViewportFit(frame)
  if (frame === 'free' && persist.viewZoom !== undefined) {
    setters.setViewScale(clampViewZoom(persist.viewZoom))
  }
  if (persist.layerMode) setters.setLayerMode(persist.layerMode)
  if (persist.gridOpacity !== undefined) setters.setGridOpacity(persist.gridOpacity)
}

function loadAlignFromStorage(): MapAlignPersist | undefined {
  try {
    const raw = localStorage.getItem(ALIGN_STORAGE_KEY)
    if (!raw) return undefined
    return parseMapAlign(JSON.parse(raw))
  } catch {
    return undefined
  }
}

export function MapEditor() {
  const initial = loadInitialDocument()
  const [map, setMap] = useState<MapData>(() => initial.map)
  const [brush, setBrush] = useState<Terrain>('field')
  const [sideKind, setSideKind] = useState<HexSideKind | null>(null)
  /** `null` = show every mark. Otherwise only these terrain fills. */
  const [visibleTerrains, setVisibleTerrains] = useState<ReadonlySet<Terrain> | null>(null)
  /** `null` = show rivers and bridges. Otherwise only these side kinds. */
  const [visibleSides, setVisibleSides] = useState<ReadonlySet<HexSideKind> | null>(null)
  const [sideAnchor, setSideAnchor] = useState<{ q: number; r: number } | null>(null)
  const [sideHover, setSideHover] = useState<{ q: number; r: number } | null>(null)
  const [unitId, setUnitId] = useState<string | null>(null)
  const [armedStep, setArmedStep] = useState<0 | 1>(0)
  /** Play = move counters. Edit = paint the map. */
  const [appMode, setAppMode] = useState<'play' | 'edit'>('play')
  const moveMode = appMode === 'play'
  const [showCalendar, setShowCalendar] = useState(false)
  const [showWeather, setShowWeather] = useState(false)
  const [calendarFocusWeather, setCalendarFocusWeather] = useState(false)
  const [showCrt, setShowCrt] = useState(false)
  const [showCounters, setShowCounters] = useState(false)
  const [showRules, setShowRules] = useState(false)
  const [showTokens, setShowTokens] = useState(false)
  const [showCharacters, setShowCharacters] = useState(false)
  const [showEquipment, setShowEquipment] = useState(false)
  const [showDivisions, setShowDivisions] = useState(false)
  const [tokenKind, setTokenKind] = useState<TokenKind | null>(null)
  const [equipId, setEquipId] = useState<string | null>(null)
  /** Play board tool: move counters, place from tray, mark tokens, hang equipment. */
  type PlayBoardMode = 'move' | 'place' | 'mark' | 'equip'
  const [boardMode, setBoardMode] = useState<PlayBoardMode>('move')
  type AidId =
    | 'calendar'
    | 'weather'
    | 'crt'
    | 'counters'
    | 'rules'
    | 'tokens'
    | 'characters'
    | 'equipment'
    | 'divisions'
  const [aidStack, setAidStack] = useState<AidId[]>([
    'calendar',
    'weather',
    'crt',
    'counters',
    'rules',
    'tokens',
    'characters',
    'equipment',
    'divisions',
  ])

  const raiseAid = useCallback((id: AidId) => {
    setAidStack((prev) => [...prev.filter((item) => item !== id), id])
  }, [])

  const aidZ = useCallback((id: AidId) => 30 + aidStack.indexOf(id), [aidStack])
  const [dieBusy, setDieBusy] = useState(false)
  const [spinPreview, setSpinPreview] = useState<DieFace | null>(null)
  const dieSpinRef = useRef<number | null>(null)
  const [moverId, setMoverId] = useState<string | null>(null)
  const [counterRevision, refreshRoster] = useState(0)
  const [moveUndo, setMoveUndo] = useState<{ id: string; q: number; r: number; spent: number }[]>([])
  const [moveAnim, setMoveAnim] = useState<MoveAnim | null>(null)
  const moveBusy = moveAnim != null
  const moveAnimNonceRef = useRef(0)
  const pendingMoveCommitRef = useRef<{
    id: string
    q: number
    r: number
    spent: number
    line: string
    badge: string | undefined
  } | null>(null)
  const [hover, setHover] = useState<{ q: number; r: number } | null>(null)
  const [widthInput, setWidthInput] = useState(String(initial.map.width))
  const [heightInput, setHeightInput] = useState(String(initial.map.height))
  const [status, setStatus] = useState('Play. Select a counter')
  const [sheetReady, setSheetReady] = useState(false)
  const bootTargetRef = useRef(0)
  const bootShownRef = useRef(0)
  const sheetReadyRef = useRef(false)
  sheetReadyRef.current = sheetReady
  const [bootShown, setBootShown] = useState(0)
  const [bootCover, setBootCover] = useState(true)
  const [bootArtReady, setBootArtReady] = useState(false)
  const [bootLoaderReady, setBootLoaderReady] = useState(false)
  const [loaderBox, setLoaderBox] = useState(BOOT_LOADER_DEFAULT)
  const [loaderNudge, setLoaderNudge] = useState(0.05)

  const markBootArtReady = useCallback((img: HTMLImageElement | null) => {
    if (img?.complete && img.naturalWidth > 0) setBootArtReady(true)
  }, [])

  useEffect(() => {
    let cancelled = false
    const mark = () => {
      if (!cancelled) setBootLoaderReady(true)
    }
    const webp = new Image()
    webp.onload = mark
    webp.onerror = () => {
      const png = new Image()
      png.onload = mark
      png.onerror = mark
      png.src = '/splash/loader.png'
    }
    webp.src = '/splash/loader-1920.webp'
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    applyChipFrameCss()
  }, [])

  /** After boot: choose New Game or Load before playing. */
  const [showStartMenu, setShowStartMenu] = useState(true)
  const [layerMode, setLayerMode] = useState<MapLayerMode>(initial.layerMode)
  const [align, setAlign] = useState<MapImageAlign>(initial.align)
  const [gridOpacity, setGridOpacity] = useState(initial.gridOpacity)
  const [mapImages, setMapImages] = useState<LoadedMapImage[]>([])
  const [viewScale, setViewScale] = useState(initial.viewZoom)
  const [viewportFit, setViewportFit] = useState<ViewportFitMode>(initial.viewportFit)
  const [widthFitScale, setWidthFitScale] = useState(MIN_VIEW_SCALE)
  const [tool, setTool] = useState<CanvasTool>('paint')
  /** Optional GPU-friendly downscale; default is full master quality. */
  const [fastUnderlay, setFastUnderlay] = useState(false)
  /** Active underlay URL (preset or blob: from Load underlay…). */
  const [underlayUrl, setUnderlayUrl] = useState(DEFAULT_MAP_IMAGE_URL)
  const [underlayLabel, setUnderlayLabel] = useState(
    () => UNDERLAY_PRESETS.find((p) => p.url === DEFAULT_MAP_IMAGE_URL)?.label ?? 'Underlay',
  )
  const [calibPhase, setCalibPhase] = useState<CalibPhase | null>(null)
  const [vertexEdit, setVertexEdit] = useState(false)
  const [vertexPins, setVertexPins] = useState<VertexPin[] | null>(null)
  const [brushPoints, setBrushPoints] = useState<BrushPoint[]>([])
  const brushIdRef = useRef(1)
  const [calibMap1, setCalibMap1] = useState<CalibPoint | null>(null)
  const [calibMap2, setCalibMap2] = useState<CalibPoint | null>(null)
  const [calibHex1, setCalibHex1] = useState<CalibHex | null>(null)
  const [calibHex2, setCalibHex2] = useState<CalibHex | null>(null)
  /** Double-click terrain picker anchored near the cursor. */
  const [terrainPicker, setTerrainPicker] = useState<{
    q: number
    r: number
    x: number
    y: number
  } | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const gameFileInputRef = useRef<HTMLInputElement>(null)
  const underlayInputRef = useRef<HTMLInputElement>(null)
  const underlayObjectUrlRef = useRef<string | null>(null)
  const terrainPickerRef = useRef<HTMLDivElement>(null)
  const skipAutosaveRef = useRef(true)
  const adminSnapshotRef = useRef<AdminGameSnapshot | null>(null)
  const { openId, setOpenId } = useNavMenu()
  const mapImagesRef = useRef(mapImages)
  mapImagesRef.current = mapImages
  /** Underlay width the current `align` is expressed in (for rescale when switching assets). */
  const alignImageWidthRef = useRef(AUTO_CALIB_IMAGE_WIDTH)
  const mapRef = useRef(map)
  mapRef.current = map
  const alignRef = useRef(align)
  alignRef.current = align

  const pointFit = useMemo(() => {
    if (tool !== 'points' || brushPoints.length < 2) return null
    const img = mapImages[0]
    if (!img || !(img.naturalWidth > 0)) return null
    return fitEvenGrid(brushPoints, img.naturalWidth, img.naturalHeight, map.width, map.height)
  }, [tool, brushPoints, mapImages, map.width, map.height])

  const pointBrushView = useMemo(() => {
    if (tool !== 'points') return null
    const img = mapImages[0]
    const imageWidth = img?.naturalWidth ?? 0
    const field = hexFieldPixelWidth(map.width)
    const toLocal = (ix: number, iy: number) =>
      imagePxToHexLocal(ix, iy, align, field, imageWidth)
    const overlay: PointBrushOverlay = {
      points:
        imageWidth > 0 ? brushPoints.map((point) => ({ id: point.id, ...toLocal(point.ix, point.iy) })) : [],
      hexes:
        pointFit && imageWidth > 0
          ? fittedHexes(pointFit, map.width, map.height).map((corners) => corners.map((corner) => toLocal(corner.x, corner.y)))
          : [],
    }
    let note = 'Points: click printed hex corners. Click a dot again to remove it.'
    if (brushPoints.length === 1) {
      note = '1 point. Click a neighboring corner — the even grid fills in the rest.'
    } else if (pointFit) {
      note = `${brushPoints.length} points · even grid · ${pointFit.matched} on the sheet · Seat to lock one scale`
    }
    return { overlay, note }
  }, [tool, brushPoints, pointFit, align, mapImages, map.width, map.height])

  useEffect(() => {
    if (tool !== 'points' || !pointBrushView) return
    setStatus(pointBrushView.note)
  }, [tool, pointBrushView])

  useEffect(() => {
    setWidthInput(String(map.width))
    setHeightInput(String(map.height))
  }, [map.width, map.height])

  useEffect(() => {
    const root = document.documentElement
    if (bootCover) root.classList.add('is-booting')
    else root.classList.remove('is-booting')
    return () => root.classList.remove('is-booting')
  }, [bootCover])

  /* Fallback if splash image onLoad never fires. */
  useEffect(() => {
    if (!bootCover) return
    const t = window.setTimeout(() => {
      setBootArtReady(true)
      setBootLoaderReady(true)
    }, 5000)
    return () => window.clearTimeout(t)
  }, [bootCover])

  useEffect(() => {
    if (!bootCover) return
    let raf = 0
    let leaveTimer = 0
    let last = performance.now()
    let leaving = false
    let splashAt: number | null = null
    const PAUSE_S = 0.2
    const FILL_S = 2.6
    const HOLD = 0.98
    const velocity = 1 / FILL_S
    const finishBoot = () => {
      if (leaving || BOOT_LOADER_TUNE) return
      leaving = true
      bootShownRef.current = 1
      setBootShown(1)
      document.querySelector('.boot-screen')?.classList.add('is-leaving')
      leaveTimer = window.setTimeout(() => setBootCover(false), 280)
    }
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      if (!(bootArtReady && bootLoaderReady)) {
        splashAt = null
        if (bootShownRef.current !== 0) {
          bootShownRef.current = 0
          setBootShown(0)
        }
        raf = requestAnimationFrame(tick)
        return
      }
      if (splashAt == null) splashAt = now
      const elapsed = (now - splashAt) / 1000
      let shown = bootShownRef.current
      if (elapsed < PAUSE_S) {
        shown = 0
      } else {
        /* Even fill; hold near the end until the map sheet is actually ready. */
        const ready = sheetReadyRef.current
        const cap = ready ? 1 : HOLD
        shown = Math.min(cap, shown + velocity * dt)
      }
      bootShownRef.current = shown
      setBootShown(shown)
      if (shown >= 0.995 && sheetReadyRef.current && mapImagesRef.current.length > 0) {
        finishBoot()
        return
      }
      /* Absolute safety — never hang forever on a broken decode. */
      if (elapsed > 45) {
        finishBoot()
        return
      }
      if (!leaving) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      if (leaveTimer) window.clearTimeout(leaveTimer)
    }
  }, [bootCover, bootArtReady, bootLoaderReady])

  useEffect(() => {
    let cancelled = false
    setSheetReady(false)
    sheetReadyRef.current = false
    bootTargetRef.current = 0
    bootShownRef.current = 0
    setBootShown(0)
    setBootCover(true)
    const reportLoad = (fraction: number) => {
      if (cancelled) return
      const next = Math.min(0.5, Math.max(0, fraction * 0.5))
      if (next > bootTargetRef.current) bootTargetRef.current = next
    }
    setStatus(
      fastUnderlay
        ? `Loading underlay (fast)… ${underlayLabel}`
        : `Loading underlay (full)… ${underlayLabel}`,
    )
    const loader = underlayUrl.startsWith('blob:')
      ? loadMapImage(underlayUrl, { fast: fastUnderlay, onProgress: reportLoad }).then((img) => [img])
      : loadMapImagesProgressive(
          underlayUrl,
          undefined,
          (loaded, index, total) => {
            if (cancelled) return
            const quality = loaded.downscaled ? 'downscaled' : 'full'
            setStatus(
              `Underlay ${index + 1}/${total} · ${quality} · ${loaded.url} · ${loaded.naturalWidth}×${loaded.naturalHeight} px`,
            )
          },
          { fast: fastUnderlay, onProgress: reportLoad },
        )
    loader
      .then((images) => {
        if (cancelled) return
        setMapImages(images)
        bootTargetRef.current = Math.max(bootTargetRef.current, 0.5)
        if (!images.length) {
          setSheetReady(true)
          sheetReadyRef.current = true
          setBootCover(false)
          setStatus('Underlay not found (see public/map/README.md)')
          return
        }
        const primary = images[0]!
        const w = primary.naturalWidth
        if (Math.abs(w - alignImageWidthRef.current) > 0.5) {
          setAlign((prev) => alignForNaturalWidth(prev, w, alignImageWidthRef.current))
          alignImageWidthRef.current = w
        }
        const quality = primary.downscaled ? 'downscaled' : 'full'
        setStatus(
          `Underlay ${quality} · ${underlayLabel} · ${primary.naturalWidth}×${primary.naturalHeight} px` +
            (images.length > 1 ? ` (+${images.length - 1} tiles)` : ''),
        )
      })
      .catch((err) => {
        if (cancelled) return
        setMapImages([])
        setSheetReady(true)
        sheetReadyRef.current = true
        setBootCover(false)
        setStatus(err instanceof Error ? err.message : 'Could not load the map')
      })
    return () => {
      cancelled = true
    }
  }, [fastUnderlay, underlayUrl, underlayLabel])

  useEffect(() => {
    return () => {
      if (underlayObjectUrlRef.current) {
        URL.revokeObjectURL(underlayObjectUrlRef.current)
        underlayObjectUrlRef.current = null
      }
    }
  }, [])

  // Donchik Art keeps the authoritative admin configuration and autosave in
  // Supabase. Standalone play still works entirely through localStorage.
  useEffect(() => {
    adminSnapshotRef.current = {
      version: 1,
      map: mapWithAlign(mapRef.current, alignRef.current, viewScale, layerMode, gridOpacity, viewportFit),
      unitStats: getUnitStatOverrides(),
      savedAt: new Date().toISOString(),
    }
    const unsubscribe = subscribeAdminBridge({
      onHydrate(snapshot) {
        try {
          const parsed = parseMap(JSON.stringify(snapshot.map))
          replaceUnitStatOverrides(snapshot.unitStats)
          refreshRoster((revision) => revision + 1)
          clearPlaySelection()
          setMap(parsed)
          applyMapAlignToState(parsed.mapAlign ?? loadAlignFromStorage(), {
            setAlign,
            setViewScale,
            setLayerMode,
            setGridOpacity,
            setViewportFit,
          })
          setAppMode('play')
          setShowStartMenu(false)
          setStatus('Loaded from Donchik Art')
        } catch (error) {
          setStatus(error instanceof Error ? error.message : 'Could not load the admin snapshot')
        }
      },
      onRequestSnapshot() {
        if (adminSnapshotRef.current) publishAdminSnapshot(adminSnapshotRef.current)
      },
    })
    announceAdminBridgeReady()
    return unsubscribe
    // The bridge is installed once. Current data is read through refs/snapshots.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Autosave map + calibration to localStorage (skip first paint).
  useEffect(() => {
    if (skipAutosaveRef.current) {
      skipAutosaveRef.current = false
      return
    }
    const timer = window.setTimeout(() => {
      const doc = mapWithAlign(map, align, viewScale, layerMode, gridOpacity, viewportFit)
      try {
        localStorage.setItem(STORAGE_KEY, serializeMap(doc))
        localStorage.setItem(ALIGN_STORAGE_KEY, JSON.stringify(doc.mapAlign))
      } catch {
        // quota / private mode — ignore
      }
      const snapshot: AdminGameSnapshot = {
        version: 1,
        map: doc,
        unitStats: getUnitStatOverrides(),
        savedAt: new Date().toISOString(),
      }
      adminSnapshotRef.current = snapshot
      publishAdminSnapshot(snapshot)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [map, align, viewScale, layerMode, gridOpacity, viewportFit, counterRevision])

  /** Dismissing the picker via a canvas click should not also paint that hex. */
  const suppressNextPaintRef = useRef(false)
  /**
   * First click of a double-click still hits the brush; remember prior terrain
   * briefly so opening the picker can restore it (Esc then leaves the hex unchanged).
   */
  const recentPaintUndoRef = useRef<{
    q: number
    r: number
    prev: Terrain
    at: number
  } | null>(null)

  const clearMoveAnim = useCallback(() => {
    pendingMoveCommitRef.current = null
    setMoveAnim(null)
  }, [])

  useEffect(() => () => clearMoveAnim(), [clearMoveAnim])

  const finishMoveAnim = useCallback(() => {
    const pending = pendingMoveCommitRef.current
    pendingMoveCommitRef.current = null
    if (!pending) {
      setMoveAnim(null)
      return
    }
    // Commit first so the destination cell is occupied before the march overlay drops.
    setMap((prev) => commitMove(prev, pending.id, pending.q, pending.r, pending.spent))
    setMoveAnim(null)
    setStatus(pending.badge ? `${pending.badge}: ${pending.line}` : pending.line)
  }, [])

  /** Off-sheet edge hexes are not playable — no reach marks or OP costs. */
  const moveCanEnter = useMemo(() => {
    const span = visibleSheetHexSpan(mapImages, align, hexFieldPixelWidth(map.width))
    if (!span) return undefined
    return (q: number, r: number) => !hexPastSheet(q, r, span)
  }, [align, map.width, mapImages])
  const moveOpts = useMemo(
    () => (moveCanEnter ? { canEnter: moveCanEnter } : undefined),
    [moveCanEnter],
  )

  /** Return to Move with this counter armed — avoids needing Play again after Place. */
  const enterMoveWithUnit = useCallback(
    (id: string, fromMap: MapData = map) => {
      const onMap = placedUnit(fromMap, id)
      setBoardMode('move')
      setShowCounters(false)
      setUnitId(null)
      setTokenKind(null)
      setEquipId(null)
      if (!onMap) {
        setMoverId(null)
        setStatus('Move. Select a counter on the map')
        return
      }
      setMoverId(id)
      const plan = planMove(fromMap, onMap, fromMap.weather ?? 'sun', moveOpts)
      setStatus(moverLine(onMap, plan))
    },
    [map, moveOpts],
  )

  const paint = useCallback(
    (q: number, r: number) => {
      if (suppressNextPaintRef.current) {
        suppressNextPaintRef.current = false
        return
      }
      if (moveBusy) return
      // Play: Counters arming places/removes; otherwise select/move a piece.
      if (moveMode) {
        if (tokenKind) {
          const result = placeOrToggleToken(map, tokenKind, q, r)
          setMap(result.map)
          setStatus(result.message)
          return
        }
        if (equipId) {
          const result = placeOrToggleGear(map, equipId, q, r)
          setMap(result.map)
          setStatus(result.message)
          return
        }
        // New-turn / calendar die still spinning — weather (and thus costs) is not final yet.
        if (dieBusy) {
          const occupant = unitOnHex(map, q, r)
          if (occupant && !unitId) {
            setMoverId(occupant.id)
            setStatus('Weather die rolling… reach updates when it lands')
            return
          }
          setStatus('Weather die rolling… wait for the result')
          return
        }
        if (unitId) {
          const def = unitById(unitId)
          const occupant = unitOnHex(map, q, r)
          if (occupant && occupant.id !== unitId) {
            // Counters open: switch arm to the clicked piece so × can remove it.
            if (showCounters) {
              setMoverId(null)
              setUnitId(occupant.id)
              setArmedStep(occupant.step === 1 ? 1 : 0)
              const other = unitById(occupant.id)
              setStatus(
                other
                  ? `${other.badge} ${other.name} at ${q},${r} · × in Counters to remove`
                  : `${occupant.id} at ${q},${r}`,
              )
              return
            }
            const other = unitById(occupant.id)
            setUnitId(null)
            setMoverId(occupant.id)
            const piece = placedUnit(map, occupant.id)
            if (piece) {
              const plan = planMove(map, piece, map.weather ?? 'sun', moveOpts)
              setStatus(moverLine(piece, plan))
            } else {
              setStatus(other ? `${other.badge} ${other.name} at ${q},${r}` : `${occupant.id} at ${q},${r}`)
            }
            return
          }
          if (occupant?.id === unitId) {
            // Keep selection; remove only via × in Counters.
            setArmedStep(occupant.step === 1 ? 1 : 0)
            setStatus(
              def
                ? `${def.badge} ${def.name} at ${q},${r} · × in Counters to remove`
                : `Selected · × in Counters to remove`,
            )
            return
          }
          // Already on the map: click does not relocate while Counters is open.
          if (showCounters && placedUnit(map, unitId)) {
            setStatus(
              def
                ? `${def.badge} selected · × to remove, or click Move then the counter`
                : 'Selected · × to remove',
            )
            return
          }
          setMap((prev) => placeUnit(prev, unitId, q, r, armedStep))
          setUnitId(null)
          setMoverId(null)
          setStatus(
            def
              ? `${def.badge} ${def.name} at ${q},${r} · click it to move`
              : `At ${q},${r} · click to move`,
          )
          return
        }
        if (boardMode === 'place') {
          const onHex = unitOnHex(map, q, r)
          if (onHex) {
            /* Counters open: select for × remove (not Move). */
            setMoverId(null)
            setUnitId(onHex.id)
            setArmedStep(onHex.step === 1 ? 1 : 0)
            setShowCounters(true)
            const picked = unitById(onHex.id)
            setStatus(
              picked
                ? `${picked.badge} ${picked.name} at ${q},${r} · × to remove`
                : `Selected · × to remove`,
            )
            return
          }
          setStatus('Place. Arm a counter from the tray, then click a hex')
          return
        }
        if (boardMode === 'mark') {
          setStatus('Mark. Pick a token in the Tokens panel')
          return
        }
        if (boardMode === 'equip') {
          setStatus('Equip. Pick a card in the Equipment panel')
          return
        }
        const occupant = unitOnHex(map, q, r)
        if (occupant) {
          // With Counters open, click selects the piece for remove (×), not a move.
          if (showCounters) {
            setMoverId(null)
            setUnitId(occupant.id)
            setArmedStep(occupant.step === 1 ? 1 : 0)
            const def = unitById(occupant.id)
            setStatus(
              def
                ? `${def.badge} ${def.name} at ${q},${r} · × in Counters to remove`
                : `Selected · × in Counters to remove`,
            )
            return
          }
          if (occupant.id === moverId) {
            setMoverId(null)
            setStatus('Selection cleared')
            return
          }
          const piece = placedUnit(map, occupant.id)
          setMoverId(occupant.id)
          if (piece) {
            const plan = planMove(map, piece, map.weather ?? 'sun', moveOpts)
            setStatus(moverLine(piece, plan))
          }
          return
        }
        if (!moverId) {
          setStatus('Move. Select a counter first')
          return
        }
        const mover = placedUnit(map, moverId)
        if (!mover) {
          setMoverId(null)
          return
        }
        const plan = planMove(map, mover, map.weather ?? 'sun', moveOpts)
        const dest = plan.reach.find((cell) => cell.q === q && cell.r === r)
        if (!dest) {
          setStatus(explainHex(plan, q, r))
          return
        }
        const spent = (mover.spent ?? 0) + dest.cost
        const line = explainHex(plan, q, r)
        const path = [{ q: mover.q, r: mover.r }, ...pathHexes(plan, q, r)]
        const def = unitById(mover.id)
        setMoveUndo((stack) =>
          [...stack, { id: mover.id, q: mover.q, r: mover.r, spent: mover.spent ?? 0 }].slice(-40),
        )
        if (path.length <= 1) {
          setMap((prev) => commitMove(prev, mover.id, q, r, spent))
          setStatus(def ? `${def.badge}: ${line}` : line)
          return
        }
        const step: 0 | 1 = mover.step === 1 ? 1 : 0
        setStatus(def ? `${def.badge} moving…` : 'Moving…')
        moveAnimNonceRef.current += 1
        pendingMoveCommitRef.current = {
          id: mover.id,
          q,
          r,
          spent,
          line,
          badge: def?.badge,
        }
        setMoveAnim({ id: mover.id, step, path, nonce: moveAnimNonceRef.current })
        return
      }
      if (tokenKind) {
        const result = placeOrToggleToken(map, tokenKind, q, r)
        setMap(result.map)
        setStatus(result.message)
        return
      }
      if (equipId) {
        const result = placeOrToggleGear(map, equipId, q, r)
        setMap(result.map)
        setStatus(result.message)
        return
      }
      if (unitId) {
        const def = unitById(unitId)
        const occupant = unitOnHex(map, q, r)
        if (occupant && occupant.id !== unitId) {
          const other = unitById(occupant.id)
          setUnitId(occupant.id)
          setArmedStep(occupant.step)
          setStatus(other ? `${other.badge} ${other.name} at ${q},${r}` : `${occupant.id} at ${q},${r}`)
          return
        }
        if (occupant?.id === unitId) {
          setMap((prev) => removeUnit(prev, unitId))
          setShowCounters(true)
          raiseAid('counters')
          setStatus(def ? `${def.badge} returned to Counters` : `Returned to Counters`)
          return
        }
        setMap((prev) => placeUnit(prev, unitId, q, r, armedStep))
        setStatus(def ? `${def.badge} ${def.name} at ${q},${r}` : `At ${q},${r}`)
        return
      }
      if (sideKind) {
        setSideAnchor({ q, r })
        setStatus(`${HEX_SIDE_LABELS[sideKind]}: hex ${q},${r}. Hover a side`)
        return
      }
      setMap((prev) => {
        const before = getTerrain(prev, q, r)
        if (before != null && before !== brush) {
          recentPaintUndoRef.current = { q, r, prev: before, at: performance.now() }
        }
        return setTerrain(prev, q, r, brush)
      })
    },
    [
      armedStep,
      brush,
      dieBusy,
      enterMoveWithUnit,
      map,
      moveBusy,
      moveMode,
      moveOpts,
      moverId,
      raiseAid,
      showCounters,
      sideKind,
      tokenKind,
      equipId,
      boardMode,
      unitId,
    ],
  )

  const armUnit = useCallback(
    (id: string, step?: 0 | 1) => {
      const def = unitById(id)
      const onMap = placedUnit(map, id)
      setUnitId(id)
      setArmedStep(step ?? onMap?.step ?? 0)
      setMoverId(null)
      setSideKind(null)
      setSideAnchor(null)
      setTool('paint')
      setStatus(
        def
          ? onMap
            ? `${def.badge} ${def.name} at ${onMap.q},${onMap.r}. Another hex moves it, this hex removes it`
            : `${def.badge} ${def.name}. Click a hex`
          : id,
      )
    },
    [map],
  )

  const setArmedUnitStep = useCallback(
    (id: string, step: 0 | 1) => {
      setUnitId(id)
      setArmedStep(step)
      if (placedUnit(map, id)) {
        setMap((prev) => setUnitStep(prev, id, step))
      }
      const def = unitById(id)
      setStatus(def ? `${def.badge}: ${step === 0 ? 'full face' : 'reduced'}` : '')
    },
    [map],
  )

  const dropUnitOnHex = useCallback(
    (id: string, q: number, r: number, step: 0 | 1) => {
      const def = unitById(id)
      if (!def) return
      const occupant = unitOnHex(map, q, r)
      if (occupant && occupant.id !== id) {
        const other = unitById(occupant.id)
        setStatus(
          other
            ? `${other.badge} already holds ${q},${r}`
            : `Hex ${q},${r} is occupied`,
        )
        return
      }
      const was = placedUnit(map, id)
      setMap((prev) => placeUnit(prev, id, q, r, step))
      setUnitId(null)
      setMoverId(null)
      setStatus(
        was
          ? `${def.badge} moved to ${q},${r} · click it to move`
          : `${def.badge} ${def.name} placed at ${q},${r} · click it to move`,
      )
    },
    [map],
  )

  const enterPlay = useCallback(() => {
    setAppMode('play')
    setUnitId(null)
    setSideKind(null)
    setSideAnchor(null)
    setTerrainPicker(null)
    setOpenId(null)
    setTokenKind(null)
    setEquipId(null)
    setBoardMode('move')
    setTool((current) => (current === 'points' ? 'paint' : current))
    setStatus('Move. Select a counter')
  }, [setOpenId])

  const enterEdit = useCallback(() => {
    clearMoveAnim()
    setAppMode('edit')
    setMoverId(null)
    setUnitId(null)
    setSideKind(null)
    setSideAnchor(null)
    setOpenId(null)
    setShowCalendar(false)
    setShowWeather(false)
    setShowCrt(false)
    setShowCounters(false)
    setShowRules(false)
    setShowCharacters(false)
    setShowEquipment(false)
    setShowDivisions(false)
    setTokenKind(null)
    setEquipId(null)
    setStatus('Edit map')
  }, [clearMoveAnim, setOpenId])

  const undoMove = useCallback(() => {
    if (moveBusy) return
    const snap = moveUndo[moveUndo.length - 1]
    if (!snap) return
    const blocker = unitOnHex(map, snap.q, snap.r)
    if (blocker && blocker.id !== snap.id) {
      setStatus('The previous hex is occupied')
      return
    }
    setMoveUndo((stack) => stack.slice(0, -1))
    setMap((prev) => commitMove(prev, snap.id, snap.q, snap.r, snap.spent))
    setMoverId(snap.id)
    setUnitId(null)
    setSideKind(null)
    const def = unitById(snap.id)
    setStatus(def ? `${def.badge} returned to ${snap.q},${snap.r}` : `Returned to ${snap.q},${snap.r}`)
  }, [map, moveBusy, moveUndo])

  const clearDieSpin = useCallback(() => {
    if (dieSpinRef.current != null) {
      window.clearTimeout(dieSpinRef.current)
      dieSpinRef.current = null
    }
  }, [])

  const runDieSpin = useCallback(
    (rolled: { face: DieFace; weather: Weather }, onDone: () => void) => {
      clearDieSpin()
      setDieBusy(true)
      let step = 0
      const total = 12
      const tick = () => {
        step += 1
        if (step >= total) {
          dieSpinRef.current = null
          setSpinPreview(null)
          setDieBusy(false)
          onDone()
          return
        }
        const shown = (step === total - 1 ? rolled.face : (((step - 1) % 6) + 1)) as DieFace
        setSpinPreview(shown)
        dieSpinRef.current = window.setTimeout(tick, 50 + step * 14)
      }
      setSpinPreview(1)
      dieSpinRef.current = window.setTimeout(tick, 50)
    },
    [clearDieSpin],
  )

  useEffect(() => () => clearDieSpin(), [clearDieSpin])

  const newMoveTurn = useCallback(() => {
    if (dieBusy) return
    const current = campaignDateOf(map)
    const next = nextCampaignDate(current)
    const landed = next ?? current
    const rolled = rollMonthDie(landed.month)
    let turnNotes: string[] = []
    setMap((prev) => {
      const cleared = clearSpent(prev)
      const advanced = advanceTokenDay(cleared)
      turnNotes = advanced.notes
      return next ? setCampaignDate(advanced.map, next) : advanced.map
    })
    setMoveUndo([])
    const noteSuffix = turnNotes.length ? ` · ${turnNotes.join(', ')}` : ''
    setStatus(
      next
        ? `New turn. ${formatCampaignDate(landed)}. Rolling…${noteSuffix}`
        : `30 November. Rolling… OP restored${noteSuffix}`,
    )
    runDieSpin(rolled, () => {
      setMap((prev) => setWeatherRoll(prev, rolled.weather, rolled.face))
      setStatus(
        next
          ? `New turn. ${formatCampaignDate(landed)}. ${WEATHER_LABELS[rolled.weather]}, face ${rolled.face}. OP restored${noteSuffix}`
          : `30 November. ${WEATHER_LABELS[rolled.weather]}, face ${rolled.face}. The calendar stops here. OP restored${noteSuffix}`,
      )
    })
  }, [dieBusy, map, runDieSpin])

  const selectBoardMode = useCallback(
    (mode: PlayBoardMode) => {
      setBoardMode(mode)
      setOpenId(null)
      if (mode === 'move') {
        setTokenKind(null)
        setEquipId(null)
        setUnitId(null)
        setShowCounters(false)
        setShowTokens(false)
        setShowEquipment(false)
        setStatus('Move. Select a counter on the map')
        return
      }
      if (mode === 'place') {
        setTokenKind(null)
        setEquipId(null)
        setMoverId(null)
        setShowTokens(false)
        setShowEquipment(false)
        setShowCounters(true)
        raiseAid('counters')
        setStatus('Place. Arm a counter, then click a hex')
        return
      }
      if (mode === 'mark') {
        setEquipId(null)
        setUnitId(null)
        setMoverId(null)
        setShowCounters(false)
        setShowEquipment(false)
        setShowTokens(true)
        raiseAid('tokens')
        setStatus('Mark. Pick a token, then click the map')
        return
      }
      // equip
      setTokenKind(null)
      setUnitId(null)
      setMoverId(null)
      setShowCounters(false)
      setShowTokens(false)
      setShowEquipment(true)
      raiseAid('equipment')
      setStatus('Equip. Pick a card, then click a regiment')
    },
    [raiseAid, setOpenId],
  )

  const removeUnitFromMap = useCallback(
    (id: string) => {
      const onMap = placedUnit(map, id)
      const def = unitById(id)
      if (!onMap) return
      setMap((prev) => removeUnit(prev, id))
      if (unitId === id) setUnitId(null)
      if (moverId === id) setMoverId(null)
      setShowCounters(true)
      raiseAid('counters')
      setStatus(
        def
          ? `${def.badge} returned to Counters from ${onMap.q},${onMap.r}`
          : `Returned to Counters from ${onMap.q},${onMap.r}`,
      )
    },
    [map, moverId, raiseAid, unitId],
  )

  /** Leaving Counters: drop place/remove arming; reach only after clicking a counter. */
  const closeCounters = useCallback(() => {
    setShowCounters(false)
    setUnitId(null)
    setMoverId(null)
    setBoardMode('move')
    setStatus('Move. Select a counter on the map')
  }, [])

  const onSideHover = useCallback((neighbor: { q: number; r: number } | null) => {
    setSideHover(neighbor)
  }, [])

  const onSideEdge = useCallback(
    (anchor: { q: number; r: number }, neighbor: { q: number; r: number }) => {
      if (!sideKind) return
      const existing = sideBetween(map, anchor, neighbor)
      const had = sideKind === 'river' ? !!existing?.river : !!existing?.bridge
      setMap((prev) => toggleHexSide(prev, anchor, neighbor, sideKind))
      const label = HEX_SIDE_LABELS[sideKind]
      const removed = sideKind === 'river' ? 'River removed' : 'Bridge removed'
      setStatus(
        had
          ? `${removed} from the side between ${anchor.q},${anchor.r} and ${neighbor.q},${neighbor.r}`
          : `${label} on the side between ${anchor.q},${anchor.r} and ${neighbor.q},${neighbor.r}`,
      )
    },
    [map, sideKind],
  )

  const closeTerrainPicker = useCallback(() => {
    setTerrainPicker(null)
  }, [])

  const openTerrainPicker = useCallback(
    (hex: { q: number; r: number }, clientX: number, clientY: number) => {
      setOpenId(null)
      // Undo brush paint from the first click of this double-click (if any).
      const undo = recentPaintUndoRef.current
      if (
        undo &&
        undo.q === hex.q &&
        undo.r === hex.r &&
        performance.now() - undo.at < 500
      ) {
        setMap((prev) => setTerrain(prev, undo.q, undo.r, undo.prev))
        recentPaintUndoRef.current = null
      }
      // Nudge slightly so the menu sits under the cursor without covering the hex center.
      const pad = 8
      const approxW = 148
      const approxH = 16 + TERRAINS.length * 34
      const x = Math.min(Math.max(pad, clientX + 6), window.innerWidth - approxW - pad)
      const y = Math.min(Math.max(pad, clientY + 6), window.innerHeight - approxH - pad)
      setTerrainPicker({ q: hex.q, r: hex.r, x, y })
    },
    [setOpenId],
  )

  const applyTerrainFromPicker = useCallback(
    (terrain: Terrain) => {
      if (!terrainPicker) return
      const { q, r } = terrainPicker
      setMap((prev) => setTerrain(prev, q, r, terrain))
      setBrush(terrain)
      setTool('paint')
      setTerrainPicker(null)
      setStatus(`Hex ${q},${r} → ${TERRAIN_LABELS[terrain]}`)
    },
    [terrainPicker],
  )

  // Esc / click outside closes the hex terrain picker without applying.
  useEffect(() => {
    if (!terrainPicker) return

    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        closeTerrainPicker()
      }
    }

    function onPointer(e: MouseEvent | PointerEvent) {
      const el = terrainPickerRef.current
      if (!el) return
      if (e.target instanceof Node && !el.contains(e.target)) {
        if (e.target instanceof Element && e.target.closest('.hex-canvas')) {
          suppressNextPaintRef.current = true
        }
        closeTerrainPicker()
      }
    }

    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer, true)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer, true)
    }
  }, [terrainPicker, closeTerrainPicker])

  function sizeWarning(w: number, h: number): string {
    if (w > WARN_MAP_SIZE || h > WARN_MAP_SIZE) {
      return ` · note: a side is over ${WARN_MAP_SIZE} (limit ${MAX_MAP_SIZE})`
    }
    return ''
  }

  function applySize() {
    const rawW = Number(widthInput)
    const rawH = Number(heightInput)
    if (!Number.isFinite(rawW) || !Number.isFinite(rawH)) {
      setStatus('Size must be a number')
      return
    }
    const w = clampSize(rawW)
    const h = clampSize(rawH)
    setWidthInput(String(w))
    setHeightInput(String(h))
    setMap((prev) => resizeMap(prev, w, h))
    setStatus(`Grid: ${w}×${h} (${w * h} hexes)${sizeWarning(w, h)}`)
  }

  function nudgeSize(axis: 'w' | 'h', dir: -1 | 1) {
    const raw = axis === 'w' ? Number(widthInput) : Number(heightInput)
    const base = Number.isFinite(raw) ? raw : axis === 'w' ? map.width : map.height
    const next = clampSize(base + dir)
    if (axis === 'w') setWidthInput(String(next))
    else setHeightInput(String(next))
  }

  function closeMenu() {
    setOpenId(null)
  }

  function runAndClose(fn: () => void) {
    fn()
    closeMenu()
  }

  /** Resize grid so field aspect matches the loaded underlay (covers sheet at fit-width). */
  function applySizeFromUnderlay() {
    const primary = mapImages[0]
    if (!primary) {
      setStatus('No underlay yet — wait for the map image to load')
      return
    }
    const suggested = suggestGridSizeForUnderlay(
      primary.naturalWidth,
      primary.naturalHeight,
      Number(widthInput) || DEFAULT_MAP_WIDTH,
    )
    const w = suggested.width
    const h = suggested.height
    setWidthInput(String(w))
    setHeightInput(String(h))
    setMap((prev) => resizeMap(prev, w, h))
    setStatus(
      `Grid from underlay ${primary.naturalWidth}×${primary.naturalHeight}: ${w}×${h} (${w * h} hexes)${sizeWarning(w, h)}`,
    )
  }

  function handleNew() {
    const next = createEmptyMap(map.width, map.height)
    setMap(next)
    setStatus('New map')
  }

  function clearPlaySelection() {
    clearMoveAnim()
    setUnitId(null)
    setMoverId(null)
    setMoveUndo([])
    setArmedStep(0)
    setTokenKind(null)
    setEquipId(null)
    setBoardMode('move')
  }

  function beginNewGame(opts?: { confirm?: boolean }) {
    const hasProgress =
      (map.units?.length ?? 0) > 0 || map.date != null || map.weather != null || map.weatherFace != null
    if (
      opts?.confirm !== false &&
      hasProgress &&
      !window.confirm('Start a new game? Units and campaign progress will be cleared. The map stays.')
    ) {
      return false
    }
    clearPlaySelection()
    setMap((prev) => newGameMap(prev))
    setAppMode('play')
    setShowStartMenu(false)
    setStatus('New game · place counters to begin')
    return true
  }

  function handleNewGame() {
    beginNewGame({ confirm: true })
  }

  function handleStartMenuNew() {
    beginNewGame({ confirm: false })
  }

  function handleStartMenuLoad() {
    gameFileInputRef.current?.click()
  }

  async function saveJsonToChosenFile(
    json: string,
    suggestedName: string,
    description: string,
  ): Promise<string | null> {
    const picker = getShowSaveFilePicker()
    if (picker) {
      try {
        const handle = await picker({
          suggestedName,
          types: [
            {
              description,
              accept: { 'application/json': ['.json'] },
            },
          ],
        })
        const writable = await handle.createWritable()
        await writable.write(json)
        await writable.close()
        return resolveSavedPath(handle) ?? handle.name
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return null
        throw err
      }
    }

    const typed = window.prompt('File name', suggestedName)?.trim()
    if (!typed) return null
    const filename = /\.json$/i.test(typed) ? typed : `${typed}.json`
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    URL.revokeObjectURL(url)
    return filename
  }

  async function handleSaveGame() {
    const doc = mapWithAlign(map, align, viewScale, layerMode, gridOpacity, viewportFit)
    const json = serializeMap(doc)
    try {
      const where = await saveJsonToChosenFile(
        json,
        'munchen-1944-game.json',
        'München 1944 game (JSON)',
      )
      if (!where) {
        setStatus('Save cancelled')
        return
      }
      try {
        localStorage.setItem(GAME_SAVE_KEY, json)
        localStorage.setItem(STORAGE_KEY, json)
        localStorage.setItem(ALIGN_STORAGE_KEY, JSON.stringify(doc.mapAlign))
      } catch {
        // file saved; browser mirror is optional
      }
      setStatus(`Game saved · ${where}`)
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not save game')
    }
  }

  function handleLoadGame() {
    gameFileInputRef.current?.click()
  }

  function applyLoadedGame(parsed: MapData, label: string) {
    clearPlaySelection()
    setMap(parsed)
    applyMapAlignToState(parsed.mapAlign ?? loadAlignFromStorage(), {
      setAlign,
      setViewScale,
      setLayerMode,
      setGridOpacity,
      setViewportFit,
    })
    setAppMode('play')
    setShowStartMenu(false)
    setStatus(
      `Loaded game · ${label} · ${parsed.units?.length ?? 0} units · ${formatCampaignDate(campaignDateOf(parsed))}`,
    )
  }

  function handleLoadGameFile(file: File) {
    const hasProgress =
      !showStartMenu &&
      ((map.units?.length ?? 0) > 0 || map.date != null || map.weather != null)
    if (hasProgress && !window.confirm('Load this game? Current progress will be replaced.')) {
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      try {
        const text = String(reader.result ?? '')
        const parsed = parseMap(text)
        try {
          localStorage.setItem(GAME_SAVE_KEY, text)
          localStorage.setItem(STORAGE_KEY, text)
          if (parsed.mapAlign) {
            localStorage.setItem(ALIGN_STORAGE_KEY, JSON.stringify(parsed.mapAlign))
          }
        } catch {
          // optional mirror
        }
        applyLoadedGame(parsed, file.name)
      } catch (err) {
        setStatus(err instanceof Error ? err.message : 'Bad game file')
      }
    }
    reader.onerror = () => setStatus('Could not read the file')
    reader.readAsText(file)
  }

  async function handleSaveAs() {
    const doc = mapWithAlign(map, align, viewScale, layerMode, gridOpacity, viewportFit)
    const json = serializeMap(doc)
    try {
      const where = await saveJsonToChosenFile(
        json,
        'munchen-1944-map.json',
        'München 1944 map (JSON)',
      )
      if (!where) {
        setStatus('Save cancelled')
        return
      }
      setStatus(`Saved (map + calibration): ${where}`)
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not save')
    }
  }

  function handleSaveLocal() {
    const doc = mapWithAlign(map, align, viewScale, layerMode, gridOpacity, viewportFit)
    localStorage.setItem(STORAGE_KEY, serializeMap(doc))
    localStorage.setItem(ALIGN_STORAGE_KEY, JSON.stringify(doc.mapAlign))
    setStatus('In this browser (localStorage): map + calibration')
  }

  function handleSaveCalibration() {
    const persist = buildMapAlign(align, viewScale, layerMode, gridOpacity, viewportFit)
    localStorage.setItem(ALIGN_STORAGE_KEY, JSON.stringify(persist))
    const doc = mapWithAlign(map, align, viewScale, layerMode, gridOpacity, viewportFit)
    localStorage.setItem(STORAGE_KEY, serializeMap(doc))
    setStatus('Calibration saved (JSON / localStorage)')
  }

  function handleLoadLocal() {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      setStatus('No map in localStorage')
      return
    }
    try {
      const parsed = parseMap(raw)
      setMap(parsed)
      applyMapAlignToState(parsed.mapAlign ?? loadAlignFromStorage(), {
        setAlign,
        setViewScale,
        setLayerMode,
        setGridOpacity,
        setViewportFit,
      })
      setStatus('Loaded from localStorage (map + calibration)')
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not load')
    }
  }

  /** Restore the shipped marked board (terrain + rivers/bridges). */
  function handleLoadDefaultBoard() {
    try {
      const parsed = bundledDefaultMap()
      const nextAlign = parsed.mapAlign
        ? alignFromPersist(parsed.mapAlign)
        : align
      setMap(parsed)
      applyMapAlignToState(parsed.mapAlign, {
        setAlign,
        setViewScale,
        setLayerMode,
        setGridOpacity,
        setViewportFit,
      })
      const doc = mapWithAlign(
        parsed,
        nextAlign,
        viewScale,
        layerMode,
        gridOpacity,
        viewportFit,
      )
      localStorage.setItem(STORAGE_KEY, serializeMap(doc))
      if (doc.mapAlign) {
        localStorage.setItem(ALIGN_STORAGE_KEY, JSON.stringify(doc.mapAlign))
      }
      setStatus('Default board restored (terrain + rivers/bridges)')
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not load default board')
    }
  }

  function handleLoadFile(file: File) {
    const reader = new FileReader()
    reader.onload = () => {
      try {
        const text = String(reader.result ?? '')
        const parsed = parseMap(text)
        setMap(parsed)
        applyMapAlignToState(parsed.mapAlign, {
          setAlign,
          setViewScale,
          setLayerMode,
          setGridOpacity,
          setViewportFit,
        })
        setStatus(`Loaded: ${file.name}`)
      } catch (err) {
        setStatus(err instanceof Error ? err.message : 'Bad file')
      }
    }
    reader.onerror = () => setStatus('Could not read the file')
    reader.readAsText(file)
  }

  function selectUnderlayPreset(url: string, label: string) {
    if (underlayObjectUrlRef.current) {
      URL.revokeObjectURL(underlayObjectUrlRef.current)
      underlayObjectUrlRef.current = null
    }
    setUnderlayLabel(label)
    setUnderlayUrl(url)
    setStatus(`Underlay: ${label}`)
  }

  function handleLoadUnderlayFile(file: File) {
    if (!file.type.startsWith('image/') && !/\.(png|webp|jpe?g)$/i.test(file.name)) {
      setStatus('Need a PNG, WebP, or JPEG')
      return
    }
    if (underlayObjectUrlRef.current) {
      URL.revokeObjectURL(underlayObjectUrlRef.current)
    }
    const url = URL.createObjectURL(file)
    underlayObjectUrlRef.current = url
    setUnderlayLabel(file.name)
    setUnderlayUrl(url)
    setStatus(`Loading underlay: ${file.name}…`)
  }

  function fieldWidthForAlign(): number {
    return hexFieldPixelWidth(mapRef.current.width)
  }

  function primaryImageWidth(): number {
    return mapImagesRef.current[0]?.naturalWidth ?? 0
  }

  /**
   * Patch align. Manual scaleX/Y bakes fitWidth off so Fit is only a starting point.
   * Passing fitWidth explicitly (checkbox / reset / calib) is left as-is.
   */
  function updateAlign(partial: Partial<MapImageAlign>) {
    setAlign((prev) => {
      let base = prev
      const touchingScale =
        (partial.scaleX !== undefined && partial.scaleX !== prev.scaleX) ||
        (partial.scaleY !== undefined && partial.scaleY !== prev.scaleY)
      if (touchingScale && partial.fitWidth === undefined && prev.fitWidth) {
        const imgW = primaryImageWidth()
        if (imgW > 0) {
          base = bakeFitWidthOff(prev, fieldWidthForAlign(), imgW)
        } else {
          base = { ...prev, fitWidth: false }
        }
      }
      return { ...base, ...partial }
    })
  }

  function resetCalibrationSession() {
    setCalibPhase(null)
    setCalibMap1(null)
    setCalibMap2(null)
    setCalibHex1(null)
    setCalibHex2(null)
  }

  function alignWithoutWarp(prev: MapImageAlign): MapImageAlign {
    if (!prev.warpMesh && !prev.perspective && !prev.perspectiveInv) return prev
    const next: MapImageAlign = { ...prev }
    delete next.warpMesh
    delete next.perspective
    delete next.perspectiveInv
    return next
  }

  function toggleVertexEdit() {
    if (vertexEdit) {
      setVertexEdit(false)
      setStatus('Hex points hidden')
      return
    }
    setAlign((prev) => alignWithoutWarp(prev))
    setVertexPins((prev) => {
      const layout = buildVertexLayout(mapRef.current.width, mapRef.current.height)
      if (prev && prev.length === layout.pins.length) return prev
      return layout.pins
    })
    setVertexEdit(true)
    setLayerMode('both')
    setStatus('Drag a corner onto the printed hex corner. Then Seat map.')
  }

  function moveVertexPin(id: number, x: number, y: number) {
    setVertexPins((prev) =>
      prev ? prev.map((pin) => (pin.id === id ? { ...pin, x, y } : pin)) : prev,
    )
  }

  function resetVertexPins() {
    const layout = buildVertexLayout(mapRef.current.width, mapRef.current.height)
    setVertexPins(layout.pins)
    setAlign((prev) => alignWithoutWarp(prev))
    setStatus('Corners reset to the even grid')
  }

  function startPointBrush() {
    setVertexEdit(false)
    setAlign((prev) => alignWithoutWarp(prev))
    setLayerMode('map')
    setTool('points')
  }

  function placePointBrush(local: CalibPoint) {
    const img = mapImagesRef.current[0]
    if (!img || !(img.naturalWidth > 0)) {
      setStatus('No underlay — points need the map image')
      return
    }
    const field = fieldWidthForAlign()
    const { sx, sy } = effectiveUnderlayScales(alignRef.current, field, img.naturalWidth)
    const image = canvasLocalToImagePx(local, alignRef.current, sx, sy)
    if (!image) return
    const hitRadius = 14
    setBrushPoints((prev) => {
      const near = prev.find((point) => {
        const at = imagePxToHexLocal(point.ix, point.iy, alignRef.current, field, img.naturalWidth)
        return Math.hypot(at.x - local.x, at.y - local.y) <= hitRadius
      })
      if (near) return prev.filter((point) => point.id !== near.id)
      const id = brushIdRef.current++
      return [...prev, { id, ix: image.x, iy: image.y }]
    })
  }

  function clearPointBrush() {
    setBrushPoints([])
  }

  function seatPointBrush() {
    const img = mapImagesRef.current[0]
    if (!img || !(img.naturalWidth > 0)) {
      setStatus('No underlay — points need the map image')
      return
    }
    if (brushPoints.length < 2) {
      setStatus('Place at least two printed corners')
      return
    }
    const fit = fitEvenGrid(
      brushPoints,
      img.naturalWidth,
      img.naturalHeight,
      mapRef.current.width,
      mapRef.current.height,
    )
    if (!fit) {
      setStatus('Need two corners to build the even grid')
      return
    }
    const next = alignFromEvenGrid(fit)
    setAlign(next)
    setVertexEdit(false)
    setTool('paint')
    setLayerMode('both')
    setStatus(
      `Map seated · one scale ${next.scaleX.toFixed(4)} · ${brushPoints.length} points · printed hexes stay even`,
    )
  }

  function seatVertexPins() {
    const pins = vertexPins
    const img = mapImagesRef.current[0]
    if (!pins || !img || !(img.naturalWidth > 0)) {
      setStatus('No underlay — points need the map image')
      return
    }
    const base = alignWithoutWarp(alignRef.current)
    const next = uniformAlignFromPins(
      pins,
      base,
      img.naturalWidth,
      img.naturalHeight,
      fieldWidthForAlign(),
    )
    setAlign(next)
    setVertexEdit(false)
    const moved = pins.filter((pin) => Math.hypot(pin.x - pin.hx, pin.y - pin.hy) > 0.75).length
    setStatus(
      `Map seated · one scale ${next.scaleX.toFixed(4)} · printed hexes stay even · ${moved} corners moved`,
    )
  }

  function finishTwoPointCalib(
    map1: CalibPoint,
    map2: CalibPoint,
    hex1: CalibHex,
    hex2: CalibHex,
  ) {
    const imgW = primaryImageWidth()
    if (!(imgW > 0)) {
      setStatus('No underlay — calibration needs a map image')
      resetCalibrationSession()
      return
    }
    const result = solveTwoPointAlign({
      mapClick1: map1,
      mapClick2: map2,
      hex1,
      hex2,
      currentAlign: alignRef.current,
      fieldWidth: fieldWidthForAlign(),
      imageNaturalWidth: imgW,
    })
    if ('error' in result) {
      setStatus(`Calibration: ${result.error}`)
      resetCalibrationSession()
      return
    }
    setAlign(result)
    resetCalibrationSession()
    setStatus(
      `Calibration OK · Scale X ${result.scaleX.toFixed(4)} · Y ${result.scaleY.toFixed(4)} · Fit off`,
    )
  }

  function handleCalibMapClick(point: CalibPoint) {
    if (calibPhase === 'map1') {
      setCalibMap1(point)
      setCalibPhase('map2')
      setStatus('Calibration: click the center of printed hex B (far along the diagonal)')
      return
    }
    if (calibPhase === 'map2') {
      setCalibMap2(point)
      setCalibPhase('hex1')
      setStatus('Calibration: click the overlay hex that matches point A')
    }
  }

  function handleCalibHexClick(hex: CalibHex) {
    if (calibPhase === 'hex1') {
      setCalibHex1(hex)
      setCalibPhase('hex2')
      setStatus(`A = ${hex.q},${hex.r} · click the overlay hex for point B`)
      return
    }
    if (calibPhase === 'hex2') {
      if (!calibMap1 || !calibMap2 || !calibHex1) {
        setStatus('Calibration: missing points — start again')
        resetCalibrationSession()
        return
      }
      finishTwoPointCalib(calibMap1, calibMap2, calibHex1, hex)
    }
  }

  function handleViewScaleChange(next: number) {
    if (viewportFit === 'contain' && next < widthFitScale - 1e-3) {
      setViewScale(Math.max(MIN_VIEW_SCALE, next))
      return
    }
    if (next <= widthFitScale + 1e-3) {
      setViewportFit('width')
      setViewScale(widthFitScale)
      return
    }
    setViewportFit('free')
    setViewScale(next)
  }

  const calibMarkers: CalibSessionMarkers | undefined = calibPhase
    ? { map1: calibMap1, map2: calibMap2, hex1: calibHex1, hex2: calibHex2 }
    : undefined

  const hoverPiece = hover ? unitOnHex(map, hover.q, hover.r) : null
  const hoverPieceDef = hoverPiece ? unitById(hoverPiece.id) : undefined
  const weather = map.weather ?? 'sun'
  const campaignDate = campaignDateOf(map)
  const campaignOver = nextCampaignDate(campaignDate) == null
  const mover = moveMode && boardMode === 'move' && moverId ? placedUnit(map, moverId) : null
  const movePlan = useMemo(
    () => {
      // AP/OP definitions live outside map state; this revision invalidates the
      // memo immediately after the selected unit's persisted values are edited.
      void counterRevision
      return mover && !dieBusy ? planMove(map, mover, weather, moveOpts) : null
    },
    [counterRevision, dieBusy, map, moveOpts, mover, weather],
  )
  const movePath = useMemo(
    () => (movePlan && hover ? pathSteps(movePlan, hover.q, hover.r) : []),
    [movePlan, hover],
  )
  const moveOverlay = useMemo(() => {
    if (!movePlan) return null
    // Red ZOC outline only where this mover can actually spend OP to enter.
    const reachable = new Set(movePlan.reach.map((cell) => `${cell.q},${cell.r}`))
    const zones = movePlan.zones.filter((zone) => reachable.has(`${zone.q},${zone.r}`))
    return {
      zones,
      reach: movePlan.reach,
      path: movePath,
      remaining: movePlan.remaining,
      weather: movePlan.weather,
      stopped: movePlan.stopped,
    }
  }, [movePlan, movePath])
  const moveHint = movePlan && hover ? explainHex(movePlan, hover.q, hover.r) : null
  const anySpent = map.units?.some((unit) => (unit.spent ?? 0) > 0) ?? false

  // Play shortcuts: Esc clears selection; Backspace undoes last step; N new turn.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      if (e.key === 'Escape') {
        if (openId) return
        if (terrainPicker) return
        if (appMode !== 'play') return
        if (tokenKind || equipId) {
          e.preventDefault()
          setTokenKind(null)
          setEquipId(null)
          setStatus(
            boardMode === 'mark'
              ? 'Mark. Pick a token'
              : boardMode === 'equip'
                ? 'Equip. Pick a card'
                : 'Selection cleared',
          )
          return
        }
        if (unitId) {
          e.preventDefault()
          setUnitId(null)
          setStatus(boardMode === 'place' ? 'Place. Arm a counter' : 'Play. Select a counter')
          return
        }
        if (moverId) {
          e.preventDefault()
          setMoverId(null)
          setStatus('Move. Select a counter')
        }
        return
      }
      if ((e.key === 'Backspace' || e.key === 'z') && !e.metaKey && !e.ctrlKey && appMode === 'play') {
        if (moveUndo.length === 0) return
        e.preventDefault()
        undoMove()
        return
      }
      if ((e.key === 'n' || e.key === 'N') && !e.metaKey && !e.ctrlKey && !e.altKey && appMode === 'play') {
        if (dieBusy || (!anySpent && campaignOver)) return
        e.preventDefault()
        newMoveTurn()
      }
    }

    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [
    anySpent,
    appMode,
    campaignOver,
    dieBusy,
    moveUndo.length,
    moverId,
    newMoveTurn,
    openId,
    terrainPicker,
    undoMove,
    unitId,
    tokenKind,
    equipId,
    boardMode,
  ])

  return (
    <div className={`editor editor--${appMode}`}>
      <nav className="editor__nav" aria-label={appMode === 'play' ? 'Play toolbar' : 'Edit toolbar'}>
        <NavMenu
          id="game"
          openId={openId}
          onOpenChange={setOpenId}
          label="München 1944"
          panelClassName="nav-menu__panel--game"
        >
          <section className="setup-section">
            <h3 className="setup-section__title">Mode</h3>
            <div className="nav-menu__row">
              <button
                type="button"
                className={`nav-btn${appMode === 'play' ? ' is-active' : ''}`}
                aria-pressed={appMode === 'play'}
                onClick={() => {
                  enterPlay()
                  closeMenu()
                }}
              >
                Play
              </button>
              <button
                type="button"
                className={`nav-btn${appMode === 'edit' ? ' is-active' : ''}`}
                aria-pressed={appMode === 'edit'}
                onClick={() => {
                  enterEdit()
                  closeMenu()
                }}
              >
                Edit
              </button>
            </div>
          </section>
          <section className="setup-section">
            <h3 className="setup-section__title">Session</h3>
            <div className="nav-menu__row">
              <button
                type="button"
                className="nav-btn"
                disabled={dieBusy}
                title="Clear units and campaign; keep the painted map"
                onClick={() => {
                  handleNewGame()
                  closeMenu()
                }}
              >
                New
              </button>
              <button
                type="button"
                className="nav-btn"
                disabled={dieBusy}
                title="Choose where to save the game (units, date, weather, map)"
                onClick={() => {
                  closeMenu()
                  void handleSaveGame()
                }}
              >
                Save
              </button>
              <button
                type="button"
                className="nav-btn"
                disabled={dieBusy}
                title="Choose a game file to load"
                onClick={() => {
                  closeMenu()
                  handleLoadGame()
                }}
              >
                Load
              </button>
            </div>
          </section>
        </NavMenu>

        {appMode === 'play' ? (
          <>
            <div className="play-board-modes" role="group" aria-label="Board mode">
              {(
                [
                  ['move', 'Move'],
                  ['place', 'Place'],
                  ['mark', 'Mark'],
                  ['equip', 'Equip'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={`nav-btn${boardMode === id ? ' is-active' : ''}`}
                  onClick={() => selectBoardMode(id)}
                  aria-pressed={boardMode === id}
                  title={
                    id === 'move'
                      ? 'Select and move counters'
                      : id === 'place'
                        ? 'Place counters from the tray'
                        : id === 'mark'
                          ? 'Place action tokens on the map'
                          : 'Attach equipment cards to a regiment'
                  }
                >
                  {label}
                </button>
              ))}
            </div>

            <div
              className={`play-move${
                (mover && movePlan && !dieBusy) || tokenKind || equipId || unitId ? '' : ' is-idle'
              }`}
              role="status"
            >
              <span className="play-move__unit">
                {dieBusy
                  ? 'Weather die rolling…'
                  : tokenKind
                    ? `Armed mark: ${tokenDef(tokenKind)?.title ?? tokenKind} · Esc to clear`
                    : equipId
                      ? `Armed equip: ${equipmentById(equipId)?.title ?? equipId} · Esc to clear`
                      : unitId
                        ? `Placing ${unitById(unitId)?.badge ?? unitId} · click a hex`
                        : mover && movePlan
                          ? `${unitById(mover.id)?.badge} ${unitById(mover.id)?.name}${
                              mover.step === 1 ? ', reduced' : ''
                            } · OP ${movePlan.remaining}/${movePlan.op}${
                              movePlan.stopped
                                ? ' · stopped · no hex moves'
                                : movePlan.remaining <= 0 || movePlan.reach.length === 0
                                  ? ' · no hex moves'
                                  : ''
                            }`
                          : boardMode === 'place'
                            ? 'Place · open tray or select a counter'
                            : boardMode === 'mark'
                              ? 'Mark · pick a token'
                              : boardMode === 'equip'
                                ? 'Equip · pick a card'
                                : 'Move · select a counter'}
                {!dieBusy && !tokenKind && !equipId && hover
                  ? ` · ${hover.q},${hover.r} ${TERRAIN_LABELS[getTerrain(map, hover.q, hover.r) ?? 'field']}${
                      hoverPieceDef
                        ? ` · ${hoverPieceDef.badge}${hoverPiece?.step === 1 ? '↓' : ''}`
                        : ''
                    }`
                  : ''}
                {!dieBusy && boardMode === 'move' && moveHint ? ` · ${moveHint}` : ''}
              </span>
              {mover ? (
                <>
                  <span className="play-hud-meta" title="Attached marks and equipment">
                    {tokensOnUnit(map, mover.id).map((t) => (
                      <span key={t.id} className="play-hud-chip">
                        {tokenDef(t.kind)?.title ?? t.kind}
                      </span>
                    ))}
                    {gearOnUnit(map, mover.id).map((g) => (
                      <span key={g.id} className="play-hud-chip">
                        {equipmentById(g.tokenId)?.title ?? g.tokenId}
                      </span>
                    ))}
                  </span>
                  <button
                    type="button"
                    className="nav-btn"
                    title="Open this unit's division sheet"
                    onClick={() => {
                      setShowDivisions(true)
                      raiseAid('divisions')
                    }}
                  >
                    Div
                  </button>
                </>
              ) : null}
              <button
                type="button"
                className="nav-btn"
                onClick={undoMove}
                disabled={moveUndo.length === 0}
                title="Undo last move step"
              >
                Back
              </button>
            </div>

            <div className="editor__nav-spacer" />

            <button
              type="button"
              className="nav-btn nav-btn--turn"
              onClick={newMoveTurn}
              disabled={dieBusy || (!anySpent && campaignOver)}
              title="Restore OP, advance one day, roll the month die"
            >
              New turn
            </button>

            <button
              type="button"
              className={`nav-menu__trigger${showCalendar ? ' is-accent' : ''}`}
              onClick={() => {
                setShowCalendar((open) => {
                  if (!open) {
                    setCalendarFocusWeather(false)
                    raiseAid('calendar')
                  }
                  return !open
                })
              }}
              aria-pressed={showCalendar}
              title="Date, weather die, and calendar board (left)"
            >
              <span className="nav-menu__label">Turn</span>
              <span className="nav-menu__summary">
                {formatCampaignShort(campaignDate)} · {WEATHER_LABELS[weather]}
              </span>
            </button>

            <NavMenu
              id="aids"
              openId={openId}
              onOpenChange={setOpenId}
              label="Aids"
              summary={
                [
                  showRules && 'Rules',
                  showCrt && 'CRT',
                  showCharacters && 'Chars',
                  showDivisions && 'Div',
                  showCalendar && calendarFocusWeather && 'Weather',
                ]
                  .filter(Boolean)
                  .join(' · ') || 'refs'
              }
              accent={
                showRules ||
                showCrt ||
                showCharacters ||
                showDivisions ||
                (showCalendar && calendarFocusWeather)
              }
              align="end"
              panelClassName="nav-menu__panel--aid"
            >
              <div className="nav-menu__row nav-menu__row--aids">
                <button
                  type="button"
                  className={`nav-btn${showRules ? ' is-active' : ''}`}
                  onClick={() => {
                    setShowRules((o) => !o)
                    if (!showRules) raiseAid('rules')
                    setOpenId(null)
                  }}
                >
                  Rules
                </button>
                <button
                  type="button"
                  className={`nav-btn${showCrt ? ' is-active' : ''}`}
                  onClick={() => {
                    setShowCrt((o) => !o)
                    if (!showCrt) raiseAid('crt')
                    setOpenId(null)
                  }}
                >
                  CRT
                </button>
                <button
                  type="button"
                  className={`nav-btn${showCharacters ? ' is-active' : ''}`}
                  onClick={() => {
                    setShowCharacters((o) => !o)
                    if (!showCharacters) raiseAid('characters')
                    setOpenId(null)
                  }}
                >
                  Characters
                </button>
                <button
                  type="button"
                  className={`nav-btn${showDivisions ? ' is-active' : ''}`}
                  onClick={() => {
                    setShowDivisions((o) => !o)
                    if (!showDivisions) raiseAid('divisions')
                    setOpenId(null)
                  }}
                >
                  Divisions
                </button>
                <button
                  type="button"
                  className={`nav-btn${showCalendar && calendarFocusWeather ? ' is-active' : ''}`}
                  onClick={() => {
                    setCalendarFocusWeather(true)
                    setShowCalendar(true)
                    setShowWeather(false)
                    raiseAid('calendar')
                    setOpenId(null)
                  }}
                >
                  Weather table
                </button>
              </div>
              <p className="nav-menu__hint">Sheets only. Date and die stay under Turn.</p>
            </NavMenu>
          </>
        ) : (
          <>
            <button
              type="button"
              className={`nav-menu__trigger${showTokens || tokenKind ? ' is-accent' : ''}`}
              onClick={() => {
                setShowTokens((open) => {
                  if (!open) raiseAid('tokens')
                  return !open
                })
              }}
              aria-pressed={showTokens}
            >
              <span className="nav-menu__label">Tokens</span>
              <span className="nav-menu__summary">
                {tokenKind ? tokenKind : String((map.tokens ?? []).length)}
              </span>
            </button>

            <div className="editor__nav-spacer" />

            <div className="palette palette--inline" role="group" aria-label="Terrain">
              {(() => {
                const showAll = visibleTerrains == null && visibleSides == null
                const onlyTerrain = (t: Terrain) =>
                  visibleTerrains != null &&
                  visibleTerrains.size === 1 &&
                  visibleTerrains.has(t) &&
                  visibleSides != null &&
                  visibleSides.size === 0
                const onlySide = (kind: HexSideKind) =>
                  visibleSides != null &&
                  visibleSides.size === 1 &&
                  visibleSides.has(kind) &&
                  visibleTerrains != null &&
                  visibleTerrains.size === 0
                const clearEditSel = () => {
                  setUnitId(null)
                  setMoverId(null)
                  setOpenId(null)
                  setTool('paint')
                }
                /** Deselect type + clean underlay (no marks, no selection). */
                const clearTypeFilter = () => {
                  clearEditSel()
                  setSideKind(null)
                  setSideAnchor(null)
                  setBrush('field')
                  setVisibleTerrains(new Set())
                  setVisibleSides(new Set())
                  setLayerMode('map')
                  setStatus('Hidden · clean map')
                }
                const activateTerrain = (t: Terrain) => {
                  clearEditSel()
                  setSideKind(null)
                  setSideAnchor(null)
                  setBrush(t)
                  setVisibleTerrains(new Set<Terrain>([t]))
                  setVisibleSides(new Set<HexSideKind>())
                  setLayerMode('both')
                  setStatus(`Only ${TERRAIN_LABELS[t]}`)
                }
                const activateSide = (kind: HexSideKind) => {
                  clearEditSel()
                  setSideKind(kind)
                  setVisibleTerrains(new Set<Terrain>())
                  setVisibleSides(new Set<HexSideKind>([kind]))
                  setLayerMode('both')
                  setStatus(`Only ${HEX_SIDE_LABELS[kind]}`)
                }
                return (
                  <>
                    <button
                      type="button"
                      className={`palette__btn palette__btn--art${showAll ? ' is-filter' : ''}`}
                      onClick={() => {
                        clearEditSel()
                        setSideKind(null)
                        setSideAnchor(null)
                        setBrush('field')
                        if (showAll) {
                          clearTypeFilter()
                        } else {
                          setVisibleTerrains(null)
                          setVisibleSides(null)
                          setLayerMode('both')
                          setStatus('Show all · every terrain, river and bridge')
                        }
                      }}
                      title={showAll ? 'Hide all marks' : 'Show all marks'}
                      aria-label="All"
                      aria-pressed={showAll}
                    >
                      <TerrainArt kind="all" />
                    </button>
                    {TERRAINS.map((t) => {
                      const filterOn = onlyTerrain(t)
                      return (
                        <button
                          key={t}
                          type="button"
                          className={`palette__btn palette__btn--art${filterOn ? ' is-filter' : ''}`}
                          onClick={() => {
                            if (filterOn) clearTypeFilter()
                            else activateTerrain(t)
                          }}
                          title={`${TERRAIN_LABELS[t]} — only / again off`}
                          aria-label={TERRAIN_LABELS[t]}
                          aria-pressed={filterOn}
                        >
                          <TerrainArt kind={t} />
                        </button>
                      )
                    })}
                    {(['bridge', 'river'] as const).map((kind) => {
                      const filterOn = onlySide(kind)
                      return (
                        <button
                          key={kind}
                          type="button"
                          className={`palette__btn palette__btn--art${filterOn ? ' is-filter' : ''}`}
                          onClick={() => {
                            if (filterOn) clearTypeFilter()
                            else activateSide(kind)
                          }}
                          title={`${HEX_SIDE_LABELS[kind]} — only / again off`}
                          aria-label={HEX_SIDE_LABELS[kind]}
                          aria-pressed={filterOn}
                        >
                          <TerrainArt kind={kind} />
                        </button>
                      )
                    })}
                  </>
                )
              })()}
            </div>

            <NavMenu
              id="setup"
              openId={openId}
              onOpenChange={setOpenId}
              label="Setup"
              align="end"
              panelClassName="nav-menu__panel--setup"
            >
          <div className="setup-panel">
            <section className="setup-section">
              <h3 className="setup-section__title">View</h3>
              <div className="nav-menu__row">
                <button
                  type="button"
                  className={`nav-btn${viewportFit === 'contain' ? ' is-active' : ''}`}
                  onClick={() => {
                    setViewportFit('contain')
                    closeMenu()
                  }}
                  title="Overview of the whole sheet. It can be narrower than the screen."
                >
                  Whole map
                </button>
                <button
                  type="button"
                  className={`nav-btn${viewportFit === 'width' ? ' is-active' : ''}`}
                  onClick={() => {
                    setViewportFit('width')
                    closeMenu()
                  }}
                  title="Map plus equal side margins fit the window width, with no horizontal scroll."
                >
                  Fit width
                </button>
              </div>
              <PrecisionField
                label="Zoom"
                title="Scene zoom. The minimum is the screen width. Whole map shows the entire sheet."
                value={viewScale}
                min={viewportFit === 'contain' ? MIN_VIEW_SCALE : widthFitScale}
                max={MAX_VIEW_SCALE}
                step={0.01}
                decimals={2}
                onChange={handleViewScaleChange}
              />
              <p className="nav-menu__hint">
                Pinch zooms in. Only Whole map can show the sheet narrower than the screen.
                {viewportFit === 'free' ? ' · manual' : ''}
              </p>
            </section>
            <section className="setup-section">
              <h3 className="setup-section__title">Tool</h3>
                <div className="nav-menu__row">
                  <button
                    type="button"
                    className={`nav-btn${tool === 'paint' ? ' is-active' : ''}`}
                    onClick={() => {
                      setTool('paint')
                      closeMenu()
                    }}
                    title="Left click paints a hex"
                  >
                    Brush
                  </button>
                  <button
                    type="button"
                    className={`nav-btn${tool === 'pan' ? ' is-active' : ''}`}
                    onClick={() => {
                      setTool('pan')
                      closeMenu()
                    }}
                    title="Left click drags the map (also Space+drag or middle button)"
                  >
                    Hand
                  </button>
                  <button
                    type="button"
                    className={`nav-btn${tool === 'points' ? ' is-active' : ''}`}
                    onClick={() => {
                      startPointBrush()
                      closeMenu()
                    }}
                    title="Click printed hex corners. One even grid connects them and fills in the rest."
                  >
                    Points
                  </button>
                </div>
                <p className="nav-menu__hint">
                  Points: click corners on the print. The even grid connects them and calculates
                  the rest. Seat locks one scale so the hexes stay even.
                </p>

            </section>
            <section className="setup-section">
              <h3 className="setup-section__title">Layers</h3>
                <div className="nav-menu__row">
                  {LAYER_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`nav-btn${layerMode === opt.id ? ' is-active' : ''}`}
                      title={opt.title}
                      onClick={() => {
                        setLayerMode(opt.id)
                        closeMenu()
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <p className="nav-menu__hint">
                  Map = art only. All = every mark / again clean map. A type = only that / again clean map.
                </p>
                <label
                  className="align-controls__check"
                  title="Full quality by default. Turn this on only if the map underlay feels slow."
                >
                  <input
                    type="checkbox"
                    checked={fastUnderlay}
                    onChange={(e) => setFastUnderlay(e.target.checked)}
                  />
                  Fast underlay
                </label>

            </section>
            <section className="setup-section">
              <h3 className="setup-section__title">Underlay</h3>
              <div className="file-controls">
                {UNDERLAY_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={underlayUrl === p.url ? 'file-controls__primary' : undefined}
                    onClick={() => {
                      selectUnderlayPreset(p.url, p.label)
                      closeMenu()
                    }}
                    title={p.url}
                  >
                    {p.label}
                  </button>
                ))}
                <button
                  type="button"
                  className="file-controls__primary"
                  onClick={() => {
                    closeMenu()
                    underlayInputRef.current?.click()
                  }}
                  title="Open a PNG, WebP, or JPEG from disk"
                >
                  Load underlay…
                </button>
              </div>
              <p className="nav-menu__hint" role="note">
                Active: {underlayLabel}. 28×15 flat-top. Points brush: click printed corners, then Seat.
              </p>
            </section>
            <section className="setup-section">
              <h3 className="setup-section__title">Align</h3>
                <div className="nav-menu__panel--wide">
                  <label
                    className="align-controls__check"
                    title="Start with the underlay as wide as the hex field. Manual Scale X/Y or 2-point calibration turns Fit off."
                  >
                    <input
                      type="checkbox"
                      checked={align.fitWidth}
                      onChange={(e) => {
                        const on = e.target.checked
                        if (on) {
                          updateAlign({ fitWidth: true, scaleX: 1, scaleY: 1 })
                          return
                        }
                        const imgW = primaryImageWidth()
                        if (imgW > 0) {
                          setAlign((prev) => bakeFitWidthOff(prev, fieldWidthForAlign(), imgW))
                        } else {
                          updateAlign({ fitWidth: false })
                        }
                      }}
                    />
                    Fit width to grid
                  </label>
                  <div className="nav-menu__row">
                    <PrecisionField
                      label="Scale X"
                      title="Horizontal underlay scale against the grid (not scene zoom)."
                      value={align.scaleX}
                      min={0.05}
                      max={3}
                      step={0.01}
                      decimals={2}
                      onChange={(scaleX) => updateAlign({ scaleX })}
                    />
                    <PrecisionField
                      label="Scale Y"
                      title="Vertical scale (stretch)."
                      value={align.scaleY}
                      min={0.05}
                      max={3}
                      step={0.01}
                      decimals={2}
                      onChange={(scaleY) => updateAlign({ scaleY })}
                    />
                  </div>
                  <div className="nav-menu__row">
                    <PrecisionField
                      label="Offset X"
                      value={align.offsetX}
                      min={-4000}
                      max={4000}
                      step={1}
                      decimals={0}
                      onChange={(offsetX) => updateAlign({ offsetX })}
                    />
                    <PrecisionField
                      label="Offset Y"
                      value={align.offsetY}
                      min={-4000}
                      max={4000}
                      step={1}
                      decimals={0}
                      onChange={(offsetY) => updateAlign({ offsetY })}
                    />
                  </div>
                  <PrecisionField
                    label="Grid α"
                    value={gridOpacity}
                    min={0}
                    max={1}
                    step={0.01}
                    decimals={2}
                    onChange={setGridOpacity}
                    disabled={layerMode === 'map'}
                  />
                  <div className="nav-menu__row">
                    <button
                      type="button"
                      className={`nav-btn${vertexEdit ? ' is-active' : ''}`}
                      onClick={() => {
                        toggleVertexEdit()
                        closeMenu()
                      }}
                      title="Show a point on every hex corner. Drag a point onto the printed corner."
                    >
                      {vertexEdit ? 'Hide points' : 'Hex points'}
                    </button>
                    <button
                      type="button"
                      className="nav-btn"
                      disabled={!vertexPins}
                      onClick={() => {
                        seatVertexPins()
                        closeMenu()
                      }}
                      title="Seat the map so each printed corner lands on the point you dragged"
                    >
                      Seat map
                    </button>
                    <button
                      type="button"
                      className="nav-btn"
                      disabled={!vertexPins}
                      onClick={() => {
                        resetVertexPins()
                        closeMenu()
                      }}
                      title="Put every corner back on the even grid"
                    >
                      Reset points
                    </button>
                    <button
                      type="button"
                      className="nav-btn"
                      onClick={() => runAndClose(handleSaveCalibration)}
                      title="Write calibration to localStorage and the map JSON"
                    >
                      Save calibration
                    </button>
                  </div>
                  <p className="nav-menu__hint" role="note">
                    Hex points: drag a corner onto the printed corner. Seat map uses one scale,
                    so the picture is not stretched and printed hexes stay even.
                  </p>
                </div>

            </section>
            <section className="setup-section">
              <h3 className="setup-section__title">Size</h3>
                <div className="size-controls">
                  <label title={`Columns ${MIN_MAP_SIZE}–${MAX_MAP_SIZE}`}>
                    W
                    <button
                      type="button"
                      className="size-nudge"
                      disabled={Number(widthInput) <= MIN_MAP_SIZE}
                      onClick={() => nudgeSize('w', -1)}
                      aria-label="Width: decrease"
                    >
                      −
                    </button>
                    <input
                      type="number"
                      min={MIN_MAP_SIZE}
                      max={MAX_MAP_SIZE}
                      value={widthInput}
                      onChange={(e) => setWidthInput(e.target.value)}
                    />
                    <button
                      type="button"
                      className="size-nudge"
                      disabled={Number(widthInput) >= MAX_MAP_SIZE}
                      onClick={() => nudgeSize('w', 1)}
                      aria-label="Width: increase"
                    >
                      +
                    </button>
                  </label>
                  <label title={`Rows ${MIN_MAP_SIZE}–${MAX_MAP_SIZE}`}>
                    H
                    <button
                      type="button"
                      className="size-nudge"
                      disabled={Number(heightInput) <= MIN_MAP_SIZE}
                      onClick={() => nudgeSize('h', -1)}
                      aria-label="Height: decrease"
                    >
                      −
                    </button>
                    <input
                      type="number"
                      min={MIN_MAP_SIZE}
                      max={MAX_MAP_SIZE}
                      value={heightInput}
                      onChange={(e) => setHeightInput(e.target.value)}
                    />
                    <button
                      type="button"
                      className="size-nudge"
                      disabled={Number(heightInput) >= MAX_MAP_SIZE}
                      onClick={() => nudgeSize('h', 1)}
                      aria-label="Height: increase"
                    >
                      +
                    </button>
                  </label>
                </div>
                <div className="nav-menu__row">
                  <button type="button" className="nav-btn" onClick={() => runAndClose(applySize)}>
                    Apply
                  </button>
                  <button
                    type="button"
                    className="nav-btn"
                    onClick={() => runAndClose(applySizeFromUnderlay)}
                    disabled={mapImages.length === 0}
                    title="Set height from the underlay aspect"
                  >
                    From underlay
                  </button>
                </div>
                <p className="nav-menu__hint">
                  {map.tiles.length} hexes
                  {(map.width > WARN_MAP_SIZE || map.height > WARN_MAP_SIZE) && (
                    <span className="size-controls__warn"> · &gt;{WARN_MAP_SIZE}</span>
                  )}
                </p>

            </section>
            <section className="setup-section">
              <h3 className="setup-section__title">File</h3>
                <div className="file-controls">
                  <button
                    type="button"
                    className="file-controls__primary"
                    onClick={() => {
                      closeMenu()
                      void handleSaveAs()
                    }}
                    title="Choose a folder and name · map + calibration (mapAlign)"
                  >
                    Save as…
                  </button>
                  <button
                    type="button"
                    className="file-controls__primary"
                    onClick={() => {
                      closeMenu()
                      underlayInputRef.current?.click()
                    }}
                    title="PNG, WebP, or JPEG underlay from disk"
                  >
                    Load underlay…
                  </button>
                  <button
                    type="button"
                    onClick={() => runAndClose(handleSaveLocal)}
                    title="This browser only (localStorage), no file on disk"
                  >
                    To browser
                  </button>
                  <button type="button" onClick={() => runAndClose(handleNew)}>
                    New
                  </button>
                  <button type="button" onClick={() => runAndClose(handleLoadLocal)}>
                    Load LS
                  </button>
                  <button
                    type="button"
                    onClick={() => runAndClose(handleLoadDefaultBoard)}
                    title="Restore the shipped marked board (terrain, rivers, bridges)"
                  >
                    Default board
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      closeMenu()
                      fileInputRef.current?.click()
                    }}
                  >
                    Open JSON
                  </button>
                </div>
                <p className="nav-menu__hint" role="note">
                  Underlay: a PNG from disk, or the list in the Underlay menu. Save as… stores the map and calibration.
                </p>

            </section>
          </div>
            </NavMenu>

          </>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) handleLoadFile(file)
            e.target.value = ''
          }}
        />
        <input
          ref={gameFileInputRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) handleLoadGameFile(file)
            e.target.value = ''
          }}
        />
        <input
          ref={underlayInputRef}
          type="file"
          accept="image/png,image/webp,image/jpeg,.png,.webp,.jpg,.jpeg"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) handleLoadUnderlayFile(file)
            e.target.value = ''
          }}
        />
      </nav>

      <div className="editor__body">
        {appMode === 'play' && showCalendar ? (
          <FloatingAid
            label="Calendar"
            zIndex={aidZ('calendar')}
            initial={{ x: 12, y: 12 }}
            width={320}
            onRaise={() => raiseAid('calendar')}
          >
            <CalendarSheet
              date={campaignDate}
              weather={weather}
              face={map.weatherFace ?? null}
              previewFace={spinPreview}
              spinning={dieBusy}
              focusWeather={calendarFocusWeather}
              onDate={(next) => {
                setCalendarFocusWeather(false)
                if (dieBusy) return
                const monthChanged = campaignDate.month !== next.month
                setMap((prev) => setCampaignDate(prev, next))
                if (!monthChanged) {
                  setStatus(`Date: ${formatCampaignDate(next)}${isSunday(next) ? ', Sunday' : ''}`)
                  return
                }
                const rolled = rollMonthDie(next.month)
                setStatus(`Date: ${formatCampaignDate(next)}. Rolling…`)
                runDieSpin(rolled, () => {
                  setMap((prev) => setWeatherRoll(prev, rolled.weather, rolled.face))
                  setStatus(
                    `Date: ${formatCampaignDate(next)}. ${WEATHER_LABELS[rolled.weather]}, face ${rolled.face}`,
                  )
                })
              }}
              onRoll={() => {
                if (dieBusy) return
                const rolled = rollMonthDie(campaignDate.month)
                setStatus('Rolling…')
                runDieSpin(rolled, () => {
                  setMap((prev) => setWeatherRoll(prev, rolled.weather, rolled.face))
                  setStatus(`Die: ${WEATHER_LABELS[rolled.weather]}, face ${rolled.face}`)
                })
              }}
              onFace={(face) => {
                if (dieBusy) return
                const kind = WEATHER_DICE[campaignDate.month][face - 1]!
                setMap((prev) => setWeatherRoll(prev, kind, face))
                setStatus(`Die: ${WEATHER_LABELS[kind]}, face ${face}`)
              }}
              onClose={() => {
                setShowCalendar(false)
                setCalendarFocusWeather(false)
              }}
            />
          </FloatingAid>
        ) : null}
        {appMode === 'play' && showWeather ? (
          <FloatingAid
            label="Weather"
            zIndex={aidZ('weather')}
            initial={{ x: 12, y: 12 }}
            width={320}
            onRaise={() => raiseAid('weather')}
          >
            <WeatherSheet onClose={() => setShowWeather(false)} />
          </FloatingAid>
        ) : null}
        {appMode === 'play' && showCrt ? (
          <FloatingAid
            label="Combat"
            zIndex={aidZ('crt')}
            initial={{
              x: typeof window !== 'undefined' ? Math.max(12, window.innerWidth - 448) : 800,
              y: 12,
            }}
            width={420}
            onRaise={() => raiseAid('crt')}
          >
            <CrtSheet onClose={() => setShowCrt(false)} />
          </FloatingAid>
        ) : null}
        {appMode === 'play' && showRules ? (
          <FloatingAid
            label="Rules"
            zIndex={aidZ('rules')}
            initial={{ x: 48, y: 24 }}
            width={440}
            onRaise={() => raiseAid('rules')}
          >
            <RulesSheet onClose={() => setShowRules(false)} />
          </FloatingAid>
        ) : null}
        {(appMode === 'play' || appMode === 'edit') && showTokens ? (
          <FloatingAid
            label="Tokens"
            zIndex={aidZ('tokens')}
            initial={{ x: 420, y: 80 }}
            width={360}
            onRaise={() => raiseAid('tokens')}
          >
            <TokensSheet
              armed={tokenKind}
              onArm={(kind) => {
                setTokenKind(kind)
                if (kind) {
                  setBoardMode('mark')
                  setEquipId(null)
                  setUnitId(null)
                  setMoverId(null)
                  setSideKind(null)
                  setShowCounters(false)
                  setShowEquipment(false)
                }
              }}
              onClose={() => {
                setShowTokens(false)
                setTokenKind(null)
                if (boardMode === 'mark') setBoardMode('move')
              }}
            />
            {pendingAttacks(map).length > 0 ? (
              <div className="token-resolve">
                <p className="aid__note">
                  {pendingAttacks(map).length} attack token
                  {pendingAttacks(map).length === 1 ? '' : 's'} pending.
                </p>
                <button
                  type="button"
                  className="nav-btn"
                  onClick={() => {
                    let next = map
                    for (const atk of pendingAttacks(map)) {
                      const defender = unitOnHex(next, atk.q, atk.r)
                      if (!defender) continue
                      const adj = new Set(
                        oddqNeighbors(defender.q, defender.r).map((n) => `${n.q},${n.r}`),
                      )
                      const attacker =
                        (next.units ?? []).find((u) => {
                          if (!adj.has(`${u.q},${u.r}`)) return false
                          const a = unitById(u.id)
                          const d = unitById(defender.id)
                          return !!(a && d && a.side !== d.side)
                        }) ?? null
                      const atkBonus = attacker ? bonusAttackAp(next, attacker, defender) : 0
                      const defBonus = bonusDefenseAp(next, defender)
                      // Manual CRT: one step loss as default resolve (player still has CRT open).
                      next = applyCombatStep(next, defender.id, 1)
                      setStatus(
                        `Attack at ${atk.q},${atk.r}: defender −1 step` +
                          (atkBonus || defBonus
                            ? ` (AP± ${atkBonus}/${defBonus})`
                            : '') +
                          '. Check CRT for the true column.',
                      )
                    }
                    setMap(clearAttackTokens(next))
                  }}
                >
                  Resolve attacks (−1 step each)
                </button>
              </div>
            ) : null}
          </FloatingAid>
        ) : null}
        {appMode === 'play' && showCharacters ? (
          <FloatingAid
            label="Characters"
            zIndex={aidZ('characters')}
            initial={{ x: 80, y: 40 }}
            width={480}
            onRaise={() => raiseAid('characters')}
          >
            <CharactersSheet
              assignments={map.characters ?? []}
              onAssign={(characterId: CharacterId, formation) => {
                setMap((prev) => {
                  const rest = (prev.characters ?? []).filter((a) => a.characterId !== characterId)
                  if (!formation) {
                    return { ...prev, characters: rest.length ? rest : undefined }
                  }
                  return {
                    ...prev,
                    characters: [...rest, { characterId, formation }],
                  }
                })
                setStatus(
                  formation
                    ? `${characterId} → ${formation}`
                    : `${characterId} removed from play`,
                )
              }}
              onClose={() => setShowCharacters(false)}
            />
          </FloatingAid>
        ) : null}
        {(appMode === 'play' || appMode === 'edit') && showEquipment ? (
          <FloatingAid
            label="Equipment"
            zIndex={aidZ('equipment')}
            initial={{ x: 360, y: 48 }}
            width={420}
            onRaise={() => raiseAid('equipment')}
          >
            <EquipmentSheet
              armed={equipId}
              onArm={(id) => {
                setEquipId(id)
                if (id) {
                  setBoardMode('equip')
                  setTokenKind(null)
                  setUnitId(null)
                  setMoverId(null)
                  setSideKind(null)
                  setShowCounters(false)
                  setShowTokens(false)
                }
              }}
              onClose={() => {
                setShowEquipment(false)
                setEquipId(null)
                if (boardMode === 'equip') setBoardMode('move')
              }}
            />
          </FloatingAid>
        ) : null}
        {appMode === 'play' && showDivisions ? (
          <FloatingAid
            label="Divisions"
            zIndex={aidZ('divisions')}
            initial={{ x: 24, y: 56 }}
            width={520}
            onRaise={() => raiseAid('divisions')}
          >
            <DivisionsSheet
              focusFormation={
                (moverId && unitById(moverId)?.formation) ||
                (unitId && unitById(unitId)?.formation) ||
                null
              }
              onClose={() => setShowDivisions(false)}
            />
          </FloatingAid>
        ) : null}
        {appMode === 'play' && showCounters ? (
          <FloatingAid
            label="Counters"
            zIndex={aidZ('counters')}
            initial={{ x: 16, y: 120 }}
            width={420}
            onRaise={() => raiseAid('counters')}
          >
            <CountersSheet
              units={map.units ?? []}
              armedId={unitId}
              armedStep={armedStep}
              onArm={armUnit}
              onSetStep={setArmedUnitStep}
              onRemove={removeUnitFromMap}
              onStatsChange={() => refreshRoster((revision) => revision + 1)}
              viewScale={viewScale}
              onClose={closeCounters}
            />
          </FloatingAid>
        ) : null}
        <div className="editor__canvas-wrap">
        <div className="editor__hex-view" role="group" aria-label="Hex marks">
          <button
            type="button"
            className={`nav-btn${layerMode !== 'map' ? ' is-active' : ''}`}
            aria-pressed={layerMode !== 'map'}
            title="Show terrain / rivers / bridges on the map"
            onClick={() => {
              setLayerMode('both')
              setStatus('View: map + hex marks')
            }}
          >
            Hex
          </button>
          <button
            type="button"
            className={`nav-btn${layerMode === 'map' ? ' is-active' : ''}`}
            aria-pressed={layerMode === 'map'}
            title="Hide hex marks — map art only"
            onClick={() => {
              setLayerMode('map')
              setStatus('View: map art only')
            }}
          >
            Map
          </button>
          {appMode === 'edit' ? (
            <button
              type="button"
              className={`nav-btn${tool === 'points' ? ' is-active' : ''}`}
              aria-pressed={tool === 'points'}
              title="Click printed hex corners. The even grid connects them and fills in the rest."
              onClick={() => {
                if (tool === 'points') {
                  setTool('paint')
                  setLayerMode('both')
                  setStatus('Points hidden')
                  return
                }
                startPointBrush()
              }}
            >
              Points
            </button>
          ) : null}
          {appMode === 'edit' && tool === 'points' ? (
            <button
              type="button"
              className="nav-btn"
              disabled={brushPoints.length < 2}
              title="Lock the even grid onto the map with one scale"
              onClick={seatPointBrush}
            >
              Seat
            </button>
          ) : null}
          {appMode === 'edit' && tool === 'points' ? (
            <button
              type="button"
              className="nav-btn"
              disabled={brushPoints.length === 0}
              title="Remove every placed point"
              onClick={clearPointBrush}
            >
              Clear
            </button>
          ) : null}
        </div>
        <HexCanvas
          map={map}
          counterRevision={counterRevision}
          selectedTerrain={brush}
          visibleTerrains={visibleTerrains}
          visibleSides={visibleSides}
          hover={hover}
          onHover={setHover}
          onPaint={paint}
          mapImages={mapImages}
          layerMode={layerMode}
          align={
            vertexEdit
              ? (() => {
                  const next: MapImageAlign = { ...align }
                  delete next.warpMesh
                  delete next.perspective
                  delete next.perspectiveInv
                  return next
                })()
              : align
          }
          gridOpacity={gridOpacity}
          viewScale={viewScale}
          onViewScaleChange={(scale) => {
            setViewScale(scale)
          }}
          onWidthFitScaleChange={(scale) => {
            setWidthFitScale((prev) => (Math.abs(prev - scale) < 1e-3 ? prev : scale))
          }}
          tool={tool}
          viewportFit={viewportFit}
          onViewportFitChange={setViewportFit}
          calibPhase={calibPhase}
          calibMarkers={calibMarkers}
          onCalibMapClick={handleCalibMapClick}
          onCalibHexClick={handleCalibHexClick}
          vertexPins={vertexEdit ? vertexPins : null}
          onVertexPin={moveVertexPin}
          pointBrush={tool === 'points' ? pointBrushView?.overlay ?? null : null}
          onPointBrush={placePointBrush}
          sideAnchor={sideAnchor}
          sideMode={sideKind != null}
          sideKind={sideKind}
          sideHover={sideHover}
          onSideHover={onSideHover}
          onSideEdge={onSideEdge}
          unitMode={unitId != null}
          armedUnitId={moveMode ? moverId ?? unitId : unitId}
          moveMode={moveMode}
          moveOverlay={moveBusy ? null : moveOverlay}
          moveAnim={moveAnim}
          onMoveAnimComplete={finishMoveAnim}
          onDropUnit={dropUnitOnHex}
          onDoubleClickHex={appMode === 'edit' ? openTerrainPicker : undefined}
          onSheetReady={() => {
            sheetReadyRef.current = true
            setSheetReady(true)
          }}
          onSheetProgress={(fraction) => {
            const next = Math.min(1, Math.max(0, 0.5 + fraction * 0.5))
            if (next > bootTargetRef.current) bootTargetRef.current = next
          }}
        />
        </div>
      </div>

      {bootCover ? (
        <div className="boot-screen" role="status" aria-live="polite" aria-label="Loading">
          <picture className="boot-screen__art">
            <source
              type="image/webp"
              srcSet="/splash/boxart-2-1920.webp 1920w, /splash/boxart-2.webp 3200w"
              sizes="100vw"
            />
            <img
              ref={markBootArtReady}
              src="/splash/boxart-2-1920.webp"
              alt=""
              width={1920}
              height={1920}
              decoding="async"
              fetchPriority="high"
              draggable={false}
              onLoad={() => setBootArtReady(true)}
            />
          </picture>
          <div className="boot-screen__stage" aria-hidden={!BOOT_LOADER_TUNE}>
            <div className="boot-screen__stage-frame">
              {(() => {
                const p = BOOT_LOADER_TUNE ? 1 : Math.min(1, Math.max(0, bootShown))
                const pct = Math.min(100, Math.round(p * 100))
                const wipe = Math.max(0, Math.min(100, p * 100))
                if (!bootArtReady || !bootLoaderReady) return null
                return (
                  <div
                    className="boot-screen__loader"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={pct}
                    aria-valuetext="Loading"
                    style={{
                      left: `${loaderBox.left}%`,
                      top: `${loaderBox.top}%`,
                      width: `${loaderBox.width}%`,
                      height: `${loaderBox.height}%`,
                    }}
                  >
                    <picture>
                      <source
                        type="image/webp"
                        srcSet="/splash/loader-1920.webp 1920w, /splash/loader.webp 5278w"
                        sizes="40vw"
                      />
                      <img
                        className="boot-screen__loader-img boot-screen__loader-img--lit"
                        src="/splash/loader.png"
                        alt=""
                        width={5278}
                        height={1006}
                        decoding="async"
                        fetchPriority="high"
                        draggable={false}
                        style={{ clipPath: `inset(0 ${100 - wipe}% 0 0)` }}
                      />
                    </picture>
                  </div>
                )
              })()}
            </div>
          </div>
          {BOOT_LOADER_TUNE ? (
            <div className="boot-loader-tune" onClick={(e) => e.stopPropagation()}>
              <div className="boot-loader-tune__title">Loader nudge (temp)</div>
              <div className="boot-loader-tune__pad">
                <button type="button" onClick={() => setLoaderBox((b) => ({ ...b, top: +(b.top - loaderNudge).toFixed(4) }))}>
                  ↑
                </button>
                <button type="button" onClick={() => setLoaderBox((b) => ({ ...b, left: +(b.left - loaderNudge).toFixed(4) }))}>
                  ←
                </button>
                <button type="button" onClick={() => setLoaderBox((b) => ({ ...b, left: +(b.left + loaderNudge).toFixed(4) }))}>
                  →
                </button>
                <button type="button" onClick={() => setLoaderBox((b) => ({ ...b, top: +(b.top + loaderNudge).toFixed(4) }))}>
                  ↓
                </button>
              </div>
              <div className="boot-loader-tune__row">
                <button
                  type="button"
                  onClick={() =>
                    setLoaderBox((b) => ({
                      ...b,
                      width: +(b.width - loaderNudge).toFixed(4),
                      height: +((b.height * (b.width - loaderNudge)) / b.width).toFixed(4),
                    }))
                  }
                >
                  W−
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setLoaderBox((b) => ({
                      ...b,
                      width: +(b.width + loaderNudge).toFixed(4),
                      height: +((b.height * (b.width + loaderNudge)) / b.width).toFixed(4),
                    }))
                  }
                >
                  W+
                </button>
                <button type="button" onClick={() => setLoaderBox((b) => ({ ...b, height: +(b.height - loaderNudge).toFixed(4) }))}>
                  H−
                </button>
                <button type="button" onClick={() => setLoaderBox((b) => ({ ...b, height: +(b.height + loaderNudge).toFixed(4) }))}>
                  H+
                </button>
              </div>
              <div className="boot-loader-tune__row">
                <button type="button" className={loaderNudge === 0.05 ? 'is-on' : ''} onClick={() => setLoaderNudge(0.05)}>
                  0.05%
                </button>
                <button type="button" className={loaderNudge === 0.25 ? 'is-on' : ''} onClick={() => setLoaderNudge(0.25)}>
                  0.25%
                </button>
                <button type="button" className={loaderNudge === 1 ? 'is-on' : ''} onClick={() => setLoaderNudge(1)}>
                  1%
                </button>
                <button type="button" onClick={() => setLoaderBox(BOOT_LOADER_DEFAULT)}>
                  Reset
                </button>
              </div>
              <pre className="boot-loader-tune__css">{`left: ${loaderBox.left}%;
top: ${loaderBox.top}%;
width: ${loaderBox.width}%;
height: ${loaderBox.height}%;`}</pre>
              <button
                type="button"
                className="boot-loader-tune__copy"
                onClick={() => {
                  const text = `left: ${loaderBox.left}%;\ntop: ${loaderBox.top}%;\nwidth: ${loaderBox.width}%;\nheight: ${loaderBox.height}%;`
                  void navigator.clipboard.writeText(text)
                }}
              >
                Copy CSS
              </button>
              <p className="boot-loader-tune__hint">
                Paste into <code>src/App.css</code> → <code>.boot-screen__loader</code>, then set{' '}
                <code>BOOT_LOADER_TUNE = false</code> in <code>MapEditor.tsx</code>.
              </p>
            </div>
          ) : null}
        </div>
      ) : null}

      {!bootCover && showStartMenu ? (
        <div className="start-menu" role="dialog" aria-modal="true" aria-labelledby="start-menu-title">
          <div className="start-menu__panel">
            <h1 id="start-menu-title" className="start-menu__title">
              München 1944
            </h1>
            <p className="start-menu__lead">Start a new game or load a saved one.</p>
            <div className="start-menu__actions">
              <button type="button" className="start-menu__btn start-menu__btn--primary" onClick={handleStartMenuNew}>
                New game
              </button>
              <button type="button" className="start-menu__btn" onClick={handleStartMenuLoad}>
                Load…
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {terrainPicker ? (
        <div
          ref={terrainPickerRef}
          className="hex-terrain-picker"
          role="menu"
          aria-label={`Hex type ${terrainPicker.q},${terrainPicker.r}`}
          style={{ left: terrainPicker.x, top: terrainPicker.y }}
        >
          {TERRAINS.map((t) => {
            const current = getTerrain(map, terrainPicker.q, terrainPicker.r)
            return (
              <button
                key={t}
                type="button"
                role="menuitem"
                className={`hex-terrain-picker__btn${current === t ? ' is-active' : ''}`}
                onClick={() => applyTerrainFromPicker(t)}
              >
                <TerrainGlyph kind={t} size={22} />
                {TERRAIN_LABELS[t]}
              </button>
            )
          })}
        </div>
      ) : null}

      <p className="editor__statusbar" role="status">
        {appMode === 'play' ? 'Play' : 'Edit map'}
        {` · ${status}`}
        {` · ${formatCampaignDate(campaignDate)}`}
        {` · ${formatGridSize(map)}`}
        {` · ${(viewScale * 100).toFixed(0)}%`}
        {appMode === 'edit' && sideKind ? ` · ${HEX_SIDE_LABELS[sideKind]}` : ''}
        {appMode === 'edit' && sideAnchor ? ` · hex ${sideAnchor.q},${sideAnchor.r}` : ''}
        {appMode === 'edit' && sideHover ? ` · side with ${sideHover.q},${sideHover.r}` : ''}
        {unitId ? ` · ${unitById(unitId)?.badge ?? unitId}${armedStep === 1 ? ' reduced' : ''}` : ''}
        {appMode === 'play' ? ` · ${WEATHER_LABELS[weather]}` : ''}
        {mover && movePlan ? ` · ${unitById(mover.id)?.badge ?? mover.id} ${movePlan.remaining}/${movePlan.op}` : ''}
        {moveHint
          ? ` · ${moveHint}`
          : hover
            ? ` · ${hover.q},${hover.r}${
                appMode === 'edit'
                  ? ` ${TERRAIN_LABELS[getTerrain(map, hover.q, hover.r) ?? 'field']}`
                  : ''
              }`
            : ''}
        {!moveHint && hoverPieceDef ? ` · ${hoverPieceDef.badge}${hoverPiece?.step === 1 ? ' reduced' : ''}` : ''}
      </p>
    </div>
  )
}

function documentFromParsed(
  parsed: MapData,
  fallback: {
    map: MapData
    align: MapImageAlign
    viewZoom: number
    viewportFit: ViewportFitMode
    layerMode: MapLayerMode
    gridOpacity: number
  },
) {
  const persist = parsed.mapAlign ?? loadAlignFromStorage()
  if (!persist) return { ...fallback, map: parsed }
  const viewportFit = frameOnOpen(persist.viewportFit)
  return {
    map: parsed,
    align: alignFromPersist(persist),
    viewZoom:
      viewportFit === 'free' && persist.viewZoom !== undefined
        ? clampViewZoom(persist.viewZoom)
        : 1,
    viewportFit,
    layerMode: persist.layerMode ?? 'both',
    gridOpacity: persist.gridOpacity ?? 0.45,
  }
}

function bundledDefaultMap(): MapData {
  return parseMap(JSON.stringify(bundledDefaultBoard))
}

/** True when the board has no painted terrain and no river/bridge sides. */
function isBlankBoard(map: MapData): boolean {
  const hasTerrain = map.tiles.some((t) => t !== 'field')
  const hasSides = (map.sides?.length ?? 0) > 0
  return !hasTerrain && !hasSides
}

function loadInitialDocument(): {
  map: MapData
  align: MapImageAlign
  viewZoom: number
  viewportFit: ViewportFitMode
  layerMode: MapLayerMode
  gridOpacity: number
} {
  // Promote v9 (etc.) into v10 before dropping legacy keys — avoids wiping the board.
  migrateAndClearLegacyStorage()

  const bundled = bundledDefaultMap()
  const fallback = {
    map: bundled,
    align: { ...AUTO_CALIBRATION },
    viewZoom: 1,
    viewportFit: 'contain' as ViewportFitMode,
    layerMode: 'both' as MapLayerMode,
    gridOpacity: 0.45,
  }

  // Board from autosave, always as a fresh game — New/Load chosen on the start overlay.
  try {
    const raw = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(GAME_SAVE_KEY)
    if (raw) {
      const parsed = parseMap(raw)
      // After a key bump, autosave may be an empty board — prefer the shipped default.
      const board = isBlankBoard(parsed) && !isBlankBoard(bundled) ? bundled : parsed
      return documentFromParsed(newGameMap(board), fallback)
    }
  } catch {
    // ignore corrupt storage
  }

  const alignOnly = loadAlignFromStorage()
  if (alignOnly) {
    const viewportFit = frameOnOpen(alignOnly.viewportFit)
    return {
      ...fallback,
      align: alignFromPersist(alignOnly),
      viewZoom:
        viewportFit === 'free' && alignOnly.viewZoom !== undefined
          ? clampViewZoom(alignOnly.viewZoom)
          : 1,
      viewportFit,
      layerMode: alignOnly.layerMode ?? 'both',
      gridOpacity: alignOnly.gridOpacity ?? 0.45,
    }
  }

  return documentFromParsed(fallback.map, fallback)
}
