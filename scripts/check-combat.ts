import { planCombat, resolveCombat, unitAp } from '../src/game/combat'
import { createEmptyMap, placeUnit, setTerrain, toggleHexSide } from '../src/map/model/map'
import type { MapData } from '../src/map/model/types'

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg)
}

let map: MapData = createEmptyMap(8, 8)
map = setTerrain(map, 3, 3, 'town')
map = placeUnit(map, '90pg-155', 3, 2, 0) // attacker north of town
map = placeUnit(map, '90pg-200', 2, 3, 0) // attacker west
map = placeUnit(map, 'gd-tiger', 3, 3, 0) // defender in town
map = toggleHexSide(map, { q: 3, r: 2 }, { q: 3, r: 3 }, 'river')

const defender = map.units!.find((u) => u.id === 'gd-tiger')!
const plan = planCombat(map, defender, ['90pg-155', '90pg-200'])
if ('error' in plan) throw new Error(`plan error ${plan.error}`)
assert(plan.hexBonus === 3, `hex ${plan.hexBonus}`)
// one across river, one land → water cancelled
assert(plan.waterBonus === 0, `water ${plan.waterBonus}`)
const a155 = map.units!.find((u) => u.id === '90pg-155')!
const a200 = map.units!.find((u) => u.id === '90pg-200')!
assert(plan.attackAp === unitAp(a155) + unitAp(a200), 'attack sum')
assert(plan.ratio >= 1, `ratio ${plan.ratio} ${plan.label}`)

const rolled = resolveCombat(map, plan, 5)
assert(rolled.result === 'DR' || rolled.result === 'DE' || rolled.result === 'NE', rolled.result)
assert(rolled.map.units!.find((u) => u.id === '90pg-155')?.attacked, 'attacker marked')
assert(!(rolled.map.tokens ?? []).some((t) => t.kind === 'attack'), 'token cleared')

// All-river attack keeps +2 water
let riverMap: MapData = createEmptyMap(6, 6)
riverMap = setTerrain(riverMap, 2, 2, 'field')
riverMap = placeUnit(riverMap, 'gd-tiger', 2, 2, 0)
riverMap = placeUnit(riverMap, '90pg-155', 2, 1, 0)
riverMap = placeUnit(riverMap, '90pg-200', 1, 2, 0)
riverMap = toggleHexSide(riverMap, { q: 2, r: 1 }, { q: 2, r: 2 }, 'river')
riverMap = toggleHexSide(riverMap, { q: 1, r: 2 }, { q: 2, r: 2 }, 'river')
const riverDef = riverMap.units!.find((u) => u.id === 'gd-tiger')!
const riverPlan = planCombat(riverMap, riverDef, ['90pg-155', '90pg-200'])
if ('error' in riverPlan) throw new Error(`river plan ${riverPlan.error}`)
assert(riverPlan.waterBonus === 2, `river water ${riverPlan.waterBonus}`)

console.log(
  JSON.stringify(
    {
      mixed: { label: plan.label, attackAp: plan.attackAp, defenseAp: plan.defenseAp, result: rolled.result },
      river: { water: riverPlan.waterBonus, label: riverPlan.label },
    },
    null,
    2,
  ),
)
