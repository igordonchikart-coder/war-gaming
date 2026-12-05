/**
 * Turn / token procedures from rules pp. 32–37.
 * Placement is manual; these helpers advance and resolve state.
 */

import { oddqNeighbors } from '../hex/math'
import { getTerrain, inBounds, placedUnit, setHexSideBridge, setUnitStep } from '../map/model/map'
import type { MapData, MapToken, PlacedUnit } from '../map/model/types'
import { equipmentById } from './equipment'
import { gearOnUnit } from './equipmentOps'
import { unitById, type Side } from './roster'
import { newTokenId } from './tokens'
import { destroyAffectsHex, townHexes } from './towns'

function key(q: number, r: number): string {
  return `${q},${r}`
}

function hasGearKind(map: MapData, unitId: string, kind: string): boolean {
  return gearOnUnit(map, unitId).some((g) => equipmentById(g.tokenId)?.kind === kind)
}

/** Armed Flak company projects AA cover over its hex + neighbors (perk `flak`). */
export function flakCover(map: MapData): Set<string> {
  const cover = new Set<string>()
  for (const unit of map.units ?? []) {
    if (unitById(unit.id)?.perk !== 'flak' || !hasGearKind(map, unit.id, 'ammo-20')) continue
    cover.add(key(unit.q, unit.r))
    for (const n of oddqNeighbors(unit.q, unit.r)) {
      if (inBounds(map, n.q, n.r)) cover.add(key(n.q, n.r))
    }
  }
  return cover
}

export function flakCoveringUnit(map: MapData, q: number, r: number): PlacedUnit | null {
  for (const unit of map.units ?? []) {
    if (unitById(unit.id)?.perk !== 'flak' || !hasGearKind(map, unit.id, 'ammo-20')) continue
    if (unit.q === q && unit.r === r || oddqNeighbors(unit.q, unit.r).some((n) => n.q === q && n.r === r)) return unit
  }
  return null
}

export function countStuka(map: MapData): number {
  return (map.tokens ?? []).filter((t) => t.kind === 'stuka').length
}

export interface AdvanceTokenResult {
  map: MapData
  /** Short English notes for the status line. */
  notes: string[]
}

/** Flak that covers a Stuka hex (or its edge other end). */
function flakVsStuka(map: MapData, tok: MapToken): PlacedUnit | null {
  return (
    townHexes(map, tok.q, tok.r)
      .map((hex) => flakCoveringUnit(map, hex.q, hex.r))
      .find((unit) => !!unit) ??
    flakCoveringUnit(map, tok.q, tok.r) ??
    (tok.q2 != null && tok.r2 != null ? flakCoveringUnit(map, tok.q2, tok.r2) : null)
  )
}

function spendFlakAmmo(map: MapData, flakId: string): MapData {
  const ammo = gearOnUnit(map, flakId).find((g) => equipmentById(g.tokenId)?.kind === 'ammo-20')
  if (!ammo) return map
  const gear = (map.gear ?? []).filter((g) => g.id !== ammo.id)
  return { ...map, gear: gear.length ? gear : undefined }
}

/**
 * If an armed Flak company covers a pending Stuka (request or strike), cancel it and
 * spend one 20 mm card. Used after Flak moves into the target ZOC mid-turn.
 */
export function interceptStukaAfterMove(map: MapData, unitId: string): AdvanceTokenResult {
  if (unitById(unitId)?.perk !== 'flak') return { map, notes: [] }
  const tokens = map.tokens ?? []
  const stuka = tokens.find((t) => t.kind === 'stuka')
  if (!stuka) return { map, notes: [] }
  const flak = flakVsStuka(map, stuka)
  if (!flak || flak.id !== unitId) return { map, notes: [] }
  const nextMap = spendFlakAmmo(map, flak.id)
  const kept = tokens.filter((t) => t.id !== stuka.id)
  return {
    map: { ...nextMap, tokens: kept.length ? kept : undefined },
    notes: ['flak blocked Stuka'],
  }
}

/**
 * Advance token clocks on New Turn:
 * - hospital: survive the start-day boundary, then one full day; heal on the
 *   following boundary (two date advances from the moment treatment starts)
 * - engineering work: complete after the full day
 * - stuka request → strike (Free can still move Flak under it next)
 * - stuka strike → Destroy (unless flak covers the hex)
 */
export function advanceTokenDay(map: MapData): AdvanceTokenResult {
  const tokens = map.tokens ?? []
  if (!tokens.length) return { map, notes: [] }
  let nextMap = map
  const kept: MapToken[] = []
  const notes: string[] = []
  let healed = 0
  let stukaHits = 0
  let stukaBlocked = 0
  let stukaArmed = 0
  let engineering = 0
  const clearedMineHexes = new Set<string>()
  const repairedHexes = new Set<string>()
  const destroyedHexes = new Set<string>()
  const removedPontoonHexes = new Set<string>()

  for (const tok of tokens) {
    if (tok.kind === 'hospital' && tok.unitId) {
      const days = (tok.days ?? 0) + 1
      if (days >= 2) {
        const host = placedUnit(nextMap, tok.unitId)
        if (host && host.step === 1) {
          nextMap = setUnitStep(nextMap, tok.unitId, 0)
          healed += 1
        }
        continue
      }
      kept.push({ ...tok, days })
      continue
    }

    if (tok.kind === 'recon') continue

    if (tok.kind === 'pontoon') {
      kept.push({ ...tok, usedByFormations: [] })
      continue
    }

    if (tok.kind === 'repair' && tok.operation && tok.workerId) {
      engineering += 1
      if (tok.operation === 'pontoon') {
        kept.push({
          id: newTokenId(),
          kind: 'pontoon',
          q: tok.q,
          r: tok.r,
          ...(tok.q2 != null && tok.r2 != null ? { q2: tok.q2, r2: tok.r2 } : {}),
          ownerSide: tok.ownerSide,
          usedByFormations: [],
        })
      } else if (tok.operation === 'remove-pontoon') {
        removedPontoonHexes.add(key(tok.q, tok.r))
        if (tok.q2 != null && tok.r2 != null) removedPontoonHexes.add(key(tok.q2, tok.r2))
      } else if (tok.operation === 'mines') {
        kept.push({
          id: newTokenId(),
          kind: 'mines',
          q: tok.q,
          r: tok.r,
          ...(tok.q2 != null && tok.r2 != null ? { q2: tok.q2, r2: tok.r2 } : {}),
          ownerSide: tok.ownerSide,
        })
      } else if (tok.operation === 'clear-mines') {
        clearedMineHexes.add(key(tok.q, tok.r))
      } else if (tok.operation === 'repair') {
        repairedHexes.add(key(tok.q, tok.r))
      }
      continue
    }

    if (tok.kind === 'stuka') {
      const flak = flakVsStuka(nextMap, tok)
      if (flak) {
        nextMap = spendFlakAmmo(nextMap, flak.id)
        stukaBlocked += 1
        continue
      }

      // request (or legacy unset) → arm as strike; Free still gets a full turn to intercept.
      if (tok.state === 'request' || tok.state == null) {
        kept.push({ ...tok, state: 'strike' })
        stukaArmed += 1
        continue
      }

      // strike → Destroy
      if (tok.state === 'strike') {
        const edge =
          tok.q2 != null && tok.r2 != null ? { q2: tok.q2, r2: tok.r2 } : undefined
        kept.push({
          id: newTokenId(),
          kind: 'destroy',
          q: tok.q,
          r: tok.r,
          ...(edge ?? {}),
        })
        if (edge) {
          // Bridge strike: clear the bridge mark on that side; keep Destroy on the edge.
          nextMap = setHexSideBridge(
            nextMap,
            { q: tok.q, r: tok.r },
            { q: edge.q2, r: edge.r2 },
            false,
          )
        } else {
          // A connected multi-hex city is one target; every city hex is ruined.
          const city = townHexes(nextMap, tok.q, tok.r)
          if (city.length) city.forEach((hex) => destroyedHexes.add(key(hex.q, hex.r)))
          else destroyedHexes.add(key(tok.q, tok.r))
        }
        stukaHits += 1
        continue
      }
    }

    kept.push(tok)
  }

  if (healed) notes.push(`hospital healed ${healed}`)
  if (stukaArmed) notes.push(`Stuka inbound ${stukaArmed}`)
  if (stukaHits) notes.push(`Stuka struck ${stukaHits}`)
  if (stukaBlocked) notes.push(`flak blocked ${stukaBlocked}`)
  if (engineering) notes.push(`engineering completed ${engineering}`)

  // Restore bridge marks when an edge Destroy is repaired from either endpoint hex.
  for (const d of tokens) {
    if (d.kind !== 'destroy' || d.q2 == null || d.r2 == null) continue
    if (!repairedHexes.has(key(d.q, d.r)) && !repairedHexes.has(key(d.q2, d.r2))) continue
    nextMap = setHexSideBridge(
      nextMap,
      { q: d.q, r: d.r },
      { q: d.q2, r: d.r2 },
      true,
    )
  }

  const cleaned = kept.filter((tok) => {
    const at = key(tok.q, tok.r)
    if (tok.kind === 'mines' && clearedMineHexes.has(at)) return false
    if (tok.kind === 'destroy') {
      if ([...repairedHexes].some((hex) => {
        const [q, r] = hex.split(',').map(Number)
        return destroyAffectsHex(nextMap, tok, q!, r!)
      })) return false
      if (
        tok.q2 != null &&
        tok.r2 != null &&
        repairedHexes.has(key(tok.q2, tok.r2))
      ) {
        return false
      }
    }
    if (tok.kind === 'pontoon') {
      if (destroyedHexes.has(at)) return false
      if (tok.q2 != null && destroyedHexes.has(key(tok.q2, tok.r2!))) return false
      if (removedPontoonHexes.has(at)) return false
      if (tok.q2 != null && removedPontoonHexes.has(key(tok.q2, tok.r2!))) return false
      // Edge Destroy on this pontoon's river section removes it.
      const edgeHit = kept.some(
        (d) =>
          d.kind === 'destroy' &&
          d.q2 != null &&
          d.r2 != null &&
          ((d.q === tok.q && d.r === tok.r && d.q2 === tok.q2 && d.r2 === tok.r2) ||
            (d.q === tok.q2 && d.r === tok.r2 && d.q2 === tok.q && d.r2 === tok.r)),
      )
      if (edgeHit) return false
    }
    return true
  })

  return {
    map: { ...nextMap, tokens: cleaned.length ? cleaned : undefined },
    notes,
  }
}

/** Cancel hospital if the treated unit is attacked. */
export function cancelHospitalOnAttack(map: MapData, unitId: string): MapData {
  const tokens = map.tokens ?? []
  const next = tokens.filter((t) =>
    !(t.kind === 'hospital' && t.unitId === unitId) &&
    !(t.kind === 'repair' && t.workerId === unitId),
  )
  if (next.length === tokens.length) return map
  return { ...map, tokens: next.length ? next : undefined }
}

/** True while a Red Cross token rides on the regiment. */
export function isHospitalized(map: MapData, unitId: string): boolean {
  return (map.tokens ?? []).some((t) => t.kind === 'hospital' && t.unitId === unitId)
}

export function isEngineering(map: MapData, unitId: string): boolean {
  return (map.tokens ?? []).some((t) => t.kind === 'repair' && t.workerId === unitId)
}

/** Drop hospital if the patient left town (treatment cancelled, card not returned). */
export function cancelHospitalIfLeftTown(map: MapData, unitId: string): MapData {
  const host = placedUnit(map, unitId)
  if (!host) return cancelHospitalOnAttack(map, unitId)
  if (getTerrain(map, host.q, host.r) === 'town') return map
  return cancelHospitalOnAttack(map, unitId)
}

/**
 * Friendly medical company that can start hospital care on this patient:
 * patient in town, town in medic ZOC, medic has a medical card, ≤1 patient/day.
 */
export function findHospitalHealer(map: MapData, patient: PlacedUnit): PlacedUnit | null {
  if (patient.step !== 1) return null
  if (getTerrain(map, patient.q, patient.r) !== 'town') return null
  const patientSide = unitById(patient.id)?.side as Side | undefined
  if (!patientSide) return null
  const busy = new Set(
    (map.tokens ?? [])
      .filter((t) => t.kind === 'hospital' && t.healerId)
      .map((t) => t.healerId!),
  )
  for (const unit of map.units ?? []) {
    if (unit.id === patient.id) continue
    const def = unitById(unit.id)
    if (!def || def.side !== patientSide || def.perk !== 'medical') continue
    if (busy.has(unit.id)) continue
    const covers = oddqNeighbors(unit.q, unit.r).some(
      (n) => n.q === patient.q && n.r === patient.r,
    )
    if (!covers && !(unit.q === patient.q && unit.r === patient.r)) continue
    const hasKit = gearOnUnit(map, unit.id).some((g) => equipmentById(g.tokenId)?.kind === 'medical')
    if (!hasKit) continue
    return unit
  }
  return null
}

/** Mines block ending a move on the hex (pioneers may clear). */
export function hexHasMines(map: MapData, q: number, r: number): boolean {
  return (map.tokens ?? []).some((t) => t.kind === 'mines' && t.q === q && t.r === r)
}

export function isPioneer(unitId: string): boolean {
  const def = unitById(unitId)
  return def?.perk === 'pioneer' || def?.perk === 'sapper'
}

/** Clear mines under a pioneer (and optionally remove repair). */
export function clearMinesAt(map: MapData, q: number, r: number): MapData {
  const tokens = (map.tokens ?? []).filter((t) => !(t.kind === 'mines' && t.q === q && t.r === r))
  return { ...map, tokens: tokens.length ? tokens : undefined }
}

/** Pending attack declarations for the resolve panel. */
export function pendingAttacks(map: MapData): MapToken[] {
  return (map.tokens ?? []).filter((t) => t.kind === 'attack')
}

/** Apply a simple CRT outcome to defender: 0 none, 1 flip, 2 eliminate. */
export function applyCombatStep(
  map: MapData,
  defenderId: string,
  steps: 0 | 1 | 2,
): MapData {
  let next = cancelHospitalOnAttack(map, defenderId)
  const unit = placedUnit(next, defenderId)
  if (!unit) return next
  if (steps === 0) return next
  if (steps === 1) {
    if (unit.step === 0) return setUnitStep(next, defenderId, 1)
    return eliminateUnit(next, defenderId)
  }
  return eliminateUnit(next, defenderId)
}

/** Permanent in-game elimination; manual editor removal remains reversible. */
export function eliminateUnit(map: MapData, unitId: string): MapData {
  const lostEquipment = (map.gear ?? []).filter((g) => g.unitId === unitId).map((g) => g.tokenId)
  const units = (map.units ?? []).filter((u) => u.id !== unitId)
  const tokens = (map.tokens ?? []).filter((t) => t.unitId !== unitId && t.workerId !== unitId)
  const gear = (map.gear ?? []).filter((g) => g.unitId !== unitId)
  const eliminated = [...new Set([...(map.eliminated ?? []), unitId])]
  const spentEquipment = [...(map.spentEquipment ?? []), ...lostEquipment]
  return {
    ...map,
    units: units.length ? units : undefined,
    tokens: tokens.length ? tokens : undefined,
    gear: gear.length ? gear : undefined,
    spentEquipment: spentEquipment.length ? spentEquipment : undefined,
    eliminated,
  }
}

/** Enemy minefield triggers once on entry: one damage, then the mine is removed. */
export function resolveMineEntry(
  map: MapData,
  unitId: string,
  q: number,
  r: number,
): { map: MapData; triggered: boolean; destroyed: boolean } {
  const side = unitById(unitId)?.side
  const mine = (map.tokens ?? []).find(
    (t) => t.kind === 'mines' && t.q === q && t.r === r && (t.ownerSide ?? 'loyal') !== side,
  )
  if (!mine) return { map, triggered: false, destroyed: false }
  const before = placedUnit(map, unitId)
  const tokens = (map.tokens ?? []).filter((t) => t.id !== mine.id)
  let next: MapData = { ...map, tokens: tokens.length ? tokens : undefined }
  next = applyCombatStep(next, unitId, 1)
  return { map: next, triggered: true, destroyed: !!before && !placedUnit(next, unitId) }
}

/** Drop all attack tokens after the side resolves combat. */
export function clearAttackTokens(map: MapData): MapData {
  const tokens = (map.tokens ?? []).filter((t) => t.kind !== 'attack')
  return { ...map, tokens: tokens.length ? tokens : undefined }
}
