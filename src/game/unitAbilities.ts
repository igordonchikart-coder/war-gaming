import type { UnitPerk } from './roster'

export interface UnitAbilityDef {
  /** Compact marker printed over the counter in the tray. */
  badge: string
  /** Shorter marker used on the small map counter. */
  tokenBadge: string
  name: string
  effect: string
  condition: string
  cost: string
  pages: string
}

/**
 * Player-facing wording for the unique company rules. Keep this table aligned
 * with abilities.ts / procedures.ts: counters, tooltips and selected-unit help
 * all read from this single source.
 */
export const UNIT_ABILITIES: Readonly<Record<UnitPerk, UnitAbilityDef>> = {
  forestWolves: {
    badge: '−1 OP',
    tokenBadge: '−1',
    name: 'Forest Wolves',
    effect: 'Strikes first and removes 1 OP from the enemy regiment.',
    condition: 'The battle is fought in a Forest hex.',
    cost: 'Passive; no equipment card.',
    pages: '8–12',
  },
  panzerjaeger: {
    badge: '+1 AP',
    tokenBadge: '+1',
    name: 'Anti-tank company',
    effect: '+1 AP when attacking an armored or self-propelled target; passively cancels armored breakthrough while defending.',
    condition: 'The active attack bonus only applies against an armored / SP company.',
    cost: 'Spend one anti-tank equipment card for the active +1 AP.',
    pages: '8–12',
  },
  armoredBreakthrough: {
    badge: '+2 AP',
    tokenBadge: '+2',
    name: 'Armored breakthrough',
    effect: '+2 AP to this regiment’s attack.',
    condition: 'No bonus in Forest / Swamp or against protected StuG, E-10 or anti-tank defenders.',
    cost: 'Spend one matching 88 mm (Tiger) or 75 mm (E-50) ammunition card.',
    pages: '8–12',
  },
  artillery: {
    badge: '+1 AP',
    tokenBadge: '+1',
    name: 'Artillery support',
    effect: '+1 AP to one friendly attack within 2 hexes.',
    condition: 'Battery has not moved or fired today and is not in enemy ZOC.',
    cost: 'Spend one 150 mm ammunition card; one support per day.',
    pages: '8–12',
  },
  flak: {
    badge: '+1 AP',
    tokenBadge: '+1',
    name: 'Flak company',
    effect: '+1 AP ground fire (opt-in in combat), or cancel one Stuka strike in its ZOC.',
    condition: 'Fire support does not apply against tanks, assault guns or artillery.',
    cost: 'Spend one 20 mm ammunition card per use — choose in combat; AA uses the same card.',
    pages: '8–12',
  },
  assaultGun: {
    badge: '+1 AP',
    tokenBadge: '+1',
    name: 'Assault-gun support',
    effect: '+1 AP against a different company type; passively cancels armored breakthrough in its ZOC.',
    condition: 'No ability in Forest / Swamp and no attack bonus against the same company type.',
    cost: 'Spend one 75 mm ammunition card for an active use.',
    pages: '8–12',
  },
  luchs: {
    badge: '+1 AP',
    tokenBadge: '+1',
    name: 'Luchs support',
    effect: '+1 AP to its attack, or block an enemy reconnaissance ability in its ZOC.',
    condition: 'The attack bonus is blocked by StuG / E-10.',
    cost: 'Spend one 20 mm ammunition card per use.',
    pages: '8–12',
  },
  sturm: {
    badge: '+2 AP',
    tokenBadge: '+2',
    name: 'Assault company',
    effect: '+2 AP to this regiment’s attack.',
    condition: 'Target is in a Town, or the attack crosses a bridge / pontoon.',
    cost: 'Spend one assault-equipment card.',
    pages: '8–12',
  },
  medical: {
    badge: 'HEAL',
    tokenBadge: '+',
    name: 'Field hospital',
    effect: 'Starts recovery for a reduced friendly regiment; it heals after one complete game day (on the second date advance).',
    condition: 'Patient is in a Town covered by this medical company.',
    cost: 'Spend one medical-equipment card.',
    pages: '23, 37',
  },
  recon: {
    badge: 'NO ZOC',
    tokenBadge: 'Z',
    name: 'Stealth movement',
    effect: 'Ignores enemy zones of control for the current day.',
    condition: 'An enemy Luchs in range may block the ability.',
    cost: 'Spend one reconnaissance-equipment card.',
    pages: '20–21',
  },
  pioneer: {
    badge: 'BRIDGE',
    tokenBadge: 'B',
    name: 'Pioneer operations',
    effect: 'Builds or dismantles a pontoon and may clear mines.',
    condition: 'Unmoved, outside enemy ZOC; pontoon work must touch the occupied river edge.',
    cost: 'Spend engineering equipment; construction takes one day.',
    pages: '15–19',
  },
  sapper: {
    badge: 'MINES',
    tokenBadge: 'M',
    name: 'Sapper operations',
    effect: 'Places Loyalist minefields and may clear mines.',
    condition: 'Use the mine operation on an eligible hex.',
    cost: 'Spend mine / engineering equipment as required.',
    pages: '16–19',
  },
  garrison: {
    badge: 'CITY',
    tokenBadge: 'C',
    name: 'Local garrison',
    effect: 'The matching city supplies its normal +3 terrain defense; the garrison adds no separate modifier.',
    condition: 'Loyalists deploy it at setup. The Free Army receives it after taking the named city. Once destroyed, it never returns.',
    cost: 'Automatic / passive; no event, resource, or equipment cost.',
    pages: '13–15',
  },
}

export function unitAbility(perk: UnitPerk | null | undefined): UnitAbilityDef | null {
  return perk ? UNIT_ABILITIES[perk] : null
}

export function unitAbilityTitle(perk: UnitPerk | null | undefined): string | undefined {
  const ability = unitAbility(perk)
  if (!ability) return undefined
  return `${ability.name}: ${ability.effect} ${ability.condition} ${ability.cost} Rules pp. ${ability.pages}.`
}
