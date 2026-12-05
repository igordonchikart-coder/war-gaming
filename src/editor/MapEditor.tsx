import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { applyChipFrameCss } from '../game/chipFrame'
import {
  AUTO_CALIB_IMAGE_HEIGHT,
  AUTO_CALIB_IMAGE_WIDTH,
  AUTO_CALIBRATION,
  alignForNaturalWidth,
} from '../map/underlay/autoCalibrate'
import {
  HEX_SIZE,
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
import {
  clampSize,
  boardOnlyMap,
  commitMove,
  createEmptyMap,
  applyShippedBoardFixes,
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
  type TurnPhase,
  type ViewportFitMode,
} from '../map/model/types'
import {
  ALIGN_STORAGE_KEY,
  GAME_SAVE_KEY,
  STORAGE_KEY,
  migrateAndClearLegacyStorage,
  readGameSaveFromStorage,
} from './storage'
import bundledDefaultBoard from '../map/defaultBoard.json'
import { axialToPixel, oddqNeighbors } from '../hex/math'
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
  weatherLabel,
  blockedHexHint,
  explainHex,
  moverLine,
  pathHexes,
  pathSteps,
  pathUsedOrganizedWithdrawal,
  planMove,
  planMoveTrail,
  recordPontoonUse,
  resolveRiskyWithdrawal,
  unitRemaining,
} from '../game/move'
import {
  LanguageToggle,
  characterBonusI18n,
  characterConditionI18n,
  phaseLabelI18n,
  unitAbilityI18n,
  useT,
} from '../i18n'
import {
  getUnitStatOverrides,
  replaceUnitStatOverrides,
  SIDE_COLORS,
  unitById,
} from '../game/roster'
import {
  announceAdminBridgeReady,
  publishAdminSnapshot,
  subscribeAdminBridge,
  type AdminGameSnapshot,
} from '../game/adminBridge'
import type { Weather } from '../game/tables'
import { characterById, characterUnitEffects, type CharacterId } from '../game/characters'
import { interceptStukaAfterMove, pendingAttacks, resolveMineEntry } from '../game/procedures'
import {
  cancelAllAttacks,
  canStartDeclaredCombat,
  explainAttackAim,
  hasDeclarableAttacks,
  resolveReconWarnings,
  shouldSkipDeclaredCombat,
  unitAp,
} from '../game/combat'
import {
  mapBeforeRetreats,
  retreatStepsAfterResolve,
} from '../game/combatFx'
import { assignGearToSlot, removeGearById } from '../game/equipmentOps'
import { tokenArmInfo } from '../game/tokenAvailability'
import { explainArmedTokenHex, placeOrToggleToken } from '../game/tokenOps'
import { tokenDef, type TokenKind } from '../game/tokens'
import {
  activeSideOf,
  endSideTurn,
  ensureActiveSide,
  setTurnPhase,
  sideLabel,
  sidesOnMap,
  turnPhaseOf,
} from '../game/turn'
import { CalendarSheet } from './CalendarSheet'
import { CombatSheet } from './CombatSheet'
import { RiskySheet } from './RiskySheet'
import { CrtSheet } from './CrtSheet'
import { DivisionsSheet } from './DivisionsSheet'
import { FloatingAid } from './FloatingAid'
import { RulesSheet } from './RulesSheet'
import { TokenTray } from './TokenTray'
import { WeatherSheet } from './WeatherSheet'
import { TerrainArt, TerrainGlyph } from './sheetIcons'
import {
  HexCanvas,
  MAX_VIEW_SCALE,
  MIN_VIEW_SCALE,
  type CalibPhase,
  type CalibSessionMarkers,
  type CanvasTool,
  type CasualtyAnim,
  type CombatMapOverlay,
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

function turnPhaseLabel(phase: TurnPhase): string {
  return phaseLabelI18n(phase)
}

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

/** Every session opens edge-to-edge; saved zoom never overrides the viewport. */
function frameOnOpen(_saved: ViewportFitMode | undefined): ViewportFitMode {
  return 'width'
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
  // The printed map is the clean play default. HEX remains available manually.
  setters.setLayerMode('map')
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
  const t = useT()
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
  const [showCombat, setShowCombat] = useState(false)
  const [combatOverlay, setCombatOverlay] = useState<CombatMapOverlay | null>(null)
  const combatMapHexPickRef = useRef<((q: number, r: number) => boolean) | null>(null)
  const [riskyAttempt, setRiskyAttempt] = useState<{
    unitId: string
    q: number
    r: number
    cost: number
  } | null>(null)
  const [showRules, setShowRules] = useState(false)
  const [, setShowTokens] = useState(false) // legacy floating sheet setter; tray is always on
  const [showDivisions, setShowDivisions] = useState(false)
  const [tokenKind, setTokenKind] = useState<TokenKind | null>(null)
  /** Hover over Tokens panel chip (incl. gray/locked) → same float card as map. */
  const [tokenPanelHover, setTokenPanelHover] = useState<{
    kind: TokenKind
    tip: string
    ok: boolean
  } | null>(null)
  /** Play board tool: move counters or place from division boards. */
  type PlayBoardMode = 'move' | 'place'
  const [boardMode, setBoardMode] = useState<PlayBoardMode>('move')
  type AidId =
    | 'calendar'
    | 'weather'
    | 'crt'
    | 'combat'
    | 'risky'
    | 'rules'
    | 'tokens'
    | 'divisions'
  const [aidStack, setAidStack] = useState<AidId[]>([
    'calendar',
    'weather',
    'crt',
    'combat',
    'risky',
    'rules',
    'tokens',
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
  const [moveUndo, setMoveUndo] = useState<
    { id: string; q: number; r: number; spent: number; attacked: boolean }[]
  >([])
  /**
   * Undo-turn stack: each entry is the board at the *start* of a side turn.
   * After End turn, ↶ restores that side’s opening position (full turn rewind).
   */
  const [turnUndo, setTurnUndo] = useState<MapData[]>([])
  const TURN_UNDO_MAX = 12
  const cloneBoard = useCallback((board: MapData) => parseMap(serializeMap(board)), [])
  /** Live snapshot of the current side’s turn-start board (updated when a side begins). */
  const turnStartRef = useRef<MapData | null>(null)
  const captureTurnStart = useCallback(
    (board: MapData) => {
      turnStartRef.current = cloneBoard(board)
    },
    [cloneBoard],
  )
  const pushTurnUndoFromStart = useCallback(() => {
    const start = turnStartRef.current
    if (!start) return
    const snap = cloneBoard(start)
    setTurnUndo((stack) => [...stack.slice(-(TURN_UNDO_MAX - 1)), snap])
  }, [cloneBoard])
  const [moveAnim, setMoveAnim] = useState<MoveAnim | null>(null)
  const moveBusy = moveAnim != null
  const moveAnimNonceRef = useRef(0)
  const [casualtyAnims, setCasualtyAnims] = useState<CasualtyAnim[] | null>(null)
  /** Advance onto vacated hex — held until casualty + retreat FX finish. */
  const pendingCombatAdvanceRef = useRef<{ id: string; q: number; r: number } | null>(null)
  /** Final combat map + retreat marches still to play after loss FX. */
  const pendingCombatResultRef = useRef<{
    before: MapData
    final: MapData
    retreats: { id: string; step: 0 | 1; from: { q: number; r: number }; to: { q: number; r: number } }[]
  } | null>(null)
  /** After the last declared attack’s FX finish, pass play automatically. */
  const pendingEndTurnAfterCombatRef = useRef(false)
  const endPlayerTurnWithMapRef = useRef<(fromMap: MapData) => void>(() => {})
  const pendingMoveCommitRef = useRef<{
    id: string
    q: number
    r: number
    spent: number
    line: string
    badge: string | undefined
    mineHit: boolean
    path: { q: number; r: number }[]
    /** VI.16 organized withdrawal — regiment cannot attack today. */
    attacked?: boolean
    /** Combat retreat / advance — relocate without OP spend bookkeeping. */
    kind?: 'move' | 'retreat' | 'advance'
  } | null>(null)
  const [hover, setHover] = useState<{ q: number; r: number } | null>(null)
  /** Nearest free river edge while armed with pontoon. */
  const [pontoonEdgeHover, setPontoonEdgeHover] = useState<{ q: number; r: number } | null>(null)
  const [moveTrail, setMoveTrail] = useState<{ q: number; r: number }[]>([])
  const [moveTrailActive, setMoveTrailActive] = useState(false)
  const moveTrailRef = useRef<{ q: number; r: number }[]>([])
  const moveTrailActiveRef = useRef(false)
  const [widthInput, setWidthInput] = useState(String(initial.map.width))
  const [heightInput, setHeightInput] = useState(String(initial.map.height))
  const [status, setStatus] = useState(() => t('status.selectCounter'))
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
          const parsed = restoreMissingTargetCenters(parseMap(JSON.stringify(snapshot.map)))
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

  /** Last battle FX done → pass the turn (uses the committed post-combat map). */
  const finishCombatPresentation = useCallback(() => {
    if (!pendingEndTurnAfterCombatRef.current) return
    pendingEndTurnAfterCombatRef.current = false
    setMap((prev) => {
      queueMicrotask(() => endPlayerTurnWithMapRef.current(prev))
      return prev
    })
  }, [])

  const finishMoveAnim = useCallback(() => {
    const pending = pendingMoveCommitRef.current
    pendingMoveCommitRef.current = null
    if (!pending) {
      setMoveAnim(null)
      return
    }
    // Commit first so the destination cell is occupied before the march overlay drops.
    if (pending.kind === 'retreat') {
      setMap((prev) => ({
        ...prev,
        units: (prev.units ?? []).map((unit) =>
          unit.id === pending.id ? { ...unit, q: pending.q, r: pending.r } : unit,
        ),
      }))
      setMoveAnim(null)
      queueMicrotask(() => playNextCombatRetreatRef.current())
      return
    }
    if (pending.kind === 'advance') {
      setMap((prev) => {
        const unit = placedUnit(prev, pending.id)
        const next = !unit
          ? prev
          : {
              ...prev,
              units: (prev.units ?? []).map((row) =>
                row.id === pending.id ? { ...row, q: pending.q, r: pending.r } : row,
              ),
            }
        if (pendingEndTurnAfterCombatRef.current) {
          pendingEndTurnAfterCombatRef.current = false
          queueMicrotask(() => endPlayerTurnWithMapRef.current(next))
        }
        return next
      })
      setMoveAnim(null)
      setStatus(pending.badge ? `${pending.badge}: ${pending.line}` : pending.line)
      return
    }
    let flakNote = ''
    setMap((prev) => {
      const moved = recordPontoonUse(
        commitMove(
          prev,
          pending.id,
          pending.q,
          pending.r,
          pending.spent,
          pending.attacked ? { attacked: true } : undefined,
        ),
        pending.id,
        pending.path,
      )
      const afterMine = pending.mineHit
        ? resolveMineEntry(moved, pending.id, pending.q, pending.r).map
        : moved
      const intercepted = interceptStukaAfterMove(afterMine, pending.id)
      if (intercepted.notes.length) flakNote = ` · ${intercepted.notes.join(' · ')}`
      return intercepted.map
    })
    moveTrailRef.current = []
    moveTrailActiveRef.current = false
    setMoveTrail([])
    setMoveTrailActive(false)
    setMoveAnim(null)
    const base = pending.badge ? `${pending.badge}: ${pending.line}` : pending.line
    setStatus(`${base}${flakNote}`)
  }, [])

  const playNextCombatRetreatRef = useRef<() => void>(() => {})

  /** After combat loss FX (or immediately): march the winner onto the vacated hex. */
  const playCombatAdvance = useCallback(() => {
    const advance = pendingCombatAdvanceRef.current
    pendingCombatAdvanceRef.current = null
    if (!advance) {
      finishCombatPresentation()
      return
    }
    setMap((prev) => {
      const unit = placedUnit(prev, advance.id)
      if (!unit) {
        queueMicrotask(() => finishCombatPresentation())
        return prev
      }
      if (unit.q === advance.q && unit.r === advance.r) {
        queueMicrotask(() => finishCombatPresentation())
        return prev
      }
      if (unitOnHex(prev, advance.q, advance.r)) {
        queueMicrotask(() => finishCombatPresentation())
        return prev
      }
      const path = [
        { q: unit.q, r: unit.r },
        { q: advance.q, r: advance.r },
      ]
      const step: 0 | 1 = unit.step === 1 ? 1 : 0
      const def = unitById(unit.id)
      moveAnimNonceRef.current += 1
      const nonce = moveAnimNonceRef.current
      pendingMoveCommitRef.current = {
        id: unit.id,
        q: advance.q,
        r: advance.r,
        spent: unit.spent ?? 0,
        line: `advances to ${advance.q},${advance.r}`,
        badge: def?.badge,
        mineHit: false,
        path,
        kind: 'advance',
      }
      queueMicrotask(() => setMoveAnim({ id: unit.id, step, path, nonce }))
      return prev
    })
  }, [finishCombatPresentation])

  const playNextCombatRetreat = useCallback(() => {
    const pending = pendingCombatResultRef.current
    if (!pending) {
      playCombatAdvance()
      return
    }
    const next = pending.retreats.shift()
    if (!next) {
      const final = pending.final
      pendingCombatResultRef.current = null
      setMap(final)
      queueMicrotask(() => playCombatAdvance())
      return
    }
    const path = [next.from, next.to]
    moveAnimNonceRef.current += 1
    const nonce = moveAnimNonceRef.current
    pendingMoveCommitRef.current = {
      id: next.id,
      q: next.to.q,
      r: next.to.r,
      spent: 0,
      line: `retreats to ${next.to.q},${next.to.r}`,
      badge: unitById(next.id)?.badge,
      mineHit: false,
      path,
      kind: 'retreat',
    }
    setMoveAnim({ id: next.id, step: next.step, path, nonce })
  }, [playCombatAdvance])
  playNextCombatRetreatRef.current = playNextCombatRetreat

  const finishCasualtyAnim = useCallback(() => {
    // Brief hold on the last bleach / flip frame, then commit faces and start retreats.
    window.setTimeout(() => {
      const pending = pendingCombatResultRef.current
      if (pending) {
        setMap(mapBeforeRetreats(pending.before, pending.final))
      }
      setCasualtyAnims(null)
      playNextCombatRetreat()
    }, 220)
  }, [playNextCombatRetreat])

  const beginCombatPresentation = useCallback(
    (payload: {
      before: MapData
      after: MapData
      hits: CasualtyAnim[]
      notes: string[]
      advance: { id: string; q: number; r: number } | null
      endTurn?: boolean
    }) => {
      const retreats = retreatStepsAfterResolve(payload.before, payload.after)
      pendingCombatAdvanceRef.current = payload.advance
      pendingCombatResultRef.current = {
        before: payload.before,
        final: payload.after,
        retreats: [...retreats],
      }
      pendingEndTurnAfterCombatRef.current = !!payload.endTurn
      const hitLine = payload.hits
        .map((h) => {
          const badge = unitById(h.id)?.badge ?? h.id
          return h.kind === 'eliminate' ? `${badge} destroyed` : `${badge} reduced`
        })
        .join(' · ')
      setStatus(
        hitLine
          ? `Combat · ${hitLine}${payload.notes.length ? ` · ${payload.notes.join(' · ')}` : ''}`
          : `Combat · ${payload.notes.join(' · ')}`,
      )
      if (payload.hits.length) {
        // Keep the pre-hit board in React state — HexCanvas hides chips via casualtyLive
        // and plays bleach/flip on a frozen still (avoids a second full map commit).
        setCasualtyAnims(payload.hits)
        return
      }
      setMap(mapBeforeRetreats(payload.before, payload.after))
      playNextCombatRetreat()
    },
    [playNextCombatRetreat],
  )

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
      setUnitId(null)
      setTokenKind(null)
      if (!onMap) {
        setMoverId(null)
        setStatus(t('status.moveSelect'))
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
        const phase = turnPhaseOf(map)
        if (phase === 'combat') {
          if (combatMapHexPickRef.current?.(q, r)) return
          const left = pendingAttacks(map).length
          if (left) {
            setShowCombat(true)
            raiseAid('combat')
            setStatus(
              `Combat phase · resolve ${left} declared attack${left === 1 ? '' : 's'} before ending the turn`,
            )
          } else {
            setStatus('All attacks resolved · End turn to pass play')
          }
          return
        }
        if (
          phase === 'declaration' &&
          tokenKind &&
          tokenKind !== 'attack' &&
          tokenKind !== 'stuka'
        ) {
          setTokenKind('attack')
          setStatus('After movement only Attack or Stuka may be placed')
          return
        }
        if (tokenKind) {
          if (tokenKind === 'attack') {
            const occupant = unitOnHex(map, q, r)
            const phasing = activeSideOf(map)
            const occSide = occupant ? unitById(occupant.id)?.side : null
            // Pick the attacking chip first — ghost arrow aims from this unit.
            if (occupant && occSide === phasing) {
              setMoverId(occupant.id)
              const def = unitById(occupant.id)
              setStatus(
                def
                  ? t('status.attackArmed', { badge: def.badge })
                  : t('status.attackArm'),
              )
              return
            }
          }
          const result = placeOrToggleToken(
            map,
            tokenKind,
            q,
            r,
            true,
            tokenKind === 'pontoon' || tokenKind === 'stuka' || tokenKind === 'mines' ? pontoonEdgeHover : null,
            tokenKind === 'attack' ? moverId : null,
          )
          setMap(result.map)
          setStatus(result.message)
          // Illegal attacks never place — tip is on the gray arrow. Do not open combat here.
          if (tokenKind === 'attack') {
            setTokenKind('attack')
            setBoardMode('move')
            setShowTokens(false)
          }
          return
        }
        if (phase === 'declaration') {
          setTokenKind('attack')
          setBoardMode('move')
          setStatus(
            t('status.declareAttacks'),
          )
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
            const other = unitById(occupant.id)
            const phasing = activeSideOf(map)
            if (other && other.side !== phasing) {
              setUnitId(null)
              setStatus(
                `${sideLabel(phasing)} turn · cannot move ${sideLabel(other.side)} (End turn to pass)`,
              )
              return
            }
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
            setArmedStep(occupant.step === 1 ? 1 : 0)
            setStatus(
              def
                ? `${def.badge} ${def.name} at ${q},${r} · remove it from its division board`
                : 'Selected',
            )
            return
          }
          if (def?.perk === 'garrison' && !placedUnit(map, unitId) && getTerrain(map, q, r) !== 'town') {
            setStatus(`${def.badge} ${def.name} is a garrison · place it on a city hex`)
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
            setMoverId(null)
            setUnitId(onHex.id)
            setArmedStep(onHex.step === 1 ? 1 : 0)
            setShowDivisions(true)
            raiseAid('divisions')
            const picked = unitById(onHex.id)
            setStatus(
              picked
                ? `${picked.badge} ${picked.name} · manage it on its division board`
                : 'Open its division board to manage it',
            )
            return
          }
          setStatus(t('status.placePick'))
          return
        }
        const occupant = unitOnHex(map, q, r)
        if (occupant) {
          if (occupant.id === moverId) {
            setMoverId(null)
            moveTrailRef.current = []
            moveTrailActiveRef.current = false
            setMoveTrail([])
            setMoveTrailActive(false)
            setStatus(t('status.selectionCleared'))
            return
          }
          const occSide = unitById(occupant.id)?.side
          const phasing = activeSideOf(map)
          if (occSide && occSide !== phasing) {
            setStatus(
              `${sideLabel(phasing)} turn · cannot move ${sideLabel(occSide)} (End turn to pass)`,
            )
            return
          }
          const piece = placedUnit(map, occupant.id)
          setMoverId(occupant.id)
          // Clicking/hovering the counter is the start of a freshly drawn route.
          moveTrailRef.current = []
          moveTrailActiveRef.current = true
          setMoveTrail([])
          setMoveTrailActive(true)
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
          // Outside legal reach — clear selection (no “can't move here” nag).
          setMoverId(null)
          moveTrailRef.current = []
          moveTrailActiveRef.current = false
          setMoveTrail([])
          setMoveTrailActive(false)
          setStatus(t('status.selectionCleared'))
          return
        }
        // VI.17 — open the D6 panel; nothing is spent until the player resolves the die.
        if (dest.kind === 'risky') {
          setRiskyAttempt({ unitId: mover.id, q, r, cost: dest.cost })
          raiseAid('risky')
          const def = unitById(mover.id)
          setStatus(
            def
              ? `${def.badge}: risky withdrawal to ${q},${r} · ${dest.cost} OP · roll D6`
              : `Risky withdrawal · ${dest.cost} OP · roll D6`,
          )
          return
        }
        const trailEndsHere = moveTrailActive && moveTrail.length > 0 &&
          moveTrail[moveTrail.length - 1]!.q === q && moveTrail[moveTrail.length - 1]!.r === r
        // Illegal hand-drawn trail → cheapest auto path to the same hex (if legal).
        const guidedRoute = trailEndsHere
          ? planMoveTrail(map, mover, map.weather ?? 'sun', moveTrail, moveOpts)
          : null
        const steps = guidedRoute?.steps ?? pathSteps(plan, q, r)
        if (trailEndsHere && !guidedRoute && steps.length === 0) {
          setStatus('Drawn route is blocked or costs more OP; move the pointer back to shorten it')
          return
        }
        if (trailEndsHere && !guidedRoute) {
          moveTrailRef.current = []
          moveTrailActiveRef.current = false
          setMoveTrail([])
          setMoveTrailActive(false)
        }
        const moverSide = unitById(mover.id)?.side
        const mineStep = steps.find((step) =>
          (map.tokens ?? []).some((tok) =>
            tok.kind === 'mines' && tok.q === step.q && tok.r === step.r && (tok.ownerSide ?? 'loyal') !== moverSide,
          ),
        )
        const targetQ = mineStep?.q ?? q
        const targetR = mineStep?.r ?? r
        const moveCost = mineStep?.totalCost ?? guidedRoute?.cost ?? dest.cost
        const spent = (mover.spent ?? 0) + moveCost
        const mineHit = !!mineStep
        const guidedLine = guidedRoute
          ? `Drawn route ${guidedRoute.path.length - 1} hex${guidedRoute.path.length === 2 ? '' : 'es'} = ${guidedRoute.cost}. ${Math.max(0, plan.remaining - guidedRoute.cost)} left`
          : explainHex(plan, q, r)
        const line = mineHit ? `${guidedLine} · mines: 1 damage` : guidedLine
        const guidedStopIndex = guidedRoute
          ? guidedRoute.path.findIndex((cell) => cell.q === targetQ && cell.r === targetR)
          : -1
        const path = guidedRoute && guidedStopIndex >= 0
          ? guidedRoute.path.slice(0, guidedStopIndex + 1)
          : [{ q: mover.q, r: mover.r }, ...pathHexes(plan, targetQ, targetR)]
        const organized = pathUsedOrganizedWithdrawal(map, mover, path)
        const def = unitById(mover.id)
        if (mineHit) setMoveUndo([])
        else setMoveUndo((stack) =>
          [...stack, {
            id: mover.id,
            q: mover.q,
            r: mover.r,
            spent: mover.spent ?? 0,
            attacked: !!mover.attacked,
          }].slice(-40),
        )
        if (path.length <= 1) {
          let flakNote = ''
          setMap((prev) => {
            const moved = recordPontoonUse(
              commitMove(
                prev,
                mover.id,
                targetQ,
                targetR,
                spent,
                organized ? { attacked: true } : undefined,
              ),
              mover.id,
              path,
            )
            const afterMine = mineHit
              ? resolveMineEntry(moved, mover.id, targetQ, targetR).map
              : moved
            const intercepted = interceptStukaAfterMove(afterMine, mover.id)
            if (intercepted.notes.length) flakNote = ` · ${intercepted.notes.join(' · ')}`
            return intercepted.map
          })
          setStatus(def ? `${def.badge}: ${line}${flakNote}` : `${line}${flakNote}`)
          return
        }
        const step: 0 | 1 = mover.step === 1 ? 1 : 0
        setStatus(def ? `${def.badge} moving…` : 'Moving…')
        moveAnimNonceRef.current += 1
        pendingMoveCommitRef.current = {
          id: mover.id,
          q: targetQ,
          r: targetR,
          spent,
          line,
          badge: def?.badge,
          mineHit,
          path,
          attacked: organized,
        }
        setMoveAnim({ id: mover.id, step, path, nonce: moveAnimNonceRef.current })
        return
      }
      if (tokenKind) {
        const result = placeOrToggleToken(
          map,
          tokenKind,
          q,
          r,
          false,
          null,
          tokenKind === 'attack' ? moverId : null,
        )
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
          setStatus(def ? `${def.badge} returned to its division` : 'Returned to its division')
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
      moveTrail,
      moveTrailActive,
      moverId,
      raiseAid,
      sideKind,
      tokenKind,
      pontoonEdgeHover,
      boardMode,
      unitId,
    ],
  )

  const armUnit = useCallback(
    (id: string, step?: 0 | 1) => {
      const def = unitById(id)
      if ((map.eliminated ?? []).includes(id)) {
        setStatus(def ? `${def.badge} ${def.name}: permanently eliminated` : `${id}: permanently eliminated`)
        return
      }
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

  const dropUnitOnHex = useCallback(
    (id: string, q: number, r: number, step: 0 | 1) => {
      const def = unitById(id)
      if (!def) return
      if ((map.eliminated ?? []).includes(id)) {
        setStatus(`${def.badge} ${def.name}: permanently eliminated`)
        return
      }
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
      if (def.perk === 'garrison' && !was && getTerrain(map, q, r) !== 'town') {
        setStatus(`${def.badge} ${def.name} is a garrison · drop it on a city hex`)
        return
      }
      const next = placeUnit(map, id, q, r, step)
      const placed = placedUnit(next, id)
      if (!placed || placed.q !== q || placed.r !== r) {
        setStatus(`${def.badge} ${def.name} could not be placed at ${q},${r}`)
        return
      }
      setMap(next)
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
    setBoardMode('move')
    setTool((current) => (current === 'points' || current === 'cities' || current === 'bridges' ? 'paint' : current))
    const initialRoll = map.weatherFace == null ? rollMonthDie(campaignDateOf(map).month) : null
    setMap((prev) => {
      const withWeather = initialRoll ? setWeatherRoll(prev, initialRoll.weather, initialRoll.face) : prev
      const next = ensureActiveSide(withWeather)
      captureTurnStart(next)
      return next
    })
    const side = activeSideOf(map)
    setStatus(`${sideLabel(side)} turn${initialRoll ? ` · ${weatherLabel(initialRoll.weather)} (D${initialRoll.face})` : ''} · move, then Attack on an enemy hex`)
  }, [captureTurnStart, map, setOpenId])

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
    setShowCombat(false)
    setShowRules(false)
    setShowDivisions(false)
    setTokenKind(null)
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
    setMap((prev) =>
      commitMove(prev, snap.id, snap.q, snap.r, snap.spent, { attacked: snap.attacked }),
    )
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

  const endPlayerTurnWithMap = useCallback(
    (fromMap: MapData) => {
      if (dieBusy) return
      const result = endSideTurn(fromMap)
      if (result.kind === 'blocked') {
        setStatus(result.message)
        return
      }
      // Stack the board from the *start* of the turn that just ended.
      pushTurnUndoFromStart()
      setMoverId(null)
      setMoveUndo([])
      setShowCombat(false)
      setCombatOverlay(null)
      setTokenKind(null)
      setBoardMode('move')
      if (result.kind === 'side') {
        setMap(result.map)
        captureTurnStart(result.map)
        setStatus(result.message)
        return
      }
      // Full day finished → calendar + weather, then first side (already on result.map).
      const current = campaignDateOf(result.map)
      const next = nextCampaignDate(current)
      const landed = next ?? current
      const rolled = rollMonthDie(landed.month)
      const noteSuffix = result.notes.length ? ` · ${result.notes.join(', ')}` : ''
      const dated = next ? setCampaignDate(result.map, next) : result.map
      setMap(dated)
      setStatus(
        next
          ? `${result.message}. ${formatCampaignDate(landed)}. Rolling…${noteSuffix}`
          : `30 November · ${result.message}. Rolling…${noteSuffix}`,
      )
      runDieSpin(rolled, () => {
        setMap((prev) => {
          const withWeather = setWeatherRoll(prev, rolled.weather, rolled.face)
          captureTurnStart(withWeather)
          return withWeather
        })
        setStatus(
          next
            ? `${result.message}. ${formatCampaignDate(landed)}. ${weatherLabel(rolled.weather)}, face ${rolled.face}${noteSuffix}`
            : `30 November. ${weatherLabel(rolled.weather)}, face ${rolled.face}. Calendar stops · ${sideLabel(result.side)}${noteSuffix}`,
        )
      })
    },
    [captureTurnStart, dieBusy, pushTurnUndoFromStart, runDieSpin],
  )
  endPlayerTurnWithMapRef.current = endPlayerTurnWithMap

  const endPlayerTurn = useCallback(() => {
    endPlayerTurnWithMap(map)
  }, [endPlayerTurnWithMap, map])

  const undoTurn = useCallback(() => {
    if (dieBusy || moveBusy || casualtyAnims) return
    const snap = turnUndo[turnUndo.length - 1]
    if (!snap) return
    setTurnUndo((stack) => stack.slice(0, -1))
    const restored = cloneBoard(snap)
    setMap(restored)
    captureTurnStart(restored)
    setMoverId(null)
    setMoveUndo([])
    setMoveAnim(null)
    pendingMoveCommitRef.current = null
    setCasualtyAnims(null)
    pendingCombatResultRef.current = null
    pendingCombatAdvanceRef.current = null
    pendingEndTurnAfterCombatRef.current = false
    setShowCombat(false)
    setCombatOverlay(null)
    setTokenKind(null)
    setUnitId(null)
    setBoardMode('move')
    setStatus(`Turn undone · ${sideLabel(activeSideOf(restored))} · ${turnPhaseLabel(turnPhaseOf(restored))}`)
  }, [captureTurnStart, casualtyAnims, cloneBoard, dieBusy, moveBusy, turnUndo])

  const finishMovement = useCallback(() => {
    if (moveBusy || dieBusy) return
    const afterMove = setTurnPhase(map, 'declaration')
    setMoverId(null)
    setMoveUndo([])
    setUnitId(null)
    setShowTokens(false)
    // No adjacent fight possible → skip declaration and end this side.
    if (!hasDeclarableAttacks(afterMove)) {
      setTokenKind(null)
      setBoardMode('move')
      const result = endSideTurn(afterMove)
      if (result.kind === 'blocked') {
        setMap(afterMove)
        setStatus(result.message)
        return
      }
      pushTurnUndoFromStart()
      setShowCombat(false)
      setCombatOverlay(null)
      if (result.kind === 'side') {
        setMap(result.map)
        captureTurnStart(result.map)
        setStatus(`${result.message} · no attacks to declare`)
        return
      }
      const current = campaignDateOf(result.map)
      const next = nextCampaignDate(current)
      const landed = next ?? current
      const rolled = rollMonthDie(landed.month)
      const noteSuffix = result.notes.length ? ` · ${result.notes.join(', ')}` : ''
      const dated = next ? setCampaignDate(result.map, next) : result.map
      setMap(dated)
      setStatus(
        next
          ? `${result.message}. ${formatCampaignDate(landed)}. Rolling…${noteSuffix}`
          : `30 November · ${result.message}. Rolling…${noteSuffix}`,
      )
      runDieSpin(rolled, () => {
        setMap((prev) => {
          const withWeather = setWeatherRoll(prev, rolled.weather, rolled.face)
          captureTurnStart(withWeather)
          return withWeather
        })
        setStatus(
          next
            ? `${result.message}. ${formatCampaignDate(landed)}. ${weatherLabel(rolled.weather)}, face ${rolled.face}${noteSuffix}`
            : `30 November. ${weatherLabel(rolled.weather)}, face ${rolled.face}. Calendar stops · ${sideLabel(result.side)}${noteSuffix}`,
        )
      })
      return
    }
    // Attacks possible — stay on the map (Move), click enemies; do not open Mark.
    setMap(afterMove)
    setTokenKind('attack')
    setBoardMode('move')
    setStatus(
      t('status.declareAttacksSum'),
    )
  }, [captureTurnStart, dieBusy, map, moveBusy, pushTurnUndoFromStart, runDieSpin])

  /** No legal fight left — drop Attack marks and pass play (no Esc needed). */
  const skipDeclaredCombat = useCallback(() => {
    const cleared = cancelAllAttacks(map)
    setTokenKind(null)
    setShowCombat(false)
    setCombatOverlay(null)
    setShowTokens(false)
    endPlayerTurnWithMap(cleared)
  }, [endPlayerTurnWithMap, map])

  const startCombat = useCallback(() => {
    const warning = resolveReconWarnings(map)
    const workingMap = warning.map
    const attacks = pendingAttacks(workingMap)
    if (warning.notes.length) setMap(workingMap)
    if (!attacks.length) {
      if (warning.notes.length) {
        setStatus(`${warning.notes.join(' · ')} · no attacks remain; end the turn`)
        return
      }
      endPlayerTurn()
      return
    }
    if (shouldSkipDeclaredCombat(workingMap)) {
      skipDeclaredCombat()
      return
    }
    if (!canStartDeclaredCombat(workingMap)) {
      setShowCombat(true)
      raiseAid('combat')
      setStatus(
        'Fix or remove illegal Attack marks (need unique attackers and at least 1:3) before starting combat',
      )
      return
    }
    setMap(setTurnPhase(workingMap, 'combat'))
    setTokenKind(null)
    setBoardMode('move')
    setShowTokens(false)
    setShowCombat(true)
    raiseAid('combat')
    setStatus(`Combat phase · resolve ${attacks.length} declared attack${attacks.length === 1 ? '' : 's'}`)
  }, [endPlayerTurn, map, raiseAid, skipDeclaredCombat])

  const advanceTurnPhase = useCallback(() => {
    const phase = turnPhaseOf(map)
    const attacks = pendingAttacks(map)
    if (phase === 'movement') {
      finishMovement()
      return
    }
    if (phase === 'declaration') {
      if (!attacks.length) {
        endPlayerTurn()
        return
      }
      // All marks have attackers but none are legal — End turn without Esc.
      if (shouldSkipDeclaredCombat(map)) {
        skipDeclaredCombat()
        return
      }
      startCombat()
      return
    }
    if (attacks.length) {
      setShowCombat(true)
      raiseAid('combat')
      setStatus(`Combat phase · ${attacks.length} attack${attacks.length === 1 ? '' : 's'} still pending`)
      return
    }
    endPlayerTurn()
  }, [endPlayerTurn, finishMovement, map, raiseAid, skipDeclaredCombat, startCombat])

  const selectBoardMode = useCallback(
    (mode: PlayBoardMode) => {
      const phase = turnPhaseOf(map)
      if (phase === 'combat') {
        const left = pendingAttacks(map).length
        if (left) {
          setShowCombat(true)
          raiseAid('combat')
          setStatus('Combat phase · movement and setup tools are locked')
        } else {
          setStatus('All attacks resolved · End turn to pass play')
        }
        return
      }
      if (phase === 'declaration' && mode !== 'move') {
        setStatus(t('status.declarationClick'))
        return
      }
      setBoardMode(mode)
      setOpenId(null)
      if (mode === 'move') {
        if (phase === 'declaration') {
          setTokenKind('attack')
          setUnitId(null)
          setShowTokens(false)
          setStatus(
            t('status.declareAttacks'),
          )
          return
        }
        setTokenKind(null)
        setUnitId(null)
        setShowTokens(false)
        setStatus(t('status.moveSelect'))
        return
      }
      if (mode === 'place') {
        setTokenKind(null)
        setMoverId(null)
        setShowTokens(false)
        setShowDivisions(true)
        raiseAid('divisions')
        setStatus(t('status.placePick'))
        return
      }
    },
    [map, raiseAid, setOpenId, t],
  )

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
    setTurnUndo([])
    turnStartRef.current = null
    setArmedStep(0)
    setTokenKind(null)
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
    setMap((prev) => {
      const next = newGameMap(prev)
      captureTurnStart(next)
      return next
    })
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
    const corrected = restoreMissingTargetCenters(applyShippedBoardFixes(parsed))
    clearPlaySelection()
    captureTurnStart(corrected)
    setMap(corrected)
    applyMapAlignToState(corrected.mapAlign ?? loadAlignFromStorage(), {
      setAlign,
      setViewScale,
      setLayerMode,
      setGridOpacity,
      setViewportFit,
    })
    setAppMode('play')
    setShowStartMenu(false)
    setStatus(
      `Loaded game · ${label} · ${corrected.units?.length ?? 0} units · ${formatCampaignDate(campaignDateOf(corrected))}`,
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

  /**
   * Export terrain + rivers/bridges (+ calibration) as the shipped default board.
   * Save into the repo as `src/map/defaultBoard.json` so it is not lost.
   */
  async function handleSaveDefaultBoard() {
    const doc = mapWithAlign(map, align, viewScale, layerMode, gridOpacity, viewportFit)
    const board = boardOnlyMap(doc)
    const json = serializeMap(board)
    try {
      const where = await saveJsonToChosenFile(
        json,
        'defaultBoard.json',
        'München 1944 default board (JSON)',
      )
      if (!where) {
        setStatus('Save cancelled')
        return
      }
      const sides = board.sides?.length ?? 0
      const bridges = board.sides?.filter((s) => s.bridge).length ?? 0
      setStatus(
        `Default board exported · ${sides} sides · ${bridges} bridges · ${where} · put/replace src/map/defaultBoard.json`,
      )
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Could not export default board')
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

  /** Center marks are map calibration: persist them on the click that changes them. */
  function commitMarkedMap(next: MapData) {
    const normalized = normalizeCityCenterHexes(next)
    mapRef.current = normalized
    setMap(normalized)
    const doc = mapWithAlign(normalized, alignRef.current, viewScale, layerMode, gridOpacity, viewportFit)
    try {
      localStorage.setItem(STORAGE_KEY, serializeMap(doc))
      localStorage.setItem(ALIGN_STORAGE_KEY, JSON.stringify(doc.mapAlign))
    } catch {
      // The live edit still applies when browser storage is unavailable.
    }
    const snapshot: AdminGameSnapshot = {
      version: 1,
      map: doc,
      unitStats: getUnitStatOverrides(),
      savedAt: new Date().toISOString(),
    }
    adminSnapshotRef.current = snapshot
    publishAdminSnapshot(snapshot)
  }

  function placeCityCenter(local: CalibPoint) {
    const current = mapRef.current
    const near = (current.cityCenters ?? []).find(
      (point) => Math.hypot(point.x - local.x, point.y - local.y) <= 18,
    )
    if (near) {
      const cityCenters = (current.cityCenters ?? []).filter((point) => point !== near)
      commitMarkedMap({ ...current, cityCenters: cityCenters.length ? cityCenters : undefined })
      setStatus('City center removed and saved')
      return
    }
    const usedHexes = new Set((current.cityCenters ?? []).map((point) => `${point.q},${point.r}`))
    let closest: { q: number; r: number; distance: number } | null = null
    for (let r = 0; r < current.height; r += 1) {
      for (let q = 0; q < current.width; q += 1) {
        if (getTerrain(current, q, r) !== 'town') continue
        if (usedHexes.has(`${q},${r}`)) continue
        const point = axialToPixel(q, r, HEX_SIZE)
        const distance = Math.hypot(point.x - local.x, point.y - local.y)
        if (!closest || distance < closest.distance) closest = { q, r, distance }
      }
    }
    if (!closest) return
    commitMarkedMap({
      ...current,
      cityCenters: [...(current.cityCenters ?? []), { q: closest.q, r: closest.r, x: local.x, y: local.y }],
    })
    setStatus('City center saved immediately · it will remain after refresh')
  }

  function placeBridgeCenter(local: CalibPoint) {
    const current = mapRef.current
    const near = (current.bridgeCenters ?? []).find(
      (point) => Math.hypot(point.x - local.x, point.y - local.y) <= 18,
    )
    if (near) {
      const bridgeCenters = (current.bridgeCenters ?? []).filter((point) => point !== near)
      commitMarkedMap({ ...current, bridgeCenters: bridgeCenters.length ? bridgeCenters : undefined })
      setStatus('Bridge center removed and saved')
      return
    }
    let closest: { q: number; r: number; q2: number; r2: number; distance: number } | null = null
    for (const side of current.sides ?? []) {
      if (!side.bridge) continue
      const a = axialToPixel(side.q1, side.r1, HEX_SIZE)
      const b = axialToPixel(side.q2, side.r2, HEX_SIZE)
      const distance = Math.hypot((a.x + b.x) / 2 - local.x, (a.y + b.y) / 2 - local.y)
      if (!closest || distance < closest.distance) {
        closest = { q: side.q1, r: side.r1, q2: side.q2, r2: side.r2, distance }
      }
    }
    if (!closest) return
    const same = (point: { q: number; r: number; q2: number; r2: number }) =>
      (point.q === closest!.q && point.r === closest!.r && point.q2 === closest!.q2 && point.r2 === closest!.r2) ||
      (point.q === closest!.q2 && point.r === closest!.r2 && point.q2 === closest!.q && point.r2 === closest!.r)
    const rest = (current.bridgeCenters ?? []).filter((point) => !same(point))
    commitMarkedMap({ ...current, bridgeCenters: [...rest, { q: closest.q, r: closest.r, q2: closest.q2, r2: closest.r2, x: local.x, y: local.y }] })
    setStatus('Bridge center saved immediately · it will remain after refresh')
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
  const turnPhase = turnPhaseOf(map)
  const attackCount = pendingAttacks(map).length
  const declaredCombatReady = canStartDeclaredCombat(map)
  const skipDeclared = shouldSkipDeclaredCombat(map)
  const mover = moveMode && turnPhase === 'movement' && boardMode === 'move' && moverId ? placedUnit(map, moverId) : null
  const movePlan = useMemo(
    () => {
      // AP/OP definitions live outside map state; this revision invalidates the
      // memo immediately after the selected unit's persisted values are edited.
      void counterRevision
      return mover && !dieBusy ? planMove(map, mover, weather, moveOpts) : null
    },
    [counterRevision, dieBusy, map, moveOpts, mover, weather],
  )
  const guidedMoveRoute = useMemo(
    () => movePlan && mover && hover && moveTrailActive && moveTrail.length > 0 &&
      moveTrail[moveTrail.length - 1]!.q === hover.q && moveTrail[moveTrail.length - 1]!.r === hover.r
      ? planMoveTrail(map, mover, weather, moveTrail, moveOpts)
      : null,
    [hover, map, moveOpts, movePlan, moveTrail, moveTrailActive, mover, weather],
  )
  // Risky exits are single-click only — planMoveTrail always rejects them; keep auto path.
  const autoMovePath = useMemo(
    () => (movePlan && hover ? pathSteps(movePlan, hover.q, hover.r) : []),
    [hover, movePlan],
  )
  const movePath = useMemo(() => {
    if (guidedMoveRoute?.steps) return guidedMoveRoute.steps
    // Bad hand-drawn trail on a still-legal hex → show the same auto route as a plain hover.
    return autoMovePath
  }, [autoMovePath, guidedMoveRoute])
  const moveOverlay = useMemo(() => {
    if (!movePlan) return null
    // Red ZOC outline only where this mover can actually spend OP to enter.
    const reachable = new Set(movePlan.reach.map((cell) => `${cell.q},${cell.r}`))
    const zones = movePlan.zones.filter((zone) => reachable.has(`${zone.q},${zone.r}`))
    const blockedRaw =
      hover && movePath.length === 0 ? blockedHexHint(movePlan, hover.q, hover.r) : null
    // Friendly or enemy counter under the pointer: no rose wash / deny tip.
    const hoverKey = hover ? `${hover.q},${hover.r}` : ''
    const hoverOcc = hover ? unitOnHex(map, hover.q, hover.r) : null
    const occupiedQuiet = !!(
      hover &&
      (hoverOcc || movePlan.byKey.get(hoverKey)?.transit)
    )
    const blocked = occupiedQuiet ? null : blockedRaw
    const blockedAt =
      blocked && hover && !(hover.q === movePlan.origin.q && hover.r === movePlan.origin.r)
        ? { q: hover.q, r: hover.r }
        : null
    return {
      zones,
      reach: movePlan.reach,
      path: movePath,
      remaining: movePlan.remaining,
      weather: movePlan.weather,
      stopped: movePlan.stopped,
      blockedAt,
      blocked,
    }
  }, [hover, map, movePath, movePlan])
  const moveHint = guidedMoveRoute && movePlan
    ? `Drawn route: ${guidedMoveRoute.cost} OP, ${Math.max(0, movePlan.remaining - guidedMoveRoute.cost)} left`
    : movePlan && hover
      ? (() => {
          const occ = unitOnHex(map, hover.q, hover.r)
          const occSide = occ ? unitById(occ.id)?.side : null
          // Enemy hex — quiet (no “occupied / cannot move” status).
          if (occ && occSide !== activeSideOf(map)) return null
          const tip = explainHex(movePlan, hover.q, hover.r)
          // Quiet outside the green reach — no “Out of reach” status noise.
          return tip.startsWith('Out of reach') ? null : tip
        })()
      : null

  const tokenHint = useMemo(() => {
    // Panel chip hover (including gray/locked) uses the same float card.
    if (tokenPanelHover) {
      const def = tokenDef(tokenPanelHover.kind)
      if (!def) return null
      return {
        title: def.title,
        src: def.src,
        detail: tokenPanelHover.tip,
        ok: tokenPanelHover.ok,
      }
    }
    if (!hover) return null
    const under = unitOnHex(map, hover.q, hover.r)
    const underSide = under ? unitById(under.id)?.side : null
    const phasing = activeSideOf(map)
    const hoveringOwn = !!(under && underSide === phasing)
    const ownUnitPick = (unit: NonNullable<typeof under>) => {
      const def = unitById(unit.id)
      const step: 0 | 1 = unit.step === 1 ? 1 : 0
      const ability = unitAbilityI18n(def?.perk)
      return {
        id: unit.id,
        step,
        ap: unitAp(unit),
        op: unitRemaining(unit, map),
        badge: def?.badge ?? unit.id,
        name: def?.name ?? unit.id,
        formation: def?.formation ?? '',
        bonuses: [
          ...(ability ? [{
            badge: ability.badge,
            name: ability.name,
            effect: ability.effect,
            condition: ability.condition,
            cost: ability.cost,
            rules: t('route.rulesPp', { pages: ability.pages }),
          }] : []),
          ...characterUnitEffects(map, unit.id).map((effect) => ({
            badge: `${effect.active === true ? '★' : '☆'} ${effect.badge}`,
            name: effect.name,
            effect: characterBonusI18n(effect.characterId),
            condition: characterConditionI18n(effect.characterId),
            cost: effect.active === true
              ? t('route.charActive')
              : effect.active === false
                ? t('route.charInactive')
                : t('route.charLater'),
            rules: t('char.rulesPages'),
          })),
        ],
      }
    }

    // Armed mark + hex under pointer (same as movement card).
    if (tokenKind) {
      const def = tokenDef(tokenKind)
      if (!def) return null
      if (tokenKind === 'attack') {
        // Own chip: large face before arming / switching attacker.
        if (hoveringOwn && under) {
          return {
            title: def.title,
            src: def.src,
            detail: 'Click to arm, then aim at an enemy',
            ok: true,
            unitPick: ownUnitPick(under),
          }
        }
        // Enemy target: legal / blocked / cancel tip.
        if (!under || underSide === phasing) return null
        const aim = explainAttackAim(map, moverId, hover.q, hover.r)
        return {
          title: def.title,
          src: def.src,
          detail: aim.detail,
          ok: aim.ok,
          cancel: aim.cancel,
        }
      }
      const detail = explainArmedTokenHex(
        map,
        tokenKind,
        hover.q,
        hover.r,
        pontoonEdgeHover,
      )
      const ok =
        detail.startsWith('OK') ||
        detail.includes('click to start') ||
        detail.includes('click this edge') ||
        detail.includes('click to request') ||
        detail.startsWith('Cancel pontoon')
      return { title: def.title, src: def.src, detail, ok }
    }

    // Move / declaration: large face on own counters (select, armed, or switch ally).
    if (
      moveMode &&
      boardMode === 'move' &&
      !dieBusy &&
      hoveringOwn &&
      under &&
      (turnPhase === 'movement' || turnPhase === 'declaration')
    ) {
      const detail =
        under.id === moverId
          ? 'Click to clear selection'
          : moverId
            ? turnPhase === 'declaration'
              ? 'Click to switch attacker'
              : 'Click to select this regiment'
            : turnPhase === 'declaration'
              ? 'Click to arm attack'
              : 'Click to select, then hover a hex to move'
      return {
        title: 'Select',
        src: '',
        detail,
        ok: true,
        unitPick: ownUnitPick(under),
      }
    }
    return null
  }, [
    boardMode,
    dieBusy,
    hover,
    map,
    moveMode,
    moverId,
    pontoonEdgeHover,
    tokenKind,
    tokenPanelHover,
    turnPhase,
  ])

  const handleHover = useCallback((next: { q: number; r: number } | null) => {
    setHover(next)
    if (!mover || !next) {
      moveTrailRef.current = []
      moveTrailActiveRef.current = false
      setMoveTrail([])
      setMoveTrailActive(false)
      return
    }

    const isOrigin = next.q === mover.q && next.r === mover.r
    if (isOrigin) {
      const cancelledDrawnRoute = moveTrailActiveRef.current && moveTrailRef.current.length > 0
      // Returning along a drawn route to the counter cancels manual drawing and
      // restores normal automatic hover paths. Hovering the counter again later
      // starts a new hand-drawn route.
      moveTrailRef.current = []
      moveTrailActiveRef.current = !cancelledDrawnRoute
      setMoveTrail([])
      setMoveTrailActive(!cancelledDrawnRoute)
      return
    }
    const reachHere = movePlan?.reach.find((cell) => cell.q === next.q && cell.r === next.r)
    // Purple risky exits are one-click D6 attempts — never hand-draw onto them
    // (trail planning rejects them and the tip was flipping to “drawn blocked”).
    if (reachHere?.kind === 'risky') {
      if (moveTrailActiveRef.current || moveTrailRef.current.length > 0) {
        moveTrailRef.current = []
        moveTrailActiveRef.current = false
        setMoveTrail([])
        setMoveTrailActive(false)
      }
      return
    }
    if (!moveTrailActiveRef.current) return

    const reachable = !!reachHere
    const occupant = unitOnHex(map, next.q, next.r)
    const friendlyTransit = !!occupant && unitById(occupant.id)?.side === unitById(mover.id)?.side
    if (!reachable && !friendlyTransit) {
      // Leaving the highlighted movement area cancels manual drawing. The next
      // reachable hover is once again calculated by the automatic pathfinder.
      moveTrailRef.current = []
      moveTrailActiveRef.current = false
      setMoveTrail([])
      setMoveTrailActive(false)
      return
    }

    const route = [{ q: mover.q, r: mover.r }, ...moveTrailRef.current]
    const alreadyAt = route.findIndex((cell) => cell.q === next.q && cell.r === next.r)
    if (alreadyAt >= 0) {
      // Moving the pointer backwards trims every cell after the one revisited.
      const shortened = route.slice(1, alreadyAt + 1)
      moveTrailRef.current = shortened
      setMoveTrail(shortened)
      return
    }

    const last = route[route.length - 1]!
    if (oddqNeighbors(last.q, last.r).some((cell) => cell.q === next.q && cell.r === next.r)) {
      const extended = [...moveTrailRef.current, next]
      moveTrailRef.current = extended
      setMoveTrail(extended)
      return
    }

    // A very fast pointer can skip a cell; fall back to automatic preview until
    // it returns to the counter, rather than inventing an unwanted segment.
    moveTrailRef.current = []
    moveTrailActiveRef.current = false
    setMoveTrail([])
    setMoveTrailActive(false)
  }, [map, movePlan, mover])

  // Play shortcuts: Esc clears selection; Backspace undoes last step; Space advances the turn button.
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
        if (tokenKind) {
          e.preventDefault()
          setTokenKind(null)
          setStatus(t('status.selectionCleared'))
          return
        }
        if (unitId) {
          e.preventDefault()
          setUnitId(null)
          setStatus(boardMode === 'place' ? t('status.placeArm') : t('status.selectCounter'))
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
      // Space / N — turn button, unless battle console owns Space (roll / apply).
      if (
        (e.code === 'Space' || e.key === 'n' || e.key === 'N') &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        appMode === 'play'
      ) {
        if (showCombat && turnPhaseOf(map) === 'combat') return
        if (e.repeat || dieBusy || moveBusy) return
        if (campaignOver && sidesOnMap(map).length === 0) return
        e.preventDefault()
        advanceTurnPhase()
      }
    }

    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [
    advanceTurnPhase,
    appMode,
    boardMode,
    campaignOver,
    dieBusy,
    map,
    moveBusy,
    moveUndo.length,
    moverId,
    openId,
    showCombat,
    terrainPicker,
    tokenKind,
    undoMove,
    unitId,
  ])

  function assignCharacter(
    characterId: CharacterId,
    formation: string | null,
    inPlay = !!formation,
  ) {
    const character = characterById(characterId)
    setMap((prev) => {
      let rest = (prev.characters ?? []).filter((assignment) => assignment.characterId !== characterId)
      // The printed division card has one commander field. Assigning a new
      // division character replaces the previous card in that field.
      if (inPlay && formation && character?.attach === 'division') {
        rest = rest.filter((assignment) => {
          const assigned = characterById(assignment.characterId)
          return !(assignment.formation === formation && assigned?.attach === 'division')
        })
      }
      if (!inPlay) return { ...prev, characters: rest.length ? rest : undefined }
      return {
        ...prev,
        characters: [...rest, { characterId, ...(formation ? { formation } : {}) }],
      }
    })
    setStatus(
      inPlay && formation
        ? `${character?.name ?? characterId} → ${formation}`
        : inPlay
          ? `${character?.name ?? characterId} in play`
          : `${character?.name ?? characterId} removed from play`,
    )
  }

  return (
    <div className={`editor editor--${appMode}`}>
      <nav className="editor__nav" aria-label={appMode === 'play' ? t('nav.playToolbar') : t('nav.editToolbar')}>
        <NavMenu
          id="game"
          openId={openId}
          onOpenChange={setOpenId}
          label="München 1944"
          panelClassName="nav-menu__panel--game"
        >
          <section className="setup-section">
            <h3 className="setup-section__title">{t('nav.mode')}</h3>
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
                {t('nav.play')}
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
                {t('nav.edit')}
              </button>
            </div>
          </section>
          <section className="setup-section">
            <h3 className="setup-section__title">{t('nav.session')}</h3>
            <div className="nav-menu__row">
              <button
                type="button"
                className="nav-btn"
                disabled={dieBusy}
                title={t('nav.newTitle')}
                onClick={() => {
                  handleNewGame()
                  closeMenu()
                }}
              >
                {t('nav.new')}
              </button>
              <button
                type="button"
                className="nav-btn"
                disabled={dieBusy}
                title={t('nav.saveTitle')}
                onClick={() => {
                  closeMenu()
                  void handleSaveGame()
                }}
              >
                {t('nav.save')}
              </button>
              <button
                type="button"
                className="nav-btn"
                disabled={dieBusy}
                title={t('nav.loadTitle')}
                onClick={() => {
                  closeMenu()
                  handleLoadGame()
                }}
              >
                {t('nav.load')}
              </button>
            </div>
          </section>
        </NavMenu>
        <LanguageToggle />

        {appMode === 'play' ? (
          <>
            <div className="play-board-modes" role="group" aria-label={t('nav.boardMode')}>
              {(
                [
                  ['move', 'nav.move'],
                  ['place', 'nav.place'],
                ] as const
              ).map(([id, labelKey]) => (
                <button
                  key={id}
                  type="button"
                  className={`nav-btn${boardMode === id ? ' is-active' : ''}`}
                  onClick={() => selectBoardMode(id)}
                  disabled={
                    turnPhase === 'combat' ||
                    (turnPhase === 'declaration' && id !== 'move')
                  }
                  aria-pressed={boardMode === id}
                  title={
                    id === 'move'
                      ? turnPhase === 'declaration'
                        ? t('nav.moveDeclareTitle')
                        : t('nav.moveTitle')
                      : t('nav.placeTitle')
                  }
                >
                  {t(labelKey)}
                </button>
              ))}
            </div>

            <div className="editor__nav-spacer" />

            <div className="play-turn-cluster" role="group" aria-label={t('nav.turn')}>
              {(() => {
                const active = activeSideOf(map)
                const sideTone = SIDE_COLORS[active]
                return (
                  <span
                    className="nav-btn nav-btn--turn play-phase-chip"
                    style={{ '--play-side-fill': sideTone.fill } as CSSProperties}
                    title={`${turnPhaseLabel(turnPhase)} · next: ${sidesOnMap(map).map(sideLabel).join(' → ') || '—'}`}
                    aria-label={`${sideLabel(active)} · ${turnPhaseLabel(turnPhase)}`}
                  >
                    <span className="play-phase-chip__swatch" aria-hidden />
                    {sideLabel(active)}
                  </span>
                )
              })()}

              <button
                type="button"
                className="nav-btn nav-btn--turn"
                onClick={advanceTurnPhase}
                disabled={dieBusy || moveBusy || (campaignOver && sidesOnMap(map).length === 0)}
                title={
                  (turnPhase === 'movement'
                    ? t('nav.finishMovementTitle')
                    : turnPhase === 'declaration' && attackCount > 0 && declaredCombatReady
                      ? t('nav.startCombatTitle')
                      : turnPhase === 'declaration' && skipDeclared
                        ? t('nav.skipIllegalTitle')
                        : turnPhase === 'declaration' && attackCount > 0
                          ? t('nav.assignAttackersTitle')
                          : turnPhase === 'combat' && attackCount > 0
                            ? t('nav.openCombatTitle')
                            : t('nav.endTurnTitle')) + ' · Space'
                }
              >
                {turnPhase === 'movement'
                  ? t('nav.finishMovement')
                  : turnPhase === 'declaration' && attackCount > 0 && declaredCombatReady
                    ? t('nav.startCombat', { n: attackCount })
                    : turnPhase === 'declaration' && skipDeclared
                      ? t('nav.endTurn')
                      : turnPhase === 'combat' && attackCount > 0
                        ? t('nav.combatCount', { n: attackCount })
                        : turnPhase === 'declaration' && attackCount > 0
                          ? t('nav.startCombat', { n: attackCount })
                          : t('nav.endTurn')}
              </button>

              <button
                type="button"
                className="nav-btn nav-btn--turn nav-btn--undo-turn"
                onClick={undoTurn}
                disabled={
                  dieBusy || moveBusy || !!casualtyAnims || turnUndo.length === 0
                }
                title={t('nav.undoTurn')}
                aria-label={t('nav.undoTurn')}
              >
                <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
                  <path
                    d="M3.2 4.2H8a3.3 3.3 0 1 1 0 6.6H5.2"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M5.2 1.8 2.4 4.2 5.2 6.6"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </div>

            <div className="editor__nav-spacer" />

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
              title={t('nav.turnDateTitle')}
            >
              <span className="nav-menu__label">{t('nav.turn')}</span>
              <span className="nav-menu__summary">
                {formatCampaignShort(campaignDate)} · {weatherLabel(weather)}
              </span>
            </button>

            <NavMenu
              id="aids"
              openId={openId}
              onOpenChange={setOpenId}
              label={t('nav.aids')}
              summary={
                [
                  showRules && t('nav.rules'),
                  showCrt && t('nav.crt'),
                  showCombat && t('nav.combat'),
                  showDivisions && t('nav.divisions'),
                  showCalendar && calendarFocusWeather && t('nav.weatherTable'),
                ]
                  .filter(Boolean)
                  .join(' · ') || t('nav.aidsRefs')
              }
              accent={
                showRules ||
                showCrt ||
                showCombat ||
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
                  {t('nav.rules')}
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
                  {t('nav.crt')}
                </button>
                <button
                  type="button"
                  className={`nav-btn${showCombat ? ' is-active' : ''}`}
                  onClick={() => {
                    if (!showCombat && pendingAttacks(map).length === 0) {
                      setStatus(
                        turnPhaseOf(map) === 'combat'
                          ? t('status.allResolved')
                          : t('status.noDeclared'),
                      )
                      return
                    }
                    setShowCombat((o) => !o)
                    if (!showCombat) raiseAid('combat')
                    setOpenId(null)
                  }}
                >
                  {t('nav.combat')}
                </button>
                <button
                  type="button"
                  className={`nav-btn${showDivisions ? ' is-active' : ''}`}
                  onClick={() => {
                    setShowDivisions((o) => !o)
                    if (!showDivisions) {
                      raiseAid('divisions')
                    }
                    setOpenId(null)
                  }}
                >
                  {t('nav.divisions')}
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
                  {t('nav.weatherTable')}
                </button>
              </div>
              <p className="nav-menu__hint">{t('nav.aidsHint')}</p>
            </NavMenu>
          </>
        ) : (
          <>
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
                    className="file-controls__primary"
                    onClick={() => {
                      closeMenu()
                      void handleSaveDefaultBoard()
                    }}
                    title="Export terrain + rivers/bridges. Save as src/map/defaultBoard.json in the project"
                  >
                    Save default board…
                  </button>
                  <button
                    type="button"
                    onClick={() => runAndClose(handleLoadDefaultBoard)}
                    title="Restore the shipped marked board (terrain, rivers, bridges)"
                  >
                    Load default board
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
        {(appMode === 'play' || appMode === 'edit') ? (
          <TokenTray
            map={map}
            armed={tokenKind}
            turnPhase={appMode === 'play' ? turnPhase : undefined}
            activeSide={appMode === 'play' ? activeSideOf(map) : undefined}
            focusUnitId={moverId}
            onArm={(kind) => {
              setTokenKind(kind)
              setTokenPanelHover(null)
              if (kind) {
                setBoardMode('move')
                setUnitId(null)
                setSideKind(null)
                setShowTokens(false)
                setStatus(tokenArmInfo(map, kind, turnPhaseOf(map), moverId).tip)
              } else {
                setStatus('Move. Select a counter, or pick a mark on the left tray')
              }
            }}
            onBlocked={(_kind, reason) => setStatus(reason)}
            onTip={(info) => {
              setTokenPanelHover(info)
              if (info) setStatus(info.tip)
            }}
          />
        ) : null}
        {appMode === 'play' && showCalendar ? (
          <FloatingAid
            label={t('aid.calendar')}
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
                    `Date: ${formatCampaignDate(next)}. ${weatherLabel(rolled.weather)}, face ${rolled.face}`,
                  )
                })
              }}
              onRoll={() => {
                if (dieBusy) return
                const rolled = rollMonthDie(campaignDate.month)
                setStatus('Rolling…')
                runDieSpin(rolled, () => {
                  setMap((prev) => setWeatherRoll(prev, rolled.weather, rolled.face))
                  setStatus(`Die: ${weatherLabel(rolled.weather)}, face ${rolled.face}`)
                })
              }}
              onFace={(face) => {
                if (dieBusy) return
                const kind = WEATHER_DICE[campaignDate.month][face - 1]!
                setMap((prev) => setWeatherRoll(prev, kind, face))
                setStatus(`Die: ${weatherLabel(kind)}, face ${face}`)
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
            label={t('aid.weather')}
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
            label={t('aid.crt')}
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
        {appMode === 'play' && showCombat ? (
          <FloatingAid
            label={t('aid.combat')}
            zIndex={aidZ('combat')}
            initial={{
              x: typeof window !== 'undefined' ? Math.max(12, window.innerWidth - 458) : 760,
              y: 8,
            }}
            width={438}
            onRaise={() => raiseAid('combat')}
          >
            <CombatSheet
              map={map}
              onMap={setMap}
              onStatus={setStatus}
              onOverlay={setCombatOverlay}
              onMapHexPick={(handler) => {
                combatMapHexPickRef.current = handler
              }}
              onCombatResolved={beginCombatPresentation}
              onSkipCombat={skipDeclaredCombat}
              onClose={() => setShowCombat(false)}
            />
          </FloatingAid>
        ) : null}
        {appMode === 'play' && riskyAttempt ? (
          <FloatingAid
            label={t('aid.risky')}
            zIndex={aidZ('risky')}
            initial={{
              x: typeof window !== 'undefined' ? Math.max(12, window.innerWidth - 420) : 720,
              y: 120,
            }}
            width={380}
            onRaise={() => raiseAid('risky')}
          >
            <RiskySheet
              attempt={riskyAttempt}
              onResolve={(die) => {
                const unit = placedUnit(map, riskyAttempt.unitId)
                if (!unit) return { error: 'Regiment is gone' }
                const result = resolveRiskyWithdrawal(
                  map,
                  unit,
                  { q: riskyAttempt.q, r: riskyAttempt.r },
                  die,
                  moveOpts,
                )
                if ('error' in result) {
                  setStatus(result.error)
                  return result
                }
                setMoveUndo([])
                moveTrailRef.current = []
                moveTrailActiveRef.current = false
                setMoveTrail([])
                setMoveTrailActive(false)
                setMap(result.map)
                const badge = unitById(riskyAttempt.unitId)?.badge
                setStatus(badge ? `${badge}: ${result.notes.join(' · ')}` : result.notes.join(' · '))
                return result
              }}
              onClose={() => setRiskyAttempt(null)}
            />
          </FloatingAid>
        ) : null}
        {appMode === 'play' && showRules ? (
          <FloatingAid
            label={t('aid.rules')}
            zIndex={aidZ('rules')}
            initial={{ x: 48, y: 24 }}
            width={440}
            onRaise={() => raiseAid('rules')}
          >
            <RulesSheet onClose={() => setShowRules(false)} />
          </FloatingAid>
        ) : null}
        {appMode === 'play' && showDivisions ? (
          <FloatingAid
            label={t('aid.divisions')}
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
              map={map}
              armedUnitId={unitId}
              onArmUnit={(id, step) => {
                armUnit(id, step)
                setBoardMode('place')
                setTokenKind(null)
              }}
              onRemoveUnit={(id) => {
                setMap((previous) => {
                  const gear = previous.gear
                  const next = removeUnit(previous, id)
                  return gear?.length ? { ...next, gear } : next
                })
                if (unitId === id) setUnitId(null)
                if (moverId === id) setMoverId(null)
                const def = unitById(id)
                setStatus(`${def?.badge ?? id} returned from map to division`)
              }}
              onAssignCharacter={assignCharacter}
              onAssignGear={(tokenId, targetUnitId, slot, gearId) => {
                const result = assignGearToSlot(map, tokenId, targetUnitId, slot, gearId)
                setMap(result.map)
                setStatus(result.message)
              }}
              onRemoveGear={(gearId) => {
                const result = removeGearById(map, gearId)
                setMap(result.map)
                setStatus(result.message)
              }}
              onClose={() => setShowDivisions(false)}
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
          {appMode === 'edit' ? (
            <button
              type="button"
              className={`nav-btn${tool === 'cities' ? ' is-active' : ''}`}
              aria-pressed={tool === 'cities'}
              title="Place a red point at the visual center of each printed city"
              onClick={() => {
                setTool((current) => current === 'cities' ? 'paint' : 'cities')
                setLayerMode('map')
                setStatus('City centers: click the visual center of each city; click a red point to remove it')
              }}
            >
              Cities
            </button>
          ) : null}
          {appMode === 'edit' ? (
            <button
              type="button"
              className={`nav-btn${tool === 'bridges' ? ' is-active' : ''}`}
              aria-pressed={tool === 'bridges'}
              title="Place a blue point at the visual center of each printed bridge symbol"
              onClick={() => {
                setTool((current) => current === 'bridges' ? 'paint' : 'bridges')
                setLayerMode('map')
                setStatus('Bridge centers: click the middle of each bridge symbol; click a blue point to remove it')
              }}
            >
              Bridges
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
          onHover={(hex) => {
            handleHover(hex)
            if (!hex || !tokenKind || !['pontoon', 'stuka', 'mines'].includes(tokenKind)) {
              setPontoonEdgeHover(null)
            }
          }}
          onPaint={paint}
          riverEdgePick={appMode === 'play' && (tokenKind === 'pontoon' || tokenKind === 'stuka' || tokenKind === 'mines')}
          onRiverEdgeHover={setPontoonEdgeHover}
          armedTokenKind={appMode === 'play' || appMode === 'edit' ? tokenKind : null}
          tokenHint={tokenHint}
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
          onCityCenter={placeCityCenter}
          onBridgeCenter={placeBridgeCenter}
          sideAnchor={sideAnchor}
          sideMode={sideKind != null}
          sideKind={sideKind}
          sideHover={sideHover}
          onSideHover={onSideHover}
          onSideEdge={onSideEdge}
          unitMode={unitId != null}
          armedUnitId={moveMode ? moverId ?? unitId : unitId}
          moveMode={moveMode}
          moveOverlay={moveBusy || tokenKind ? null : moveOverlay}
          combatOverlay={combatOverlay}
          moveAnim={moveAnim}
          onMoveAnimComplete={finishMoveAnim}
          casualtyAnims={casualtyAnims}
          onCasualtyAnimComplete={finishCasualtyAnim}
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
            <p className="start-menu__lead">{t('start.lead')}</p>
            <div className="start-menu__actions">
              <button type="button" className="start-menu__btn start-menu__btn--primary" onClick={handleStartMenuNew}>
                {t('start.new')}
              </button>
              <button type="button" className="start-menu__btn" onClick={handleStartMenuLoad}>
                {t('start.load')}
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
        {appMode === 'play' ? t('status.play') : t('status.edit')}
        {` · ${status}`}
        {` · ${formatCampaignDate(campaignDate)}`}
        {` · ${formatGridSize(map)}`}
        {` · ${(viewScale * 100).toFixed(0)}%`}
        {appMode === 'edit' && sideKind ? ` · ${HEX_SIDE_LABELS[sideKind]}` : ''}
        {appMode === 'edit' && sideAnchor ? ` · hex ${sideAnchor.q},${sideAnchor.r}` : ''}
        {appMode === 'edit' && sideHover ? ` · side with ${sideHover.q},${sideHover.r}` : ''}
        {unitId ? ` · ${unitById(unitId)?.badge ?? unitId}${armedStep === 1 ? ' reduced' : ''}` : ''}
        {appMode === 'play' ? ` · ${weatherLabel(weather)}` : ''}
        {mover && movePlan ? ` · ${unitById(mover.id)?.badge ?? mover.id} ${movePlan.remaining}/${movePlan.op}` : ''}
        {tokenKind && hover && !(tokenKind === 'attack' && hoverPieceDef?.side === activeSideOf(map))
          ? ` · ${explainArmedTokenHex(map, tokenKind, hover.q, hover.r, pontoonEdgeHover, tokenKind === 'attack' ? moverId : null)}`
          : moveHint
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
  const corrected = restoreMissingTargetCenters(applyShippedBoardFixes(parsed))
  const persist = corrected.mapAlign ?? loadAlignFromStorage()
  if (!persist) return { ...fallback, map: corrected }
  const viewportFit = frameOnOpen(persist.viewportFit)
  return {
    map: corrected,
    align: alignFromPersist(persist),
    viewZoom:
      viewportFit === 'free' && persist.viewZoom !== undefined
        ? clampViewZoom(persist.viewZoom)
        : 1,
    viewportFit,
    layerMode: 'map' as MapLayerMode,
    gridOpacity: persist.gridOpacity ?? 0.45,
  }
}

function bundledDefaultMap(): MapData {
  return applyShippedBoardFixes(parseMap(JSON.stringify(bundledDefaultBoard)))
}

/** Prefer a free town near the red mark; do not jump across the board to a distant city. */
const CITY_CENTER_HEX_SNAP = HEX_SIZE * 1.35

/** Give every visual city center its own town hex; older edits could reuse one hex. */
function normalizeCityCenterHexes(map: MapData): MapData {
  if (!map.cityCenters?.length) return map
  const used = new Set<string>()
  let next = map
  let changed = false
  const cityCenters = map.cityCenters.map((center) => {
    const towns: { q: number; r: number; distance: number }[] = []
    const nearHexes: { q: number; r: number; distance: number }[] = []
    for (let r = 0; r < next.height; r += 1) {
      for (let q = 0; q < next.width; q += 1) {
        const point = axialToPixel(q, r, HEX_SIZE)
        const distance = Math.hypot(point.x - center.x, point.y - center.y)
        nearHexes.push({ q, r, distance })
        if (getTerrain(next, q, r) === 'town') towns.push({ q, r, distance })
      }
    }
    towns.sort((a, b) => a.distance - b.distance)
    nearHexes.sort((a, b) => a.distance - b.distance)
    let target =
      towns.find(
        (candidate) =>
          !used.has(`${candidate.q},${candidate.r}`) && candidate.distance <= CITY_CENTER_HEX_SNAP,
      ) ?? null
    if (!target) {
      // Old saves may mark two cities on one hex and lack a local town tile (e.g. Gausberg).
      const promote = nearHexes.find(
        (candidate) =>
          !used.has(`${candidate.q},${candidate.r}`) && candidate.distance <= CITY_CENTER_HEX_SNAP,
      )
      if (promote) {
        next = setTerrain(next, promote.q, promote.r, 'town')
        target = promote
      }
    }
    if (!target) {
      target = towns.find((candidate) => !used.has(`${candidate.q},${candidate.r}`)) ?? null
    }
    if (!target) return center
    used.add(`${target.q},${target.r}`)
    if (target.q === center.q && target.r === center.r) return center
    changed = true
    return { ...center, q: target.q, r: target.r }
  })
  if (!changed && next === map) return map
  return { ...next, cityCenters }
}

/**
 * Keep current play state, but always re-apply the shipped city/bridge marks and
 * any missing river/bridge sides. Production saves often dropped bridgeCenters.
 */
function restoreMissingTargetCenters(map: MapData): MapData {
  const shipped = bundledDefaultMap()
  const sideKey = (side: { q1: number; r1: number; q2: number; r2: number }) => {
    const a = `${side.q1},${side.r1}`
    const b = `${side.q2},${side.r2}`
    return a < b ? `${a}|${b}` : `${b}|${a}`
  }
  const sidesByKey = new Map((map.sides ?? []).map((side) => [sideKey(side), { ...side }]))
  for (const side of shipped.sides ?? []) {
    const key = sideKey(side)
    const current = sidesByKey.get(key)
    if (!current) {
      sidesByKey.set(key, { ...side })
      continue
    }
    sidesByKey.set(key, {
      ...current,
      river: current.river || side.river,
      bridge: current.bridge || side.bridge,
    })
  }
  const sides = [...sidesByKey.values()]
  return normalizeCityCenterHexes({
    ...map,
    tiles: map.tiles?.length === shipped.tiles.length ? map.tiles.map((tile, i) => {
      // Prefer shipped town hexes so city marks always have a valid service hex.
      return shipped.tiles[i] === 'town' ? 'town' : tile
    }) : map.tiles,
    ...(sides.length ? { sides } : {}),
    // Marks are board calibration, not play state — always use the shipped set.
    cityCenters: shipped.cityCenters,
    bridgeCenters: shipped.bridgeCenters,
  })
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
    viewportFit: 'width' as ViewportFitMode,
    layerMode: 'map' as MapLayerMode,
    gridOpacity: 0.45,
  }

  // Board from autosave, always as a fresh game — New/Load chosen on the start overlay.
  try {
    const raw = localStorage.getItem(STORAGE_KEY) ?? readGameSaveFromStorage()
    if (raw) {
      const parsed = restoreMissingTargetCenters(parseMap(raw))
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
      layerMode: 'map' as MapLayerMode,
      gridOpacity: alignOnly.gridOpacity ?? 0.45,
    }
  }

  return documentFromParsed(fallback.map, fallback)
}
