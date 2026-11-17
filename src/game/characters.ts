/** Character cards from rules §IV (pp. 28–31). Art in public/characters. */

import type { Side } from './roster'
import { ROSTER, unitById } from './roster'
import type { MapData, PlacedUnit, Terrain } from '../map/model/types'
import { getTerrain } from '../map/model/map'
import { oddqNeighbors } from '../hex/math'

export type CharacterId =
  | 'elsa-weisswald'
  | 'hannah-mueller'
  | 'friedrich-albrecht'
  | 'helga-weisswald'
  | 'karl-weber'
  | 'otto-keller'
  | 'walter-kruger'
  | 'michael-von-lock'
  | 'ernst-von-stahl'

export type CharacterAttach = 'division' | 'faction' | 'tokens'

export interface CharacterDef {
  id: CharacterId
  name: string
  role: string
  /** Faction colour of the printed card. */
  side: Side
  src: string
  attach: CharacterAttach
  /** Short English bonus line. */
  bonus: string
  condition: string
}

export const CHARACTERS: readonly CharacterDef[] = [
  {
    id: 'elsa-weisswald',
    name: 'Elsa Weisswald',
    role: 'Spy',
    side: 'loyal',
    src: '/characters/elsa-weisswald.webp',
    attach: 'faction',
    bonus: '+1 AP to all Red Bears regiments when attacking Loyalists.',
    condition: 'Attacks against any Loyalist unit.',
  },
  {
    id: 'hannah-mueller',
    name: 'Hannah Müller',
    role: 'Rally the ranks',
    side: 'loyal',
    src: '/characters/hannah-mueller.webp',
    attach: 'division',
    bonus: '+1 AP to each regiment of the attached division.',
    condition: 'All three regiments occupy mutually adjacent hexes.',
  },
  {
    id: 'friedrich-albrecht',
    name: 'Friedrich Albrecht',
    role: 'Logistician',
    side: 'loyal',
    src: '/characters/friedrich-albrecht.webp',
    attach: 'tokens',
    bonus: 'Provides two Transport tokens (+2 OP each).',
    condition: 'Each token attaches to one Loyalist regiment.',
  },
  {
    id: 'helga-weisswald',
    name: 'Helga Weisswald',
    role: 'Partisan leader',
    side: 'bears',
    src: '/characters/helga-weisswald.webp',
    attach: 'faction',
    bonus: '+1 AP defense for all Red Bears in Forest.',
    condition: 'Defending in a Forest hex.',
  },
  {
    id: 'karl-weber',
    name: 'Karl Weber',
    role: 'Clear leadership',
    side: 'free',
    src: '/characters/karl-weber.webp',
    attach: 'division',
    bonus: '+1 OP per day to each regiment of the attached division.',
    condition: 'Moving through Road or Forest hexes.',
  },
  {
    id: 'otto-keller',
    name: 'Otto Keller',
    role: 'Master mechanic',
    side: 'free',
    src: '/characters/otto-keller.webp',
    attach: 'tokens',
    bonus: 'Provides two APC tokens (+1 AP / +2 OP each).',
    condition: 'Each token attaches to one Free Army regiment.',
  },
  {
    id: 'walter-kruger',
    name: 'Walter Krüger',
    role: 'Fanatical enforcer',
    side: 'fenrir',
    src: '/characters/walter-kruger.webp',
    attach: 'faction',
    bonus: '+1 AP defense for Order of Fenrir.',
    condition: 'Defending Tannenfels Castle hex or any of its six adjacent hexes.',
  },
  {
    id: 'michael-von-lock',
    name: 'Michael von Lock',
    role: 'Psychic attack',
    side: 'free',
    src: '/characters/michael-von-lock.webp',
    attach: 'division',
    bonus: '+1 AP when attacking an enemy in a Field hex.',
    condition: 'Target occupies a Field hex.',
  },
  {
    id: 'ernst-von-stahl',
    name: 'Ernst von Stahl',
    role: 'Master of tank assault',
    side: 'loyal',
    src: '/characters/ernst-von-stahl.webp',
    attach: 'division',
    bonus: '+2 AP to the Tiger company assaulting cities.',
    condition: 'Tiger attacks a city / settlement hex.',
  },
]

const BY_ID = new Map(CHARACTERS.map((c) => [c.id, c]))

export function characterById(id: string): CharacterDef | undefined {
  return BY_ID.get(id as CharacterId)
}

export function isCharacterId(raw: unknown): raw is CharacterId {
  return typeof raw === 'string' && BY_ID.has(raw as CharacterId)
}

/** Formations (divisions) present in the roster. */
export function rosterFormations(): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const unit of ROSTER) {
    if (seen.has(unit.formation)) continue
    seen.add(unit.formation)
    out.push(unit.formation)
  }
  return out
}

export function unitsInFormation(formation: string): string[] {
  return ROSTER.filter((u) => u.formation === formation).map((u) => u.id)
}

/** True when three formation pieces sit so each is adjacent to the other two. */
export function formationClustered(map: MapData, formation: string): boolean {
  const pieces = (map.units ?? []).filter((u) => unitById(u.id)?.formation === formation)
  if (pieces.length < 3) return false
  const a = pieces[0]!
  const b = pieces[1]!
  const c = pieces[2]!
  const adj = (x: PlacedUnit, y: PlacedUnit) =>
    oddqNeighbors(x.q, x.r).some((n) => n.q === y.q && n.r === y.r)
  return adj(a, b) && adj(b, c) && adj(a, c)
}

export function terrainAt(map: MapData, unit: PlacedUnit): Terrain | null {
  return getTerrain(map, unit.q, unit.r)
}

/** Extra OP from characters + unit tokens for movement budget. */
export function bonusOp(map: MapData, unit: PlacedUnit): number {
  let extra = 0
  const def = unitById(unit.id)
  if (!def) return 0

  for (const tok of map.tokens ?? []) {
    if (tok.unitId !== unit.id) continue
    if (tok.kind === 'transport' || tok.kind === 'apc') extra += 2
  }

  for (const asg of map.characters ?? []) {
    if (asg.characterId !== 'karl-weber') continue
    if (asg.formation !== def.formation) continue
    const terrain = terrainAt(map, unit)
    if (terrain === 'road' || terrain === 'forest') extra += 1
  }
  return extra
}

/** Extra attack AP from characters + APC tokens (defender context optional). */
export function bonusAttackAp(
  map: MapData,
  attacker: PlacedUnit,
  defender: PlacedUnit | null,
): number {
  let extra = 0
  const atk = unitById(attacker.id)
  if (!atk) return 0

  for (const tok of map.tokens ?? []) {
    if (tok.unitId === attacker.id && tok.kind === 'apc') extra += 1
  }

  const defTerrain = defender ? terrainAt(map, defender) : null
  const defSide = defender ? unitById(defender.id)?.side : null

  for (const asg of map.characters ?? []) {
    const ch = characterById(asg.characterId)
    if (!ch) continue

    if (asg.characterId === 'elsa-weisswald') {
      if (atk.side === 'bears' && defSide === 'loyal') extra += 1
    }
    if (asg.characterId === 'hannah-mueller' && asg.formation === atk.formation) {
      if (formationClustered(map, atk.formation)) extra += 1
    }
    if (asg.characterId === 'michael-von-lock' && asg.formation === atk.formation) {
      if (defTerrain === 'field') extra += 1
    }
    if (asg.characterId === 'ernst-von-stahl' && asg.formation === atk.formation) {
      if (attacker.id === 'gd-tiger' && defTerrain === 'town') extra += 2
    }
  }
  return extra
}

/** Extra defense AP from characters. */
export function bonusDefenseAp(map: MapData, defender: PlacedUnit): number {
  let extra = 0
  const def = unitById(defender.id)
  if (!def) return 0
  const terrain = terrainAt(map, defender)

  for (const asg of map.characters ?? []) {
    if (asg.characterId === 'helga-weisswald' && def.side === 'bears' && terrain === 'forest') {
      extra += 1
    }
    if (asg.characterId === 'walter-kruger' && def.side === 'fenrir') {
      // Tannenfels castle hex is not yet pinned on the map — bonus noted in UI when assigned.
      // When a castle hex is marked later, gate on adjacency. For now apply only if meta set.
      if (asg.meta === 'tannenfels') extra += 1
    }
    if (asg.characterId === 'hannah-mueller' && asg.formation === def.formation) {
      if (formationClustered(map, def.formation)) extra += 1
    }
  }
  return extra
}
