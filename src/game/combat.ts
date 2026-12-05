/**
 * Combat resolve from rules VI (pages 38–53).
 * Ratio CRT, joint attack, defensive support, retreat, river damage, advance.
 */

import { oddqNeighbors } from '../hex/math'
import {
  getTerrain,
  inBounds,
  placedUnit,
  sideBetween,
  unitOnHex,
} from '../map/model/map'
import type { MapData, MapToken, PlacedUnit, Terrain } from '../map/model/types'
import {
  abilityBonusAp,
  applyAbilitySpends,
  applyForestWolves,
  breakthroughProtector,
  defaultAbilityUses,
  spendGearById,
  type AbilityUse,
} from './abilities'
import { bonusAttackAp, bonusDefenseAp } from './characters'
import { tokenOnEdge } from './tokenEdge'
import { destroyAffectsHex } from './towns'
import {
  applyCombatStep,
  cancelHospitalOnAttack,
  clearAttackTokens,
  isEngineering,
  isHospitalized,
  pendingAttacks,
} from './procedures'
import { unitById, type Side } from './roster'
import { equipmentById } from './equipment'
import { compatibleEquipmentKinds, gearOnUnit, newGearId } from './equipmentOps'
import { enemyZone, isFullyEncircled } from './move'
import { activeSideOf } from './turn'
import {
  CRT_MIN_RATIO,
  CRT_RATIO_LABELS,
  crossingOf,
  crtColumnIndex,
  crtOdds,
  crtResult,
  movementCost,
  type CrtResult,
  type Weather,
} from './tables'

function cellKey(q: number, r: number): string {
  return `${q},${r}`
}

function weatherOf(map: MapData): Weather {
  return map.weather ?? 'sun'
}

/** Current face AP of a regiment. */
export function unitAp(unit: PlacedUnit): number {
  return unitById(unit.id)?.ap[unit.step] ?? 0
}

function sideOf(unitId: string): Side | null {
  return unitById(unitId)?.side ?? null
}

/** Bridge mark, or a pontoon on this shared side. */
function edgeMarks(
  map: MapData,
  a: { q: number; r: number },
  b: { q: number; r: number },
): { river: boolean; bridge: boolean } | null {
  const side = sideBetween(map, a, b)
  const river = !!side?.river
  const destroyed = (map.tokens ?? []).some(
    (t) => t.kind === 'destroy' && tokenOnEdge(t, a, b),
  )
  let bridge = !!side?.bridge && !destroyed
  if (!bridge) {
    const pontoon = (map.tokens ?? []).some(
      (t) => t.kind === 'pontoon' && tokenOnEdge(t, a, b),
    )
    if (pontoon) bridge = true
  }
  if (!river && !bridge) return null
  return { river, bridge }
}

/** How one attacker approaches the defender hex: land / bridge / river. */
export function approachOf(
  map: MapData,
  from: { q: number; r: number },
  to: { q: number; r: number },
): 'land' | 'bridge' | 'river' {
  const edge = edgeMarks(map, from, to)
  if (!edge) return 'land'
  const weather = weatherOf(map)
  const crossing = crossingOf(edge, weather)
  if (crossing.used === 'bridge') return 'bridge'
  if (crossing.used === 'river') return 'river'
  if (crossing.blocked) return 'river'
  return 'land'
}

/**
 * Water defense for a joint attack (VI.6.3).
 * Any land approach cancels river/bridge. Mixed river+bridge → +1. All river → +2.
 */
export function waterDefenseBonus(
  map: MapData,
  defender: PlacedUnit,
  attackers: PlacedUnit[],
): number {
  if (attackers.length === 0) return 0
  const approaches = attackers.map((a) => approachOf(map, a, defender))
  if (approaches.some((a) => a === 'land')) return 0
  if (approaches.some((a) => a === 'bridge')) return 1
  if (approaches.every((a) => a === 'river')) return 2
  return 0
}

/** Hex terrain defense only (city / forest). Water is separate. */
export function hexDefenseBonus(terrain: Terrain | null): number {
  if (terrain === 'town') return 3
  if (terrain === 'forest') return 2
  return 0
}

/** City hex ruined by a Stuka / Destroy mark. Bridge-edge Destroy does not count. */
export function hexIsRuined(map: MapData, q: number, r: number): boolean {
  return (map.tokens ?? []).some((token) => destroyAffectsHex(map, token, q, r))
}

/** Adjacent enemy units that can join an attack on this defender. */
export function adjacentAttackers(map: MapData, defender: PlacedUnit): PlacedUnit[] {
  const defSide = sideOf(defender.id)
  if (!defSide) return []
  const out: PlacedUnit[] = []
  for (const n of oddqNeighbors(defender.q, defender.r)) {
    const unit = unitOnHex(map, n.q, n.r)
    if (!unit) continue
    const side = sideOf(unit.id)
    if (!side || side === defSide) continue
    out.push(unit)
  }
  return out
}

/**
 * Pick one attacking side when several factions touch the defender.
 * Prefer the side with the most adjacent regiments.
 */
export function attackSideFor(map: MapData, defender: PlacedUnit): Side | null {
  const counts = new Map<Side, number>()
  for (const unit of adjacentAttackers(map, defender)) {
    const side = sideOf(unit.id)
    if (!side) continue
    counts.set(side, (counts.get(side) ?? 0) + 1)
  }
  let best: Side | null = null
  let bestN = -1
  for (const [side, n] of counts) {
    if (n > bestN) {
      best = side
      bestN = n
    }
  }
  return best
}

export function eligibleAttackers(
  map: MapData,
  defender: PlacedUnit,
  side?: Side | null,
): PlacedUnit[] {
  const atkSide = side ?? attackSideFor(map, defender)
  if (!atkSide) return []
  return adjacentAttackers(map, defender).filter(
    (u) => sideOf(u.id) === atkSide && !u.attacked && !isHospitalized(map, u.id) && !isEngineering(map, u.id),
  )
}

/** Regiments already declared for another pending attack (VI.2.6 / VI.2.8). */
export function committedAttackerIds(map: MapData, exceptTokenId?: string): Set<string> {
  const committed = new Set<string>()
  for (const token of map.tokens ?? []) {
    if (token.kind !== 'attack' || token.id === exceptTokenId) continue
    for (const id of token.attackerIds ?? []) committed.add(id)
  }
  return committed
}

/**
 * Friendly regiments that can add full AP to defense (VI.5):
 * at least one attacking regiment sits in their ZOC.
 */
export function defensiveSupporters(
  map: MapData,
  defender: PlacedUnit,
  attackers: PlacedUnit[],
): PlacedUnit[] {
  const defSide = sideOf(defender.id)
  if (!defSide || attackers.length === 0) return []
  const attackHexes = new Set(attackers.map((a) => cellKey(a.q, a.r)))
  const out: PlacedUnit[] = []
  for (const unit of map.units ?? []) {
    if (unit.id === defender.id) continue
    if (sideOf(unit.id) !== defSide) continue
    const covers = oddqNeighbors(unit.q, unit.r).some((n) => attackHexes.has(cellKey(n.q, n.r)))
    if (covers) out.push(unit)
  }
  return out
}

export interface CombatPlan {
  defenderId: string
  defenderQ: number
  defenderR: number
  attackerIds: string[]
  supportIds: string[]
  attackAp: number
  defenseAp: number
  hexBonus: number
  /** Defender hex terrain used for the city / forest bonus. */
  hexTerrain: Terrain | null
  /** True when a hex-centered Destroy cancelled the city +3. */
  cityRuined: boolean
  waterBonus: number
  supportAp: number
  charAttack: number
  charDefense: number
  /** VI.17.5.2 — defender is fully encircled (−1 AP already applied to defenseAp). */
  encircled: boolean
  /** AP from selected company abilities (ammo spend on resolve). */
  abilityAp: number
  /** Keys of abilities folded into attackAp. */
  abilityKeys: string[]
  ratio: number
  column: number
  label: (typeof CRT_RATIO_LABELS)[number]
}

export type CombatPlanError =
  | 'no-defender'
  | 'no-attackers'
  | 'illegal-odds'
  | 'mixed-sides'

export const COMBAT_PLAN_ERROR_TIP: Record<CombatPlanError, string> = {
  'no-defender': 'Target regiment is gone from this hex',
  'no-attackers': 'No adjacent regiment that can attack today',
  'illegal-odds': 'Below minimum 1:3 odds — cannot declare this attack',
  'mixed-sides': 'Every attacker must be the same faction',
}

export function planCombat(
  map: MapData,
  defender: PlacedUnit,
  attackerIds: string[],
  abilityUses?: readonly AbilityUse[],
): CombatPlan | { error: CombatPlanError } {
  const defSide = sideOf(defender.id)
  if (!defSide) return { error: 'no-defender' }
  if (attackerIds.length === 0) return { error: 'no-attackers' }

  const attackers: PlacedUnit[] = []
  let atkSide: Side | null = null
  for (const id of attackerIds) {
    const unit = placedUnit(map, id)
    if (!unit) return { error: 'no-attackers' }
    if (unit.attacked) return { error: 'no-attackers' }
    if (isHospitalized(map, unit.id) || isEngineering(map, unit.id)) return { error: 'no-attackers' }
    const side = sideOf(id)
    if (!side || side === defSide) return { error: 'mixed-sides' }
    if (atkSide == null) atkSide = side
    else if (side !== atkSide) return { error: 'mixed-sides' }
    const adj = oddqNeighbors(defender.q, defender.r).some((n) => n.q === unit.q && n.r === unit.r)
    if (!adj) return { error: 'no-attackers' }
    attackers.push(unit)
  }

  const terrain = getTerrain(map, defender.q, defender.r)
  const cityRuined = terrain === 'town' && hexIsRuined(map, defender.q, defender.r)
  const hexBonus = cityRuined ? 0 : hexDefenseBonus(terrain)
  const waterBonus = waterDefenseBonus(map, defender, attackers)
  const supporters = defensiveSupporters(map, defender, attackers)
  const supportAp = supporters.reduce((sum, u) => sum + unitAp(u), 0)
  const charDefense = bonusDefenseAp(map, defender)

  let attackAp = 0
  let charAttack = 0
  for (const atk of attackers) {
    attackAp += unitAp(atk)
    charAttack += bonusAttackAp(map, atk, defender)
  }
  attackAp += charAttack

  const ability = abilityBonusAp(
    map,
    defender,
    attackers.map((a) => a.id),
    abilityUses,
  )
  attackAp += ability.bonus

  let defenseAp = unitAp(defender) + hexBonus + waterBonus + supportAp + charDefense
  // VI.17.5.2 — after all other defense bonuses, −1 AP once when fully encircled.
  const encircled = isFullyEncircled(map, defender)
  if (encircled) defenseAp = Math.max(0, defenseAp - 1)
  const ratio = defenseAp <= 0 ? (attackAp > 0 ? Number.POSITIVE_INFINITY : null) : crtOdds(attackAp, defenseAp)
  if (ratio == null || (!(ratio === Number.POSITIVE_INFINITY) && ratio < CRT_MIN_RATIO)) {
    return { error: 'illegal-odds' }
  }
  const column = crtColumnIndex(ratio === Number.POSITIVE_INFINITY ? 5 : ratio)
  if (column == null) return { error: 'illegal-odds' }

  return {
    defenderId: defender.id,
    defenderQ: defender.q,
    defenderR: defender.r,
    attackerIds: attackers.map((a) => a.id),
    supportIds: supporters.map((s) => s.id),
    attackAp,
    defenseAp,
    hexBonus,
    hexTerrain: terrain,
    cityRuined,
    waterBonus,
    supportAp,
    charAttack,
    charDefense,
    encircled,
    abilityAp: ability.bonus,
    abilityKeys: ability.applied.map((a) => a.key),
    ratio,
    column,
    label: CRT_RATIO_LABELS[column]!,
  }
}

export interface RetreatHex {
  q: number
  r: number
  /** Crossing a river without bridge/pontoon → +1 damage. */
  riverDamage: boolean
  /** VI.12.10: the retreat passes through this friendly-occupied hex. */
  via?: { q: number; r: number }
}

function terrainEnterable(map: MapData, q: number, r: number): boolean {
  const terrain = getTerrain(map, q, r)
  if (!terrain) return false
  return movementCost(terrain, weatherOf(map)) != null
}

/**
 * Legal destination hexes for a forced retreat (VI.12 / VI.13).
 * Friendly-occupied hexes are not destinations — only empty hexes.
 */
export function legalRetreatHexes(
  map: MapData,
  unit: PlacedUnit,
  /** Hexes attackers vacate are still blocked until they move — pass occupied set. */
  blockedIds: ReadonlySet<string> = new Set(),
): RetreatHex[] {
  const side = sideOf(unit.id)
  if (!side) return []
  const zone = enemyZone(map, side)
  const direct: RetreatHex[] = []
  const friendlyGateways: { q: number; r: number; riverDamage: boolean }[] = []

  const step = (from: { q: number; r: number }, to: { q: number; r: number }) => {
    const edge = edgeMarks(map, from, to)
    const crossing = crossingOf(edge, weatherOf(map))
    return {
      blocked: crossing.blocked,
      riverDamage: crossing.used === 'river',
    }
  }

  for (const n of oddqNeighbors(unit.q, unit.r)) {
    if (!inBounds(map, n.q, n.r)) continue
    if (!terrainEnterable(map, n.q, n.r)) continue
    if (zone.has(cellKey(n.q, n.r))) continue
    const crossing = step(unit, n)
    if (crossing.blocked) continue
    const occ = unitOnHex(map, n.q, n.r)
    if (!occ) {
      direct.push({ q: n.q, r: n.r, riverDamage: crossing.riverDamage })
      continue
    }
    // A friendly counter is a gateway, never the final destination. `blockedIds`
    // includes other regiments retreating in the same result.
    if (sideOf(occ.id) === side || blockedIds.has(occ.id)) {
      friendlyGateways.push({ q: n.q, r: n.r, riverDamage: crossing.riverDamage })
    }
  }
  if (direct.length) return direct

  // VI.12.10 — only when no adjacent free retreat hex exists, pass through one
  // friendly regiment to the next legal empty hex.
  const byHex = new Map<string, RetreatHex>()
  for (const via of friendlyGateways) {
    for (const n of oddqNeighbors(via.q, via.r)) {
      if (!inBounds(map, n.q, n.r)) continue
      if (n.q === unit.q && n.r === unit.r) continue
      if (!terrainEnterable(map, n.q, n.r)) continue
      if (unitOnHex(map, n.q, n.r)) continue
      if (zone.has(cellKey(n.q, n.r))) continue
      const crossing = step(via, n)
      if (crossing.blocked) continue
      const option: RetreatHex = {
        q: n.q,
        r: n.r,
        riverDamage: via.riverDamage || crossing.riverDamage,
        via: { q: via.q, r: via.r },
      }
      const key = cellKey(n.q, n.r)
      const previous = byHex.get(key)
      if (!previous || (previous.riverDamage && !option.riverDamage)) byHex.set(key, option)
    }
  }
  return [...byHex.values()]
}

/** Higher = safer / preferred auto-retreat destination. */
function retreatTerrainScore(map: MapData, q: number, r: number): number {
  const terrain = getTerrain(map, q, r)
  switch (terrain) {
    case 'road':
      return 40
    case 'field':
      return 36
    case 'forest':
      return 28
    case 'town':
      return 22
    case 'swamp':
      return 8
    default:
      return 0
  }
}

function pickRetreat(
  map: MapData,
  unit: PlacedUnit,
  fromAttackers: PlacedUnit[],
  blockedIds: ReadonlySet<string>,
): RetreatHex | null {
  const options = legalRetreatHexes(map, unit, blockedIds)
  if (options.length === 0) return null
  const ax = fromAttackers.reduce((s, a) => s + a.q, 0) / Math.max(1, fromAttackers.length)
  const ay = fromAttackers.reduce((s, a) => s + a.r, 0) / Math.max(1, fromAttackers.length)
  // Prefer: no river damage → better ground → direct step → farther from attackers.
  const score = (h: RetreatHex) => {
    const dist = Math.hypot(h.q - ax, h.r - ay)
    return (
      (h.riverDamage ? 0 : 10_000) +
      retreatTerrainScore(map, h.q, h.r) * 10 +
      (h.via ? 0 : 50) +
      dist
    )
  }
  return options.reduce((best, h) => (score(h) > score(best) ? h : best))
}

function markAttacked(map: MapData, ids: string[]): MapData {
  if (!map.units?.length) return map
  const set = new Set(ids)
  let changed = false
  const units = map.units.map((u) => {
    if (!set.has(u.id) || u.attacked) return u
    changed = true
    return { ...u, attacked: true }
  })
  return changed ? { ...map, units } : map
}

/** Recon may cancel each declared attack before combat; an armed Luchs may counter it. */
export function resolveReconWarnings(map: MapData): { map: MapData; notes: string[] } {
  let next = map
  const notes: string[] = []
  for (const token of (map.tokens ?? []).filter((t) => t.kind === 'attack')) {
    const defender = unitOnHex(next, token.q, token.r)
    if (!defender || unitById(defender.id)?.perk !== 'recon') continue
    const reconGear = gearOnUnit(next, defender.id).find((g) => equipmentById(g.tokenId)?.kind === 'recon')
    if (!reconGear) continue
    const defenderSide = sideOf(defender.id)
    const luchs = (next.units ?? []).find((unit) => {
      if (sideOf(unit.id) === defenderSide || unitById(unit.id)?.perk !== 'luchs') return false
      const covers = oddqNeighbors(unit.q, unit.r).some((n) => n.q === defender.q && n.r === defender.r)
      return covers && gearOnUnit(next, unit.id).some((g) => equipmentById(g.tokenId)?.kind === 'ammo-20')
    })
    if (luchs) {
      const ammo = gearOnUnit(next, luchs.id).find((g) => equipmentById(g.tokenId)?.kind === 'ammo-20')
      if (ammo) next = spendGearById(next, ammo.id)
      notes.push(`${luchs.id} blocked ${defender.id} attack warning`)
      continue
    }
    next = spendGearById(next, reconGear.id)
    next = markAttacked(next, token.attackerIds ?? [])
    next = removeAttackTokenAt(next, token.q, token.r)
    notes.push(`${defender.id} cancelled the declared attack with reconnaissance equipment`)
  }
  return { map: next, notes }
}

function moveUnit(map: MapData, id: string, q: number, r: number): MapData {
  const units = map.units ?? []
  const index = units.findIndex((u) => u.id === id)
  if (index < 0) return map
  if (unitOnHex(map, q, r)?.id && unitOnHex(map, q, r)?.id !== id) return map
  const current = units[index]!
  const next = units.slice()
  next[index] = {
    id: current.id,
    q,
    r,
    step: current.step,
    ...(current.spent ? { spent: current.spent } : {}),
    ...(current.attacked ? { attacked: true } : {}),
  }
  let nextMap: MapData = { ...map, units: next }
  if (nextMap.tokens?.length) {
    nextMap = {
      ...nextMap,
      tokens: nextMap.tokens.map((tok) => (tok.unitId === id ? { ...tok, q, r } : tok)),
    }
  }
  return nextMap
}

function damageUnit(map: MapData, id: string): MapData {
  return applyCombatStep(map, id, 1)
}

function trophyAfterDestruction(
  map: MapData,
  destroyedGear: NonNullable<MapData['gear']>,
  captorSide: Side | null,
  notes: string[],
): MapData {
  if (!destroyedGear.length || !captorSide) return map
  const die = 1 + Math.floor(Math.random() * 6)
  if (die !== 6) {
    notes.push(`Trophies D${die}: equipment lost`)
    return map
  }
  let next = map
  let captured = 0
  for (const old of destroyedGear) {
    const kind = equipmentById(old.tokenId)?.kind
    if (!kind) continue
    const recipient = (next.units ?? []).find((unit) =>
      sideOf(unit.id) === captorSide &&
      compatibleEquipmentKinds(unit.id).has(kind) &&
      gearOnUnit(next, unit.id).length < 3,
    )
    if (!recipient) continue
    const used = new Set(gearOnUnit(next, recipient.id).map((g) => g.slot))
    const slot = ([0, 1, 2] as const).find((candidate) => !used.has(candidate))
    if (slot == null) continue
    const spent = [...(next.spentEquipment ?? [])]
    const spentAt = spent.indexOf(old.tokenId)
    if (spentAt >= 0) spent.splice(spentAt, 1)
    next = {
      ...next,
      gear: [...(next.gear ?? []), { id: newGearId(), tokenId: old.tokenId, unitId: recipient.id, slot }],
      spentEquipment: spent.length ? spent : undefined,
    }
    captured += 1
  }
  notes.push(`Trophies D6: captured ${captured} equipment token${captured === 1 ? '' : 's'}`)
  return next
}

export interface CombatResolveChoices {
  /** Attacker who takes the AE damage. Default: highest AP. */
  aeVictimId?: string
  /** Attacker who advances after DR/DE. Default: first attacker. Null = no advance. */
  advanceId?: string | null
  /**
   * Forced retreat destinations by unit id.
   * Must be a legal retreat hex; otherwise auto-pick is used.
   */
  retreats?: Record<string, { q: number; r: number }>
}

export interface CombatResolveResult {
  map: MapData
  result: CrtResult
  notes: string[]
}

function removeAttackTokenAt(map: MapData, q: number, r: number): MapData {
  const tokens = (map.tokens ?? []).filter((t) => !(t.kind === 'attack' && t.q === q && t.r === r))
  return { ...map, tokens: tokens.length ? tokens : undefined }
}

/**
 * Apply one CRT result. Attackers are marked as having attacked today.
 * Retreat hexes are chosen automatically.
 */
export function resolveCombat(
  map: MapData,
  plan: CombatPlan,
  die: number,
  choices: CombatResolveChoices = {},
): CombatResolveResult {
  const result = crtResult(plan.ratio, die)
  if (!result) {
    return { map, result: 'NE', notes: ['Illegal odds — attack cancelled'] }
  }

  let next = cancelHospitalOnAttack(map, plan.defenderId)
  for (const attackerId of plan.attackerIds) next = cancelHospitalOnAttack(next, attackerId)
  const abilityNotes: string[] = []
  {
    const defenderNow = placedUnit(next, plan.defenderId)
    if (defenderNow) {
      const wolves = applyForestWolves(next, defenderNow, plan.attackerIds)
      next = wolves.map
      abilityNotes.push(...wolves.notes)
    }
  }
  if (plan.abilityKeys?.length) {
    const defenderNow = placedUnit(next, plan.defenderId)
    if (defenderNow) {
      const spent = applyAbilitySpends(
        next,
        abilityBonusAp(
          next,
          defenderNow,
          plan.attackerIds,
          plan.abilityKeys.map((key) => ({ key })),
        ).applied,
      )
      next = spent.map
      abilityNotes.push(...spent.notes)
    }
  }
  {
    const defenderNow = placedUnit(next, plan.defenderId)
    const armoredAttack = plan.attackerIds.some((id) => {
      if (unitById(id)?.perk !== 'armoredBreakthrough') return false
      const requiredAmmo = id === 'gd-tiger' ? 'ammo-88' : 'ammo-75'
      return gearOnUnit(next, id).some((g) => equipmentById(g.tokenId)?.kind === requiredAmmo)
    })
    const protector = defenderNow && armoredAttack ? breakthroughProtector(next, defenderNow) : null
    if (protector && unitById(protector.id)?.perk === 'assaultGun') {
      const ammo = gearOnUnit(next, protector.id).find((g) => equipmentById(g.tokenId)?.kind === 'ammo-75')
      if (ammo) {
        next = spendGearById(next, ammo.id)
        abilityNotes.push(`${protector.id}: spent ammo to cancel armored breakthrough`)
      }
    }
  }
  next = markAttacked(next, plan.attackerIds)
  const notes: string[] = [`${plan.label} · D${die} → ${result}`, ...abilityNotes]

  const attackers = () =>
    plan.attackerIds
      .map((id) => placedUnit(next, id))
      .filter((u): u is PlacedUnit => !!u)

  const retreatOne = (unit: PlacedUnit, awayFrom: PlacedUnit[], blocked: Set<string>) => {
    const options = legalRetreatHexes(next, unit, blocked)
    const chosen = choices.retreats?.[unit.id]
    const match = chosen
      ? options.find((h) => h.q === chosen.q && h.r === chosen.r) ?? null
      : null
    const dest = match ?? pickRetreat(next, unit, awayFrom, blocked)
    if (!dest) {
      const gear = gearOnUnit(next, unit.id)
      next = damageUnit(next, unit.id)
      if (!placedUnit(next, unit.id)) next = trophyAfterDestruction(next, gear, sideOf(awayFrom[0]?.id ?? ''), notes)
      notes.push(`${unit.id}: no retreat → damage`)
      return
    }
    next = moveUnit(next, unit.id, dest.q, dest.r)
    notes.push(`${unit.id} retreats${dest.via ? ` via ${dest.via.q},${dest.via.r}` : ''} to ${dest.q},${dest.r}`)
    if (dest.riverDamage) {
      const gear = gearOnUnit(next, unit.id)
      next = damageUnit(next, unit.id)
      if (!placedUnit(next, unit.id)) next = trophyAfterDestruction(next, gear, sideOf(awayFrom[0]?.id ?? ''), notes)
      notes.push(`${unit.id}: river retreat damage`)
    }
  }

  const retreatGroup = (ids: string[], awayFrom: PlacedUnit[]) => {
    const moving = ids
      .map((id) => placedUnit(next, id))
      .filter((u): u is PlacedUnit => !!u)
    const blocked = new Set(ids)
    for (const unit of moving) retreatOne(unit, awayFrom, blocked)
  }

  if (result === 'NE') {
    next = removeAttackTokenAt(next, plan.defenderQ, plan.defenderR)
    notes.push('No effect')
    return { map: next, result, notes }
  }

  if (result === 'AR' || result === 'AE') {
    if (result === 'AE') {
      const live = attackers()
      const victim =
        (choices.aeVictimId && live.find((u) => u.id === choices.aeVictimId)) ||
        live.reduce<(typeof live)[number] | null>((best, u) => {
          if (!best) return u
          return unitAp(u) > unitAp(best) ? u : best
        }, null)
      if (victim) {
        const gear = gearOnUnit(next, victim.id)
        next = damageUnit(next, victim.id)
        if (!placedUnit(next, victim.id)) next = trophyAfterDestruction(next, gear, sideOf(plan.defenderId), notes)
        notes.push(`AE damage on ${victim.id}`)
      }
    }
    const def = placedUnit(next, plan.defenderId)
    retreatGroup(plan.attackerIds, def ? [def] : [])
    next = removeAttackTokenAt(next, plan.defenderQ, plan.defenderR)
    return { map: next, result, notes }
  }

  // DR / DE — defender
  if (result === 'DE') {
    const gear = gearOnUnit(next, plan.defenderId)
    next = damageUnit(next, plan.defenderId)
    if (!placedUnit(next, plan.defenderId)) {
      next = trophyAfterDestruction(next, gear, sideOf(plan.attackerIds[0] ?? ''), notes)
    }
    notes.push(`DE damage on ${plan.defenderId}`)
  }

  const defenderNow = placedUnit(next, plan.defenderId)
  const vacated = { q: plan.defenderQ, r: plan.defenderR }
  if (defenderNow) {
    const atkSnap = attackers()
    retreatOne(defenderNow, atkSnap, new Set([defenderNow.id]))
  } else {
    notes.push(`${plan.defenderId} destroyed`)
  }

  const stillThere = unitOnHex(next, vacated.q, vacated.r)
  const wantAdvance = choices.advanceId === null ? null : choices.advanceId ?? plan.attackerIds[0]
  if (!stillThere && wantAdvance) {
    const adv = placedUnit(next, wantAdvance)
    if (adv && terrainEnterable(next, vacated.q, vacated.r)) {
      next = moveUnit(next, wantAdvance, vacated.q, vacated.r)
      notes.push(`${wantAdvance} advances to ${vacated.q},${vacated.r}`)
    }
  }

  next = removeAttackTokenAt(next, plan.defenderQ, plan.defenderR)
  return { map: next, result, notes }
}

/** Build attacker id list when placing an Attack token on a defended hex. */
export function defaultAttackerIds(map: MapData, q: number, r: number): string[] {
  const defender = unitOnHex(map, q, r)
  if (!defender) return []
  const committed = committedAttackerIds(map)
  return eligibleAttackers(map, defender, activeSideOf(map))
    .filter((unit) => !committed.has(unit.id))
    .map((unit) => unit.id)
}

/**
 * Hover tip while a selected regiment aims the gray arrow at an enemy.
 * One click declares the whole adjacent force (VI.4 — AP summed).
 */
export function explainAttackAim(
  map: MapData,
  attackerId: string | null | undefined,
  q: number,
  r: number,
): { ok: boolean; detail: string; cancel?: boolean } {
  const defender = unitOnHex(map, q, r)
  if (!defender) {
    return { ok: false, detail: 'Attack: select your regiment, then aim at an enemy' }
  }
  const phasing = activeSideOf(map)
  const defSide = sideOf(defender.id)
  if (!defSide || defSide === phasing) {
    const badge = unitById(defender.id)?.badge
    return {
      ok: true,
      detail: badge
        ? `OK · arm ${badge}, then aim at an enemy (gray arrow)`
        : 'OK · select this regiment, then aim at an enemy',
    }
  }
  const existing = (map.tokens ?? []).find(
    (t) => t.kind === 'attack' && t.q === defender.q && t.r === defender.r,
  )
  const atkBadge = attackerId ? unitById(attackerId)?.badge ?? attackerId : null
  const defBadge = unitById(defender.id)?.badge ?? defender.id
  // Already declared — click removes the whole mark (force was auto-filled).
  if (existing) {
    const n = existing.attackerIds?.length ?? 0
    return {
      ok: true,
      cancel: true,
      detail:
        n > 1
          ? `Cancel attack on ${defBadge} (${n} regiments) — click to remove`
          : `Cancel attack on ${defBadge} — click to remove the mark`,
    }
  }
  if (!attackerId) {
    return {
      ok: false,
      detail: 'Select your regiment first — then the gray arrow shows if the attack is legal',
    }
  }
  const aim = attackAimAt(map, q, r, phasing)
  if (!aim?.edges.length || !aim.attackerIds.includes(attackerId)) {
    return { ok: false, detail: `${atkBadge} cannot attack this hex today` }
  }
  const force = aim.attackerIds
  const abilities = defaultAbilityUses(map, defender, force)
  const plan = planCombat(map, defender, force, abilities)
  if ('error' in plan) {
    return { ok: false, detail: COMBAT_PLAN_ERROR_TIP[plan.error] }
  }
  const who =
    force.length === 1
      ? atkBadge
      : `${force.length} regiments (AP ${plan.attackAp})`
  return {
    ok: true,
    detail: `OK · ${who} → ${defBadge} · ${plan.label} (${plan.attackAp}:${plan.defenseAp})`,
  }
}

/**
 * Aim preview / placement for Attack marks.
 * Default: every eligible adjacent regiment (combined attack, VI.4).
 * Pass assignedIds to draw only a subset (existing token / combat overlay).
 */
export type AttackAim = {
  q: number
  r: number
  /** Shared border from each drawn attacker hex → defender. */
  edges: { q2: number; r2: number; attackerId: string }[]
  /** Eligible (uncommitted) attackers for this target. */
  attackerIds: string[]
}

export function attackAimAt(
  map: MapData,
  q: number,
  r: number,
  side: Side = activeSideOf(map),
  assignedIds?: readonly string[] | null,
): AttackAim | null {
  const defender = unitOnHex(map, q, r)
  if (!defender) return null
  const defSide = sideOf(defender.id)
  if (!defSide || defSide === side) return null
  const here = (map.tokens ?? []).find(
    (t) => t.kind === 'attack' && t.q === defender.q && t.r === defender.r,
  )
  const onThisAttack = new Set(here?.attackerIds ?? [])
  const committed = committedAttackerIds(map)
  // Still allow chips already on THIS mark (re-aim / remove), but not other attacks.
  const attackers = eligibleAttackers(map, defender, side).filter(
    (unit) => onThisAttack.has(unit.id) || !committed.has(unit.id),
  )
  if (!attackers.length) return null
  const drawn =
    assignedIds != null
      ? attackers.filter((unit) => assignedIds.includes(unit.id))
      : attackers
  if (!drawn.length) return null
  return {
    q: defender.q,
    r: defender.r,
    edges: drawn.map((unit) => ({
      q2: unit.q,
      r2: unit.r,
      attackerId: unit.id,
    })),
    attackerIds: attackers.map((unit) => unit.id),
  }
}

/** True if the phasing side has at least one legal attack to declare. */
export function hasDeclarableAttacks(
  map: MapData,
  side: Side = activeSideOf(map),
): boolean {
  for (const unit of map.units ?? []) {
    const defSide = sideOf(unit.id)
    if (!defSide || defSide === side) continue
    if (eligibleAttackers(map, unit, side).some((atk) => !committedAttackerIds(map).has(atk.id))) {
      return true
    }
  }
  return false
}

/** Attach attacker ids onto a newly placed attack token. */
export function withAttackers(token: MapToken, attackerIds: string[]): MapToken {
  if (token.kind !== 'attack') return token
  return { ...token, attackerIds: [...attackerIds] }
}

/** Resolve every pending attack token left-to-right with one shared die? No — one die each. */
export function resolveAllAttacks(
  map: MapData,
  roll: () => number,
): { map: MapData; notes: string[] } {
  let next = map
  const notes: string[] = []
  const pending = (next.tokens ?? []).filter((t) => t.kind === 'attack')
  for (const tok of pending) {
    const defender = unitOnHex(next, tok.q, tok.r)
    if (!defender) {
      next = removeAttackTokenAt(next, tok.q, tok.r)
      notes.push(`Attack at ${tok.q},${tok.r}: no defender`)
      continue
    }
    const ids =
      tok.attackerIds?.length
        ? tok.attackerIds.filter((id) => {
            const u = placedUnit(next, id)
            return !!u && !u.attacked
          })
        : eligibleAttackers(next, defender).map((u) => u.id)
    const plan = planCombat(next, defender, ids)
    if ('error' in plan) {
      next = removeAttackTokenAt(next, tok.q, tok.r)
      notes.push(`Attack at ${tok.q},${tok.r}: ${plan.error}`)
      continue
    }
    const die = Math.min(6, Math.max(1, Math.round(roll())))
    const resolved = resolveCombat(next, plan, die)
    next = resolved.map
    notes.push(...resolved.notes)
  }
  return { map: next, notes }
}

/** Clear leftover attack markers without resolving. */
export function cancelAllAttacks(map: MapData): MapData {
  return clearAttackTokens(map)
}

/** One declared Attack token has unique attackers and legal CRT odds (≥1:3). */
export function isAttackDeclarationLegal(map: MapData, attack: MapToken): boolean {
  if (attack.kind !== 'attack' || !attack.attackerIds?.length) return false
  const defender = unitOnHex(map, attack.q, attack.r)
  if (!defender) return false
  const abilities = defaultAbilityUses(map, defender, attack.attackerIds)
  return !('error' in planCombat(map, defender, attack.attackerIds, abilities))
}

/** True when every pending Attack can enter the combat phase as-is. */
export function canStartDeclaredCombat(map: MapData): boolean {
  const attacks = pendingAttacks(map)
  if (!attacks.length) return false
  const used = new Set<string>()
  for (const attack of attacks) {
    if (!attack.attackerIds?.length) return false
    for (const id of attack.attackerIds) {
      if (used.has(id)) return false
      used.add(id)
    }
    if (!isAttackDeclarationLegal(map, attack)) return false
  }
  return true
}

/** At least one pending Attack is legal — otherwise the side should skip to End turn. */
export function hasAnyLegalDeclaredAttack(map: MapData): boolean {
  return pendingAttacks(map).some((attack) => isAttackDeclarationLegal(map, attack))
}

/**
 * True when every declared Attack already has attackers picked but none are
 * legal (e.g. all below 1:3). Incomplete marks (no attackers yet) are not skip.
 */
export function shouldSkipDeclaredCombat(map: MapData): boolean {
  const attacks = pendingAttacks(map)
  if (!attacks.length) return false
  if (attacks.some((attack) => !attack.attackerIds?.length)) return false
  return !hasAnyLegalDeclaredAttack(map)
}

/** Update which regiments join a pending attack token. */
export function setAttackParticipants(
  map: MapData,
  tokenId: string,
  attackerIds: string[],
): MapData {
  const tokens = map.tokens ?? []
  const index = tokens.findIndex((t) => t.id === tokenId && t.kind === 'attack')
  if (index < 0) return map
  const token = tokens[index]!
  const defender = unitOnHex(map, token.q, token.r)
  if (!defender) return map
  const committed = committedAttackerIds(map, tokenId)
  const allowed = new Set(
    eligibleAttackers(map, defender, activeSideOf(map))
      .filter((unit) => !committed.has(unit.id))
      .map((unit) => unit.id),
  )
  const participants = [...new Set(attackerIds)].filter((id) => allowed.has(id))
  const next = tokens.slice()
  next[index] = {
    ...token,
    attackerIds: participants,
  }
  return { ...map, tokens: next }
}

/** CRT cell for a plan + die, without applying. */
export function peekCombatResult(plan: CombatPlan, die: number): CrtResult | null {
  return crtResult(plan.ratio, die)
}

/** Default AE victim: highest current AP among attackers still on the map. */
export function defaultAeVictim(map: MapData, attackerIds: string[]): string | null {
  let best: PlacedUnit | null = null
  for (const id of attackerIds) {
    const unit = placedUnit(map, id)
    if (!unit) continue
    if (!best || unitAp(unit) > unitAp(best)) best = unit
  }
  return best?.id ?? null
}

/** Suggested retreat hex (same heuristic as auto-resolve). */
export function suggestRetreat(
  map: MapData,
  unit: PlacedUnit,
  awayFrom: PlacedUnit[],
  blockedIds: ReadonlySet<string> = new Set(),
): RetreatHex | null {
  return pickRetreat(map, unit, awayFrom, blockedIds)
}
