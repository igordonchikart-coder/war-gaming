import type { MapData, MapToken } from '../map/model/types'
import { inBounds, unitOnHex } from '../map/model/map'
import { countStuka, flakCover } from './procedures'
import { newTokenId, tokenDef, type TokenKind } from './tokens'

export function tokensOnHex(map: MapData, q: number, r: number): MapToken[] {
  return (map.tokens ?? []).filter((t) => t.q === q && t.r === r && !t.unitId)
}

export function tokensOnUnit(map: MapData, unitId: string): MapToken[] {
  return (map.tokens ?? []).filter((t) => t.unitId === unitId)
}

/**
 * Place or toggle a token. Unit-anchored kinds attach to the occupant.
 * Returns `{ map, message }` with a status line.
 */
export function placeOrToggleToken(
  map: MapData,
  kind: TokenKind,
  q: number,
  r: number,
): { map: MapData; message: string } {
  if (!inBounds(map, q, r)) return { map, message: 'Out of bounds' }
  const def = tokenDef(kind)
  if (!def) return { map, message: 'Unknown token' }

  const occupant = unitOnHex(map, q, r)
  const list = map.tokens ?? []

  if (def.anchor === 'unit') {
    if (!occupant) return { map, message: `${def.title}: click a hex with a regiment` }
    const existing = list.find((t) => t.kind === kind && t.unitId === occupant.id)
    if (existing) {
      const next = list.filter((t) => t.id !== existing.id)
      return {
        map: { ...map, tokens: next.length ? next : undefined },
        message: `${def.title} removed from ${occupant.id}`,
      }
    }
    if (kind === 'hospital' && occupant.step !== 1) {
      return { map, message: 'Hospital: target must be on its reduced face' }
    }
    const tok: MapToken = {
      id: newTokenId(),
      kind,
      q: occupant.q,
      r: occupant.r,
      unitId: occupant.id,
      ...(kind === 'hospital' ? { days: 0 } : {}),
    }
    return {
      map: { ...map, tokens: [...list, tok] },
      message: `${def.title} on ${occupant.id}`,
    }
  }

  // Hex tokens: toggle same kind on hex
  const existing = list.find((t) => t.kind === kind && t.q === q && t.r === r && !t.unitId)
  if (existing) {
    const next = list.filter((t) => t.id !== existing.id)
    return {
      map: { ...map, tokens: next.length ? next : undefined },
      message: `${def.title} removed at ${q},${r}`,
    }
  }

  if (kind === 'stuka') {
    if (countStuka(map) >= 3) return { map, message: 'Stuka limit: 3 request/strike tokens' }
    if (flakCover(map).has(`${q},${r}`)) {
      return { map, message: 'Flak 155 covers this hex — Stuka request blocked' }
    }
  }

  if (kind === 'pontoon') {
    const weather = map.weather ?? 'sun'
    if (weather === 'fog') return { map, message: 'Fog: pontoon building forbidden' }
    const hasRepair = list.some((t) => t.kind === 'repair' && t.q === q && t.r === r)
    if (!hasRepair) return { map, message: 'Pontoon needs a Repair token on the hex first' }
  }

  const tok: MapToken = {
    id: newTokenId(),
    kind,
    q,
    r,
    ...(kind === 'stuka' ? { state: 'request' as const } : {}),
  }
  let nextList = [...list, tok]
  // Pontoon consumes the repair marker
  if (kind === 'pontoon') {
    nextList = nextList.filter((t) => !(t.kind === 'repair' && t.q === q && t.r === r))
  }
  return {
    map: { ...map, tokens: nextList },
    message: `${def.title} at ${q},${r}`,
  }
}

/** Keep unit-bound tokens following their host after a move. */
export function syncUnitTokenPositions(map: MapData): MapData {
  const tokens = map.tokens
  if (!tokens?.length) return map
  let changed = false
  const next = tokens.map((tok) => {
    if (!tok.unitId) return tok
    const host = (map.units ?? []).find((u) => u.id === tok.unitId)
    if (!host) {
      changed = true
      return null
    }
    if (host.q === tok.q && host.r === tok.r) return tok
    changed = true
    return { ...tok, q: host.q, r: host.r }
  })
  if (!changed) return map
  const cleaned = next.filter((t): t is MapToken => t != null)
  return { ...map, tokens: cleaned.length ? cleaned : undefined }
}
