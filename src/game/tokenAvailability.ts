/**
 * Which Tokens-tray marks belong to the phasing side, and whether a mark
 * can be armed for the selected regiment (character, gear, phase, limits).
 *
 * Tray rule: with no regiment selected, only non-unit marks (Stuka) appear.
 * After a click on a counter, show marks that apply to that piece — ready or gray.
 */

import type { MapData, TurnPhase } from '../map/model/types'
import { characterById } from './characters'
import { equipmentById } from './equipment'
import { gearOnUnit } from './equipmentOps'
import { ROSTER, unitById, type Side, type UnitPerk } from './roster'
import { TOKEN_DEFS, type TokenKind } from './tokens'
import { activeSideOf } from './turn'

/** Marks the player never arms from the palette (created by other rules). */
const HIDDEN_ALWAYS: ReadonlySet<TokenKind> = new Set(['repair', 'destroy', 'attack'])

function rosterHasPerk(side: Side, perk: UnitPerk): boolean {
  return ROSTER.some((u) => u.side === side && u.perk === perk)
}

/** Side-restricted marks; omitted entirely for other factions. */
function sideAllows(kind: TokenKind, side: Side): boolean {
  if (kind === 'transport' || kind === 'stuka' || kind === 'mines') return side === 'loyal'
  if (kind === 'apc') return side === 'free'
  if (kind === 'pontoon') return rosterHasPerk(side, 'pioneer')
  if (kind === 'hospital') return rosterHasPerk(side, 'medical')
  if (kind === 'recon') return rosterHasPerk(side, 'recon')
  return true
}

export type TokenArmState = 'ready' | 'blocked'

export interface TokenArmInfo {
  kind: TokenKind
  state: TokenArmState
  /** Why blocked, or a short ready tip. */
  tip: string
}

function hasCharacter(map: MapData, characterId: string): boolean {
  return (map.characters ?? []).some((row) => row.characterId === characterId)
}

function unitHasGearKind(map: MapData, unitId: string, kind: string): boolean {
  return gearOnUnit(map, unitId).some((g) => equipmentById(g.tokenId)?.kind === kind)
}

function focusedUnit(map: MapData, focusUnitId?: string | null) {
  if (!focusUnitId) return null
  const row = (map.units ?? []).find((u) => u.id === focusUnitId)
  if (!row) return null
  const def = unitById(row.id)
  if (!def) return null
  return { row, def }
}

/**
 * Faction catalog for a side (Play). Edit mode (no side) keeps every mark
 * except repair / destroy / attack.
 */
export function visibleTokenKinds(side?: Side): TokenKind[] {
  return TOKEN_DEFS.map((d) => d.id).filter((kind) => {
    if (HIDDEN_ALWAYS.has(kind)) return false
    if (side && !sideAllows(kind, side)) return false
    return true
  })
}

/**
 * Does this mark belong on the tray for the current selection?
 * No selection → only Stuka. With a regiment → only marks that piece can use.
 */
export function trayRelevantKind(
  kind: TokenKind,
  focus: { def: { side: Side; perk?: string | null } } | null,
  side: Side,
): boolean {
  if (kind === 'stuka') return side === 'loyal'
  if (!focus) return false
  if (kind === 'transport') return focus.def.side === 'loyal'
  if (kind === 'apc') return focus.def.side === 'free'
  if (kind === 'pontoon') return focus.def.perk === 'pioneer'
  if (kind === 'hospital') return focus.def.perk === 'medical'
  if (kind === 'recon') return focus.def.perk === 'recon'
  if (kind === 'mines') return focus.def.perk === 'sapper'
  return false
}

/**
 * Marks on the left tray: for the selected regiment (ready or gray),
 * plus Stuka when no one is selected. `armed` always stays listed.
 */
export function trayTokenKinds(
  map: MapData,
  side?: Side,
  turnPhase?: TurnPhase,
  focusUnitId?: string | null,
  armed?: TokenKind | null,
): TokenKind[] {
  const focus = focusedUnit(map, focusUnitId)
  const phasing = side ?? activeSideOf(map)
  return visibleTokenKinds(side).filter((kind) => {
    if (armed && kind === armed) return true
    if (!trayRelevantKind(kind, focus, phasing)) return false
    // Phase-locked marks stay out of the idle Stuka-only tray.
    if (!focus && tokenArmInfo(map, kind, turnPhase, focusUnitId).state === 'blocked') return false
    return true
  })
}

/** Arm readiness for a mark that is already in the visible list. */
export function tokenArmInfo(
  map: MapData,
  kind: TokenKind,
  turnPhase?: TurnPhase,
  focusUnitId?: string | null,
): TokenArmInfo {
  const side = activeSideOf(map)
  const title = TOKEN_DEFS.find((d) => d.id === kind)?.title ?? kind
  const focus = focusedUnit(map, focusUnitId)

  if (turnPhase === 'combat') {
    return { kind, state: 'blocked', tip: 'Combat phase · finish attacks before placing marks' }
  }
  if (turnPhase === 'declaration' && kind !== 'stuka') {
    return { kind, state: 'blocked', tip: 'Declaration: only Stuka from this panel (Attack is auto-armed)' }
  }

  if (kind === 'transport') {
    if (side !== 'loyal') {
      return { kind, state: 'blocked', tip: 'Transport: Loyalists only (Friedrich Albrecht)' }
    }
    if (!hasCharacter(map, 'friedrich-albrecht')) {
      const name = characterById('friedrich-albrecht')?.name ?? 'Friedrich Albrecht'
      return { kind, state: 'blocked', tip: `Transport: put ${name} into play (Chars) first` }
    }
    const used = (map.tokens ?? []).filter((t) => t.kind === 'transport').length
    if (used >= 2) {
      return { kind, state: 'blocked', tip: 'Transport: both tokens are already on regiments' }
    }
    if (focus) {
      if (focus.def.side !== 'loyal') {
        return { kind, state: 'blocked', tip: 'Transport: Loyalist regiment only' }
      }
      if ((map.tokens ?? []).some((t) => t.kind === 'transport' && t.unitId === focus.row.id)) {
        return { kind, state: 'blocked', tip: `Transport: already on ${focus.def.badge}` }
      }
      return { kind, state: 'ready', tip: `${title} · attach to ${focus.def.badge} (+2 OP)` }
    }
    return { kind, state: 'ready', tip: `${title} · click a Loyalist regiment (+2 OP)` }
  }

  if (kind === 'apc') {
    if (side !== 'free') {
      return { kind, state: 'blocked', tip: 'APC: Free Army only (Otto Keller)' }
    }
    if (!hasCharacter(map, 'otto-keller')) {
      const name = characterById('otto-keller')?.name ?? 'Otto Keller'
      return { kind, state: 'blocked', tip: `APC: put ${name} into play (Chars) first` }
    }
    const used = (map.tokens ?? []).filter((t) => t.kind === 'apc').length
    if (used >= 2) {
      return { kind, state: 'blocked', tip: 'APC: both tokens are already on regiments' }
    }
    if (focus) {
      if (focus.def.side !== 'free') {
        return { kind, state: 'blocked', tip: 'APC: Free Army regiment only' }
      }
      if ((map.tokens ?? []).some((t) => t.kind === 'apc' && t.unitId === focus.row.id)) {
        return { kind, state: 'blocked', tip: `APC: already on ${focus.def.badge}` }
      }
      return { kind, state: 'ready', tip: `${title} · attach to ${focus.def.badge} (+1 AP / +2 OP)` }
    }
    return { kind, state: 'ready', tip: `${title} · click a Free Army regiment (+1 AP / +2 OP)` }
  }

  if (kind === 'stuka') {
    if (side !== 'loyal') {
      return { kind, state: 'blocked', tip: 'Stuka: Loyalists only (p.33)' }
    }
    if ((map.stukaUsed ?? 0) >= 3) {
      return { kind, state: 'blocked', tip: 'Stuka: all 3 strikes already used this game' }
    }
    if ((map.tokens ?? []).some((t) => t.kind === 'stuka')) {
      return { kind, state: 'blocked', tip: 'Stuka: a request is already on the map' }
    }
    return {
      kind,
      state: 'ready',
      tip: `${title} · click city / bridge edge / pontoon`,
    }
  }

  if (kind === 'mines') {
    if (side !== 'loyal') {
      return { kind, state: 'blocked', tip: 'Mines: Loyalist sapper only' }
    }
    if (!focus) {
      return { kind, state: 'blocked', tip: 'Mines: select a sapper regiment first' }
    }
    if (focus.def.side !== side) {
      return { kind, state: 'blocked', tip: 'Mines: own side only' }
    }
    if (focus.def.perk !== 'sapper') {
      return { kind, state: 'blocked', tip: `Mines: ${focus.def.badge} is not a sapper` }
    }
    if (!unitHasGearKind(map, focus.row.id, 'mines')) {
      return { kind, state: 'blocked', tip: `Mines: ${focus.def.badge} needs a mines equipment card` }
    }
    return { kind, state: 'ready', tip: `${title} · empty city or bridge hex (not enemy ZOC)` }
  }

  if (kind === 'pontoon') {
    if ((map.weather ?? 'sun') === 'fog') {
      return { kind, state: 'blocked', tip: 'Pontoon: fog forbids construction (p.37)' }
    }
    if (!focus) {
      return { kind, state: 'blocked', tip: 'Pontoon: select a pioneer regiment first' }
    }
    if (focus.def.side !== side) {
      return { kind, state: 'blocked', tip: 'Pontoon: own side only' }
    }
    if (focus.def.perk !== 'pioneer') {
      return { kind, state: 'blocked', tip: `Pontoon: ${focus.def.badge} cannot build (not a pioneer)` }
    }
    if (!unitHasGearKind(map, focus.row.id, 'engineer')) {
      return {
        kind,
        state: 'blocked',
        tip: `Pontoon: ${focus.def.badge} has no engineering equipment`,
      }
    }
    if (focus.row.spent || focus.row.attacked) {
      return { kind, state: 'blocked', tip: `Pontoon: ${focus.def.badge} already acted today` }
    }
    return {
      kind,
      state: 'ready',
      tip: `${title} · hover a river edge by ${focus.def.badge}, then click`,
    }
  }

  if (kind === 'hospital') {
    if (!focus) {
      return { kind, state: 'blocked', tip: 'Hospital: select a medical company first' }
    }
    if (focus.def.side !== side) {
      return { kind, state: 'blocked', tip: 'Hospital: own side only' }
    }
    if (focus.def.perk !== 'medical') {
      return { kind, state: 'blocked', tip: `Hospital: ${focus.def.badge} is not a medical company` }
    }
    if (!unitHasGearKind(map, focus.row.id, 'medical')) {
      return {
        kind,
        state: 'blocked',
        tip: `Hospital: ${focus.def.badge} needs a medical equipment card`,
      }
    }
    return {
      kind,
      state: 'ready',
      tip: `${title} · click a reduced regiment in a city covered by ${focus.def.badge}`,
    }
  }

  if (kind === 'recon') {
    if (!focus) {
      return { kind, state: 'blocked', tip: 'Stealth: select a recon company first' }
    }
    if (focus.def.side !== side) {
      return { kind, state: 'blocked', tip: 'Stealth: own side only' }
    }
    if (focus.def.perk !== 'recon') {
      return { kind, state: 'blocked', tip: `Stealth: ${focus.def.badge} is not a recon company` }
    }
    if (!unitHasGearKind(map, focus.row.id, 'recon')) {
      return {
        kind,
        state: 'blocked',
        tip: `Stealth: ${focus.def.badge} needs a reconnaissance equipment card`,
      }
    }
    return { kind, state: 'ready', tip: `${title} · click ${focus.def.badge} to ignore enemy ZOC today` }
  }

  if (kind === 'attack') {
    return { kind, state: 'ready', tip: `${title} · click an enemy regiment` }
  }

  return { kind, state: 'ready', tip: `${title} · click the map` }
}
