import {
  DEFAULT_MAP_HEIGHT,
  DEFAULT_MAP_WIDTH,
  MAX_MAP_SIZE,
  MIN_MAP_SIZE,
  type CampaignDate,
  type MapAlignPersist,
  TERRAINS,
  type HexSide,
  type HexSideKind,
  type CharacterAssignment,
  type MapData,
  type MapToken,
  type MapWeather,
  type PlacedUnit,
  type Terrain,
  type TokenKind,
  type TurnPhase,
  type UnitGear,
  type ViewportFitMode,
} from './types'
import { isEquipmentId } from '../../game/equipment'
import { isCampaignStart, isValidCampaignDate, type DieFace } from '../../game/calendar'
import { unitById, type Side } from '../../game/roster'

const MAP_SIDES = new Set<Side>(['free', 'loyal', 'bears', 'fenrir'])
const TURN_PHASES = new Set<TurnPhase>(['movement', 'declaration', 'combat'])

function parseActiveSide(raw: unknown): Side | undefined {
  return typeof raw === 'string' && MAP_SIDES.has(raw as Side) ? (raw as Side) : undefined
}

function parseTurnPhase(raw: unknown): TurnPhase | undefined {
  return typeof raw === 'string' && TURN_PHASES.has(raw as TurnPhase)
    ? (raw as TurnPhase)
    : undefined
}
import { oddqNeighbors } from '../../hex/math'

const LAYER_MODES = new Set(['both', 'map', 'grid'])
const VIEWPORT_FITS = new Set<ViewportFitMode>(['contain', 'width', 'free'])

/** Parse optional `mapAlign` / `underlay` block from a map JSON object. */
export function parseMapAlign(raw: unknown): MapAlignPersist | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  const offsetX = Number(obj.offsetX)
  const offsetY = Number(obj.offsetY)
  // Prefer scaleX/scaleY; fall back to legacy uniform `scale`.
  const legacyScale = obj.scale !== undefined ? Number(obj.scale) : NaN
  const scaleX = obj.scaleX !== undefined ? Number(obj.scaleX) : legacyScale
  const scaleY = obj.scaleY !== undefined ? Number(obj.scaleY) : legacyScale
  if (![scaleX, scaleY, offsetX, offsetY].every(Number.isFinite)) return undefined

  const fitWidth = obj.fitWidth === undefined ? true : Boolean(obj.fitWidth)
  const result: MapAlignPersist = { scaleX, scaleY, offsetX, offsetY, fitWidth }

  if (obj.shearX !== undefined) {
    const shearX = Number(obj.shearX)
    if (Number.isFinite(shearX)) result.shearX = shearX
  }
  if (obj.shearY !== undefined) {
    const shearY = Number(obj.shearY)
    if (Number.isFinite(shearY)) result.shearY = shearY
  }
  if (Array.isArray(obj.perspective) && obj.perspective.length === 9) {
    const perspective = obj.perspective.map(Number)
    if (perspective.every(Number.isFinite)) result.perspective = perspective
  }
  if (Array.isArray(obj.perspectiveInv) && obj.perspectiveInv.length === 9) {
    const perspectiveInv = obj.perspectiveInv.map(Number)
    if (perspectiveInv.every(Number.isFinite)) result.perspectiveInv = perspectiveInv
  }
  if (obj.warpMesh && typeof obj.warpMesh === 'object') {
    const wm = obj.warpMesh as Record<string, unknown>
    const cols = Number(wm.cols)
    const rows = Number(wm.rows)
    if (
      Number.isFinite(cols) &&
      Number.isFinite(rows) &&
      cols >= 2 &&
      rows >= 2 &&
      Array.isArray(wm.src) &&
      Array.isArray(wm.dst) &&
      wm.src.length >= cols * rows * 2 &&
      wm.dst.length >= cols * rows * 2
    ) {
      result.warpMesh = {
        cols,
        rows,
        src: (wm.src as unknown[]).map(Number),
        dst: (wm.dst as unknown[]).map(Number),
      }
    }
  }

  if (obj.viewZoom !== undefined) {
    const viewZoom = Number(obj.viewZoom)
    if (Number.isFinite(viewZoom)) result.viewZoom = viewZoom
  }
  if (typeof obj.viewportFit === 'string' && VIEWPORT_FITS.has(obj.viewportFit as ViewportFitMode)) {
    result.viewportFit = obj.viewportFit as ViewportFitMode
  }
  if (typeof obj.layerMode === 'string' && LAYER_MODES.has(obj.layerMode)) {
    result.layerMode = obj.layerMode as MapAlignPersist['layerMode']
  }
  if (obj.gridOpacity !== undefined) {
    const gridOpacity = Number(obj.gridOpacity)
    if (Number.isFinite(gridOpacity)) {
      result.gridOpacity = Math.min(1, Math.max(0, gridOpacity))
    }
  }
  return result
}

export function createEmptyMap(
  width = DEFAULT_MAP_WIDTH,
  height = DEFAULT_MAP_HEIGHT,
): MapData {
  const w = clampSize(width)
  const h = clampSize(height)
  return {
    version: 1,
    width: w,
    height: h,
    tiles: Array.from({ length: w * h }, () => 'field' as Terrain),
  }
}

export function clampSize(n: number): number {
  return Math.min(MAX_MAP_SIZE, Math.max(MIN_MAP_SIZE, Math.round(n)))
}

/**
 * Suggest odd-q W×H so the hex field aspect matches the underlay sheet
 * (fit-width calibration can then cover the whole leaf).
 *
 * Flat-top span (size units): horiz ≈ 1.5*(cols−1)+2, vert ≈ √3*((rows−1)+0.5)+2.
 */
export function suggestGridSizeForUnderlay(
  imageWidth: number,
  imageHeight: number,
  preferredCols = DEFAULT_MAP_WIDTH,
): { width: number; height: number } {
  if (!(imageWidth > 0) || !(imageHeight > 0)) {
    return { width: DEFAULT_MAP_WIDTH, height: DEFAULT_MAP_HEIGHT }
  }
  const cols = clampSize(preferredCols)
  const targetAspect = imageWidth / imageHeight
  const horizSpan = 1.5 * (cols - 1) + 2
  const vertSpan = horizSpan / targetAspect
  const oddBump = cols > 1 ? 0.5 : 0
  const rows = Math.round((vertSpan - 2) / Math.sqrt(3) - oddBump + 1)
  return { width: cols, height: clampSize(rows) }
}

export function tileIndex(map: MapData, q: number, r: number): number {
  return r * map.width + q
}

export function inBounds(map: MapData, q: number, r: number): boolean {
  return q >= 0 && r >= 0 && q < map.width && r < map.height
}

export function getTerrain(map: MapData, q: number, r: number): Terrain | null {
  if (!inBounds(map, q, r)) return null
  return map.tiles[tileIndex(map, q, r)] ?? null
}

export function setTerrain(map: MapData, q: number, r: number, terrain: Terrain): MapData {
  if (!inBounds(map, q, r)) return map
  const i = tileIndex(map, q, r)
  if (map.tiles[i] === terrain) return map
  const tiles = map.tiles.slice()
  tiles[i] = terrain
  return { ...map, tiles }
}

export function resizeMap(map: MapData, width: number, height: number): MapData {
  const w = clampSize(width)
  const h = clampSize(height)
  if (w === map.width && h === map.height) return map

  const tiles: Terrain[] = Array.from({ length: w * h }, () => 'field' as Terrain)
  const copyW = Math.min(w, map.width)
  const copyH = Math.min(h, map.height)
  for (let r = 0; r < copyH; r++) {
    for (let q = 0; q < copyW; q++) {
      tiles[r * w + q] = map.tiles[r * map.width + q]!
    }
  }
  const sides = (map.sides ?? []).filter(
    (side) =>
      side.q1 < w && side.r1 < h && side.q2 < w && side.r2 < h && side.q1 >= 0 && side.r1 >= 0 && side.q2 >= 0 && side.r2 >= 0,
  )
  const units = (map.units ?? []).filter((unit) => unit.q < w && unit.r < h && unit.q >= 0 && unit.r >= 0)
  return {
    version: 1,
    width: w,
    height: h,
    tiles,
    ...(sides.length ? { sides } : {}),
    ...(units.length ? { units } : {}),
    ...(map.weather ? { weather: map.weather } : {}),
    ...(map.date ? { date: map.date } : {}),
    ...(map.weatherFace ? { weatherFace: map.weatherFace } : {}),
    ...(map.activeSide ? { activeSide: map.activeSide } : {}),
    ...(map.turnPhase ? { turnPhase: map.turnPhase } : {}),
    ...(map.eliminated?.length ? { eliminated: map.eliminated } : {}),
    ...(map.stukaUsed ? { stukaUsed: map.stukaUsed } : {}),
    ...(map.mapAlign ? { mapAlign: map.mapAlign } : {}),
    ...(map.cityCenters?.length ? { cityCenters: map.cityCenters } : {}),
    ...(map.bridgeCenters?.length ? { bridgeCenters: map.bridgeCenters } : {}),
  }
}

export function serializeMap(map: MapData): string {
  const payload: MapData = {
    version: 1,
    width: map.width,
    height: map.height,
    tiles: map.tiles,
  }
  if (map.sides?.length) payload.sides = map.sides
  if (map.units?.length) payload.units = map.units
  if (map.tokens?.length) payload.tokens = map.tokens
  if (map.characters?.length) payload.characters = map.characters
  if (map.gear?.length) payload.gear = map.gear
  if (map.spentEquipment?.length) payload.spentEquipment = map.spentEquipment
  if (map.weather) payload.weather = map.weather
  if (map.date) payload.date = map.date
  if (map.weatherFace) payload.weatherFace = map.weatherFace
  if (map.activeSide) payload.activeSide = map.activeSide
  if (map.turnPhase) payload.turnPhase = map.turnPhase
  if (map.eliminated?.length) payload.eliminated = map.eliminated
  if (map.stukaUsed) payload.stukaUsed = map.stukaUsed
  if (map.mapAlign) payload.mapAlign = map.mapAlign
  if (map.cityCenters?.length) payload.cityCenters = map.cityCenters
  if (map.bridgeCenters?.length) payload.bridgeCenters = map.bridgeCenters
  return JSON.stringify(payload, null, 2)
}

const LEGACY_TERRAIN: Record<string, Terrain> = {
  plain: 'field',
  water: 'field',
  river: 'field',
  bridge: 'field',
}

function normalizeTerrain(raw: unknown): Terrain | null {
  if (typeof raw !== 'string') return null
  if ((TERRAINS as readonly string[]).includes(raw)) return raw as Terrain
  return LEGACY_TERRAIN[raw] ?? null
}

export function parseMap(json: string): MapData {
  const raw: unknown = JSON.parse(json)
  if (!raw || typeof raw !== 'object') {
    throw new Error('Map must be a JSON object')
  }
  const obj = raw as Record<string, unknown>
  if (obj.version !== 1) {
    throw new Error('Unsupported map version')
  }
  const width = Number(obj.width)
  const height = Number(obj.height)
  if (!Number.isFinite(width) || !Number.isFinite(height)) {
    throw new Error('Invalid map size')
  }
  const w = clampSize(width)
  const h = clampSize(height)
  if (!Array.isArray(obj.tiles) || obj.tiles.length !== w * h) {
    throw new Error(`Expected ${w * h} tiles`)
  }
  const tiles: Terrain[] = []
  for (const t of obj.tiles) {
    const terrain = normalizeTerrain(t)
    if (!terrain) throw new Error(`Unknown tile: ${String(t)}`)
    tiles.push(terrain)
  }
  const mapAlign =
    parseMapAlign(obj.mapAlign) ?? parseMapAlign(obj.underlay) ?? undefined
  const sides = parseSides(obj.sides, w, h)
  const units = parseUnits(obj.units, w, h)
  const tokens = parseTokens(obj.tokens, w, h)
  const characters = parseCharacters(obj.characters)
  const gear = parseGear(obj.gear)
  const spentEquipment = Array.isArray(obj.spentEquipment)
    ? obj.spentEquipment.filter(isEquipmentId)
    : []
  const weather = parseWeather(obj.weather)
  const date = parseDate(obj.date)
  const weatherFace = parseWeatherFace(obj.weatherFace)
  const activeSide = parseActiveSide(obj.activeSide)
  const turnPhase = parseTurnPhase(obj.turnPhase)
  const eliminated = Array.isArray(obj.eliminated)
    ? [...new Set(obj.eliminated.filter((id): id is string => typeof id === 'string' && !!unitById(id)))]
    : []
  const rawStukaUsed = Number(obj.stukaUsed)
  const stukaUsed = Number.isInteger(rawStukaUsed) ? Math.max(0, Math.min(3, rawStukaUsed)) : 0
  const cityCenters = Array.isArray(obj.cityCenters)
    ? obj.cityCenters.flatMap((raw) => {
        if (!raw || typeof raw !== 'object') return []
        const row = raw as Record<string, unknown>
        const q = Number(row.q)
        const r = Number(row.r)
        const x = Number(row.x)
        const y = Number(row.y)
        if (!Number.isInteger(q) || !Number.isInteger(r) || !Number.isFinite(x) || !Number.isFinite(y)) return []
        if (q < 0 || r < 0 || q >= w || r >= h || tiles[r * w + q] !== 'town') return []
        return [{ q, r, x, y }]
      })
    : []
  const bridgeCenters = Array.isArray(obj.bridgeCenters)
    ? obj.bridgeCenters.flatMap((raw) => {
        if (!raw || typeof raw !== 'object') return []
        const row = raw as Record<string, unknown>
        const q = Number(row.q)
        const r = Number(row.r)
        const q2 = Number(row.q2)
        const r2 = Number(row.r2)
        const x = Number(row.x)
        const y = Number(row.y)
        if (![q, r, q2, r2].every(Number.isInteger) || !Number.isFinite(x) || !Number.isFinite(y)) return []
        if (q < 0 || r < 0 || q >= w || r >= h || q2 < 0 || r2 < 0 || q2 >= w || r2 >= h) return []
        return [{ q, r, q2, r2, x, y }]
      })
    : []
  return {
    version: 1,
    width: w,
    height: h,
    tiles,
    ...(sides.length ? { sides } : {}),
    ...(units.length ? { units } : {}),
    ...(tokens.length ? { tokens } : {}),
    ...(characters.length ? { characters } : {}),
    ...(gear.length ? { gear } : {}),
    ...(spentEquipment.length ? { spentEquipment } : {}),
    ...(weather ? { weather } : {}),
    ...(date ? { date } : {}),
    ...(weatherFace ? { weatherFace } : {}),
    ...(activeSide ? { activeSide } : {}),
    ...(turnPhase ? { turnPhase } : {}),
    ...(eliminated.length ? { eliminated } : {}),
    ...(stukaUsed ? { stukaUsed } : {}),
    ...(mapAlign ? { mapAlign } : {}),
    ...(cityCenters.length ? { cityCenters } : {}),
    ...(bridgeCenters.length ? { bridgeCenters } : {}),
  }
}

export function unitOnHex(map: MapData, q: number, r: number): PlacedUnit | null {
  return (map.units ?? []).find((unit) => unit.q === q && unit.r === r) ?? null
}

export function placedUnit(map: MapData, id: string): PlacedUnit | null {
  return (map.units ?? []).find((unit) => unit.id === id) ?? null
}

/**
 * Put a roster counter on a hex. The same piece already on the map moves.
 * Another piece on that hex leaves the map unchanged. A new piece starts at `step`.
 */
export function placeUnit(map: MapData, id: string, q: number, r: number, step: 0 | 1): MapData {
  if (!inBounds(map, q, r) || !unitById(id) || map.eliminated?.includes(id)) return map
  const units = map.units ?? []
  if (unitById(id)?.perk === 'garrison' && !units.some((unit) => unit.id === id) && getTerrain(map, q, r) !== 'town') return map
  const occupant = units.find((unit) => unit.q === q && unit.r === r)
  if (occupant && occupant.id !== id) return map
  const current = units.find((unit) => unit.id === id)
  if (current && current.q === q && current.r === r && current.step === step) return map
  const next = units.filter((unit) => unit.id !== id)
  next.push({ id, q, r, step })
  return { ...map, units: next }
}

export function removeUnit(map: MapData, id: string): MapData {
  const units = map.units ?? []
  if (!units.some((unit) => unit.id === id)) return map
  const next = units.filter((unit) => unit.id !== id)
  const tokens = map.tokens?.filter((tok) => tok.unitId !== id)
  const gear = map.gear?.filter((g) => g.unitId !== id)
  const result: MapData = next.length ? { ...map, units: next } : { ...map, units: undefined }
  if (tokens && tokens.length !== (map.tokens?.length ?? 0)) {
    result.tokens = tokens.length ? tokens : undefined
  }
  if (gear && gear.length !== (map.gear?.length ?? 0)) {
    result.gear = gear.length ? gear : undefined
  }
  return result
}

/** Flip or set the face of a piece that is already on the map. Spent OP is clamped to the new face. */
export function setUnitStep(map: MapData, id: string, step: 0 | 1): MapData {
  const units = map.units ?? []
  const index = units.findIndex((unit) => unit.id === id)
  if (index < 0 || units[index]!.step === step) return map
  const current = units[index]!
  const op = unitById(id)?.op[step] ?? 0
  const spent = current.spent != null && current.spent > 0 ? Math.min(current.spent, op) : 0
  const next = units.slice()
  const unit: PlacedUnit = { id: current.id, q: current.q, r: current.r, step }
  if (spent > 0) unit.spent = spent
  if (current.attacked) unit.attacked = true
  next[index] = unit
  return { ...map, units: next }
}

/** Move a piece that is already on the map and record the OP spent after the path. */
export function commitMove(
  map: MapData,
  id: string,
  q: number,
  r: number,
  spent: number,
  opts?: { attacked?: boolean },
): MapData {
  if (!inBounds(map, q, r)) return map
  const units = map.units ?? []
  const index = units.findIndex((unit) => unit.id === id)
  if (index < 0) return map
  const occupant = units.find((unit) => unit.q === q && unit.r === r && unit.id !== id)
  if (occupant) return map
  const current = units[index]!
  const nextSpent = spent > 0 ? spent : 0
  const nextAttacked =
    opts && Object.prototype.hasOwnProperty.call(opts, 'attacked')
      ? !!opts.attacked
      : !!current.attacked
  if (
    current.q === q &&
    current.r === r &&
    (current.spent ?? 0) === nextSpent &&
    !!current.attacked === nextAttacked
  ) {
    return map
  }
  const next = units.slice()
  const unit: PlacedUnit = { id, q, r, step: current.step }
  if (nextSpent > 0) unit.spent = nextSpent
  if (nextAttacked) unit.attacked = true
  next[index] = unit
  let nextMap: MapData = { ...map, units: next }
  if (nextMap.tokens?.length) {
    nextMap = {
      ...nextMap,
      tokens: nextMap.tokens.map((tok) =>
        tok.unitId === id ? { ...tok, q, r } : tok,
      ),
    }
  }
  // Any movement cancels hospital care (medical card stays spent), even town-to-town.
  if (current.q !== q || current.r !== r) {
    const tokens = nextMap.tokens ?? []
    const filtered = tokens.filter((t) => !(t.kind === 'hospital' && t.unitId === id))
    if (filtered.length !== tokens.length) {
      nextMap = { ...nextMap, tokens: filtered.length ? filtered : undefined }
    }
  }
  return nextMap
}

/** A new turn: every piece has its full OP again and may attack again. */
export function clearSpent(map: MapData): MapData {
  if (!map.units?.some((unit) => unit.spent || unit.attacked)) return map
  return {
    ...map,
    units: map.units.map((unit) => {
      if (!unit.spent && !unit.attacked) return unit
      return { id: unit.id, q: unit.q, r: unit.r, step: unit.step }
    }),
  }
}

/**
 * Fresh play on the same board: keep terrain, sides, and calibration;
 * clear units, weather, die face, and campaign date (→ 1 Aug).
 */
export function newGameMap(map: MapData): MapData {
  const next: MapData = {
    version: 1,
    width: map.width,
    height: map.height,
    tiles: map.tiles,
  }
  if (map.sides?.length) next.sides = map.sides
  if (map.mapAlign) next.mapAlign = map.mapAlign
  if (map.cityCenters?.length) next.cityCenters = map.cityCenters.map((point) => ({ ...point }))
  if (map.bridgeCenters?.length) next.bridgeCenters = map.bridgeCenters.map((point) => ({ ...point }))
  return next
}

const MAP_WEATHERS = new Set<MapWeather>(['sun', 'rain', 'storm', 'fog', 'snow'])

/** Sun is the default and is stored as an absent field. A hand pick clears the die face. */
export function setMapWeather(map: MapData, weather: MapWeather): MapData {
  const sameWeather = weather === 'sun' ? !map.weather : map.weather === weather
  if (sameWeather && map.weatherFace == null) return map
  const next = { ...map }
  delete next.weatherFace
  if (weather === 'sun') delete next.weather
  else next.weather = weather
  return next
}

/** Roll result for the month currently on the map. Face 1 is the top of the printed net. */
export function setWeatherRoll(map: MapData, weather: MapWeather, face: DieFace): MapData {
  const sameWeather = weather === 'sun' ? !map.weather : map.weather === weather
  if (sameWeather && map.weatherFace === face) return map
  const next: MapData = { ...map, weatherFace: face }
  if (weather === 'sun') delete next.weather
  else next.weather = weather
  return next
}

function parseWeatherFace(raw: unknown): DieFace | undefined {
  const face = Number(raw)
  if (face === 1 || face === 2 || face === 3 || face === 4 || face === 5 || face === 6) return face
  return undefined
}

function parseWeather(raw: unknown): MapWeather | undefined {
  if (typeof raw !== 'string' || !MAP_WEATHERS.has(raw as MapWeather) || raw === 'sun') return undefined
  return raw as MapWeather
}

/** 1 August is the default and is stored as an absent field. */
export function setCampaignDate(map: MapData, date: CampaignDate): MapData {
  if (!isValidCampaignDate(date)) return map
  if (isCampaignStart(date)) {
    if (!map.date) return map
    const next = { ...map }
    delete next.date
    return next
  }
  if (map.date && map.date.month === date.month && map.date.day === date.day) return map
  return { ...map, date }
}

function parseDate(raw: unknown): CampaignDate | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const obj = raw as Record<string, unknown>
  const date = { month: Number(obj.month), day: Number(obj.day) }
  if (!isValidCampaignDate(date) || isCampaignStart(date)) return undefined
  return date
}

function parseUnits(raw: unknown, width: number, height: number): PlacedUnit[] {
  if (!Array.isArray(raw)) return []
  const byId = new Map<string, PlacedUnit>()
  const hexOwner = new Map<string, string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const obj = item as Record<string, unknown>
    const id = obj.id
    const q = Number(obj.q)
    const r = Number(obj.r)
    if (typeof id !== 'string' || !unitById(id)) continue
    if (!Number.isInteger(q) || !Number.isInteger(r)) continue
    if (q < 0 || r < 0 || q >= width || r >= height) continue
    const step: 0 | 1 = obj.step === 1 ? 1 : 0
    const op = unitById(id)?.op[step] ?? 0
    const rawSpent = Number(obj.spent)
    const spent =
      Number.isInteger(rawSpent) && rawSpent > 0 ? Math.min(rawSpent, op) : 0
    const previous = byId.get(id)
    if (previous && hexOwner.get(`${previous.q},${previous.r}`) === id) {
      hexOwner.delete(`${previous.q},${previous.r}`)
    }
    const key = `${q},${r}`
    const other = hexOwner.get(key)
    if (other && other !== id) byId.delete(other)
    const placed: PlacedUnit = { id, q, r, step }
    if (spent > 0) placed.spent = spent
    if (obj.attacked === true) placed.attacked = true
    byId.set(id, placed)
    hexOwner.set(key, id)
  }
  return [...byId.values()]
}

function sideKey(side: Pick<HexSide, 'q1' | 'r1' | 'q2' | 'r2'>): string {
  return `${side.q1},${side.r1}|${side.q2},${side.r2}`
}

export function orderedSide(a: { q: number; r: number }, b: { q: number; r: number }): Pick<HexSide, 'q1' | 'r1' | 'q2' | 'r2'> {
  if (a.q < b.q || (a.q === b.q && a.r <= b.r)) {
    return { q1: a.q, r1: a.r, q2: b.q, r2: b.r }
  }
  return { q1: b.q, r1: b.r, q2: a.q, r2: a.r }
}

export function hexesShareSide(a: { q: number; r: number }, b: { q: number; r: number }): boolean {
  return oddqNeighbors(a.q, a.r).some((n) => n.q === b.q && n.r === b.r)
}

/** The shared border of two neighbors, or null when it has no river and no bridge. */
export function sideBetween(
  map: MapData,
  a: { q: number; r: number },
  b: { q: number; r: number },
): HexSide | null {
  if (!hexesShareSide(a, b)) return null
  const key = sideKey(orderedSide(a, b))
  return (map.sides ?? []).find((side) => sideKey(side) === key) ?? null
}

/**
 * Toggle `river` or `bridge` on the border between two neighbors.
 * The other mark stays. A border with neither mark is dropped.
 * Returns the same map when the hexes do not share a side.
 */
export function toggleHexSide(
  map: MapData,
  a: { q: number; r: number },
  b: { q: number; r: number },
  kind: HexSideKind,
): MapData {
  if (!inBounds(map, a.q, a.r) || !inBounds(map, b.q, b.r) || !hexesShareSide(a, b)) return map
  const ordered = orderedSide(a, b)
  const key = sideKey(ordered)
  const sides = map.sides ?? []
  const index = sides.findIndex((side) => sideKey(side) === key)
  const current = index >= 0 ? sides[index]! : null
  const river = kind === 'river' ? !current?.river : !!current?.river
  const bridge = kind === 'bridge' ? !current?.bridge : !!current?.bridge
  if (!river && !bridge) {
    const next = sides.filter((_, i) => i !== index)
    return next.length ? { ...map, sides: next } : { ...map, sides: undefined }
  }
  const side: HexSide = { ...ordered, river, bridge }
  if (index >= 0) {
    const next = sides.slice()
    next[index] = side
    return { ...map, sides: next }
  }
  return { ...map, sides: [...sides, side] }
}

/** Set or clear the bridge mark on a shared side (river mark is preserved). */
export function setHexSideBridge(
  map: MapData,
  a: { q: number; r: number },
  b: { q: number; r: number },
  bridge: boolean,
): MapData {
  if (!inBounds(map, a.q, a.r) || !inBounds(map, b.q, b.r) || !hexesShareSide(a, b)) return map
  const ordered = orderedSide(a, b)
  const key = sideKey(ordered)
  const sides = map.sides ?? []
  const index = sides.findIndex((side) => sideKey(side) === key)
  const current = index >= 0 ? sides[index]! : null
  const river = !!current?.river
  if (!river && !bridge) {
    if (index < 0) return map
    const next = sides.filter((_, i) => i !== index)
    return next.length ? { ...map, sides: next } : { ...map, sides: undefined }
  }
  const side: HexSide = { ...ordered, river, bridge }
  if (index >= 0) {
    const next = sides.slice()
    next[index] = side
    return { ...map, sides: next }
  }
  return { ...map, sides: [...sides, side] }
}

/**
 * Terrain + river/bridge sides + calibration only — no units, tokens, or campaign.
 * Use this when promoting a hand-marked board to the shipped default.
 */
export function boardOnlyMap(map: MapData): MapData {
  const next: MapData = {
    version: 1,
    width: map.width,
    height: map.height,
    tiles: map.tiles.slice(),
  }
  if (map.sides?.length) {
    next.sides = map.sides.map((s) => ({ ...s }))
  }
  if (map.mapAlign) next.mapAlign = structuredClone(map.mapAlign)
  if (map.cityCenters?.length) next.cityCenters = map.cityCenters.map((point) => ({ ...point }))
  if (map.bridgeCenters?.length) next.bridgeCenters = map.bridgeCenters.map((point) => ({ ...point }))
  return next
}

/**
 * Optional post-load repairs for the shipped board.
 * Empty while the default board is maintained by hand (rivers/bridges verified).
 */
export function applyShippedBoardFixes(map: MapData): MapData {
  return map
}

const TOKEN_KINDS = new Set<TokenKind>([
  'transport',
  'apc',
  'mines',
  'stuka',
  'repair',
  'attack',
  'destroy',
  'hospital',
  'pontoon',
  'recon',
])

function parseTokens(raw: unknown, width: number, height: number): MapToken[] {
  if (!Array.isArray(raw)) return []
  const out: MapToken[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const obj = item as Record<string, unknown>
    const id = typeof obj.id === 'string' ? obj.id : ''
    const kind = obj.kind
    const q = Number(obj.q)
    const r = Number(obj.r)
    if (!id || seen.has(id)) continue
    if (typeof kind !== 'string' || !TOKEN_KINDS.has(kind as TokenKind)) continue
    if (!Number.isInteger(q) || !Number.isInteger(r)) continue
    if (q < 0 || r < 0 || q >= width || r >= height) continue
    const tok: MapToken = { id, kind: kind as TokenKind, q, r }
    if (typeof obj.unitId === 'string' && unitById(obj.unitId)) tok.unitId = obj.unitId
    const days = Number(obj.days)
    if (Number.isInteger(days) && days >= 0) tok.days = days
    if (typeof obj.healerId === 'string' && unitById(obj.healerId)) tok.healerId = obj.healerId
    if (obj.state === 'request' || obj.state === 'strike') tok.state = obj.state
    if (Array.isArray(obj.attackerIds)) {
      const ids = obj.attackerIds.filter(
        (attackerId): attackerId is string =>
          typeof attackerId === 'string' && !!unitById(attackerId),
      )
      tok.attackerIds = ids
    }
    if (typeof obj.ownerSide === 'string' && MAP_SIDES.has(obj.ownerSide as Side)) {
      tok.ownerSide = obj.ownerSide as Side
    }
    if (typeof obj.workerId === 'string' && unitById(obj.workerId)) tok.workerId = obj.workerId
    if (typeof obj.spentGearTokenId === 'string' && obj.spentGearTokenId) {
      tok.spentGearTokenId = obj.spentGearTokenId
    }
    if (obj.operation === 'pontoon' || obj.operation === 'remove-pontoon' || obj.operation === 'mines' || obj.operation === 'clear-mines' || obj.operation === 'repair') {
      tok.operation = obj.operation
    }
    if (Array.isArray(obj.usedByFormations)) {
      tok.usedByFormations = obj.usedByFormations.filter((v): v is string => typeof v === 'string')
    }
    if (obj.detonationAttempted === true) tok.detonationAttempted = true
    const q2 = Number(obj.q2)
    const r2 = Number(obj.r2)
    if (
      Number.isInteger(q2) &&
      Number.isInteger(r2) &&
      q2 >= 0 &&
      r2 >= 0 &&
      q2 < width &&
      r2 < height
    ) {
      tok.q2 = q2
      tok.r2 = r2
    }
    seen.add(id)
    out.push(tok)
  }
  return out
}

function parseCharacters(raw: unknown): CharacterAssignment[] {
  if (!Array.isArray(raw)) return []
  const out: CharacterAssignment[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const obj = item as Record<string, unknown>
    const characterId = obj.characterId
    if (typeof characterId !== 'string' || !characterId || seen.has(characterId)) continue
    const row: CharacterAssignment = { characterId }
    if (typeof obj.formation === 'string' && obj.formation) row.formation = obj.formation
    if (typeof obj.meta === 'string' && obj.meta) row.meta = obj.meta
    seen.add(characterId)
    out.push(row)
  }
  return out
}

function parseGear(raw: unknown): UnitGear[] {
  if (!Array.isArray(raw)) return []
  const out: UnitGear[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const obj = item as Record<string, unknown>
    const id = typeof obj.id === 'string' ? obj.id : ''
    const tokenId = obj.tokenId
    const unitId = obj.unitId
    if (!id || seen.has(id)) continue
    if (!isEquipmentId(tokenId)) continue
    if (typeof unitId !== 'string' || !unitById(unitId)) continue
    const row: UnitGear = { id, tokenId: tokenId as string, unitId }
    if (obj.slot === 0 || obj.slot === 1 || obj.slot === 2) row.slot = obj.slot
    seen.add(id)
    out.push(row)
  }
  return out
}

function parseSides(raw: unknown, width: number, height: number): HexSide[] {
  if (!Array.isArray(raw)) return []
  const byKey = new Map<string, HexSide>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const obj = item as Record<string, unknown>
    const q1 = Number(obj.q1)
    const r1 = Number(obj.r1)
    const q2 = Number(obj.q2)
    const r2 = Number(obj.r2)
    if (![q1, r1, q2, r2].every(Number.isInteger)) continue
    const hasFlags = typeof obj.river === 'boolean' || typeof obj.bridge === 'boolean'
    let river = obj.river === true
    let bridge = obj.bridge === true
    if (!hasFlags) {
      if (obj.kind === 'river') river = true
      if (obj.kind === 'bridge') bridge = true
    }
    if (!river && !bridge) continue
    if (q1 < 0 || r1 < 0 || q2 < 0 || r2 < 0 || q1 >= width || q2 >= width || r1 >= height || r2 >= height) {
      continue
    }
    const a = { q: q1, r: r1 }
    const b = { q: q2, r: r2 }
    if (!hexesShareSide(a, b)) continue
    const ordered = orderedSide(a, b)
    byKey.set(sideKey(ordered), { ...ordered, river, bridge })
  }
  return [...byKey.values()]
}
