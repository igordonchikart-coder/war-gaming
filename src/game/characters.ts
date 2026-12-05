/** Character cards from rules §IV (pp. 28–31). Art in public/characters. */

import type { Side } from './roster'
import { ROSTER, unitById } from './roster'
import type { MapData, PlacedUnit, Terrain } from '../map/model/types'
import { getTerrain } from '../map/model/map'
import { oddqDistance, oddqNeighbors } from '../hex/math'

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

export interface CharacterUnitEffect {
  characterId: CharacterId
  name: string
  badge: string
  /** Filled star = condition currently met; hollow star = assigned but conditional. */
  tokenBadge: string
  bonus: string
  condition: string
  active: boolean | null
}

export const CHARACTERS: readonly CharacterDef[] = [
  {
    id: 'elsa-weisswald',
    name: 'Elsa Weisswald',
    role: 'Spy',
    side: 'bears',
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

function characterMarker(id: CharacterId): string | null {
  if (id === 'karl-weber') return '+1 OP'
  if (id === 'ernst-von-stahl') return '+2 AP'
  if (
    id === 'elsa-weisswald' ||
    id === 'hannah-mueller' ||
    id === 'helga-weisswald' ||
    id === 'walter-kruger' ||
    id === 'michael-von-lock'
  ) return '+1 AP'
  // Friedrich and Otto grant separate transport / APC tokens; those tokens are
  // the visible per-unit marker and must not be duplicated here.
  return null
}

/** Character bonuses assigned to this counter, including conditional ones. */
export function characterUnitEffects(map: MapData, unitId: string): CharacterUnitEffect[] {
  const def = unitById(unitId)
  if (!def) return []
  const placed = (map.units ?? []).find((unit) => unit.id === unitId) ?? null
  const effects: CharacterUnitEffect[] = []

  for (const assignment of map.characters ?? []) {
    const character = characterById(assignment.characterId)
    if (!character) continue
    const badge = characterMarker(character.id)
    if (!badge) continue

    let applies = false
    let active: boolean | null = null
    if (character.id === 'elsa-weisswald') applies = def.side === 'bears'
    if (character.id === 'hannah-mueller') {
      applies = def.side === 'loyal' && assignment.formation === def.formation
      if (applies) active = formationClustered(map, def.formation)
    }
    if (character.id === 'helga-weisswald') {
      applies = def.side === 'bears'
      if (applies && placed) active = terrainAt(map, placed) === 'forest'
    }
    if (character.id === 'karl-weber') {
      applies = def.side === 'free' && assignment.formation === def.formation
    }
    if (character.id === 'walter-kruger') {
      applies = def.side === 'fenrir'
      if (applies && placed) active = oddqDistance(placed, { q: 25, r: 0 }) <= 1
    }
    if (character.id === 'michael-von-lock') {
      applies = def.side === 'free' && assignment.formation === def.formation
    }
    if (character.id === 'ernst-von-stahl') {
      applies =
        def.side === 'loyal' &&
        unitId === 'gd-tiger' &&
        assignment.formation === def.formation
    }
    if (!applies) continue

    effects.push({
      characterId: character.id,
      name: character.name,
      badge,
      tokenBadge: `${active === true ? '★' : '☆'}${badge.replace(' AP', '').replace(' OP', '')}`,
      bonus: character.bonus,
      condition: character.condition,
      active,
    })
  }
  return effects
}

export function isCharacterId(raw: unknown): raw is CharacterId {
  return typeof raw === 'string' && BY_ID.has(raw as CharacterId)
}

/** Formations (divisions) present in the roster. */
export function rosterFormations(side?: Side): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const unit of ROSTER) {
    if (side && unit.side !== side) continue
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
    if (def.side !== 'free') continue
    if (asg.formation !== def.formation) continue
    extra += 1
  }
  return extra
}

export function hasKarlWeberBonus(map: MapData, unit: PlacedUnit): boolean {
  const def = unitById(unit.id)
  const formation = def?.formation
  return def?.side === 'free' && !!formation && (map.characters ?? []).some(
    (asg) => asg.characterId === 'karl-weber' && asg.formation === formation,
  )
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
      if (atk.side === 'loyal' && formationClustered(map, atk.formation)) extra += 1
    }
    if (asg.characterId === 'michael-von-lock' && asg.formation === atk.formation) {
      if (atk.side === 'free' && defTerrain === 'field') extra += 1
    }
    if (asg.characterId === 'ernst-von-stahl' && asg.formation === atk.formation) {
      if (atk.side === 'loyal' && attacker.id === 'gd-tiger' && defTerrain === 'town') extra += 2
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
      // Printed München board: Tannenfels is the top-right castle hex (25,0).
      if (oddqDistance(defender, { q: 25, r: 0 }) <= 1) extra += 1
    }
    // Card: +1 AP to each regiment of the attached division when clustered — attack and defense.
    if (asg.characterId === 'hannah-mueller' && asg.formation === def.formation) {
      if (def.side === 'loyal' && formationClustered(map, def.formation)) extra += 1
    }
  }
  return extra
}
