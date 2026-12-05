/**
 * Player-turn phases by faction (rules §I: move units you control on your turn).
 * Day cycle: each side on the map acts once, then calendar / weather / OP+attack reset.
 */

import type { MapData, TurnPhase } from '../map/model/types'
import { clearSpent } from '../map/model/map'
import { advanceTokenDay } from './procedures'
import { unitById, type Side } from './roster'
import { t } from '../i18n'
import type { MessageKey } from '../i18n'

/** Fixed phase order. Sides with no counters on the map are skipped. */
export const TURN_SIDE_ORDER: readonly Side[] = ['free', 'loyal', 'bears', 'fenrir']

export function sideLabel(side: Side): string {
  return t(`side.${side}` as MessageKey)
}

export function sidesOnMap(map: MapData): Side[] {
  const present = new Set<Side>()
  for (const unit of map.units ?? []) {
    const side = unitById(unit.id)?.side
    if (side) present.add(side)
  }
  return TURN_SIDE_ORDER.filter((s) => present.has(s))
}

/** Active phase side; if unset, first side present (or free). */
export function activeSideOf(map: MapData): Side {
  if (map.activeSide && TURN_SIDE_ORDER.includes(map.activeSide)) {
    const on = sidesOnMap(map)
    if (on.length === 0 || on.includes(map.activeSide)) return map.activeSide
  }
  return sidesOnMap(map)[0] ?? 'free'
}

export function setActiveSide(map: MapData, side: Side): MapData {
  if (map.activeSide === side) return map
  return { ...map, activeSide: side }
}

/** Saved phase; legacy maps with attack markers resume in combat. */
export function turnPhaseOf(map: MapData): TurnPhase {
  if (map.turnPhase) return map.turnPhase
  return (map.tokens ?? []).some((token) => token.kind === 'attack') ? 'combat' : 'movement'
}

export function setTurnPhase(map: MapData, phase: TurnPhase): MapData {
  if (turnPhaseOf(map) === phase && map.turnPhase === phase) return map
  return { ...map, turnPhase: phase }
}

/** Restore OP for one side only (start of that side's phase). Keeps attacked flags. */
export function clearSpentForSide(map: MapData, side: Side): MapData {
  if (!map.units?.length) return map
  let changed = false
  const units = map.units.map((unit) => {
    if (unitById(unit.id)?.side !== side) return unit
    if (!unit.spent) return unit
    changed = true
    return {
      id: unit.id,
      q: unit.q,
      r: unit.r,
      step: unit.step,
      ...(unit.attacked ? { attacked: true as const } : {}),
    }
  })
  return changed ? { ...map, units } : map
}

/** Start a side's phase: set activeSide and restore that side's OP. */
export function beginSideTurn(map: MapData, side: Side): MapData {
  return setTurnPhase(clearSpentForSide(setActiveSide(map, side), side), 'movement')
}

/**
 * Ensure Play has a coherent active side (e.g. after load / placing units).
 * Does not reset OP.
 */
export function ensureActiveSide(map: MapData): MapData {
  const side = activeSideOf(map)
  return map.activeSide === side ? map : setActiveSide(map, side)
}

/** Attack tokens that the current side still needs to resolve or remove. */
export function pendingAttacksForSide(map: MapData, side: Side = activeSideOf(map)): boolean {
  for (const tok of map.tokens ?? []) {
    if (tok.kind !== 'attack') continue
    if (tok.attackerIds?.length) {
      if (tok.attackerIds.some((id) => unitById(id)?.side === side)) return true
      continue
    }
    // No list yet — any adjacent enemy of this side implies a pending declaration.
    const def = (map.units ?? []).find((u) => u.q === tok.q && u.r === tok.r)
    if (!def) continue
    const defSide = unitById(def.id)?.side
    if (!defSide || defSide === side) continue
    return true
  }
  return false
}

export type EndSideTurnResult =
  | { kind: 'side'; map: MapData; side: Side; message: string }
  | { kind: 'newDay'; map: MapData; side: Side; notes: string[]; message: string }
  | { kind: 'blocked'; map: MapData; message: string }

/**
 * End the current side's phase.
 * If attacks remain for this side → blocked.
 * If another side is still in the day cycle → begin that side.
 * Otherwise → new game day (OP+attack cleared for all, hospital/Stuka clocks) and first side.
 * Date/weather are applied by the caller on `newDay`.
 */
export function endSideTurn(map: MapData): EndSideTurnResult {
  const current = activeSideOf(map)
  if (turnPhaseOf(map) === 'movement') {
    return {
      kind: 'blocked',
      map,
      message: `${sideLabel(current)}: finish movement and declare attacks first`,
    }
  }
  if (pendingAttacksForSide(map, current)) {
    return {
      kind: 'blocked',
      map,
      message: `${sideLabel(current)}: resolve or remove Attack tokens first`,
    }
  }

  const order = sidesOnMap(map)
  if (order.length === 0) {
    const next = beginSideTurn(map, 'free')
    return {
      kind: 'side',
      map: next,
      side: 'free',
      message: `${sideLabel('free')} turn`,
    }
  }

  const idx = order.indexOf(current)
  const nextIdx = idx < 0 ? 0 : idx + 1

  if (nextIdx < order.length) {
    const side = order[nextIdx]!
    const next = beginSideTurn(map, side)
    return {
      kind: 'side',
      map: next,
      side,
      message: `${sideLabel(side)} turn`,
    }
  }

  // Full day complete → reset everyone, advance token clocks, first side again.
  const cleared = clearSpent(map)
  const advanced = advanceTokenDay(cleared)
  const first = sidesOnMap(advanced.map)[0] ?? 'free'
  const next = beginSideTurn(advanced.map, first)
  return {
    kind: 'newDay',
    map: next,
    side: first,
    notes: advanced.notes,
    message: `New day · ${sideLabel(first)} turn`,
  }
}
