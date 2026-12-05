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

/** Rules VI.2: movement, declaration of every attack, then sequential resolution. */
export type TurnPhase = 'movement' | 'declaration' | 'combat'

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
  | 'recon'

export type EngineeringOperation = 'pontoon' | 'remove-pontoon' | 'mines' | 'clear-mines' | 'repair'

/** A token on a hex and optionally bound to a regiment. */
export interface MapToken {
  id: string
  kind: TokenKind
  q: number
  r: number
  /** When set, the token rides with this unit. */
  unitId?: string
  /** Hospital date counter: 0 = placed today, 1 = full treatment day underway, 2 = healed. */
  days?: number
  /** Medical company that started this hospital treatment. */
  healerId?: string
  /** Stuka: request this turn, strike next. */
  state?: 'request' | 'strike'
  /** Attack token: regiments joining this attack (same side). */
  attackerIds?: string[]
  /** Side that prepared a minefield / strategic marker. */
  ownerSide?: 'free' | 'loyal' | 'bears' | 'fenrir'
  /** Regiment performing a full-day engineering operation. */
  workerId?: string
  /** Equipment card spent to start this engineering work (restored if cancelled). */
  spentGearTokenId?: string
  /** Work represented by a Repair marker. */
  operation?: EngineeringOperation
  /** Divisions that crossed this pontoon during the current game day. */
  usedByFormations?: string[]
  /** A mined object permits only one remote-detonation attempt per game. */
  detonationAttempted?: boolean
  /**
   * Shared hex-side for bridge / pontoon / edge Destroy.
   * Together with `q`,`r` this is the neighbor pair of that border.
   */
  q2?: number
  r2?: number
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
  /**
   * Catalog ids of spent / lost equipment copies (multiset).
   * Pool cards stay reusable templates; spent copies are shown gray in Divisions.
   */
  spentEquipment?: string[]
  /** Chosen weather. Absent means sun. Not taken from the calendar. */
  weather?: MapWeather
  /** Campaign day. Absent means 1 August 1944. Sundays have no extra rule. */
  date?: CampaignDate
  /**
   * Face of the month weather die, 1–6 in net order.
   * Absent means the weather was not rolled.
   */
  weatherFace?: 1 | 2 | 3 | 4 | 5 | 6
  /**
   * Whose player-turn phase it is in Play (`free` | `loyal` | `bears` | `fenrir`).
   * Absent → first side with units on the map (or free).
   */
  activeSide?: 'free' | 'loyal' | 'bears' | 'fenrir'
  /** Current phase of the active side's turn. Absent means movement. */
  turnPhase?: TurnPhase
  /** Counters eliminated by game effects cannot be placed again during this game. */
  eliminated?: string[]
  /**
   * Ju 87 campaign uses spent this game (maximum three; one request at a time).
   * Counted when a request is placed; refunded if that request is cancelled
   * before it is left to arm as a strike.
   */
  stukaUsed?: number
  /** Calibration for underlay align + optional view zoom / layer. */
  mapAlign?: MapAlignPersist
  /** Hand-marked visual centers of connected printed cities, in hex-local canvas pixels. */
  cityCenters?: CityCenter[]
  /** Hand-marked visual centers of printed bridge symbols. */
  bridgeCenters?: BridgeCenter[]
}

export interface CityCenter {
  /** A town hex identifying the connected city this point belongs to. */
  q: number
  r: number
  /** Visual center on the printed map, relative to the hex-field origin. */
  x: number
  y: number
}

export interface BridgeCenter {
  q: number
  r: number
  q2: number
  r2: number
  x: number
  y: number
}

/** A roster counter sitting on one hex. The id is the piece, so it cannot be on two hexes. */
export interface PlacedUnit {
  id: string
  q: number
  r: number
  step: 0 | 1
  /** OP already spent this turn. Absent means none. A new turn clears it. */
  spent?: number
  /** This regiment already attacked today (VI.2.6). Cleared on New turn. */
  attacked?: boolean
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
