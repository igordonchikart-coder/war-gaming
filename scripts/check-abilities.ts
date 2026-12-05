import {
  abilityBonusAp,
  combatAbilityOffers,
  defaultAbilityUses,
} from '../src/game/abilities'
import { planCombat, resolveCombat } from '../src/game/combat'
import { createEmptyMap, placeUnit, setTerrain } from '../src/map/model/map'
import type { MapData, UnitGear } from '../src/map/model/types'

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg)
}

function withGear(map: MapData, gear: UnitGear[]): MapData {
  return { ...map, gear }
}

let map: MapData = createEmptyMap(8, 8)
map = setTerrain(map, 3, 3, 'town')
map = placeUnit(map, '5pg-55', 3, 2, 0) // sturm attacker
map = placeUnit(map, 'gd-pj', 3, 3, 0) // AT defender — blocks breakthrough, not sturm

const defender = map.units!.find((u) => u.id === 'gd-pj')!

// No ammo → offer listed but not ready
const dry = combatAbilityOffers(map, defender, ['5pg-55'])
assert(dry.some((o) => o.id === 'sturm' && o.eligible && !o.hasAmmo), 'sturm needs assault gear')

map = withGear(map, [
  {
    id: 'g1',
    tokenId: 'assault-red',
    unitId: '5pg-55',
    slot: 0,
  },
])

const armed = combatAbilityOffers(map, defender, ['5pg-55'])
const sturm = armed.find((o) => o.id === 'sturm')!
assert(sturm.eligible && sturm.hasAmmo, 'sturm ready')

const uses = defaultAbilityUses(map, defender, ['5pg-55'])
assert(uses.some((u) => u.key === sturm.key), 'default selects sturm')

const plan = planCombat(map, defender, ['5pg-55'], uses)
if ('error' in plan) throw new Error(plan.error)
assert(plan.abilityAp === 2, `abilityAp ${plan.abilityAp}`)
assert(plan.attackAp === 5 + 2, `attackAp ${plan.attackAp}`) // printed 5 + sturm 2

const resolved = resolveCombat(map, plan, 4)
assert(!(resolved.map.gear ?? []).some((g) => g.id === 'g1'), 'ammo spent')
assert(resolved.notes.some((n) => n.includes('assault')), 'spend noted')

// Breakthrough cancelled by AT defender
let tigerMap: MapData = createEmptyMap(6, 6)
tigerMap = setTerrain(tigerMap, 2, 2, 'field')
tigerMap = placeUnit(tigerMap, 'gd-tiger', 2, 1, 0)
tigerMap = placeUnit(tigerMap, '90pg-200', 2, 2, 0)
tigerMap = withGear(tigerMap, [
  { id: 'g88', tokenId: 'ammo-88-red', unitId: 'gd-tiger', slot: 0 },
])
const tigerDef = tigerMap.units!.find((u) => u.id === '90pg-200')!
const bt = combatAbilityOffers(tigerMap, tigerDef, ['gd-tiger']).find((o) => o.id === 'breakthrough')!
assert(!bt.eligible, 'breakthrough blocked by AT')

// Remote artillery within 2
let artyMap: MapData = createEmptyMap(8, 8)
artyMap = setTerrain(artyMap, 4, 4, 'field')
artyMap = placeUnit(artyMap, '90pg-155', 4, 3, 0) // adjacent attacker
artyMap = placeUnit(artyMap, '2gd-111', 4, 2, 0) // artillery 2 hexes from defender? defender at 4,4; arty at 4,2 → dist 2
artyMap = placeUnit(artyMap, 'gd-tiger', 4, 4, 0)
artyMap = withGear(artyMap, [
  { id: 'g150', tokenId: 'ammo-150-red', unitId: '2gd-111', slot: 0 },
])
const artyDef = artyMap.units!.find((u) => u.id === 'gd-tiger')!
const artyOffers = combatAbilityOffers(artyMap, artyDef, ['90pg-155'])
const arty = artyOffers.find((o) => o.id === 'artillerySupport' && o.unitId === '2gd-111')!
assert(arty?.eligible && arty.hasAmmo, 'remote arty ready')
const { bonus } = abilityBonusAp(artyMap, artyDef, ['90pg-155'], [{ key: arty.key }])
assert(bonus === 1, `arty bonus ${bonus}`)

// Forest Wolves strip OP in forest
let wolfMap: MapData = createEmptyMap(6, 6)
wolfMap = setTerrain(wolfMap, 2, 2, 'forest')
wolfMap = placeUnit(wolfMap, '2gd-136', 2, 2, 0)
wolfMap = placeUnit(wolfMap, 'gd-tiger', 2, 1, 0)
const wolfDef = wolfMap.units!.find((u) => u.id === '2gd-136')!
const wolfPlan = planCombat(wolfMap, wolfDef, ['gd-tiger'])
if ('error' in wolfPlan) throw new Error(wolfPlan.error)
const wolfRes = resolveCombat(wolfMap, wolfPlan, 3)
const tigerSpent = wolfRes.map.units!.find((u) => u.id === 'gd-tiger')?.spent ?? 0
assert(tigerSpent >= 1, `wolves strip OP, got ${tigerSpent}`)

console.log(
  JSON.stringify(
    {
      sturm: { abilityAp: plan.abilityAp, spent: !(resolved.map.gear ?? []).length },
      breakthroughBlocked: !bt.eligible,
      remoteArty: bonus,
      forestWolves: tigerSpent,
    },
    null,
    2,
  ),
)
