import type { MapData, UnitGear } from '../map/model/types'
import { inBounds, unitOnHex } from '../map/model/map'
import { UNIT_GEAR_SLOTS, equipmentById } from './equipment'

let gearSeq = 0

export function newGearId(): string {
  gearSeq += 1
  return `gear-${Date.now().toString(36)}-${gearSeq}`
}

export function gearOnUnit(map: MapData, unitId: string): UnitGear[] {
  return (map.gear ?? [])
    .filter((g) => g.unitId === unitId)
    .slice()
    .sort((a, b) => (a.slot ?? 9) - (b.slot ?? 9))
}

function firstFreeSlot(map: MapData, unitId: string): 0 | 1 | 2 | null {
  const used = new Set(gearOnUnit(map, unitId).map((g) => g.slot).filter((s): s is 0 | 1 | 2 => s != null))
  for (let s = 0; s < UNIT_GEAR_SLOTS; s++) {
    if (!used.has(s as 0 | 1 | 2)) return s as 0 | 1 | 2
  }
  // If slots unset, count by length
  if (gearOnUnit(map, unitId).length >= UNIT_GEAR_SLOTS) return null
  return gearOnUnit(map, unitId).length as 0 | 1 | 2
}

/**
 * Attach equipment to the regiment on the hex, or remove if the same card is already there.
 * Max three cards per regiment.
 */
export function placeOrToggleGear(
  map: MapData,
  tokenId: string,
  q: number,
  r: number,
): { map: MapData; message: string } {
  if (!inBounds(map, q, r)) return { map, message: 'Out of bounds' }
  const def = equipmentById(tokenId)
  if (!def) return { map, message: 'Unknown equipment' }
  const occupant = unitOnHex(map, q, r)
  if (!occupant) return { map, message: `${def.title}: click a hex with a regiment` }

  const list = map.gear ?? []
  const existing = list.find((g) => g.unitId === occupant.id && g.tokenId === tokenId)
  if (existing) {
    const next = list.filter((g) => g.id !== existing.id)
    return {
      map: { ...map, gear: next.length ? next : undefined },
      message: `${def.title} removed from ${occupant.id}`,
    }
  }

  const slot = firstFreeSlot(map, occupant.id)
  if (slot == null) {
    return { map, message: `${occupant.id}: all ${UNIT_GEAR_SLOTS} equipment slots full` }
  }

  const gear: UnitGear = {
    id: newGearId(),
    tokenId,
    unitId: occupant.id,
    slot,
  }
  return {
    map: { ...map, gear: [...list, gear] },
    message: `${def.title} → ${occupant.id} (slot ${slot + 1})`,
  }
}
