import type { MapData, MapToken } from '../map/model/types'
import { getTerrain, inBounds, sideBetween, unitOnHex } from '../map/model/map'
import { oddqNeighbors } from '../hex/math'
import { spendGearById } from './abilities'
import { defaultAbilityUses } from './abilities'
import {
  attackAimAt,
  COMBAT_PLAN_ERROR_TIP,
  explainAttackAim,
  planCombat,
} from './combat'
import { equipmentById } from './equipment'
import { gearOnUnit, newGearId } from './equipmentOps'
import { findHospitalHealer, flakCover, flakCoveringUnit, isEngineering } from './procedures'
import { enemyZone } from './move'
import { unitById, type Side } from './roster'
import { activeSideOf, turnPhaseOf } from './turn'
import {
  pontoonReachableNeighbors,
  pontoonRiverNeighbors,
  tokenOnEdge,
  tokenTouchesHex,
} from './tokenEdge'
import { destroyAffectsHex, townHexes } from './towns'
import { newTokenId, tokenDef, type TokenKind } from './tokens'

export function tokensOnHex(map: MapData, q: number, r: number): MapToken[] {
  return (map.tokens ?? []).filter((t) => t.q === q && t.r === r && !t.unitId)
}

export function tokensOnUnit(map: MapData, unitId: string): MapToken[] {
  return (map.tokens ?? []).filter((t) => t.unitId === unitId)
}

function spendFirstGear(map: MapData, unitId: string, kind: string): MapData | null {
  const gear = gearOnUnit(map, unitId).find((g) => equipmentById(g.tokenId)?.kind === kind)
  return gear ? spendGearById(map, gear.id) : null
}

function takeFirstGear(
  map: MapData,
  unitId: string,
  kind: string,
): { map: MapData; tokenId: string } | null {
  const gear = gearOnUnit(map, unitId).find((g) => equipmentById(g.tokenId)?.kind === kind)
  if (!gear) return null
  return { map: spendGearById(map, gear.id), tokenId: gear.tokenId }
}

function restoreGearCard(map: MapData, unitId: string, tokenId: string): MapData {
  const gear = [...(map.gear ?? []), { id: newGearId(), unitId, tokenId }]
  const spent = [...(map.spentEquipment ?? [])]
  const spentAt = spent.indexOf(tokenId)
  if (spentAt >= 0) spent.splice(spentAt, 1)
  return { ...map, gear, spentEquipment: spent.length ? spent : undefined }
}

function coversHex(unit: { q: number; r: number }, q: number, r: number): boolean {
  return (unit.q === q && unit.r === r) || oddqNeighbors(unit.q, unit.r).some((n) => n.q === q && n.r === r)
}

function engineeringWorker(
  map: MapData,
  q: number,
  r: number,
  side: Side,
  operation: 'pontoon' | 'remove-pontoon' | 'mines' | 'clear-mines' | 'repair',
): { id: string; q: number; r: number } | null {
  for (const unit of map.units ?? []) {
    const def = unitById(unit.id)
    if (!def || def.side !== side || !coversHex(unit, q, r)) continue
    const eligible = operation === 'mines' ? def.perk === 'sapper' : def.perk === 'pioneer'
    if (!eligible || unit.spent || unit.attacked || isEngineering(map, unit.id)) continue
    return unit
  }
  return null
}

/** Pioneer must occupy one endpoint of the river edge being built (not ZOC across another river). */
function pioneerOnEdge(
  map: MapData,
  q: number,
  r: number,
  q2: number,
  r2: number,
  side: Side,
): { id: string; q: number; r: number } | null {
  for (const unit of map.units ?? []) {
    const def = unitById(unit.id)
    if (!def || def.side !== side || def.perk !== 'pioneer') continue
    if (unit.spent || unit.attacked || isEngineering(map, unit.id)) continue
    const onEdge =
      (unit.q === q && unit.r === r) || (unit.q === q2 && unit.r === r2)
    if (!onEdge) continue
    return unit
  }
  return null
}

function hasAdjacentSide(map: MapData, q: number, r: number, kind: 'river' | 'bridge'): boolean {
  return oddqNeighbors(q, r).some((n) => !!sideBetween(map, { q, r }, n)?.[kind])
}

function bridgeNeighborOf(map: MapData, q: number, r: number): { q: number; r: number } | null {
  return oddqNeighbors(q, r).find((n) => !!sideBetween(map, { q, r }, n)?.bridge) ?? null
}

export {
  pontoonReachableNeighbors,
  pontoonRiverNeighbors,
  tokenOnEdge,
  tokenTouchesHex,
} from './tokenEdge'

/** Hexes occupied by unmoved pioneers of the phasing side. */
function phasingPioneerHexes(map: MapData): Set<string> {
  const side = activeSideOf(map)
  const keys = new Set<string>()
  for (const unit of map.units ?? []) {
    const def = unitById(unit.id)
    if (
      def?.side === side &&
      def.perk === 'pioneer' &&
      !unit.spent &&
      !unit.attacked &&
      !isEngineering(map, unit.id)
    ) {
      keys.add(`${unit.q},${unit.r}`)
    }
  }
  return keys
}

/** Pick a free river section the pioneer can reach; preferred neighbor wins when eligible. */
function riverSectionForPontoon(
  map: MapData,
  q: number,
  r: number,
  prefer?: { q: number; r: number } | null,
): { q2: number; r2: number } | null {
  const free = pontoonReachableNeighbors(map, q, r, phasingPioneerHexes(map))
  if (!free.length) return null
  if (prefer && free.some((n) => n.q === prefer.q && n.r === prefer.r)) {
    return { q2: prefer.q, r2: prefer.r }
  }
  const pick = free[0]!
  return { q2: pick.q, r2: pick.r }
}

/** Hover tip while a Tokens mark is armed (like move-path hints). */
export function explainArmedTokenHex(
  map: MapData,
  kind: TokenKind,
  q: number,
  r: number,
  prefer?: { q: number; r: number } | null,
  /** Selected friendly regiment when aiming an Attack mark. */
  attackerId?: string | null,
): string {
  if (kind === 'stuka') return explainStukaHex(map, q, r, prefer)
  if (kind === 'pontoon') return explainPontoonHex(map, q, r, prefer)
  if (kind === 'transport' || kind === 'apc') {
    const occupant = unitOnHex(map, q, r)
    if (!occupant) return `${kind === 'transport' ? 'Transport' : 'APC'}: click a regiment hex`
    const def = unitById(occupant.id)
    const need: Side = kind === 'transport' ? 'loyal' : 'free'
    if (def?.side !== need) return `${kind === 'transport' ? 'Transport' : 'APC'}: ${need} regiment only`
    const charId = kind === 'transport' ? 'friedrich-albrecht' : 'otto-keller'
    if (!(map.characters ?? []).some((row) => row.characterId === charId)) {
      return `${kind === 'transport' ? 'Transport' : 'APC'}: character card not in play`
    }
    if ((map.tokens ?? []).some((t) => t.kind === kind && t.unitId === occupant.id)) {
      return `Already on ${def.badge} · permanent (cannot remove)`
    }
    const used = (map.tokens ?? []).filter((t) => t.kind === kind).length
    if (used >= 2) return `${kind === 'transport' ? 'Transport' : 'APC'}: both tokens already assigned`
    return `OK · attach to ${def.badge} ${def.name}`
  }
  if (kind === 'hospital') {
    const occupant = unitOnHex(map, q, r)
    if (!occupant) return 'Hospital: click a reduced regiment in a city'
    if (occupant.step !== 1) return 'Hospital: regiment must be on its reduced face'
    if (getTerrain(map, q, r) !== 'town') return 'Hospital: target must be in a city'
    const healer = findHospitalHealer(map, occupant)
    if (!healer) return 'Hospital: need medic + kit covering this city (ZOC), one patient/day'
    return `OK · treat ${unitById(occupant.id)?.badge ?? occupant.id} via ${healer.id}`
  }
  if (kind === 'recon') {
    const occupant = unitOnHex(map, q, r)
    if (!occupant) return 'Stealth: click your recon regiment'
    if (unitById(occupant.id)?.perk !== 'recon') return 'Stealth: not a recon company'
    if (unitById(occupant.id)?.side !== activeSideOf(map)) return 'Stealth: own side only'
    if (!gearOnUnit(map, occupant.id).some((g) => equipmentById(g.tokenId)?.kind === 'recon')) {
      return 'Stealth: needs reconnaissance equipment'
    }
    return `OK · ${unitById(occupant.id)?.badge}: ignore enemy ZOC today`
  }
  if (kind === 'mines') {
    const preferredBridge = prefer && sideBetween(map, { q, r }, prefer)?.bridge ? prefer : null
    if (getTerrain(map, q, r) !== 'town' && !preferredBridge && !hasAdjacentSide(map, q, r, 'bridge')) {
      return 'Mines: city or bridge hex only'
    }
    if (unitOnHex(map, q, r)) return 'Mines: hex must be empty'
    if (enemyZone(map, activeSideOf(map)).has(`${q},${r}`)) return 'Mines: forbidden in enemy ZOC'
    return preferredBridge
      ? `OK · start mining bridge ${q},${r}–${preferredBridge.q},${preferredBridge.r}`
      : `OK · start mining city at ${q},${r}`
  }
  if (kind === 'attack') {
    return explainAttackAim(map, attackerId, q, r).detail
  }
  return `${q},${r}`
}

export function explainPontoonHex(
  map: MapData,
  q: number,
  r: number,
  prefer?: { q: number; r: number } | null,
): string {
  if (!inBounds(map, q, r)) return 'Out of bounds'
  if ((map.weather ?? 'sun') === 'fog') return 'Fog: pontoon construction is forbidden (p.37)'
  const pending = (map.tokens ?? []).find(
    (t) => t.kind === 'repair' && t.operation === 'pontoon' && tokenTouchesHex(t, q, r),
  )
  if (pending) {
    const edge =
      pending.q2 != null && pending.r2 != null
        ? `${pending.q},${pending.r}–${pending.q2},${pending.r2}`
        : `${q},${r}`
    return `Cancel pontoon work on ${edge} · click again`
  }
  const allFree = pontoonRiverNeighbors(map, q, r)
  if (!allFree.length) return 'Pontoon: click a hex beside a free river section (p.37)'
  const edges = pontoonReachableNeighbors(map, q, r, phasingPioneerHexes(map))
  if (!edges.length) {
    return 'Pontoon: pioneer must stand on one of the two hexes of that river edge (cannot build across another river)'
  }
  const section = riverSectionForPontoon(map, q, r, prefer)
  if (!section) return 'Pontoon: click a hex beside a free river section (p.37)'
  const side = activeSideOf(map)
  if (enemyZone(map, side).has(`${q},${r}`)) return 'Pontoon: enemy ZOC forbids construction (p.37)'
  const worker = pioneerOnEdge(map, q, r, section.q2, section.r2, side)
  if (!worker) return 'Pontoon: need an unmoved pioneer on either hex of this river edge'
  if (!gearOnUnit(map, worker.id).some((g) => equipmentById(g.tokenId)?.kind === 'engineer')) {
    return `Pontoon: ${worker.id} needs engineering equipment`
  }
  if (edges.length > 1 && prefer) {
    return `River ${q},${r}–${section.q2},${section.r2} · click this edge (or click work later to cancel)`
  }
  if (edges.length > 1) {
    return `Several reachable river edges · hover the side you want, then click`
  }
  return `River ${q},${r}–${section.q2},${section.r2} · click to start (click again cancels)`
}

/**
 * Hover / status tip for a Stuka click on this hex (does not mutate the map).
 */
/** Where a Stuka request would land under the pointer (for aim highlight + ghost). */
export type StukaAim = {
  mode: 'city' | 'bridge' | 'pontoon' | 'flak'
  q: number
  r: number
  q2?: number
  r2?: number
}

export function stukaAimAt(map: MapData, q: number, r: number, prefer?: { q: number; r: number } | null): StukaAim | null {
  if (!inBounds(map, q, r)) return null
  const preferredPontoon = prefer
    ? (map.tokens ?? []).find((t) => t.kind === 'pontoon' && tokenOnEdge(t, { q, r }, prefer))
    : undefined
  const pontoonTok = preferredPontoon ?? (map.tokens ?? []).find((t) => t.kind === 'pontoon' && tokenTouchesHex(t, q, r))
  const isTown = getTerrain(map, q, r) === 'town'
  const preferredBridge = prefer && sideBetween(map, { q, r }, prefer)?.bridge ? prefer : null
  const bridge = preferredBridge ?? bridgeNeighborOf(map, q, r)
  const edgePreferred = !!preferredBridge || !!preferredPontoon
  const city = isTown && !edgePreferred ? townHexes(map, q, r) : []
  const cover = flakCover(map)
  const pontoonOther = pontoonTok?.q2 != null && pontoonTok.r2 != null
    ? { q: pontoonTok.q2, r: pontoonTok.r2 }
    : null
  const flakCoversTarget = city.some((hex) => cover.has(`${hex.q},${hex.r}`)) ||
    cover.has(`${q},${r}`) ||
    (!!bridge && cover.has(`${bridge.q},${bridge.r}`)) ||
    (!!pontoonOther && cover.has(`${pontoonOther.q},${pontoonOther.r}`))
  if (flakCoversTarget && (isTown || bridge || pontoonTok)) {
    return { mode: 'flak', q, r }
  }
  if (pontoonTok && (!isTown || edgePreferred)) {
    if (pontoonTok.q2 != null && pontoonTok.r2 != null) {
      return { mode: 'pontoon', q: pontoonTok.q, r: pontoonTok.r, q2: pontoonTok.q2, r2: pontoonTok.r2 }
    }
    return { mode: 'pontoon', q, r }
  }
  if (isTown && !edgePreferred) return { mode: 'city', q, r }
  if (bridge) return { mode: 'bridge', q, r, q2: bridge.q, r2: bridge.r }
  return null
}

export function explainStukaHex(map: MapData, q: number, r: number, prefer?: { q: number; r: number } | null): string {
  if (!inBounds(map, q, r)) return 'Out of bounds'
  if (activeSideOf(map) !== 'loyal') return 'Stuka: Loyalist turn only'
  if ((map.stukaUsed ?? 0) >= 3) return 'Stuka: all 3 strikes already used'
  if ((map.tokens ?? []).some((tok) => tok.kind === 'stuka')) return 'Stuka: one request already active'
  const aim = stukaAimAt(map, q, r, prefer)
  if (!aim) return 'Stuka: click a city, a hex beside a bridge, or a pontoon'
  if (aim.mode === 'flak') {
    const flak = flakCoveringUnit(map, q, r)
    return `Flak${flak ? ` ${flak.id}` : ''} covers this hex · request would be blocked`
  }
  if (aim.mode === 'pontoon') {
    const edge =
      aim.q2 != null && aim.r2 != null ? `${aim.q},${aim.r}–${aim.q2},${aim.r2}` : `${q},${r}`
    return `Pontoon ${edge} · click to request strike`
  }
  if (aim.mode === 'city') return `City ${q},${r} · click to request strike`
  return `Bridge ${aim.q},${aim.r}–${aim.q2},${aim.r2} · click to request strike`
}

/**
 * Select any friendly regiment that can reach the enemy, then click once:
 * every eligible adjacent regiment joins (VI.4 — AP summed). Click again to
 * cancel the whole mark. Opt out of individuals later on the Combat sheet.
 */
function placeOrToggleAttack(
  map: MapData,
  q: number,
  r: number,
  occupant: ReturnType<typeof unitOnHex>,
  list: MapToken[],
  attackerId: string | null,
): { map: MapData; message: string } {
  if (turnPhaseOf(map) !== 'declaration') {
    return { map, message: 'Attack: finish the movement phase first' }
  }
  if (!occupant) return { map, message: 'Attack: click an enemy regiment hex' }
  const phasing = activeSideOf(map)
  const defSide = unitById(occupant.id)?.side
  if (!defSide) return { map, message: 'Attack: unknown defender' }
  if (defSide === phasing) {
    return {
      map,
      message: 'Attack: select this regiment first, then click the enemy target',
    }
  }
  const existing = list.find((t) => t.kind === 'attack' && t.q === q && t.r === r)
  if (existing) {
    const next = list.filter((t) => t.id !== existing.id)
    return {
      map: { ...map, tokens: next.length ? next : undefined },
      message: 'Attack mark removed',
    }
  }
  if (!attackerId) {
    return {
      map,
      message: 'Attack: select your regiment first, then click the enemy (gray arrow preview)',
    }
  }
  const aim = attackAimAt(map, q, r, phasing)
  if (!aim?.edges.length || !aim.attackerIds.includes(attackerId)) {
    const badge = unitById(attackerId)?.badge ?? attackerId
    return {
      map,
      message: `Attack: ${badge} cannot attack this hex today`,
    }
  }
  const force = aim.attackerIds
  const abilities = defaultAbilityUses(map, occupant, force)
  const plan = planCombat(map, occupant, force, abilities)
  if ('error' in plan) {
    return { map, message: `Attack blocked · ${COMBAT_PLAN_ERROR_TIP[plan.error]}` }
  }
  const fromSelected = aim.edges.find((e) => e.attackerId === attackerId) ?? aim.edges[0]!
  const tok: MapToken = {
    id: newTokenId(),
    kind: 'attack',
    q: aim.q,
    r: aim.r,
    q2: fromSelected.q2,
    r2: fromSelected.r2,
    attackerIds: force,
  }
  const who =
    force.length === 1
      ? (unitById(attackerId)?.badge ?? attackerId)
      : `${force.length} regiments · AP ${plan.attackAp}`
  return {
    map: { ...map, tokens: [...list, tok] },
    message: `Attack on ${unitById(occupant.id)?.badge ?? occupant.id} · ${who} · ${plan.label}`,
  }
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
  enforceRules = true,
  edgeNeighbor?: { q: number; r: number } | null,
  /** Attack mark: the selected friendly regiment aiming at this hex. */
  attackerId?: string | null,
): { map: MapData; message: string } {
  if (!inBounds(map, q, r)) return { map, message: 'Out of bounds' }
  const def = tokenDef(kind)
  if (!def) return { map, message: 'Unknown token' }

  const occupant = unitOnHex(map, q, r)
  const list = map.tokens ?? []

  // Attack: one click fills every eligible adjacent regiment; click again clears.
  if (kind === 'attack') {
    return placeOrToggleAttack(map, q, r, occupant, list, attackerId ?? null)
  }

  if (def.anchor === 'unit') {
    if (!occupant) return { map, message: `${def.title}: click a hex with a regiment` }
    const existing = list.find((t) => t.kind === kind && t.unitId === occupant.id)
    if (existing) {
      if (enforceRules && (kind === 'transport' || kind === 'apc')) {
        return { map, message: `${def.title}: this permanent character token leaves play only with its regiment` }
      }
      const next = list.filter((t) => t.id !== existing.id)
      return {
        map: { ...map, tokens: next.length ? next : undefined },
        message: `${def.title} removed from ${occupant.id}`,
      }
    }
    if (kind === 'recon') {
      if (unitById(occupant.id)?.perk !== 'recon') {
        return { map, message: 'Recon: this regiment has no reconnaissance company' }
      }
      if (unitById(occupant.id)?.side !== activeSideOf(map)) {
        return { map, message: 'Recon: activate only on its own side turn' }
      }
      const enemyLuchs = (map.units ?? []).find((unit) => {
        const row = unitById(unit.id)
        return row?.perk === 'luchs' && row.side !== unitById(occupant.id)?.side && coversHex(unit, q, r) &&
          gearOnUnit(map, unit.id).some((g) => equipmentById(g.tokenId)?.kind === 'ammo-20')
      })
      if (enemyLuchs) {
        const blocked = spendFirstGear(map, enemyLuchs.id, 'ammo-20') ?? map
        return { map: blocked, message: `Recon blocked by ${enemyLuchs.id}; it spent 20 mm ammunition` }
      }
      const paid = spendFirstGear(map, occupant.id, 'recon')
      if (!paid) return { map, message: 'Recon: reconnaissance equipment is required' }
      const tok: MapToken = { id: newTokenId(), kind: 'recon', q, r, unitId: occupant.id }
      return { map: { ...paid, tokens: [...(paid.tokens ?? []), tok] }, message: `${occupant.id}: stealth movement active for this day` }
    }
    if (enforceRules && (kind === 'transport' || kind === 'apc')) {
      const requiredSide: Side = kind === 'transport' ? 'loyal' : 'free'
      const requiredCharacter = kind === 'transport' ? 'friedrich-albrecht' : 'otto-keller'
      if (unitById(occupant.id)?.side !== requiredSide) {
        return { map, message: `${def.title}: may be assigned only to a ${requiredSide} regiment` }
      }
      if (!(map.characters ?? []).some((row) => row.characterId === requiredCharacter)) {
        return { map, message: `${def.title}: its character card must first be put into play` }
      }
      if (list.filter((tok) => tok.kind === kind).length >= 2) {
        return { map, message: `${def.title}: both available tokens are already in play` }
      }
    }
    if (kind === 'hospital') {
      if (occupant.step !== 1) {
        return { map, message: 'Hospital: target must be on its reduced face' }
      }
      const healer = findHospitalHealer(map, occupant)
      if (!healer) {
        return {
          map,
          message:
            'Hospital: need a medical company with a kit, covering this town (ZOC), one patient/day',
        }
      }
      const kit = gearOnUnit(map, healer.id).find(
        (g) => equipmentById(g.tokenId)?.kind === 'medical',
      )
      if (!kit) {
        return { map, message: 'Hospital: medical company needs a medical card' }
      }
      let nextMap = spendGearById(map, kit.id)
      const tok: MapToken = {
        id: newTokenId(),
        kind: 'hospital',
        q: occupant.q,
        r: occupant.r,
        unitId: occupant.id,
        healerId: healer.id,
        days: 0,
      }
      const nextTokens = [...(nextMap.tokens ?? []), tok]
      return {
        map: { ...nextMap, tokens: nextTokens },
        message: `Hospital on ${occupant.id} · ${healer.id} spent medical kit`,
      }
    }
    const tok: MapToken = {
      id: newTokenId(),
      kind,
      q: occupant.q,
      r: occupant.r,
      unitId: occupant.id,
    }
    return {
      map: { ...map, tokens: [...list, tok] },
      message: `${def.title} on ${occupant.id}`,
    }
  }

  // Hex / edge tokens: toggle same kind on this hex (or the other end of an edge token)
  const existing = list.find((t) => {
    if (t.kind !== kind || t.unitId) return false
    return tokenTouchesHex(t, q, r)
  })
  if (existing) {
    if (enforceRules && kind === 'mines') {
      if ((existing.ownerSide ?? 'loyal') !== activeSideOf(map)) {
        return { map, message: 'Only the side that prepared these mines may detonate them' }
      }
      if (existing.detonationAttempted) return { map, message: 'Remote detonation was already attempted for this object' }
      const die = 1 + Math.floor(Math.random() * 6)
      if (die % 2 === 0) {
        const next = list.filter((t) => t.id !== existing.id)
        const destroyed: MapToken = {
          id: newTokenId(),
          kind: 'destroy',
          q: existing.q,
          r: existing.r,
          ...(existing.q2 != null && existing.r2 != null ? { q2: existing.q2, r2: existing.r2 } : {}),
        }
        return { map: { ...map, tokens: [...next, destroyed] }, message: `Detonation D${die}: success; object destroyed` }
      }
      const next = list.map((t) => t.id === existing.id ? { ...t, detonationAttempted: true } : t)
      return { map: { ...map, tokens: next }, message: `Detonation D${die}: misfire; mines remain and cannot be detonated again` }
    }
    if (enforceRules && kind === 'pontoon') {
      const side = activeSideOf(map)
      const worker = engineeringWorker(map, q, r, side, 'remove-pontoon')
      if (!worker) return { map, message: 'Pontoon dismantling needs an unmoved pioneer covering this hex' }
      const paid = spendFirstGear(map, worker.id, 'engineer')
      if (!paid) return { map, message: `Pontoon dismantling: ${worker.id} needs engineering equipment` }
      const work: MapToken = {
        id: newTokenId(), kind: 'repair', q, r, workerId: worker.id, operation: 'remove-pontoon', ownerSide: side,
      }
      return { map: { ...paid, tokens: [...(paid.tokens ?? []), work] }, message: `${worker.id}: pontoon dismantling completes next game day` }
    }
    if (enforceRules && (kind === 'repair' || kind === 'destroy')) {
      return { map, message: `${def.title}: this state must be resolved by its game rule` }
    }
    const next = list.filter((t) => t.id !== existing.id)
    let nextMap: MapData = { ...map, tokens: next.length ? next : undefined }
    // A cancelled Stuka request never spent a campaign strike (max 3 / game).
    if (
      kind === 'stuka' &&
      (existing.state === 'request' || existing.state == null) &&
      (map.stukaUsed ?? 0) > 0
    ) {
      const used = (map.stukaUsed ?? 0) - 1
      if (used > 0) nextMap = { ...nextMap, stukaUsed: used }
      else {
        const { stukaUsed: _removed, ...rest } = nextMap
        nextMap = rest
      }
    }
    return {
      map: nextMap,
      message:
        kind === 'stuka' && (existing.state === 'request' || existing.state == null)
          ? 'Stuka request cancelled · strike not spent'
          : `${def.title} removed at ${q},${r}`,
    }
  }

  if (kind === 'stuka') {
    if (activeSideOf(map) !== 'loyal') return { map, message: 'Stuka support is available only to Loyalists' }
    if ((map.stukaUsed ?? 0) >= 3) return { map, message: 'Stuka limit: all 3 strikes have been used' }
    if (list.some((tok) => tok.kind === 'stuka')) return { map, message: 'Stuka: only one request may be active at a time' }
    const preferredPontoon = edgeNeighbor
      ? list.find((t) => t.kind === 'pontoon' && tokenOnEdge(t, { q, r }, edgeNeighbor))
      : undefined
    const pontoonTok = preferredPontoon ?? list.find((t) => t.kind === 'pontoon' && tokenTouchesHex(t, q, r))
    const isTown = getTerrain(map, q, r) === 'town'
    const preferredBridge = edgeNeighbor && sideBetween(map, { q, r }, edgeNeighbor)?.bridge ? edgeNeighbor : null
    const bridgeNeighbor = preferredBridge ?? bridgeNeighborOf(map, q, r)
    const edgePreferred = !!preferredBridge || !!preferredPontoon
    const city = isTown && !edgePreferred ? townHexes(map, q, r) : []
    const validTarget = isTown || !!bridgeNeighbor || !!pontoonTok
    if (!validTarget) {
      return { map, message: 'Stuka: click a city, a hex beside a bridge, or a pontoon' }
    }
    const pontoonOther = pontoonTok?.q2 != null && pontoonTok.r2 != null
      ? { q: pontoonTok.q2, r: pontoonTok.r2 }
      : null
    const cover = flakCover(map)
    const coveredCityHex = city.find((hex) => cover.has(`${hex.q},${hex.r}`))
    const flakTarget = coveredCityHex ?? (cover.has(`${q},${r}`)
      ? { q, r }
      : bridgeNeighbor && cover.has(`${bridgeNeighbor.q},${bridgeNeighbor.r}`)
        ? bridgeNeighbor
        : pontoonOther && cover.has(`${pontoonOther.q},${pontoonOther.r}`)
          ? pontoonOther
          : null)
    if (flakTarget) {
      const flak = flakCoveringUnit(map, flakTarget.q, flakTarget.r)
      return {
        map,
        message: `Flak${flak ? ` ${flak.id}` : ''} covers this target · the Stuka request cannot be made`,
      }
    }
    // Bridge / pontoon → shared edge. City → hex center.
    let edge: { q2: number; r2: number } | undefined
    if (pontoonTok && (!isTown || edgePreferred)) {
      if (pontoonTok.q2 != null && pontoonTok.r2 != null) {
        edge = { q2: pontoonTok.q2, r2: pontoonTok.r2 }
      }
    } else if ((!isTown || edgePreferred) && bridgeNeighbor) {
      edge = { q2: bridgeNeighbor.q, r2: bridgeNeighbor.r }
    }
    const tok: MapToken = {
      id: newTokenId(),
      kind: 'stuka',
      q: pontoonTok && edge ? pontoonTok.q : q,
      r: pontoonTok && edge ? pontoonTok.r : r,
      state: 'request',
      ...(edge ?? {}),
    }
    const nextMap = { ...map, stukaUsed: (map.stukaUsed ?? 0) + 1, tokens: [...list, tok] }
    const where = edge
      ? `${pontoonTok ? 'pontoon' : 'bridge'} ${tok.q},${tok.r}–${edge.q2},${edge.r2}`
      : `city ${q},${r}`
    return { map: nextMap, message: `Stuka request on ${where}` }
  }

  if (kind === 'pontoon' || kind === 'mines' || kind === 'repair') {
    const side = activeSideOf(map)
    let operation: 'pontoon' | 'mines' | 'clear-mines' | 'repair'
    let gearKind: 'engineer' | 'mines' = 'engineer'
    let edge: { q2: number; r2: number } | undefined
    if (kind === 'pontoon') {
      // Second click on in-progress pontoon work cancels it and returns the gear card.
      const pending = list.find((t) => {
        if (t.kind !== 'repair' || t.operation !== 'pontoon') return false
        if (!tokenTouchesHex(t, q, r)) return false
        if (edgeNeighbor) return tokenOnEdge(t, { q, r }, edgeNeighbor)
        return true
      })
      if (pending && enforceRules) {
        let nextMap: MapData = {
          ...map,
          tokens: list.filter((t) => t.id !== pending.id),
        }
        if (pending.workerId && pending.spentGearTokenId) {
          nextMap = restoreGearCard(nextMap, pending.workerId, pending.spentGearTokenId)
        }
        if (!nextMap.tokens?.length) nextMap = { ...nextMap, tokens: undefined }
        const where =
          pending.q2 != null && pending.r2 != null
            ? `${pending.q},${pending.r}–${pending.q2},${pending.r2}`
            : `${pending.q},${pending.r}`
        return {
          map: nextMap,
          message: `Pontoon construction cancelled on ${where}${
            pending.spentGearTokenId ? '; engineering card returned' : ''
          }`,
        }
      }
      if ((map.weather ?? 'sun') === 'fog') {
        return { map, message: 'Fog: pontoon construction is forbidden (p.37)' }
      }
      if (!pontoonRiverNeighbors(map, q, r).length) {
        return { map, message: 'Pontoon: choose a free river edge on this hex (p.37)' }
      }
      const freeEdges = pontoonReachableNeighbors(map, q, r, phasingPioneerHexes(map))
      if (!freeEdges.length) {
        return {
          map,
          message:
            'Pontoon: pioneer must stand on one of the two hexes of that river edge (cannot build beyond another river)',
        }
      }
      if (freeEdges.length > 1 && !edgeNeighbor) {
        return { map, message: 'Pontoon: several river edges — hover the side you want, then click' }
      }
      const section = riverSectionForPontoon(map, q, r, edgeNeighbor)
      if (!section) {
        return {
          map,
          message:
            'Pontoon: pioneer must stand on one of the two hexes of that river edge (cannot build beyond another river)',
        }
      }
      if (edgeNeighbor && (section.q2 !== edgeNeighbor.q || section.r2 !== edgeNeighbor.r)) {
        return { map, message: 'Pontoon: hover the river edge you want, then click' }
      }
      if (enemyZone(map, side).has(`${q},${r}`)) {
        return { map, message: 'Pontoon: construction is forbidden in enemy ZOC (p.37)' }
      }
      edge = section
      operation = 'pontoon'
    } else if (kind === 'mines') {
      if (occupant) return { map, message: 'Mines: the target hex must be empty' }
      if (side !== 'loyal') return { map, message: 'Mines: only the Loyalist sapper company can prepare them' }
      if (getTerrain(map, q, r) !== 'town' && !hasAdjacentSide(map, q, r, 'bridge')) {
        return { map, message: 'Mines: choose a city or bridge hex' }
      }
      const preferredBridge = edgeNeighbor && sideBetween(map, { q, r }, edgeNeighbor)?.bridge
        ? edgeNeighbor
        : null
      const bridgeNeighbor = preferredBridge ?? (getTerrain(map, q, r) !== 'town' ? bridgeNeighborOf(map, q, r) : null)
      if (preferredBridge || (getTerrain(map, q, r) !== 'town' && bridgeNeighbor)) {
        const target = preferredBridge ?? bridgeNeighbor!
        edge = { q2: target.q, r2: target.r }
      }
      if (enemyZone(map, side).has(`${q},${r}`)) return { map, message: 'Mines: preparation is forbidden in enemy ZOC' }
      operation = 'mines'
      gearKind = 'mines'
    } else {
      if (list.some((t) => t.kind === 'mines' && t.q === q && t.r === r)) operation = 'clear-mines'
      else if (
        list.some((t) =>
          t.kind === 'destroy' &&
          (destroyAffectsHex(map, t, q, r) || (t.q2 === q && t.r2 === r)),
        )
      ) {
        operation = 'repair'
      } else return { map, message: 'Repair: choose a mined or destroyed object' }
    }
    const worker =
      kind === 'pontoon' && edge
        ? pioneerOnEdge(map, q, r, edge.q2, edge.r2, side)
        : engineeringWorker(map, q, r, side, operation)
    if (!worker) {
      return {
        map,
        message:
          kind === 'pontoon'
            ? 'Pontoon: need an unmoved pioneer on either hex of this river edge'
            : 'Engineering: need an unmoved eligible company covering this hex',
      }
    }
    const taken = takeFirstGear(map, worker.id, gearKind)
    if (!taken) return { map, message: `Engineering: ${worker.id} needs ${gearKind} equipment` }
    const work: MapToken = {
      id: newTokenId(),
      kind: 'repair',
      q,
      r,
      workerId: worker.id,
      operation,
      ownerSide: side,
      spentGearTokenId: taken.tokenId,
      ...(edge ?? {}),
    }
    const where =
      edge && operation === 'pontoon'
        ? `river ${q},${r}–${edge.q2},${edge.r2}`
        : `${q},${r}`
    return {
      map: { ...taken.map, tokens: [...(taken.map.tokens ?? []), work] },
      message: `${worker.id}: ${operation} started on ${where}; completes next game day · click again to cancel`,
    }
  }

  const tok: MapToken = {
    id: newTokenId(),
    kind,
    q,
    r,
  }
  return {
    map: { ...map, tokens: [...list, tok] },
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
