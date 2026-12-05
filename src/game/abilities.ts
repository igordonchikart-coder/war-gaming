/**
 * Company combat abilities that spend equipment / ammo cards (rules pp. 8–12).
 * Offers are computed for a planned attack; selected uses add AP and spend gear on resolve.
 */

import { oddqDistance, oddqNeighbors } from '../hex/math'
import { getTerrain, placedUnit, sideBetween } from '../map/model/map'
import type { MapData, PlacedUnit, Terrain } from '../map/model/types'
import { type EquipmentKind, equipmentById } from './equipment'
import { gearOnUnit } from './equipmentOps'
import { enemyZone } from './move'
import { unitById, type Side, type UnitPerk } from './roster'
import { crossingOf, type Weather } from './tables'
import { tokenOnEdge } from './tokenEdge'
import { t } from '../i18n'

function weatherOf(map: MapData): Weather {
  return map.weather ?? 'sun'
}

/** Same approach rule as combat — kept here to avoid a combat↔abilities import cycle. */
function approachOf(
  map: MapData,
  from: { q: number; r: number },
  to: { q: number; r: number },
): 'land' | 'bridge' | 'river' {
  const side = sideBetween(map, from, to)
  const river = !!side?.river
  let bridge = !!side?.bridge
  if (!bridge) {
    const pontoon = (map.tokens ?? []).some(
      (t) => t.kind === 'pontoon' && tokenOnEdge(t, from, to),
    )
    if (pontoon) bridge = true
  }
  if (!river && !bridge) return 'land'
  const crossing = crossingOf({ river, bridge }, weatherOf(map))
  if (crossing.used === 'bridge') return 'bridge'
  if (crossing.used === 'river') return 'river'
  if (crossing.blocked) return 'river'
  return 'land'
}

export type CombatAbilityId =
  | 'sturm'
  | 'breakthrough'
  | 'assaultGunFire'
  | 'luchsFire'
  | 'flakFire'
  | 'panzerjaegerAttack'
  | 'artillerySupport'

export interface AbilityOffer {
  /** Stable key for UI / selection: unitId:abilityId */
  key: string
  id: CombatAbilityId
  unitId: string
  label: string
  bonusAp: number
  ammoKind: EquipmentKind
  /** Matching gear card id to spend, if any. */
  gearId: string | null
  /** Terrain / target / ZOC / moved gates — independent of ammo. */
  eligible: boolean
  /** Has the required ammo card attached. */
  hasAmmo: boolean
  reason?: string
}

export interface AbilityUse {
  key: string
}

function perkOf(unitId: string): UnitPerk | null {
  return unitById(unitId)?.perk ?? null
}

function sideOf(unitId: string): Side | null {
  return unitById(unitId)?.side ?? null
}

function softTerrain(terrain: Terrain | null): boolean {
  return terrain === 'forest' || terrain === 'swamp'
}

function firstGearOfKind(map: MapData, unitId: string, kind: EquipmentKind): string | null {
  for (const g of gearOnUnit(map, unitId)) {
    const def = equipmentById(g.tokenId)
    if (def?.kind === kind) return g.id
  }
  return null
}

function ammoForBreakthrough(unitId: string): EquipmentKind {
  // Tiger prints 88 mm; E-50 prints 75 mm.
  return unitId === 'gd-tiger' ? 'ammo-88' : 'ammo-75'
}

export function breakthroughProtector(map: MapData, defender: PlacedUnit): PlacedUnit | null {
  if (perkOf(defender.id) === 'panzerjaeger') return defender
  const defSide = sideOf(defender.id)
  for (const unit of map.units ?? []) {
    if (sideOf(unit.id) !== defSide || perkOf(unit.id) !== 'assaultGun') continue
    const protects = unit.id === defender.id || oddqNeighbors(unit.q, unit.r).some((n) => n.q === defender.q && n.r === defender.r)
    if (protects && firstGearOfKind(map, unit.id, 'ammo-75')) return unit
  }
  return null
}

function defenderIsArmoredTarget(defender: PlacedUnit): boolean {
  const perk = perkOf(defender.id)
  return perk === 'armoredBreakthrough' || perk === 'assaultGun' || perk === 'luchs'
}

function defenderBlocksFlak(defender: PlacedUnit): boolean {
  const perk = perkOf(defender.id)
  return perk === 'armoredBreakthrough' || perk === 'assaultGun' || perk === 'artillery'
}

function defenderBlocksLuchs(defender: PlacedUnit): boolean {
  return perkOf(defender.id) === 'assaultGun'
}

function differentTypeFromAssaultGun(defender: PlacedUnit): boolean {
  return perkOf(defender.id) !== 'assaultGun'
}

function offerKey(unitId: string, id: CombatAbilityId): string {
  return `${unitId}:${id}`
}

function baseOffer(
  map: MapData,
  unitId: string,
  id: CombatAbilityId,
  label: string,
  bonusAp: number,
  ammoKind: EquipmentKind,
  eligible: boolean,
  reason?: string,
): AbilityOffer {
  const gearId = firstGearOfKind(map, unitId, ammoKind)
  return {
    key: offerKey(unitId, id),
    id,
    unitId,
    label,
    bonusAp,
    ammoKind,
    gearId,
    eligible,
    hasAmmo: gearId != null,
    reason: !eligible ? reason : gearId == null ? t('ability.needs', { kind: ammoKind }) : undefined,
  }
}

/**
 * List every combat ability that could apply to this attack.
 * Includes unavailable offers (no ammo / blocked) so the panel can explain why.
 */
export function combatAbilityOffers(
  map: MapData,
  defender: PlacedUnit,
  attackerIds: string[],
): AbilityOffer[] {
  const attackers = attackerIds
    .map((id) => placedUnit(map, id))
    .filter((u): u is PlacedUnit => !!u)
  if (attackers.length === 0) return []

  const atkSide = sideOf(attackers[0]!.id)
  if (!atkSide) return []

  const terrain = getTerrain(map, defender.q, defender.r)
  const soft = softTerrain(terrain)
  const offers: AbilityOffer[] = []

  for (const atk of attackers) {
    const perk = perkOf(atk.id)
    if (!perk) continue

    if (perk === 'sturm') {
      const viaBridge = approachOf(map, atk, defender) === 'bridge'
      const ok = terrain === 'town' || viaBridge
      offers.push(
        baseOffer(
          map,
          atk.id,
          'sturm',
          t('ability.sturm'),
          2,
          'assault',
          ok,
          ok ? undefined : t('ability.sturm.reason'),
        ),
      )
    }

    if (perk === 'armoredBreakthrough') {
      let ok = true
      let reason: string | undefined
      if (soft) {
        ok = false
        reason = t('ability.softBlock')
      } else if (breakthroughProtector(map, defender)) {
        ok = false
        reason = t('ability.breakthrough.protector')
      }
      offers.push(
        baseOffer(
          map,
          atk.id,
          'breakthrough',
          t('ability.breakthrough'),
          2,
          ammoForBreakthrough(atk.id),
          ok,
          reason,
        ),
      )
    }

    if (perk === 'assaultGun') {
      let ok = true
      let reason: string | undefined
      if (soft) {
        ok = false
        reason = t('ability.softBlock')
      } else if (!differentTypeFromAssaultGun(defender)) {
        ok = false
        reason = t('ability.sameType')
      }
      offers.push(
        baseOffer(
          map,
          atk.id,
          'assaultGunFire',
          t('ability.assaultGun'),
          1,
          'ammo-75',
          ok,
          reason,
        ),
      )
    }

    if (perk === 'luchs') {
      const ok = !defenderBlocksLuchs(defender)
      offers.push(
        baseOffer(
          map,
          atk.id,
          'luchsFire',
          t('ability.luchs'),
          1,
          'ammo-20',
          ok,
          ok ? undefined : t('ability.luchs.block'),
        ),
      )
    }

    if (perk === 'flak') {
      const ok = !defenderBlocksFlak(defender)
      offers.push(
        baseOffer(
          map,
          atk.id,
          'flakFire',
          t('ability.flak'),
          1,
          'ammo-20',
          ok,
          ok ? undefined : t('ability.flak.block'),
        ),
      )
    }

    if (perk === 'panzerjaeger') {
      const ok = defenderIsArmoredTarget(defender)
      offers.push(
        baseOffer(
          map,
          atk.id,
          'panzerjaegerAttack',
          t('ability.at'),
          1,
          'at-weapons',
          ok,
          ok ? undefined : t('ability.at.reason'),
        ),
      )
    }

    if (perk === 'artillery') {
      // Battery joining as an adjacent attacker still may spend for +1.
      offers.push(artilleryOffer(map, atk, defender, atkSide, true))
    }
  }

  // Remote artillery: same side, within 2 hexes of the defender, not already listed.
  const listed = new Set(offers.map((o) => o.unitId))
  for (const unit of map.units ?? []) {
    if (listed.has(unit.id)) continue
    if (perkOf(unit.id) !== 'artillery') continue
    if (sideOf(unit.id) !== atkSide) continue
    if (oddqDistance(unit, defender) > 2) continue
    offers.push(artilleryOffer(map, unit, defender, atkSide, false))
  }

  // Remote Flak: fire support for its own regiment without joining the attack stack.
  // Always list it when the Flak company is nearby — even if the player did not select
  // 155 as an attacker. Same formation; within 2 hexes of the target or of a selected
  // attacker (opt-in — 20 mm can stay for AA).
  const listedFlak = new Set(offers.filter((o) => o.id === 'flakFire').map((o) => o.unitId))
  const attackFormations = new Set(
    attackers.map((a) => unitById(a.id)?.formation).filter((f): f is string => !!f),
  )
  for (const unit of map.units ?? []) {
    if (listedFlak.has(unit.id)) continue
    if (perkOf(unit.id) !== 'flak') continue
    if (sideOf(unit.id) !== atkSide) continue
    const formation = unitById(unit.id)?.formation
    if (!formation || !attackFormations.has(formation)) continue
    const nearFight =
      oddqDistance(unit, defender) <= 2 ||
      attackers.some(
        (atk) =>
          unitById(atk.id)?.formation === formation && oddqDistance(unit, atk) <= 2,
      )
    if (!nearFight) continue
    const ok = !defenderBlocksFlak(defender)
    const isAttacker = attackers.some((a) => a.id === unit.id)
    offers.push(
      baseOffer(
        map,
        unit.id,
        'flakFire',
        isAttacker ? t('ability.flak') : t('ability.flak.support'),
        1,
        'ammo-20',
        ok,
        ok ? undefined : t('ability.flak.block'),
      ),
    )
  }

  return offers
}

function artilleryOffer(
  map: MapData,
  battery: PlacedUnit,
  defender: PlacedUnit,
  atkSide: Side,
  isAttacker: boolean,
): AbilityOffer {
  let ok = true
  let reason: string | undefined
  if ((battery.spent ?? 0) > 0) {
    ok = false
    reason = t('ability.arty.moved')
  } else if (battery.attacked) {
    ok = false
    reason = t('ability.arty.fired')
  } else if (enemyZone(map, atkSide).has(`${battery.q},${battery.r}`)) {
    ok = false
    reason = t('ability.arty.zoc')
  } else if (oddqDistance(battery, defender) > 2) {
    ok = false
    reason = t('ability.arty.range')
  } else if (!isAttacker) {
    // Remote support is fine within range; base AP of battery is not added.
  }
  return baseOffer(
    map,
    battery.id,
    'artillerySupport',
    isAttacker ? t('ability.arty') : t('ability.arty.remote'),
    1,
    'ammo-150',
    ok,
    reason,
  )
}

/** Sum of AP from selected uses that are still valid offers. */
export function abilityBonusAp(
  map: MapData,
  defender: PlacedUnit,
  attackerIds: string[],
  uses: readonly AbilityUse[] | undefined,
): { bonus: number; applied: AbilityOffer[] } {
  if (!uses?.length) return { bonus: 0, applied: [] }
  const offers = combatAbilityOffers(map, defender, attackerIds)
  const byKey = new Map(offers.map((o) => [o.key, o]))
  const applied: AbilityOffer[] = []
  let bonus = 0
  const seen = new Set<string>()
  for (const use of uses) {
    if (seen.has(use.key)) continue
    seen.add(use.key)
    const offer = byKey.get(use.key)
    if (!offer || !offer.eligible || !offer.hasAmmo) continue
    // One ability per unit per battle.
    if (applied.some((a) => a.unitId === offer.unitId)) continue
    applied.push(offer)
    bonus += offer.bonusAp
  }
  return { bonus, applied }
}

/**
 * Default selection for a new combat: ready offers except 20 mm cards.
 * Flak / Luchs ammo is dual-use (AA, recon block) — the player opts in during combat.
 */
export function defaultAbilityUses(
  map: MapData,
  defender: PlacedUnit,
  attackerIds: string[],
): AbilityUse[] {
  return combatAbilityOffers(map, defender, attackerIds)
    .filter((o) => o.eligible && o.hasAmmo)
    .filter((o) => o.ammoKind !== 'ammo-20')
    .map((o) => ({ key: o.key }))
}

/** Remove one gear card by id. */
export function spendGearById(map: MapData, gearId: string): MapData {
  const spent = (map.gear ?? []).find((g) => g.id === gearId)
  if (!spent) return map
  const gear = (map.gear ?? []).filter((g) => g.id !== gearId)
  // Keep spent as a multiset so the pool can show one gray copy per use.
  const spentEquipment = [...(map.spentEquipment ?? []), spent.tokenId]
  return { ...map, gear: gear.length ? gear : undefined, spentEquipment }
}

/**
 * Spend ammo for applied abilities and mark remote artillery as having fired.
 */
export function applyAbilitySpends(
  map: MapData,
  applied: readonly AbilityOffer[],
): { map: MapData; notes: string[] } {
  let next = map
  const notes: string[] = []
  for (const offer of applied) {
    if (offer.gearId) {
      next = spendGearById(next, offer.gearId)
      notes.push(`${offer.unitId}: spent ${offer.ammoKind} for ${offer.label}`)
    }
    if (offer.id === 'artillerySupport') {
      const units = next.units ?? []
      const idx = units.findIndex((u) => u.id === offer.unitId)
      if (idx >= 0 && !units[idx]!.attacked) {
        const copy = units.slice()
        copy[idx] = { ...copy[idx]!, attacked: true }
        next = { ...next, units: copy }
      }
    }
  }
  return { map: next, notes }
}

/** Passive: cancel armored-breakthrough bonus when the defender is StuG/E-10/AT. */
export function breakthroughCancelledByDefender(defender: PlacedUnit): boolean {
  return perkOf(defender.id) === 'panzerjaeger' || perkOf(defender.id) === 'assaultGun'
}

/**
 * Forest Wolves (136 / 137): in a forest fight they strike first and strip 1 OP
 * from the enemy regiment. No ammo card.
 */
export function applyForestWolves(
  map: MapData,
  defender: PlacedUnit,
  attackerIds: readonly string[],
): { map: MapData; notes: string[] } {
  const terrain = getTerrain(map, defender.q, defender.r)
  if (terrain !== 'forest') return { map, notes: [] }

  const defIsWolves = perkOf(defender.id) === 'forestWolves'
  const wolfAttackers = attackerIds.filter((id) => perkOf(id) === 'forestWolves')
  if (!defIsWolves && wolfAttackers.length === 0) return { map, notes: [] }

  let next = map
  const notes: string[] = ['Forest Wolves strike first']
  const stripOp = (unitId: string) => {
    const units = next.units ?? []
    const idx = units.findIndex((u) => u.id === unitId)
    if (idx < 0) return
    const unit = units[idx]!
    const maxOp = unitById(unitId)?.op[unit.step] ?? 0
    const spent = Math.min(maxOp, (unit.spent ?? 0) + 1)
    if (spent === (unit.spent ?? 0)) return
    const copy = units.slice()
    copy[idx] = { ...unit, spent }
    next = { ...next, units: copy }
    notes.push(`${unitId}: −1 OP (Forest Wolves)`)
  }

  if (defIsWolves) {
    for (const id of attackerIds) stripOp(id)
  } else {
    stripOp(defender.id)
  }
  return { map: next, notes }
}
