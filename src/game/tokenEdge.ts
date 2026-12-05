import { oddqNeighbors } from '../hex/math'
import { sideBetween } from '../map/model/map'
import type { MapData, MapToken } from '../map/model/types'

export function markedBridgeCenter(
  map: MapData,
  edge: { q: number; r: number; q2?: number; r2?: number },
): { x: number; y: number } | null {
  if (edge.q2 == null || edge.r2 == null) return null
  const found = (map.bridgeCenters ?? []).find((point) =>
    (point.q === edge.q && point.r === edge.r && point.q2 === edge.q2 && point.r2 === edge.r2) ||
    (point.q === edge.q2 && point.r === edge.r2 && point.q2 === edge.q && point.r2 === edge.r),
  )
  return found ? { x: found.x, y: found.y } : null
}

/** True when a token sits on the shared side between two neighbors (or legacy hex endpoint). */
export function tokenOnEdge(
  tok: Pick<MapToken, 'q' | 'r' | 'q2' | 'r2'>,
  a: { q: number; r: number },
  b: { q: number; r: number },
): boolean {
  if (tok.q2 == null || tok.r2 == null) {
    return (tok.q === a.q && tok.r === a.r) || (tok.q === b.q && tok.r === b.r)
  }
  return (
    (tok.q === a.q && tok.r === a.r && tok.q2 === b.q && tok.r2 === b.r) ||
    (tok.q === b.q && tok.r === b.r && tok.q2 === a.q && tok.r2 === a.r)
  )
}

export function tokenTouchesHex(
  tok: Pick<MapToken, 'q' | 'r' | 'q2' | 'r2'>,
  q: number,
  r: number,
): boolean {
  return (tok.q === q && tok.r === r) || (tok.q2 === q && tok.r2 === r)
}

/** Free river neighbors for a new pontoon (no bridge preferred; skips occupied edges). */
export function pontoonRiverNeighbors(
  map: MapData,
  q: number,
  r: number,
): { q: number; r: number }[] {
  const neighbors = oddqNeighbors(q, r).filter((n) => !!sideBetween(map, { q, r }, n)?.river)
  const open = neighbors.filter((n) => !sideBetween(map, { q, r }, n)?.bridge)
  const pool = open.length ? open : neighbors
  return pool.filter((n) => {
    return !(map.tokens ?? []).some(
      (t) =>
        (t.kind === 'pontoon' || (t.kind === 'repair' && t.operation === 'pontoon')) &&
        tokenOnEdge(t, { q, r }, n),
    )
  })
}

/**
 * River edges the phasing side can actually start from this hex:
 * a pioneer must stand on one of the two hexes of that river side
 * (not merely cover the hex from across another river via ZOC).
 */
export function pontoonReachableNeighbors(
  map: MapData,
  q: number,
  r: number,
  pioneerHexes: ReadonlySet<string>,
): { q: number; r: number }[] {
  return pontoonRiverNeighbors(map, q, r).filter((n) => {
    return pioneerHexes.has(`${q},${r}`) || pioneerHexes.has(`${n.q},${n.r}`)
  })
}
