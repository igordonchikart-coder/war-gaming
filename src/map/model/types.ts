/** Ground inside a hex. A river or bridge is a side between two hexes, not a tile. */
export type Terrain = 'road' | 'field' | 'forest' | 'town' | 'swamp'

export const TERRAINS: readonly Terrain[] = ['road', 'field', 'forest', 'town', 'swamp']

/** A mark painted on one shared border. River and bridge are independent. */
export type HexSideKind = 'river' | 'bridge'

/**
 * One border between two neighboring hexes.
 * A hex has up to six of these. `river` and `bridge` can both be set:
 * the bridge lies on the river. Movement and combat read this border,
 * not the hex fill.
 */
export interface HexSide {
  q1: number
  r1: number
  q2: number
  r2: number
  river: boolean
  bridge: boolean
}

/** How the scene sits in the canvas viewport (not underlay↔hex calibration). */
export type ViewportFitMode = 'contain' | 'width' | 'free'

/** Persisted underlay/grid calibration (also accepted as JSON key `underlay`). */
export interface MapAlignPersist {
  /** Horizontal scale (legacy JSON `scale` is read as scaleX=scaleY when scaleX/Y absent). */
  scaleX: number
  /** Vertical scale — independent to correct printed-grid aspect / cumulative drift. */
  scaleY: number
  offsetX: number
  offsetY: number
  /** Optional affine shear (canvas Δx from image y). */
  shearX?: number
  /** Optional affine shear (canvas Δy from image x). */
  shearY?: number
  /** 3×3 row-major homography image→hex-local. */
  perspective?: number[]
  perspectiveInv?: number[]
  /** TPS/mesh warp (preferred): image control pts → hex-local. */
  warpMesh?: {
    cols: number
    rows: number
    src: number[]
    dst: number[]
  }
  fitWidth: boolean
  /** Scene zoom from pinch / ctrl+wheel. */
  viewZoom?: number
  /**
   * Viewport framing: `width` = sheet spans the screen (default, zoom floor),
   * `contain` = entire sheet (overview), `free` = manual zoom at or above screen width.
   */
  viewportFit?: ViewportFitMode
  layerMode?: 'both' | 'map' | 'grid'
  gridOpacity?: number
}

/** Action / state token kinds (rules §V). */
export type TokenKind =
  | 'transport'
  | 'apc'
  | 'mines'
  | 'stuka'
  | 'repair'
  | 'attack'
  | 'destroy'
  | 'hospital'
  | 'pontoon'

/** A token on a hex and optionally bound to a regiment. */
export interface MapToken {
  id: string
  kind: TokenKind
  q: number
  r: number
  /** When set, the token rides with this unit. */
  unitId?: string
  /** Hospital day counter (0 = placed today). */
  days?: number
  /** Stuka: request this turn, strike next. */
  state?: 'request' | 'strike'
}

/** Character card attached to a division (or faction-wide). */
export interface CharacterAssignment {
  characterId: string
  /** Roster formation name when attached to a division. */
  formation?: string
  /** Optional free-form gate (e.g. tannenfels). */
  meta?: string
}

/**
 * Equipment / ammo card attached to a regiment.
 * Division sheets show up to three slots per unit.
 */
export interface UnitGear {
  id: string
  /** Catalog id, e.g. `ammo-75-red`. */
  tokenId: string
  unitId: string
  /** 0–2 slot on the division card. Absent = first free. */
  slot?: 0 | 1 | 2
}

export interface MapData {
  version: 1
  width: number
  height: number
  /** Flat list of terrain for every cell, index = r * width + q */
  tiles: Terrain[]
  /** Rivers and bridges on borders. One record per shared side; flags are independent. */
  sides?: HexSide[]
  /** Counters on the map. One piece per hex. `step` 0 is the full face, 1 the reduced face. */
  units?: PlacedUnit[]
  /** Action / state tokens (mines, attack, transport, …). */
  tokens?: MapToken[]
  /** Character cards in play. */
  characters?: CharacterAssignment[]
  /** Equipment / ammo attached to regiments. */
  gear?: UnitGear[]
  /** Chosen weather. Absent means sun. Not taken from the calendar. */
  weather?: MapWeather
  /** Campaign day. Absent means 1 August 1944. Sundays have no extra rule. */
  date?: CampaignDate
  /**
   * Face of the month weather die, 1–6 in net order.
   * Absent means the weather was not rolled.
   */
  weatherFace?: 1 | 2 | 3 | 4 | 5 | 6
  /** Calibration for underlay align + optional view zoom / layer. */
  mapAlign?: MapAlignPersist
}

/** A roster counter sitting on one hex. The id is the piece, so it cannot be on two hexes. */
export interface PlacedUnit {
  id: string
  q: number
  r: number
  step: 0 | 1
  /** OP already spent this turn. Absent means none. A new turn clears it. */
  spent?: number
}

/** Weather for movement. The calendar does not assign one to a date. */
export type MapWeather = 'sun' | 'rain' | 'storm' | 'fog' | 'snow'

/** A day on the August–November 1944 aid. Absent on a map means 1 August. */
export type CampaignMonth = 8 | 9 | 10 | 11

export interface CampaignDate {
  month: CampaignMonth
  day: number
}

export const TERRAIN_LABELS: Record<Terrain, string> = {
  road: 'Road',
  field: 'Field',
  forest: 'Forest',
  town: 'Town',
  swamp: 'Swamp',
}

export const HEX_SIDE_LABELS: Record<HexSideKind, string> = {
  river: 'River',
  bridge: 'Bridge',
}

export const TERRAIN_COLORS: Record<Terrain, string> = {
  road: '#b08968',
  field: '#e2d28a',
  forest: '#3d6b3a',
  town: '#c46b4a',
  swamp: '#6e7d45',
}

export const HEX_SIDE_COLORS: Record<HexSideKind, string> = {
  river: '#2c6fad',
  bridge: '#e4d2a8',
}

/**
 * Default hex grid for flat-top odd-q underlay = 28×15.
 * One overlay cell per printed hex (the 23×11 grid was too coarse).
 */
export const DEFAULT_MAP_WIDTH = 28
export const DEFAULT_MAP_HEIGHT = 15
export const MIN_MAP_SIZE = 4
/** Hard safety clamp (memory / canvas). UI warns above WARN_MAP_SIZE. */
export const MAX_MAP_SIZE = 256
/** Soft UI warning threshold — inputs still accept up to MAX_MAP_SIZE. */
export const WARN_MAP_SIZE = 200
/** Skip per-hex q,r labels when cell count exceeds this (LOD). */
export const LABEL_CELL_LIMIT = 2500
