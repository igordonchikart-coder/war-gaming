import { placeUnit, createEmptyMap, clearSpent } from '../src/map/model/map'
import type { MapData } from '../src/map/model/types'
import {
  activeSideOf,
  beginSideTurn,
  endSideTurn,
  sidesOnMap,
} from '../src/game/turn'

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg)
}

let map: MapData = createEmptyMap(6, 6)
map = placeUnit(map, '90pg-155', 1, 1, 0) // free
map = placeUnit(map, 'gd-tiger', 3, 3, 0) // loyal
map = beginSideTurn(map, 'free')

assert(activeSideOf(map) === 'free', 'starts free')
assert(sidesOnMap(map).join(',') === 'free,loyal', sidesOnMap(map).join(','))

// Spend OP on free unit
map = {
  ...map,
  units: map.units!.map((u) => (u.id === '90pg-155' ? { ...u, spent: 2 } : u)),
}

const mid = endSideTurn(map)
assert(mid.kind === 'side', mid.kind)
assert(mid.side === 'loyal', mid.side)
assert(mid.map.units!.find((u) => u.id === '90pg-155')?.spent === 2, 'free spent kept')
assert(!mid.map.units!.find((u) => u.id === 'gd-tiger')?.spent, 'loyal OP fresh')

const day = endSideTurn(mid.map)
assert(day.kind === 'newDay', day.kind)
assert(day.side === 'free', day.side)
assert(!day.map.units!.some((u) => u.spent || u.attacked), 'day clears spent+attacked')

// Blocked by attack token
let blocked: MapData = beginSideTurn(createEmptyMap(4, 4), 'free')
blocked = placeUnit(blocked, '90pg-155', 1, 1, 0)
blocked = placeUnit(blocked, 'gd-tiger', 1, 2, 0)
blocked = {
  ...blocked,
  tokens: [{ id: 'a1', kind: 'attack', q: 1, r: 2, attackerIds: ['90pg-155'] }],
}
const stop = endSideTurn(blocked)
assert(stop.kind === 'blocked', stop.kind)

// clearSpent still clears both
const dirty = {
  ...mid.map,
  units: mid.map.units!.map((u) => ({ ...u, spent: 1, attacked: true as const })),
}
assert(!clearSpent(dirty).units!.some((u) => u.spent || u.attacked), 'clearSpent')

console.log(JSON.stringify({ mid: mid.side, day: day.side, blocked: stop.kind }, null, 2))
