import type { MapData, UnitGear } from '../map/model/types'
import { inBounds, unitOnHex } from '../map/model/map'
import { UNIT_GEAR_SLOTS, equipmentById } from './equipment'
import type { EquipmentKind } from './equipment'
import { unitById, type Side } from './roster'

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

/** True when the regiment still carries at least one card of this equipment kind. */
export function unitHasGearKind(map: MapData, unitId: string, kind: EquipmentKind): boolean {
  return gearOnUnit(map, unitId).some((g) => equipmentById(g.tokenId)?.kind === kind)
}

/**
 * Catalog cards are reusable templates. Always available to drag into any
 * regiment that still has a free printed slot (max {@link UNIT_GEAR_SLOTS}).
 */
export function equipmentCardAvailable(_map: MapData, _tokenId: string, _movingGearId?: string): boolean {
  return true
}

/** How many copies of this catalog card sit in regiment slots. */
export function equipmentAssignedCount(map: MapData, tokenId: string): number {
  return (map.gear ?? []).filter((gear) => gear.tokenId === tokenId).length
}

/** How many copies have been spent or lost this game. */
export function equipmentSpentCount(map: MapData, tokenId: string): number {
  return (map.spentEquipment ?? []).filter((id) => id === tokenId).length
}

/** Equipment kinds printed for the support company represented by this counter. */
export function compatibleEquipmentKinds(unitId: string): ReadonlySet<EquipmentKind> {
  const def = unitById(unitId)
  const kinds = new Set<EquipmentKind>()
  if (!def) return kinds
  if (def.perk === 'flak' || def.perk === 'luchs') kinds.add('ammo-20')
  if (def.perk === 'assaultGun') kinds.add('ammo-75')
  if (def.perk === 'artillery') kinds.add('ammo-150')
  if (def.perk === 'panzerjaeger') kinds.add('at-weapons')
  if (def.perk === 'sturm') kinds.add('assault')
  if (def.perk === 'medical') kinds.add('medical')
  if (def.perk === 'recon') kinds.add('recon')
  if (def.perk === 'pioneer') kinds.add('engineer')
  if (def.perk === 'sapper') {
    kinds.add('engineer')
    kinds.add('mines')
  }
  if (def.perk === 'armoredBreakthrough') {
    kinds.add(unitId === 'gd-tiger' ? 'ammo-88' : 'ammo-75')
  }
  return kinds
}

const EQUIPMENT_COLOR_BY_SIDE: Record<Side, 'red' | 'yellow' | 'grey' | 'teal'> = {
  free: 'yellow',
  loyal: 'red',
  bears: 'grey',
  fenrir: 'teal',
}

export function equipmentColorForSide(side: Side): 'red' | 'yellow' | 'grey' | 'teal' {
  return EQUIPMENT_COLOR_BY_SIDE[side]
}

function assignmentError(tokenId: string, unitId: string): string | null {
  const equipment = equipmentById(tokenId)
  const unit = unitById(unitId)
  if (!equipment) return 'Unknown equipment'
  if (!unit) return 'Unknown regiment'
  if (!compatibleEquipmentKinds(unitId).has(equipment.kind)) {
    return `${equipment.title}: not compatible with ${unit.badge} ${unit.name}`
  }
  if (equipment.color !== EQUIPMENT_COLOR_BY_SIDE[unit.side]) {
    return `${equipment.title}: belongs to another faction`
  }
  return null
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

/** Put a new catalog card, or an existing gear instance, into an exact printed slot. */
export function assignGearToSlot(
  map: MapData,
  tokenId: string,
  unitId: string,
  slot: 0 | 1 | 2,
  gearId?: string,
): { map: MapData; message: string } {
  const list = map.gear ?? []
  const moving = gearId ? list.find((gear) => gear.id === gearId) : undefined
  if (gearId && !moving) return { map, message: 'Equipment card is no longer available' }
  const actualTokenId = moving?.tokenId ?? tokenId
  const equipment = equipmentById(actualTokenId)
  const error = assignmentError(actualTokenId, unitId)
  if (error || !equipment) return { map, message: error ?? 'Unknown equipment' }

  const occupied = list.find((gear) => gear.unitId === unitId && gear.slot === slot && gear.id !== moving?.id)
  if (occupied) return { map, message: `Slot ${slot + 1} is already occupied` }

  if (moving) {
    const next = list.map((gear) => gear.id === moving.id ? { ...gear, unitId, slot } : gear)
    const unit = unitById(unitId)!
    return {
      map: { ...map, gear: next },
      message: `${equipment.title} → ${unit.badge} ${unit.name}, slot ${slot + 1}`,
    }
  }

  const gear: UnitGear = { id: newGearId(), tokenId: actualTokenId, unitId, slot }
  const unit = unitById(unitId)!
  return {
    map: { ...map, gear: [...list, gear] },
    message: `${equipment.title} → ${unit.badge} ${unit.name}, slot ${slot + 1}`,
  }
}

export function removeGearById(map: MapData, gearId: string): { map: MapData; message: string } {
  const existing = (map.gear ?? []).find((gear) => gear.id === gearId)
  if (!existing) return { map, message: 'Equipment card is no longer available' }
  const equipment = equipmentById(existing.tokenId)
  const gear = (map.gear ?? []).filter((item) => item.id !== gearId)
  return {
    map: { ...map, gear: gear.length ? gear : undefined },
    message: `${equipment?.title ?? existing.tokenId} returned to equipment pool`,
  }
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
  const error = assignmentError(tokenId, occupant.id)
  if (error) return { map, message: error }

  const list = map.gear ?? []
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
