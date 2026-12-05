/**
 * Diff placed units before/after a combat resolve for casualty presentation
 * and staged retreat marches (damage FX on the old hex, then walk away).
 */

import type { MapData, PlacedUnit } from '../map/model/types'
import type { CasualtyAnim } from '../map/view/HexCanvas'

let casualtyNonce = 0

/** Units flipped or removed by a combat resolve, for the B&W fade presentation. */
export function casualtiesAfterResolve(before: MapData, after: MapData): CasualtyAnim[] {
  const afterById = new Map((after.units ?? []).map((u) => [u.id, u]))
  const out: CasualtyAnim[] = []
  for (const unit of before.units ?? []) {
    const next = afterById.get(unit.id)
    // Always animate on the hex where the fight happened (pre-retreat).
    if (!next) {
      casualtyNonce += 1
      out.push({
        id: unit.id,
        q: unit.q,
        r: unit.r,
        fromStep: unit.step === 1 ? 1 : 0,
        kind: 'eliminate',
        nonce: casualtyNonce,
      })
      continue
    }
    if (next.step > unit.step) {
      casualtyNonce += 1
      out.push({
        id: unit.id,
        q: unit.q,
        r: unit.r,
        fromStep: unit.step === 1 ? 1 : 0,
        kind: 'flip',
        toStep: next.step === 1 ? 1 : 0,
        nonce: casualtyNonce,
      })
    }
  }
  return out
}

export type CombatRetreatStep = {
  id: string
  step: 0 | 1
  from: { q: number; r: number }
  to: { q: number; r: number }
}

/** Survivors that changed hex between before and after (retreat / forced move). */
export function retreatStepsAfterResolve(before: MapData, after: MapData): CombatRetreatStep[] {
  const beforeById = new Map((before.units ?? []).map((u) => [u.id, u]))
  const out: CombatRetreatStep[] = []
  for (const unit of after.units ?? []) {
    const prev = beforeById.get(unit.id)
    if (!prev) continue
    if (prev.q === unit.q && prev.r === unit.r) continue
    out.push({
      id: unit.id,
      step: unit.step === 1 ? 1 : 0,
      from: { q: prev.q, r: prev.r },
      to: { q: unit.q, r: unit.r },
    })
  }
  return out
}

/**
 * Final combat stats/tokens, but retreating survivors still sit on their fight hex
 * so casualty FX and the following march start from the right place.
 */
export function mapBeforeRetreats(before: MapData, after: MapData): MapData {
  const beforeById = new Map((before.units ?? []).map((u) => [u.id, u]))
  return {
    ...after,
    units: (after.units ?? []).map((unit) => {
      const prev = beforeById.get(unit.id)
      if (!prev || (prev.q === unit.q && prev.r === unit.r)) return unit
      return { ...unit, q: prev.q, r: prev.r } satisfies PlacedUnit
    }),
  }
}

/**
 * Board while loss FX plays: fight-hex positions, pre-hit faces, doomed counters
 * still present so the frozen still matches the bleach / flip sprites.
 */
export function mapForCombatFx(before: MapData, after: MapData): MapData {
  const afterById = new Map((after.units ?? []).map((u) => [u.id, u]))
  const units: PlacedUnit[] = []
  for (const unit of before.units ?? []) {
    const next = afterById.get(unit.id)
    if (!next) {
      units.push(unit)
      continue
    }
    // Keep the pre-hit face; retreat hex comes after the FX.
    units.push({
      ...next,
      q: unit.q,
      r: unit.r,
      step: unit.step,
    })
  }
  return { ...after, units }
}
