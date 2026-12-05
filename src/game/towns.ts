import { oddqDistance, oddqNeighbors } from '../hex/math'
import { getTerrain, inBounds } from '../map/model/map'
import type { MapData, MapToken } from '../map/model/types'

export type TownHex = { q: number; r: number }

/** Raw connected town terrain; hand-marked centers may split it into several cities. */
function connectedTownHexes(map: MapData, q: number, r: number): TownHex[] {
  if (!inBounds(map, q, r) || getTerrain(map, q, r) !== 'town') return []
  const out: TownHex[] = []
  const queue: TownHex[] = [{ q, r }]
  const seen = new Set<string>([`${q},${r}`])
  for (let i = 0; i < queue.length; i += 1) {
    const hex = queue[i]!
    out.push(hex)
    for (const next of oddqNeighbors(hex.q, hex.r)) {
      const key = `${next.q},${next.r}`
      if (seen.has(key) || !inBounds(map, next.q, next.r) || getTerrain(map, next.q, next.r) !== 'town') continue
      seen.add(key)
      queue.push(next)
    }
  }
  return out
}

function closestCenter<T extends { q: number; r: number }>(q: number, r: number, centers: T[]): T | null {
  let best: T | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  for (const center of centers) {
    const distance = oddqDistance({ q, r }, center)
    if (distance < bestDistance) {
      best = center
      bestDistance = distance
    }
  }
  return best
}

/** Town hexes assigned to the nearest hand-marked center within a connected area. */
export function townHexes(map: MapData, q: number, r: number): TownHex[] {
  const connected = connectedTownHexes(map, q, r)
  if (!connected.length) return []
  const keys = new Set(connected.map((hex) => `${hex.q},${hex.r}`))
  const centers = (map.cityCenters ?? []).filter((center) => keys.has(`${center.q},${center.r}`))
  if (centers.length <= 1) return connected
  const selected = closestCenter(q, r, centers)
  if (!selected) return connected
  return connected.filter((hex) => closestCenter(hex.q, hex.r, centers) === selected)
}

export function townKey(map: MapData, q: number, r: number): string | null {
  const hexes = townHexes(map, q, r)
  if (!hexes.length) return null
  return hexes.map((hex) => `${hex.q},${hex.r}`).sort().join('|')
}

export function markedTownCenter(map: MapData, q: number, r: number): { x: number; y: number } | null {
  const connected = connectedTownHexes(map, q, r)
  const keys = new Set(connected.map((hex) => `${hex.q},${hex.r}`))
  const candidates = (map.cityCenters ?? []).filter((point) => keys.has(`${point.q},${point.r}`))
  const center = closestCenter(q, r, candidates)
  return center ? { x: center.x, y: center.y } : null
}

/** Hex-centred Destroy on any part of a city ruins every connected city hex. */
export function destroyAffectsHex(map: MapData, token: MapToken, q: number, r: number): boolean {
  if (token.kind !== 'destroy' || token.q2 != null || token.r2 != null) return false
  if (token.q === q && token.r === r) return true
  return townHexes(map, token.q, token.r).some((hex) => hex.q === q && hex.r === r)
}

