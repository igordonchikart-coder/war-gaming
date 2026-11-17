/**
 * Turn / token procedures from rules pp. 32–37.
 * Placement is manual; these helpers advance and resolve state.
 */

import { oddqNeighbors } from '../hex/math'
import { inBounds, placedUnit, setUnitStep, unitOnHex } from '../map/model/map'
import type { MapData, MapToken } from '../map/model/types'
import { unitById } from './roster'
import { newTokenId } from './tokens'

function key(q: number, r: number): string {
  return `${q},${r}`
}

/** Flak company 155 projects AA cover over its hex + neighbors. */
export function flakCover(map: MapData): Set<string> {
  const cover = new Set<string>()
  for (const unit of map.units ?? []) {
    if (unit.id !== '90pg-155') continue
    cover.add(key(unit.q, unit.r))
    for (const n of oddqNeighbors(unit.q, unit.r)) {
      if (inBounds(map, n.q, n.r)) cover.add(key(n.q, n.r))
    }
  }
  return cover
}

export function countStuka(map: MapData): number {
  return (map.tokens ?? []).filter((t) => t.kind === 'stuka').length
}

export interface AdvanceTokenResult {
  map: MapData
  /** Short English notes for the status line. */
  notes: string[]
}

/**
 * Advance token clocks on New Turn:
 * - hospital: +1 day; at 2 flip unit to full and remove token
 * - stuka with state request → destroy (unless flak covers the hex)
 */
export function advanceTokenDay(map: MapData): AdvanceTokenResult {
  const tokens = map.tokens ?? []
  if (!tokens.length) return { map, notes: [] }
  const aa = flakCover(map)
  let nextMap = map
  const kept: MapToken[] = []
  const notes: string[] = []
  let healed = 0
  let stukaHits = 0
  let stukaBlocked = 0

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

    if (tok.kind === 'stuka' && (tok.state === 'request' || tok.state == null)) {
      if (aa.has(key(tok.q, tok.r))) {
        stukaBlocked += 1
        continue
      }
      const victim = unitOnHex(nextMap, tok.q, tok.r)
      if (victim) {
        nextMap = {
          ...nextMap,
          units: (nextMap.units ?? []).filter((u) => u.id !== victim.id),
        }
      }
      kept.push({
        id: newTokenId(),
        kind: 'destroy',
        q: tok.q,
        r: tok.r,
      })
      stukaHits += 1
      continue
    }

    kept.push(tok)
  }

  if (healed) notes.push(`hospital healed ${healed}`)
  if (stukaHits) notes.push(`Stuka struck ${stukaHits}`)
  if (stukaBlocked) notes.push(`flak blocked ${stukaBlocked}`)

  return {
    map: { ...nextMap, tokens: kept.length ? kept : undefined },
    notes,
  }
}

/** Cancel hospital if the treated unit is attacked. */
export function cancelHospitalOnAttack(map: MapData, unitId: string): MapData {
  const tokens = map.tokens ?? []
  const next = tokens.filter((t) => !(t.kind === 'hospital' && t.unitId === unitId))
  if (next.length === tokens.length) return map
  return { ...map, tokens: next.length ? next : undefined }
}

/** Mines block ending a move on the hex (pioneers may clear). */
export function hexHasMines(map: MapData, q: number, r: number): boolean {
  return (map.tokens ?? []).some((t) => t.kind === 'mines' && t.q === q && t.r === r)
}

export function isPioneer(unitId: string): boolean {
  const def = unitById(unitId)
  if (!def) return false
  return (
    def.id === '5pg-56' ||
    def.id === '17gd-17' ||
    def.id === '17gd-18' ||
    def.name.toLowerCase().includes('pionier') ||
    def.name.toLowerCase().includes('minen')
  )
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
    return {
      ...next,
      units: (next.units ?? []).filter((u) => u.id !== defenderId),
    }
  }
  return {
    ...next,
    units: (next.units ?? []).filter((u) => u.id !== defenderId),
  }
}

/** Drop all attack tokens after the side resolves combat. */
export function clearAttackTokens(map: MapData): MapData {
  const tokens = (map.tokens ?? []).filter((t) => t.kind !== 'attack')
  return { ...map, tokens: tokens.length ? tokens : undefined }
}
