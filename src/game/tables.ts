/**
 * Numbers taken from the CRT and the August–November movement aid.
 * Gaps that the sheets do not quantify are listed in OPEN and left empty.
 */

import type { Terrain } from '../map/model/types'

export type MoveTerrain = Terrain

export type Weather = 'sun' | 'rain' | 'storm' | 'fog' | 'snow'

/** `null` is the printed X: the hex cannot be entered. */
export type MoveCell = number | null

export const WEATHERS: readonly Weather[] = ['sun', 'rain', 'storm', 'fog', 'snow']

export const MOVE_TERRAINS: readonly MoveTerrain[] = ['road', 'field', 'forest', 'town', 'swamp']

/**
 * Cost of the hex entered. A river or bridge is not in this table:
 * crossing one adds `edgeMovementCost` on top.
 */
export const MOVEMENT: Record<MoveTerrain, { base: number; mod: Record<Weather, MoveCell> }> = {
  road: { base: 1, mod: { sun: 0, rain: 0, storm: 1, fog: 0, snow: 0 } },
  field: { base: 2, mod: { sun: 0, rain: 1, storm: 2, fog: 0, snow: 1 } },
  forest: { base: 3, mod: { sun: 0, rain: 1, storm: 2, fog: 0, snow: 1 } },
  town: { base: 1, mod: { sun: 0, rain: 0, storm: 1, fog: 0, snow: 1 } },
  swamp: { base: 5, mod: { sun: 0, rain: 1, storm: null, fog: 0, snow: null } },
}

/** MP to cross the side, from the river and bridge columns of the movement aid. */
export const EDGE_MOVEMENT: Record<'river' | 'bridge', { base: number; mod: Record<Weather, MoveCell> }> = {
  river: { base: 1, mod: { sun: 0, rain: 0, storm: 1, fog: 2, snow: 1 } },
  bridge: { base: 1, mod: { sun: 0, rain: 1, storm: 2, fog: 2, snow: 2 } },
}

export function movementCost(terrain: MoveTerrain, weather: Weather): number | null {
  const row = MOVEMENT[terrain]
  const mod = row.mod[weather]
  if (mod == null) return null
  return row.base + mod
}

/** Extra MP for crossing a river or bridge side. `null` means the side is closed. */
export function edgeMovementCost(kind: 'river' | 'bridge', weather: Weather): number | null {
  const row = EDGE_MOVEMENT[kind]
  const mod = row.mod[weather]
  if (mod == null) return null
  return row.base + mod
}

/** Marks on the one border a unit crosses. A hex may have several such borders. */
export interface EdgeMarks {
  river: boolean
  bridge: boolean
}

export interface Crossing {
  /**
   * The mark that sets the extra MP and the CRT bonus.
   * A bridge on a river is the crossing when the bridge is open.
   * Fog raises an ordinary bridge to 3 OP. It forbids pontoon construction, not use.
   * Null when the border has no mark.
   */
  used: 'river' | 'bridge' | null
  /** The border cannot be crossed. A closed bridge with no open river. */
  blocked: boolean
  /** Extra MP. Null when `blocked`. Zero when the border is empty. */
  extra: number | null
}

/**
 * How a step uses one shared border. River and bridge costs are not added together.
 * Movement and combat must call this for the border between the two hexes,
 * not for every border of the hex.
 */
export function crossingOf(edge: EdgeMarks | null, weather: Weather): Crossing {
  if (!edge || (!edge.river && !edge.bridge)) {
    return { used: null, blocked: false, extra: 0 }
  }
  if (edge.bridge) {
    const bridge = edgeMovementCost('bridge', weather)
    if (bridge != null) return { used: 'bridge', blocked: false, extra: bridge }
    if (edge.river) {
      const river = edgeMovementCost('river', weather)
      if (river != null) return { used: 'river', blocked: false, extra: river }
    }
    return { used: null, blocked: true, extra: null }
  }
  const river = edgeMovementCost('river', weather)
  if (river == null) return { used: null, blocked: true, extra: null }
  return { used: 'river', blocked: false, extra: river }
}

/** MP to enter `terrain` across `edge`. Null when the hex or the border is closed. */
export function enterCost(terrain: MoveTerrain, edge: EdgeMarks | null, weather: Weather): number | null {
  const hex = movementCost(terrain, weather)
  if (hex == null) return null
  const crossing = crossingOf(edge, weather)
  if (crossing.blocked || crossing.extra == null) return null
  return hex + crossing.extra
}

/** Defender bonus: the defender's hex, plus the one border the attack crosses. */
export function defenseBonus(terrain: MoveTerrain, edge: EdgeMarks | null): number {
  const hex = terrain === 'town' ? TERRAIN_DEFENSE.town : terrain === 'forest' ? TERRAIN_DEFENSE.forest : 0
  if (edge?.bridge) return hex + TERRAIN_DEFENSE.acrossBridge
  if (edge?.river) return hex + TERRAIN_DEFENSE.acrossRiver
  return hex
}

/**
 * True when a retreat cannot cross this border.
 * A river blocks it. An open bridge on that river is a way across.
 * A closed bridge is impassable and also blocks the retreat.
 */
export function retreatBlockedBySide(edge: EdgeMarks | null, weather: Weather): boolean {
  const crossing = crossingOf(edge, weather)
  if (crossing.blocked) return true
  return crossing.used === 'river'
}

/** Defender-only bonuses from the CRT sheet. */
export const TERRAIN_DEFENSE = {
  town: 3,
  forest: 2,
  townAndRiver: 5,
  townAndBridge: 4,
  forestAndRiver: 4,
  forestAndBridge: 3,
  acrossRiver: 2,
  acrossBridge: 1,
} as const

/**
 * Printed CRT columns (rules VI.7 / Combat board).
 * Value is the minimum attack÷defense ratio that opens the column.
 * Ratios from 1:3 up to but not including 1:2 still use the 1:2 column.
 * Anything under 1:3 is illegal and returns null from the helpers below.
 */
export const CRT_RATIOS = [0.5, 1, 1.5, 2, 3, 4, 5] as const

export const CRT_RATIO_LABELS = ['1:2', '1:1', '3:2', '2:1', '3:1', '4:1', '5:1+'] as const

/** @deprecated Prefer CRT_RATIOS. Kept as an alias for older imports. */
export const CRT_COLUMNS = CRT_RATIOS

export type CrtResult = 'AE' | 'AR' | 'NE' | 'DR' | 'DE'

/** Lowest legal CRT ratio (1:3). Below this the attack is forbidden. */
export const CRT_MIN_RATIO = 1 / 3

/**
 * Row is a D6 from 1 to 6. Column order matches CRT_RATIOS / the printed board.
 * AE — attacker damaged + all attackers retreat
 * AR — all attackers retreat
 * NE — no effect
 * DR — defender retreats
 * DE — defender damaged + retreats
 */
export const CRT: readonly (readonly CrtResult[])[] = [
  ['AE', 'AE', 'AR', 'AR', 'NE', 'NE', 'NE'],
  ['AE', 'AR', 'AR', 'NE', 'DR', 'DR', 'DR'],
  ['AE', 'AR', 'NE', 'DR', 'DR', 'DR', 'DE'],
  ['AR', 'NE', 'DR', 'DR', 'DR', 'DE', 'DE'],
  ['NE', 'DR', 'DR', 'DE', 'DE', 'DE', 'DE'],
  ['DR', 'DR', 'DE', 'DE', 'DE', 'DE', 'DE'],
]

/** Attack÷defense. Null when defense AP is not positive. */
export function crtOdds(attackAp: number, defenseAp: number): number | null {
  if (!(defenseAp > 0) || !(attackAp >= 0)) return null
  return attackAp / defenseAp
}

/**
 * Column index for a ratio, rounded down to the highest threshold it reaches.
 * Null when the attack is weaker than 1:3.
 */
export function crtColumnIndex(ratio: number): number | null {
  if (!(ratio >= CRT_MIN_RATIO)) return null
  let index = 0
  for (let i = 0; i < CRT_RATIOS.length; i++) {
    if (ratio + 1e-12 >= CRT_RATIOS[i]!) index = i
  }
  return index
}

export function crtResult(ratio: number, die: number): CrtResult | null {
  const col = crtColumnIndex(ratio)
  if (col == null) return null
  const row = CRT[die - 1]
  if (!row) throw new Error(`D6 must be 1–6, got ${die}`)
  return row[col]!
}

/** Look up CRT from raw AP totals. Null when the attack is illegal. */
export function crtResultFromAp(
  attackAp: number,
  defenseAp: number,
  die: number,
): { ratio: number; column: number; label: (typeof CRT_RATIO_LABELS)[number]; result: CrtResult } | null {
  const ratio = crtOdds(attackAp, defenseAp)
  if (ratio == null) return null
  const column = crtColumnIndex(ratio)
  if (column == null) return null
  const result = CRT[die - 1]?.[column]
  if (!result) throw new Error(`D6 must be 1–6, got ${die}`)
  return { ratio, column, label: CRT_RATIO_LABELS[column]!, result }
}

/** Every combat unit projects into the six adjacent hexes. */
export const ZOC_RANGE = 1

/**
 * Printed rules that are not a number yet.
 * A later step adds a knob here instead of guessing inside the battle.
 */
export const OPEN = {
  /** The calendar cell has no weather icon. Weather comes from a roll of that month's die. */
  weatherOnDate: null as null,
  /** Red days are Sundays. The aid does not say what they do. */
  sundayRule: null as null,
} as const
