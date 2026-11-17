/**
 * One move: spend OP, pay the hex plus the border being crossed, stop in enemy ZOC.
 * Abilities do not change this. Weather is chosen by hand — the calendar does not name it.
 * A friendly piece does not block the path and does not project a zone.
 * The piece cannot end on an occupied hex: these sheets have no stacking rule.
 */

import { oddqNeighbors } from '../hex/math'
import { getTerrain, inBounds, sideBetween, unitOnHex } from '../map/model/map'
import { HEX_SIDE_LABELS, TERRAIN_LABELS, type MapData, type PlacedUnit, type Terrain } from '../map/model/types'
import { bonusOp } from './characters'
import { hexHasMines, isPioneer } from './procedures'
import { unitById, type Side } from './roster'
import { crossingOf, movementCost, type Weather } from './tables'

export const WEATHER_LABELS: Record<Weather, string> = {
  sun: 'Sun',
  rain: 'Rain',
  storm: 'Downpour',
  fog: 'Fog',
  snow: 'Snow',
}

/** One line under the weather button. Numbers match the movement aid. */
export const WEATHER_NOTES: Record<Weather, string> = {
  sun: 'No modifier.',
  rain: 'Field, forest and swamp +1. Bridge +1.',
  storm: 'Swamp is impassable. Road and town +1, field and forest +2. River +1, bridge +2.',
  fog: 'Bridge is closed. River +2. A bridge on a river is crossed as a river.',
  snow: 'Swamp is impassable. Field, forest, town and river +1. Bridge +2.',
}

const WEATHER_WHEN: Record<Weather, string> = {
  sun: 'sun',
  rain: 'rain',
  storm: 'a downpour',
  fog: 'fog',
  snow: 'snow',
}

/** Printed OP for the face. Prefer `effectiveOp` when the map (tokens/characters) is known. */
export function unitOp(unit: PlacedUnit): number {
  return unitById(unit.id)?.op[unit.step] ?? 0
}

/** Printed OP plus transport / APC / character bonuses. */
export function effectiveOp(map: MapData, unit: PlacedUnit): number {
  return unitOp(unit) + bonusOp(map, unit)
}

export function unitSpent(unit: PlacedUnit, map?: MapData): number {
  const spent = unit.spent ?? 0
  if (spent <= 0) return 0
  const cap = map ? effectiveOp(map, unit) : unitOp(unit)
  return Math.min(spent, cap)
}

export function unitRemaining(unit: PlacedUnit, map?: MapData): number {
  const op = map ? effectiveOp(map, unit) : unitOp(unit)
  return op - unitSpent(unit, map)
}

export function moverSide(unit: PlacedUnit): Side | null {
  return unitById(unit.id)?.side ?? null
}

function cellKey(q: number, r: number): string {
  return `${q},${r}`
}

/** Hexes adjacent to an enemy piece. The enemy's own hex is not part of the zone. */
export function enemyZone(map: MapData, side: Side): Set<string> {
  const zone = new Set<string>()
  for (const other of map.units ?? []) {
    const def = unitById(other.id)
    if (!def || def.side === side) continue
    for (const next of oddqNeighbors(other.q, other.r)) {
      if (inBounds(map, next.q, next.r)) zone.add(cellKey(next.q, next.r))
    }
  }
  return zone
}

export type MoveBlock =
  | 'impassable'
  | 'enemy'
  | 'friendly-stop'
  | 'zoc-to-zoc'
  | 'stopped'
  | 'short'

interface BlockNote {
  block: MoveBlock
  need?: number
  terrain: Terrain | null
  /** The border is closed (fog on a bridge with no river under it). */
  edgeClosed: boolean
}

interface ReachNode {
  q: number
  r: number
  cost: number
  steps: number
  prev: string | null
  stops: boolean
  transit: boolean
  /** Cost of the step that entered this hex, e.g. "Field 2+river 1". */
  phrase: string
  terrain: Terrain | null
  terrainCost: number
  edge: 'river' | 'bridge' | null
  edgeCost: number
}

export interface MovePlan {
  remaining: number
  op: number
  spent: number
  stopped: boolean
  inZone: boolean
  zones: { q: number; r: number }[]
  reach: { q: number; r: number; cost: number; stops: boolean }[]
  origin: { q: number; r: number }
  byKey: Map<string, ReachNode>
  blocks: Map<string, BlockNote>
  weather: Weather
}

interface StepQuote {
  ok: boolean
  block?: MoveBlock
  cost: number | null
  phrase: string
  terrain: Terrain | null
  terrainCost: number
  edge: 'river' | 'bridge' | null
  edgeCost: number
  edgeClosed: boolean
  stops: boolean
  transit: boolean
}

function quoteStep(
  map: MapData,
  from: { q: number; r: number },
  to: { q: number; r: number },
  mover: PlacedUnit,
  weather: Weather,
  zone: Set<string>,
  remaining: number,
): StepQuote {
  const empty: StepQuote = {
    ok: false,
    cost: null,
    phrase: '',
    terrain: null,
    terrainCost: 0,
    edge: null,
    edgeCost: 0,
    edgeClosed: false,
    stops: false,
    transit: false,
  }
  const terrain = getTerrain(map, to.q, to.r)
  if (!terrain) return empty
  const side = moverSide(mover)
  if (!side) return empty
  const fromKey = cellKey(from.q, from.r)
  const toKey = cellKey(to.q, to.r)
  const hexCost = movementCost(terrain, weather)
  const crossing = crossingOf(sideBetween(map, from, to), weather)
  const edgeClosed = crossing.blocked
  if (hexCost == null || crossing.blocked || crossing.extra == null) {
    return { ...empty, block: 'impassable', terrain, edgeClosed }
  }
  const occupant = unitOnHex(map, to.q, to.r)
  if (occupant && occupant.id !== mover.id) {
    const other = unitById(occupant.id)
    if (!other || other.side !== side) return { ...empty, block: 'enemy', terrain }
  }
  if (hexHasMines(map, to.q, to.r) && !isPioneer(mover.id)) {
    return { ...empty, block: 'impassable', terrain }
  }
  if (zone.has(fromKey) && zone.has(toKey)) {
    return { ...empty, block: 'zoc-to-zoc', terrain }
  }
  const cost = hexCost + crossing.extra
  const stops = zone.has(toKey)
  const friendly = occupant != null && occupant.id !== mover.id
  if (friendly && stops) return { ...empty, block: 'friendly-stop', terrain }
  const edge =
    crossing.used === 'river' ? HEX_SIDE_LABELS.river : crossing.used === 'bridge' ? HEX_SIDE_LABELS.bridge : null
  const phrase = edge ? `${TERRAIN_LABELS[terrain]} ${hexCost}+${edge.toLowerCase()} ${crossing.extra}` : `${TERRAIN_LABELS[terrain]} ${hexCost}`
  if (cost > remaining) return { ...empty, block: 'short', cost, terrain, phrase }
  return {
    ok: true,
    cost,
    phrase,
    terrain,
    terrainCost: hexCost,
    edge: crossing.used,
    edgeCost: crossing.extra,
    edgeClosed: false,
    stops,
    transit: friendly,
  }
}

export type PlanMoveOptions = {
  /** When false, the hex is off the printed sheet and cannot be entered. */
  canEnter?: (q: number, r: number) => boolean
}

/** Cheapest legal paths from the piece, within the OP it has left. */
export function planMove(
  map: MapData,
  mover: PlacedUnit,
  weather: Weather,
  options?: PlanMoveOptions,
): MovePlan {
  const canEnter = options?.canEnter
  const side = moverSide(mover)
  const zone = side ? enemyZone(map, side) : new Set<string>()
  const originKey = cellKey(mover.q, mover.r)
  const remaining = unitRemaining(mover, map)
  const spent = unitSpent(mover, map)
  const inZone = zone.has(originKey)
  const stopped = spent > 0 && inZone
  const byKey = new Map<string, ReachNode>()
  const blocks = new Map<string, BlockNote>()
  byKey.set(originKey, {
    q: mover.q,
    r: mover.r,
    cost: 0,
    steps: 0,
    prev: null,
    stops: false,
    transit: false,
    phrase: '',
    terrain: null,
    terrainCost: 0,
    edge: null,
    edgeCost: 0,
  })

  if (!stopped && remaining > 0 && side) {
    const queue: { key: string; cost: number; steps: number }[] = [{ key: originKey, cost: 0, steps: 0 }]
    const expanded = new Set<string>()
    while (queue.length > 0) {
      queue.sort((a, b) => a.cost - b.cost || a.steps - b.steps)
      const item = queue.shift()!
      if (expanded.has(item.key)) continue
      const node = byKey.get(item.key)
      if (!node || item.cost !== node.cost || item.steps !== node.steps) continue
      expanded.add(item.key)
      if (node.stops) continue
      for (const next of oddqNeighbors(node.q, node.r)) {
        if (!inBounds(map, next.q, next.r)) continue
        if (canEnter && !canEnter(next.q, next.r)) continue
        const nk = cellKey(next.q, next.r)
        if (expanded.has(nk)) continue
        const quote = quoteStep(map, node, next, mover, weather, zone, remaining - node.cost)
        if (!quote.ok || quote.cost == null) {
          if (!byKey.has(nk) && !blocks.has(nk) && quote.block) {
            blocks.set(nk, {
              block: quote.block,
              need: quote.cost != null ? node.cost + quote.cost : undefined,
              terrain: quote.terrain,
              edgeClosed: quote.edgeClosed,
            })
          }
          continue
        }
        const nextCost = node.cost + quote.cost
        const nextSteps = node.steps + 1
        const existing = byKey.get(nk)
        if (
          existing &&
          (existing.cost < nextCost || (existing.cost === nextCost && existing.steps <= nextSteps))
        ) {
          continue
        }
        byKey.set(nk, {
          q: next.q,
          r: next.r,
          cost: nextCost,
          steps: nextSteps,
          prev: item.key,
          stops: quote.stops,
          transit: quote.transit,
          phrase: quote.phrase,
          terrain: quote.terrain,
          terrainCost: quote.terrainCost,
          edge: quote.edge,
          edgeCost: quote.edgeCost,
        })
        blocks.delete(nk)
        queue.push({ key: nk, cost: nextCost, steps: nextSteps })
      }
    }
  }

  const reach: MovePlan['reach'] = []
  for (const node of byKey.values()) {
    if (!node.prev || node.transit) continue
    reach.push({ q: node.q, r: node.r, cost: node.cost, stops: node.stops })
  }
  const zones = [...zone].map((key) => {
    const [q, r] = key.split(',').map(Number)
    return { q: q!, r: r! }
  })
  return {
    remaining,
    op: effectiveOp(map, mover),
    spent,
    stopped,
    inZone,
    zones,
    reach,
    origin: { q: mover.q, r: mover.r },
    byKey,
    blocks,
    weather,
  }
}

/** Hexes entered on the cheapest path, not including the piece's current hex. */
export function pathHexes(plan: MovePlan, q: number, r: number): { q: number; r: number }[] {
  const node = plan.byKey.get(cellKey(q, r))
  if (!node?.prev) return []
  const path: { q: number; r: number }[] = []
  let cursor: ReachNode | undefined = node
  while (cursor?.prev) {
    path.push({ q: cursor.q, r: cursor.r })
    cursor = plan.byKey.get(cursor.prev)
  }
  path.reverse()
  return path
}

export interface MovePathStep {
  q: number
  r: number
  terrain: Terrain
  terrainCost: number
  edge: 'river' | 'bridge' | null
  edgeCost: number
  /** Cost of this one step, unlike `reach.cost`, which is cumulative. */
  stepCost: number
  totalCost: number
}

/** Detailed cheapest path for on-map teaching hints. */
export function pathSteps(plan: MovePlan, q: number, r: number): MovePathStep[] {
  const node = plan.byKey.get(cellKey(q, r))
  if (!node?.prev) return []
  const path: MovePathStep[] = []
  let cursor: ReachNode | undefined = node
  while (cursor?.prev) {
    const previous = plan.byKey.get(cursor.prev)
    if (!previous || !cursor.terrain) break
    path.push({
      q: cursor.q,
      r: cursor.r,
      terrain: cursor.terrain,
      terrainCost: cursor.terrainCost,
      edge: cursor.edge,
      edgeCost: cursor.edgeCost,
      stepCost: cursor.cost - previous.cost,
      totalCost: cursor.cost,
    })
    cursor = previous
  }
  path.reverse()
  return path
}

function blockText(note: BlockNote, plan: MovePlan): string {
  if (note.block === 'short' && note.need != null) {
    return `Needs ${note.need} OP, ${plan.remaining} left`
  }
  if (note.block === 'enemy') return 'Hex is occupied by the enemy'
  if (note.block === 'zoc-to-zoc') return 'Cannot step from one zone of control into the next'
  if (note.block === 'friendly-stop') return 'A friendly counter in a zone of control: you cannot stop on it'
  if (note.block === 'impassable') {
    if (note.edgeClosed) return 'Bridge is closed by fog'
    if (note.terrain === 'swamp') return `Swamp is impassable in ${WEATHER_WHEN[plan.weather]}`
    return 'Hex is impassable'
  }
  return 'Move stopped: the counter already entered a zone of control'
}

/** What the pointer is resting on, for the status line. */
export function explainHex(plan: MovePlan, q: number, r: number): string {
  if (q === plan.origin.q && r === plan.origin.r) {
    return `Here. OP ${plan.remaining} of ${plan.op}`
  }
  if (plan.stopped) return 'Move stopped: the counter already entered a zone of control'
  if (plan.remaining <= 0) return 'No OP left'
  const node = plan.byKey.get(cellKey(q, r))
  if (node?.transit) return 'Friendly counter. You may pass through, not stop'
  if (node?.prev) {
    const bits: string[] = []
    let cursor: ReachNode | undefined = node
    while (cursor?.prev) {
      bits.push(cursor.phrase)
      cursor = plan.byKey.get(cursor.prev)
    }
    bits.reverse()
    const left = plan.remaining - node.cost
    const stop = node.stops ? '. Stop in the zone of control' : ''
    return `${bits.join(' · ')} = ${node.cost}. ${left} left${stop}`
  }
  const blocked = plan.blocks.get(cellKey(q, r))
  if (blocked) return blockText(blocked, plan)
  return `Out of reach for ${plan.remaining} OP`
}

export function moverLine(unit: PlacedUnit, plan: MovePlan): string {
  const def = unitById(unit.id)
  const name = def ? `${def.badge} ${def.name}` : unit.id
  const face = unit.step === 1 ? ', reduced' : ''
  if (plan.stopped) {
    return `${name}${face}. Move stopped in a zone of control. OP ${plan.remaining} of ${plan.op}. A new turn clears the stop`
  }
  if (plan.remaining <= 0) return `${name}${face}. No OP left. A new turn restores ${plan.op}`
  if (plan.inZone) {
    return `${name}${face} in a zone of control. Exit only into a hex outside the zone. OP ${plan.remaining} of ${plan.op}`
  }
  return `${name}${face}. OP ${plan.remaining} of ${plan.op}`
}

export interface MoveOverlay {
  zones: { q: number; r: number }[]
  reach: { q: number; r: number; cost: number; stops: boolean }[]
  path: MovePathStep[]
  remaining: number
  weather: Weather
  stopped: boolean
}
