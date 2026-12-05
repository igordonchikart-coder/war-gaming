/**
 * One move: spend OP, pay the hex plus the border being crossed, stop in enemy ZOC.
 * Recon may ignore ZOC after spending its equipment. Weather is rolled for the day.
 * A friendly piece does not block the path and does not project a zone.
 * The piece cannot end on an occupied hex: these sheets have no stacking rule.
 *
 * VI.16 organized withdrawal: leave enemy ZOC into a hex outside it for terrain+weather+2 OP;
 * then continue without re-entering ZOC; cannot attack until the next day.
 * VI.17 risky withdrawal: only when no organized exit hex exists; into another ZOC hex for
 * terrain+weather+3 OP; D6 1 damage/stay, 2 stay, 3–6 move; movement ends; no attack today.
 */

import { oddqDistance, oddqNeighbors } from '../hex/math'
import { hexSideLabelI18n, terrainLabelI18n, t } from '../i18n'
import type { MessageKey } from '../i18n'
import { getTerrain, inBounds, sideBetween, unitOnHex } from '../map/model/map'
import type { MapData, PlacedUnit, Terrain } from '../map/model/types'
import { bonusOp, hasKarlWeberBonus } from './characters'
import { applyCombatStep, isHospitalized } from './procedures'
import { unitById, type Side } from './roster'
import { crossingOf, movementCost, type Weather } from './tables'
import { tokenOnEdge } from './tokenEdge'
import { destroyAffectsHex } from './towns'

/** VI.16.2 — extra OP when leaving an enemy ZOC into a hex outside it. */
export const ORGANIZED_WITHDRAWAL_PENALTY = 2
/** VI.17.2 — extra OP for a risky ZOC-to-ZOC withdrawal attempt. */
export const RISKY_WITHDRAWAL_PENALTY = 3

/** Localized weather name (call at render time — language can change). */
export function weatherLabel(weather: Weather): string {
  return t(`weather.${weather}` as MessageKey)
}

/** @deprecated Prefer weatherLabel() so the UI follows the active language. */
export const WEATHER_LABELS: Record<Weather, string> = {
  sun: 'Sun',
  rain: 'Rain',
  storm: 'Downpour',
  fog: 'Fog',
  snow: 'Snow',
}

/** One line under the weather button. Numbers match the movement aid. */
export function weatherNote(weather: Weather): string {
  return t(`weather.note.${weather}` as MessageKey)
}

/** @deprecated Prefer weatherNote(). */
export const WEATHER_NOTES: Record<Weather, string> = {
  sun: 'No modifier.',
  rain: 'Field, forest and swamp +1. Bridge +1.',
  storm: 'Swamp is impassable. Road and town +1, field and forest +2. River +1, bridge +2.',
  fog: 'Ordinary bridge costs 3 OP. New pontoon construction is forbidden.',
  snow: 'Swamp is impassable. Field, forest, town and river +1. Bridge +2.',
}

function weatherWhen(weather: Weather): string {
  return t(`move.weather.${weather}` as MessageKey)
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
  | 'zoc-reenter'
  | 'stopped'
  | 'short'

/** How a highlighted destination was opened for this mover. */
export type ReachKind = 'move' | 'disengage' | 'risky'

interface BlockNote {
  block: MoveBlock
  need?: number
  terrain: Terrain | null
  /** The border is closed or is a river without a bridge/pontoon. */
  edgeClosed: boolean
  /** p.37 — pontoon exists but another division already crossed today. */
  pontoonReserved?: string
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
  /** Karl Weber's conditional +1 OP has a road/forest on this route. */
  weber: boolean
  /** Path already paid VI.16 exit — further steps may not enter enemy ZOC. */
  disengaged: boolean
  kind: ReachKind
  /** VI.16 / VI.17 extra OP on the step that entered this hex. */
  zocPenalty: number
}

export interface MovePlan {
  remaining: number
  op: number
  spent: number
  stopped: boolean
  inZone: boolean
  /** VI.17.5 — no open adjacent hex (enemy or impassable only). */
  encircled: boolean
  /** True when an adjacent hex outside ZOC is a legal organized-exit destination. */
  canOrganize: boolean
  zones: { q: number; r: number }[]
  reach: { q: number; r: number; cost: number; stops: boolean; kind: ReachKind }[]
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
  pontoonReserved?: string
  stops: boolean
  transit: boolean
  organized: boolean
  kind: ReachKind
  zocPenalty: number
}

type QuoteStepOptions = {
  /** VI.16 — pay +2 when leaving ZOC into a hex outside it. */
  organizedExit?: boolean
  /** After VI.16, further steps may not enter enemy ZOC. */
  noEnterZoc?: boolean
  /** VI.17 — allow ZOC→ZOC for a risky attempt quote. */
  allowZocToZoc?: boolean
  /** VI.17 — pay +3 on top of terrain/weather. */
  riskyExit?: boolean
}

function edgeCrossingForStep(
  map: MapData,
  from: { q: number; r: number },
  to: { q: number; r: number },
  mover: PlacedUnit,
  weather: Weather,
) {
  const crossing = crossingOf(sideBetween(map, from, to), weather)
  const pontoonToken = (map.tokens ?? []).find(
    (t) => t.kind === 'pontoon' && tokenOnEdge(t, from, to),
  )
  // p.37 — no more than one division may use a pontoon per game day.
  const formation = unitById(mover.id)?.formation
  const pontoon =
    !!pontoonToken &&
    (!pontoonToken.usedByFormations?.length ||
      (!!formation && pontoonToken.usedByFormations.includes(formation)))
  const rawSide = sideBetween(map, from, to)
  // Edge Destroy (Stuka bridge strike) clears the bridge mark; river without bridge blocks.
  // Legacy: hex-centered Destroy still blocks while the bridge mark remains.
  const edgeDestroyed = (map.tokens ?? []).some((t) => {
    if (t.kind !== 'destroy' || t.q2 == null || t.r2 == null) return false
    const a = (t.q === from.q && t.r === from.r && t.q2 === to.q && t.r2 === to.r)
    const b = (t.q === to.q && t.r === to.r && t.q2 === from.q && t.r2 === from.r)
    return a || b
  })
  const legacyDestroyedBridge =
    !!rawSide?.bridge &&
    (map.tokens ?? []).some(
      (t) =>
        t.kind === 'destroy' &&
        t.q2 == null &&
        (destroyAffectsHex(map, t, from.q, from.r) || destroyAffectsHex(map, t, to.q, to.r)),
    )
  if (rawSide?.river && !rawSide.bridge && pontoon) {
    return crossingOf({ river: true, bridge: true }, weather)
  }
  if (edgeDestroyed || legacyDestroyedBridge) return { used: null, blocked: true, extra: null }
  return crossing
}

/** True when a pontoon sits on this edge but another division already claimed it today. */
export function pontoonReservedForOther(
  map: MapData,
  from: { q: number; r: number },
  to: { q: number; r: number },
  mover: PlacedUnit,
): string | null {
  const pontoonToken = (map.tokens ?? []).find(
    (t) => t.kind === 'pontoon' && tokenOnEdge(t, from, to),
  )
  if (!pontoonToken?.usedByFormations?.length) return null
  const formation = unitById(mover.id)?.formation
  if (formation && pontoonToken.usedByFormations.includes(formation)) return null
  return pontoonToken.usedByFormations[0] ?? null
}

/**
 * VI.17.5.1 — fully encircled when every adjacent hex is enemy-occupied or impassable
 * (river without bridge/pontoon counts as impassable). Enemy ZOC on free hexes is not enough.
 */
export function isFullyEncircled(map: MapData, unit: PlacedUnit, weather?: Weather): boolean {
  const side = moverSide(unit)
  if (!side) return false
  const w = weather ?? map.weather ?? 'sun'
  let sawNeighbor = false
  for (const next of oddqNeighbors(unit.q, unit.r)) {
    sawNeighbor = true
    if (!inBounds(map, next.q, next.r)) continue
    const terrain = getTerrain(map, next.q, next.r)
    if (!terrain) continue
    const hexCost = movementCost(terrain, w)
    const crossing = edgeCrossingForStep(map, unit, next, unit, w)
    const edgeClosed = crossing.blocked || crossing.used === 'river' || crossing.extra == null
    if (hexCost == null || edgeClosed) continue
    const occupant = unitOnHex(map, next.q, next.r)
    if (occupant && occupant.id !== unit.id) {
      const other = unitById(occupant.id)
      if (other && other.side !== side) continue
    }
    // Empty or friendly adjacent hex that can be entered — not full encirclement.
    return false
  }
  return sawNeighbor
}

/** Adjacent hex outside enemy ZOC that a unit could end an organized withdrawal on. */
export function hasOrganizedWithdrawalHex(
  map: MapData,
  mover: PlacedUnit,
  weather?: Weather,
  canEnter?: (q: number, r: number) => boolean,
): boolean {
  const side = moverSide(mover)
  if (!side) return false
  const w = weather ?? map.weather ?? 'sun'
  const zone = enemyZone(map, side)
  if (!zone.has(cellKey(mover.q, mover.r))) return false
  for (const next of oddqNeighbors(mover.q, mover.r)) {
    if (!inBounds(map, next.q, next.r)) continue
    if (canEnter && !canEnter(next.q, next.r)) continue
    if (zone.has(cellKey(next.q, next.r))) continue
    const terrain = getTerrain(map, next.q, next.r)
    if (!terrain) continue
    const hexCost = movementCost(terrain, w)
    const crossing = edgeCrossingForStep(map, mover, next, mover, w)
    const edgeClosed = crossing.blocked || crossing.used === 'river' || crossing.extra == null
    if (hexCost == null || edgeClosed) continue
    const occupant = unitOnHex(map, next.q, next.r)
    if (occupant && occupant.id !== mover.id) continue
    return true
  }
  return false
}

/** True when this committed path paid VI.16 on its first step out of ZOC. */
export function pathUsedOrganizedWithdrawal(
  map: MapData,
  mover: PlacedUnit,
  path: readonly { q: number; r: number }[],
): boolean {
  const side = moverSide(mover)
  if (!side || path.length < 2) return false
  const zone = enemyZone(map, side)
  if (!zone.has(cellKey(mover.q, mover.r))) return false
  const first = path[1]!
  return !zone.has(cellKey(first.q, first.r))
}

function quoteStep(
  map: MapData,
  from: { q: number; r: number },
  to: { q: number; r: number },
  mover: PlacedUnit,
  weather: Weather,
  zone: Set<string>,
  remaining: number,
  opts?: QuoteStepOptions,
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
    organized: false,
    kind: 'move',
    zocPenalty: 0,
  }
  const terrain = getTerrain(map, to.q, to.r)
  if (!terrain) return empty
  const side = moverSide(mover)
  if (!side) return empty
  const fromKey = cellKey(from.q, from.r)
  const toKey = cellKey(to.q, to.r)
  const hexCost = movementCost(terrain, weather)
  const effectiveCrossing = edgeCrossingForStep(map, from, to, mover, weather)
  const edgeClosed = effectiveCrossing.blocked || effectiveCrossing.used === 'river'
  if (hexCost == null || edgeClosed || effectiveCrossing.extra == null) {
    const pontoonReserved = edgeClosed
      ? pontoonReservedForOther(map, from, to, mover) ?? undefined
      : undefined
    return { ...empty, block: 'impassable', terrain, edgeClosed, pontoonReserved }
  }
  const occupant = unitOnHex(map, to.q, to.r)
  if (occupant && occupant.id !== mover.id) {
    const other = unitById(occupant.id)
    if (!other || other.side !== side) return { ...empty, block: 'enemy', terrain }
  }
  const recon = (map.tokens ?? []).some((t) => t.kind === 'recon' && t.unitId === mover.id)
  const toInZone = zone.has(toKey)
  const fromInZone = zone.has(fromKey)
  if (!recon && opts?.noEnterZoc && toInZone) {
    return { ...empty, block: 'zoc-reenter', terrain }
  }
  if (!recon && !opts?.allowZocToZoc && fromInZone && toInZone) {
    return { ...empty, block: 'zoc-to-zoc', terrain }
  }
  const organized = !!opts?.organizedExit && fromInZone && !toInZone
  const risky = !!opts?.riskyExit && fromInZone && toInZone
  const penalty = organized
    ? ORGANIZED_WITHDRAWAL_PENALTY
    : risky
      ? RISKY_WITHDRAWAL_PENALTY
      : 0
  const cost = hexCost + effectiveCrossing.extra + penalty
  // After organized exit, destination is outside ZOC — do not stop.
  // Risky success lands in ZOC but movement ends by rule, not by "stops" flag.
  const stops = !recon && toInZone && !organized && !risky
  const friendly = occupant != null && occupant.id !== mover.id
  if (friendly && (stops || organized || risky)) return { ...empty, block: 'friendly-stop', terrain }
  const edgeKind =
    effectiveCrossing.used === 'river' || effectiveCrossing.used === 'bridge'
      ? effectiveCrossing.used
      : null
  const edge = edgeKind ? hexSideLabelI18n(edgeKind) : null
  const terrainName = terrainLabelI18n(terrain)
  let phrase = edge
    ? `${terrainName} ${hexCost}+${edge.toLowerCase()} ${effectiveCrossing.extra}`
    : `${terrainName} ${hexCost}`
  if (organized) phrase += t('move.phraseLeave', { n: ORGANIZED_WITHDRAWAL_PENALTY })
  if (risky) phrase += t('move.phraseRisk', { n: RISKY_WITHDRAWAL_PENALTY })
  if (cost > remaining) return { ...empty, block: 'short', cost, terrain, phrase }
  const kind: ReachKind = organized ? 'disengage' : risky ? 'risky' : 'move'
  return {
    ok: true,
    cost,
    phrase,
    terrain,
    terrainCost: hexCost,
    edge: effectiveCrossing.used,
    edgeCost: effectiveCrossing.extra,
    edgeClosed: false,
    stops,
    transit: friendly,
    organized,
    kind,
    zocPenalty: penalty,
  }
}

export type PlanMoveOptions = {
  /** When false, the hex is off the printed sheet and cannot be entered. */
  canEnter?: (q: number, r: number) => boolean
  /**
   * After an organized withdrawal on an earlier leg (e.g. planMoveVia),
   * further movement may not re-enter enemy ZOC (VI.16.3).
   */
  noEnterZoc?: boolean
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
  const hospitalized = isHospitalized(map, mover.id)
  const working = (map.tokens ?? []).some((t) => t.kind === 'repair' && t.workerId === mover.id)
  const recon = (map.tokens ?? []).some((t) => t.kind === 'recon' && t.unitId === mover.id)
  // After entering ZOC this day, normal movement stops. Organized/risky start of turn
  // (spent === 0 while already in ZOC) is handled below.
  const stopped = hospitalized || working || (!recon && spent > 0 && inZone)
  const encircled = isFullyEncircled(map, mover, weather)
  const canOrganize = hasOrganizedWithdrawalHex(map, mover, weather, canEnter)
  const forceNoEnterZoc = !!options?.noEnterZoc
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
    weber: getTerrain(map, mover.q, mover.r) === 'road' || getTerrain(map, mover.q, mover.r) === 'forest',
    disengaged: forceNoEnterZoc,
    kind: 'move',
    zocPenalty: 0,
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
        const fromOriginInZone = item.key === originKey && inZone && !recon
        const toInZone = zone.has(nk)
        // VI.16 only: from ZOC to outside. ZOC→ZOC is VI.17 (added after the BFS).
        if (fromOriginInZone && toInZone) continue
        const quote = quoteStep(map, node, next, mover, weather, zone, remaining - node.cost, {
          organizedExit: fromOriginInZone && !toInZone,
          noEnterZoc: node.disengaged || forceNoEnterZoc,
        })
        if (!quote.ok || quote.cost == null) {
          if (!byKey.has(nk) && !blocks.has(nk) && quote.block) {
            blocks.set(nk, {
              block: quote.block,
              need: quote.cost != null ? node.cost + quote.cost : undefined,
              terrain: quote.terrain,
              edgeClosed: quote.edgeClosed,
              pontoonReserved: quote.pontoonReserved,
            })
          }
          continue
        }
        const nextCost = node.cost + quote.cost
        const nextSteps = node.steps + 1
        const nextWeber = node.weber || quote.terrain === 'road' || quote.terrain === 'forest'
        if (hasKarlWeberBonus(map, mover) && !nextWeber && nextCost > Math.max(0, remaining - 1)) {
          if (!blocks.has(nk)) {
            blocks.set(nk, {
              block: 'short',
              need: spent + nextCost,
              terrain: quote.terrain,
              edgeClosed: false,
            })
          }
          continue
        }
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
          weber: nextWeber,
          disengaged: node.disengaged || quote.organized,
          kind: quote.kind,
          zocPenalty: quote.zocPenalty,
        })
        blocks.delete(nk)
        queue.push({ key: nk, cost: nextCost, steps: nextSteps })
      }
    }

    // VI.17 — risky exits only when no organized destination exists.
    if (inZone && !recon && !canOrganize && !forceNoEnterZoc) {
      for (const next of oddqNeighbors(mover.q, mover.r)) {
        if (!inBounds(map, next.q, next.r)) continue
        if (canEnter && !canEnter(next.q, next.r)) continue
        const nk = cellKey(next.q, next.r)
        if (!zone.has(nk)) continue
        if (byKey.has(nk) && byKey.get(nk)!.prev) continue
        const quote = quoteStep(map, mover, next, mover, weather, zone, remaining, {
          allowZocToZoc: true,
          riskyExit: true,
        })
        if (!quote.ok || quote.cost == null) {
          if (!byKey.has(nk) && !blocks.has(nk) && quote.block) {
            blocks.set(nk, {
              block: quote.block,
              need: quote.cost != null ? quote.cost : undefined,
              terrain: quote.terrain,
              edgeClosed: quote.edgeClosed,
              pontoonReserved: quote.pontoonReserved,
            })
          }
          continue
        }
        byKey.set(nk, {
          q: next.q,
          r: next.r,
          cost: quote.cost,
          steps: 1,
          prev: originKey,
          stops: false,
          transit: false,
          phrase: quote.phrase,
          terrain: quote.terrain,
          terrainCost: quote.terrainCost,
          edge: quote.edge,
          edgeCost: quote.edgeCost,
          weber: quote.terrain === 'road' || quote.terrain === 'forest',
          disengaged: false,
          kind: 'risky',
          zocPenalty: quote.zocPenalty,
        })
        blocks.delete(nk)
      }
    }
  }

  const reach: MovePlan['reach'] = []
  for (const node of byKey.values()) {
    if (!node.prev || node.transit) continue
    reach.push({ q: node.q, r: node.r, cost: node.cost, stops: node.stops, kind: node.kind })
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
    encircled,
    canOrganize,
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
  /** VI.16 leave-ZOC (+2) or VI.17 risk (+3) on this step. */
  zocPenalty: number
  kind: ReachKind
  /** Cost of this one step, unlike `reach.cost`, which is cumulative. */
  stepCost: number
  totalCost: number
}

export interface MoveRoute {
  /** Complete route including the unit's starting hex. */
  path: { q: number; r: number }[]
  steps: MovePathStep[]
  /** OP spent by this route, excluding OP already spent earlier today. */
  cost: number
  via: { q: number; r: number }
}

/** Follow the exact adjacent hex trail drawn by the pointer. */
export function planMoveTrail(
  map: MapData,
  mover: PlacedUnit,
  weather: Weather,
  trail: readonly { q: number; r: number }[],
  options?: PlanMoveOptions,
): MoveRoute | null {
  if (!trail.length) return null
  const base = planMove(map, mover, weather, options)
  const side = moverSide(mover)
  if (!side || base.stopped || base.remaining <= 0) return null
  // Risky destinations are single-hex attempts, not drawn trails.
  if (trail.some((cell) => base.reach.find((r) => r.q === cell.q && r.r === cell.r)?.kind === 'risky')) {
    return null
  }

  const zone = enemyZone(map, side)
  const path = [{ q: mover.q, r: mover.r }]
  const steps: MovePathStep[] = []
  const visited = new Set([cellKey(mover.q, mover.r)])
  let current = { q: mover.q, r: mover.r }
  let totalCost = 0
  let stopped = false
  let disengaged = !!options?.noEnterZoc
  const startInZone = zone.has(cellKey(mover.q, mover.r))
  const recon = (map.tokens ?? []).some((t) => t.kind === 'recon' && t.unitId === mover.id)
  let weber = getTerrain(map, mover.q, mover.r) === 'road' || getTerrain(map, mover.q, mover.r) === 'forest'

  for (let index = 0; index < trail.length; index++) {
    const next = trail[index]!
    const nextKey = cellKey(next.q, next.r)
    if (visited.has(nextKey)) return null
    if (!oddqNeighbors(current.q, current.r).some((cell) => cell.q === next.q && cell.r === next.r)) return null
    if (options?.canEnter && !options.canEnter(next.q, next.r)) return null
    if (stopped) return null

    const fromOrigin = index === 0 && startInZone && !recon
    const toInZone = zone.has(nextKey)
    if (fromOrigin && toInZone) return null
    const quote = quoteStep(map, current, next, mover, weather, zone, base.remaining - totalCost, {
      organizedExit: fromOrigin && !toInZone,
      noEnterZoc: disengaged,
    })
    if (!quote.ok || quote.cost == null || !quote.terrain) return null
    totalCost += quote.cost
    weber = weber || quote.terrain === 'road' || quote.terrain === 'forest'
    if (quote.organized) disengaged = true
    steps.push({
      q: next.q,
      r: next.r,
      terrain: quote.terrain,
      terrainCost: quote.terrainCost,
      edge: quote.edge,
      edgeCost: quote.edgeCost,
      zocPenalty: quote.zocPenalty,
      kind: quote.kind,
      stepCost: quote.cost,
      totalCost,
    })
    path.push({ q: next.q, r: next.r })
    visited.add(nextKey)
    current = next
    stopped = quote.stops

    // Friendly pieces may be crossed, but the route cannot finish on one.
    if (index === trail.length - 1 && quote.transit) return null
  }

  // Karl's extra point is available only if this exact route used road/forest.
  if (hasKarlWeberBonus(map, mover) && !weber && totalCost > Math.max(0, base.remaining - 1)) return null

  return {
    path,
    steps,
    cost: totalCost,
    via: path.length > 2 ? path[path.length - 2]! : path[0]!,
  }
}

/** Detailed cheapest path for on-map teaching hints. */
export function pathSteps(plan: MovePlan, q: number, r: number): MovePathStep[] {
  const node = plan.byKey.get(cellKey(q, r))
  // Friendly hexes are transit-only — never draw a “stop here” route onto them.
  if (!node?.prev || node.transit) return []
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
      zocPenalty: cursor.zocPenalty,
      kind: cursor.kind,
      stepCost: cursor.cost - previous.cost,
      totalCost: cursor.cost,
    })
    cursor = previous
  }
  path.reverse()
  return path
}

/**
 * Build one legal route constrained through a hovered waypoint. This keeps
 * movement a single click/action while letting the player choose which side
 * of an obstacle an otherwise automatic route should use.
 */
export function planMoveVia(
  map: MapData,
  mover: PlacedUnit,
  weather: Weather,
  via: { q: number; r: number },
  target: { q: number; r: number },
  options?: PlanMoveOptions,
): MoveRoute | null {
  // A remembered hover is a forward waypoint, never a command to walk past a
  // nearer target and then double back. The unit's own hex only deselects it.
  if (target.q === mover.q && target.r === mover.r) return null
  if (oddqDistance(mover, via) >= oddqDistance(mover, target)) return null

  const first = planMove(map, mover, weather, options)
  const viaIsOrigin = via.q === mover.q && via.r === mover.r
  const viaReach = viaIsOrigin
    ? { cost: 0, kind: 'move' as ReachKind }
    : first.reach.find((cell) => cell.q === via.q && cell.r === via.r)
  if (!viaReach) return null
  if (viaReach.kind === 'risky') return null

  const firstHexes = viaIsOrigin ? [] : pathHexes(first, via.q, via.r)
  const firstSteps = viaIsOrigin ? [] : pathSteps(first, via.q, via.r)
  if (target.q === via.q && target.r === via.r) {
    return {
      path: [{ q: mover.q, r: mover.r }, ...firstHexes],
      steps: firstSteps,
      cost: viaReach.cost,
      via: { ...via },
    }
  }

  // Plan the second leg from the waypoint with the first leg's OP already paid.
  // Moving the piece in this temporary map also makes occupancy/ZOC checks exact.
  const simulatedUnits = (map.units ?? []).map((unit) =>
    unit.id === mover.id
      ? { ...unit, q: via.q, r: via.r, spent: (mover.spent ?? 0) + viaReach.cost }
      : unit,
  )
  const simulatedMap: MapData = { ...map, units: simulatedUnits }
  const atVia = simulatedUnits.find((unit) => unit.id === mover.id)
  if (!atVia) return null
  // Never revisit the origin or any earlier route cell. Besides looking wrong,
  // a loop could pay twice for the same ground and re-cross a pontoon/mine.
  const firstLeg = new Set(
    [{ q: mover.q, r: mover.r }, ...firstHexes]
      .filter((cell) => cell.q !== via.q || cell.r !== via.r)
      .map((cell) => cellKey(cell.q, cell.r)),
  )
  const leftZoc = pathUsedOrganizedWithdrawal(map, mover, [
    { q: mover.q, r: mover.r },
    ...firstHexes,
  ])
  const secondOptions: PlanMoveOptions = {
    ...options,
    noEnterZoc: leftZoc || options?.noEnterZoc,
    canEnter: (q, r) => !firstLeg.has(cellKey(q, r)) && (options?.canEnter?.(q, r) ?? true),
  }
  const second = planMove(simulatedMap, atVia, weather, secondOptions)
  const targetReach = second.reach.find((cell) => cell.q === target.q && cell.r === target.r)
  if (!targetReach) return null

  const secondHexes = pathHexes(second, target.q, target.r)
  const secondSteps = pathSteps(second, target.q, target.r).map((step) => ({
    ...step,
    totalCost: viaReach.cost + step.totalCost,
  }))
  return {
    path: [{ q: mover.q, r: mover.r }, ...firstHexes, ...secondHexes],
    steps: [...firstSteps, ...secondSteps],
    cost: viaReach.cost + targetReach.cost,
    via: { ...via },
  }
}

function blockText(note: BlockNote, plan: MovePlan): string {
  if (note.block === 'short' && note.need != null) {
    const leave =
      plan.inZone && plan.canOrganize
        ? t('move.leaveZocNote', { n: ORGANIZED_WITHDRAWAL_PENALTY })
        : ''
    return t('move.needsOp', { need: note.need, leave, left: plan.remaining })
  }
  if (note.block === 'enemy') return t('move.enemyOccupied')
  if (note.block === 'zoc-to-zoc') {
    return plan.canOrganize
      ? t('move.zocOrganize', { n: ORGANIZED_WITHDRAWAL_PENALTY })
      : t('move.zocRisky', { n: RISKY_WITHDRAWAL_PENALTY })
  }
  if (note.block === 'zoc-reenter') {
    return t('move.zocReenter')
  }
  if (note.block === 'friendly-stop') return t('move.friendlyStop')
  if (note.block === 'impassable') {
    if (note.pontoonReserved) {
      return t('move.pontoonUsed', { who: note.pontoonReserved })
    }
    if (note.edgeClosed) return t('move.riverNeeds')
    if (note.terrain === 'swamp') return t('move.swampWeather', { weather: weatherWhen(plan.weather) })
    return t('move.impassable')
  }
  return t('move.stoppedZoc')
}

export type BlockedHexHint = {
  title: string
  detail: string
}

/**
 * Same information as `explainHex`, shaped for the on-map route card when the
 * hovered hex is not a legal destination (soft rose wash via blockedAt).
 * Far hexes return null — no tip beyond the adjacent / frontier cells.
 */
export function blockedHexHint(plan: MovePlan, q: number, r: number): BlockedHexHint | null {
  // Own hex — cannot “move in place”; ZoC advice lives in the status line / purple hex tips.
  if (q === plan.origin.q && r === plan.origin.r) return null
  const node = plan.byKey.get(cellKey(q, r))
  if (node?.prev && !node.transit) return null
  // Friendly hex: pass-through only — no deny tip / red wash (path simply will not stop here).
  if (node?.transit) return null
  const adjacent = oddqDistance(plan.origin, { q, r }) === 1
  const blocked = plan.blocks.get(cellKey(q, r))
  // Ally in ZOC / stop-on-friend — quiet; no rose wash or tip card.
  if (blocked?.block === 'friendly-stop') return null
  // Enemy counter — no wash / “cannot move here” card (attack is a separate mark).
  if (blocked?.block === 'enemy') return null
  // Only explain nearby failures (next to the unit or on the reach frontier).
  if (!adjacent && !blocked) return null

  if (plan.stopped) {
    return {
      title: t('move.cannotHere'),
      detail: t('move.stoppedToday'),
    }
  }
  if (plan.remaining <= 0) {
    return { title: t('move.noOp'), detail: t('move.newTurnOp') }
  }
  if (blocked) {
    const title =
      blocked.block === 'short'
        ? t('move.notEnoughOp')
        : blocked.block === 'zoc-to-zoc' || blocked.block === 'zoc-reenter'
          ? t('move.blockedZoc')
          : blocked.block === 'impassable'
            ? blocked.pontoonReserved
              ? t('move.pontoonReserved')
              : t('move.impassableTitle')
            : t('move.cannotHere')
    return { title, detail: blockText(blocked, plan) }
  }
  if (plan.inZone) {
    return {
      title: t('move.blockedZoc'),
      detail: plan.canOrganize
        ? t('move.zocExitBlue', { n: ORGANIZED_WITHDRAWAL_PENALTY, left: plan.remaining })
        : t('move.zocExitPurple', { n: RISKY_WITHDRAWAL_PENALTY, left: plan.remaining }),
    }
  }
  // Beyond green reach — no rose wash / tip; click clears selection instead.
  return null
}

/** What the pointer is resting on, for the status line. */
export function explainHex(plan: MovePlan, q: number, r: number): string {
  if (q === plan.origin.q && r === plan.origin.r) {
    return t('move.here', { left: plan.remaining, op: plan.op })
  }
  if (plan.stopped) return t('move.stoppedZoc')
  if (plan.remaining <= 0) return t('move.noOp')
  const node = plan.byKey.get(cellKey(q, r))
  if (node?.transit) return t('move.friendlyPass')
  if (node?.prev) {
    const bits: string[] = []
    let cursor: ReachNode | undefined = node
    while (cursor?.prev) {
      bits.push(cursor.phrase)
      cursor = plan.byKey.get(cursor.prev)
    }
    bits.reverse()
    const left = plan.remaining - node.cost
    if (node.kind === 'risky') {
      return t('move.riskyExtra', {
        path: bits.join(' · '),
        cost: node.cost,
        n: RISKY_WITHDRAWAL_PENALTY,
      })
    }
    const stop = node.stops ? t('move.stopZoc') : ''
    const exit =
      node.kind === 'disengage'
        ? t('move.exitNoAttack', { n: ORGANIZED_WITHDRAWAL_PENALTY })
        : ''
    return t('move.pathCost', {
      path: bits.join(' · '),
      cost: node.cost,
      left,
      exit,
      stop,
    })
  }
  const blocked = plan.blocks.get(cellKey(q, r))
  if (blocked) return blockText(blocked, plan)
  return t('move.outOfReach', { left: plan.remaining })
}

export function moverLine(unit: PlacedUnit, plan: MovePlan): string {
  const def = unitById(unit.id)
  const name = def ? `${def.badge} ${def.name}` : unit.id
  const face = unit.step === 1 ? t('tray.reduced') : ''
  if (plan.stopped) {
    return t('move.lineStopped', { name, face, left: plan.remaining, op: plan.op })
  }
  if (plan.remaining <= 0) return t('move.lineNoOp', { name, face, op: plan.op })
  if (plan.inZone) {
    if (plan.encircled) {
      return t('move.lineEncircled', { name, face, left: plan.remaining, op: plan.op })
    }
    if (plan.canOrganize) {
      return t('move.lineOrganize', { name, face, left: plan.remaining, op: plan.op })
    }
    return t('move.lineRisky', { name, face, left: plan.remaining, op: plan.op })
  }
  return t('move.lineReady', { name, face, left: plan.remaining, op: plan.op })
}

export interface RiskyWithdrawalResult {
  map: MapData
  die: number
  moved: boolean
  damaged: boolean
  destroyed: boolean
  cost: number
  notes: string[]
}

/**
 * VI.17 — pay terrain+weather+3, roll D6, end movement, mark attacked.
 * 1: stay + damage · 2: stay · 3–6: move to the chosen ZOC hex.
 */
export function resolveRiskyWithdrawal(
  map: MapData,
  mover: PlacedUnit,
  dest: { q: number; r: number },
  die: number,
  options?: PlanMoveOptions,
): RiskyWithdrawalResult | { error: string } {
  if (!(die >= 1 && die <= 6)) return { error: 'D6 must be 1–6' }
  const plan = planMove(map, mover, map.weather ?? 'sun', options)
  const target = plan.reach.find((cell) => cell.q === dest.q && cell.r === dest.r && cell.kind === 'risky')
  if (!target) return { error: 'Not a legal risky withdrawal hex' }
  const cost = target.cost
  const notes: string[] = [`Risky withdrawal · D${die} · paid ${cost} OP`]
  const op = effectiveOp(map, mover)
  // VI.17.4 — movement ends; unused OP cannot be spent.
  const spent = op
  let next = map
  const units = (next.units ?? []).map((unit) => {
    if (unit.id !== mover.id) return unit
    const updated: PlacedUnit = {
      id: unit.id,
      q: unit.q,
      r: unit.r,
      step: unit.step,
      spent,
      attacked: true,
    }
    return updated
  })
  next = { ...next, units }

  if (die === 1) {
    next = applyCombatStep(next, mover.id, 1)
    const destroyed = !placedUnitAfter(next, mover.id)
    notes.push(destroyed ? 'Failed · destroyed' : 'Failed · 1 damage')
    return { map: next, die, moved: false, damaged: true, destroyed, cost, notes }
  }
  if (die === 2) {
    notes.push('Failed · no damage')
    return { map: next, die, moved: false, damaged: false, destroyed: false, cost, notes }
  }

  const still = (next.units ?? []).find((unit) => unit.id === mover.id)
  if (!still) return { map: next, die, moved: false, damaged: true, destroyed: true, cost, notes }
  const movedUnits = (next.units ?? []).map((unit) =>
    unit.id === mover.id
      ? { ...unit, q: dest.q, r: dest.r, spent, attacked: true }
      : unit,
  )
  next = { ...next, units: movedUnits }
  if (next.tokens?.length) {
    next = {
      ...next,
      tokens: next.tokens.map((tok) =>
        tok.unitId === mover.id ? { ...tok, q: dest.q, r: dest.r } : tok,
      ),
    }
  }
  next = recordPontoonUse(next, mover.id, [
    { q: mover.q, r: mover.r },
    { q: dest.q, r: dest.r },
  ])
  notes.push(`Moved to ${dest.q},${dest.r}`)
  return { map: next, die, moved: true, damaged: false, destroyed: false, cost, notes }
}

function placedUnitAfter(map: MapData, id: string): PlacedUnit | null {
  return (map.units ?? []).find((unit) => unit.id === id) ?? null
}

/** Record the one division allowed to use each pontoon during this game day. */
export function recordPontoonUse(
  map: MapData,
  unitId: string,
  path: readonly { q: number; r: number }[],
): MapData {
  const formation = unitById(unitId)?.formation
  if (!formation || path.length < 2 || !map.tokens?.length) return map
  const used = new Set<string>()
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!
    const b = path[i]!
    const side = sideBetween(map, a, b)
    if (!side?.river || side.bridge) continue
    for (const tok of map.tokens) {
      if (tok.kind === 'pontoon' && tokenOnEdge(tok, a, b)) used.add(tok.id)
    }
  }
  if (!used.size) return map
  return {
    ...map,
    tokens: map.tokens.map((tok) => used.has(tok.id)
      ? { ...tok, usedByFormations: [...new Set([...(tok.usedByFormations ?? []), formation])] }
      : tok),
  }
}

export interface MoveOverlay {
  zones: { q: number; r: number }[]
  reach: { q: number; r: number; cost: number; stops: boolean; kind?: ReachKind }[]
  path: MovePathStep[]
  remaining: number
  weather: Weather
  stopped: boolean
  /** Hovered illegal hex — soft rose wash (tip card explains why). */
  blockedAt?: { q: number; r: number } | null
  /** Hovered hex is illegal — tip card copy. */
  blocked?: BlockedHexHint | null
}
