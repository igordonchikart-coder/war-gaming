/** Equipment / ammo tokens from «Жетоны Оснащения и Вооружения_готовые2». */

export type EquipmentKind =
  | 'ammo-20' | 'ammo-75' | 'ammo-88' | 'ammo-150'
  | 'mines' | 'assault' | 'recon' | 'engineer' | 'medical' | 'at-weapons'

export type EquipmentColor = 'red' | 'yellow' | 'grey' | 'teal'

export interface EquipmentToken {
  id: string
  kind: EquipmentKind
  color: EquipmentColor
  src: string
  title: string
}

export interface EquipmentRule {
  /** Short line printed directly on the equipment picker. */
  shortEffect: string
  /** Full reminder shown for the armed card. */
  effect: string
  usedBy: string
  spend: string
  pages: string
}

export const EQUIPMENT_RULES: Readonly<Record<EquipmentKind, EquipmentRule>> = {
  'ammo-20': {
    shortEffect: '+1 AP / intercept',
    effect: 'Powers a Flak or Luchs active ability: fire support, Stuka interception, or reconnaissance blocking as applicable.',
    usedBy: 'Flak · Luchs',
    spend: 'Remove one 20 mm card for the declared active use.',
    pages: '20–22, 25–27',
  },
  'ammo-75': {
    shortEffect: '+1 or +2 AP',
    effect: 'Powers a 75 mm assault-gun support ability or the E-50 armored-breakthrough bonus.',
    usedBy: 'StuG · E-10 · E-50',
    spend: 'Remove one 75 mm card for the declared active use.',
    pages: '22, 25–27',
  },
  'ammo-88': {
    shortEffect: '+2 AP',
    effect: 'Powers the Tiger armored-breakthrough bonus when its terrain and target conditions allow it.',
    usedBy: 'Tiger',
    spend: 'Remove one 88 mm card for the declared breakthrough.',
    pages: '22, 25–27',
  },
  'ammo-150': {
    shortEffect: '+1 AP support',
    effect: 'Adds artillery support to one eligible friendly attack within two hexes.',
    usedBy: '150 mm artillery',
    spend: 'Remove one 150 mm card; the battery must be ready and outside enemy ZOC.',
    pages: '22, 25–27',
  },
  mines: {
    shortEffect: 'Lay a minefield',
    effect: 'Lets the Loyalist sapper prepare a minefield on an eligible empty city or bridge hex. Work completes after one day.',
    usedBy: 'Sapper',
    spend: 'Remove one mine card when the engineering work begins.',
    pages: '16–19, 23, 25–27',
  },
  assault: {
    shortEffect: '+2 AP assault',
    effect: 'Adds the assault-company bonus against a city target or across a bridge / pontoon.',
    usedBy: 'Assault company',
    spend: 'Remove one assault card for the declared attack.',
    pages: '23, 25–27',
  },
  recon: {
    shortEffect: 'Cancel attack / no ZOC',
    effect: 'Cancels one declared attack against the regiment, or enables one stealth move that ignores enemy ZOC restrictions.',
    usedBy: 'Recon company',
    spend: 'Remove one reconnaissance card for each activation; enemy Luchs may block the ability.',
    pages: '20–21, 24–27',
  },
  engineer: {
    shortEffect: 'One-day engineering',
    effect: 'Builds or dismantles a pontoon and clears mines with an eligible pioneer. The regiment cannot move or attack during the work.',
    usedBy: 'Pioneer · Sapper',
    spend: 'Remove one engineering card when work begins.',
    pages: '15–19, 24–27',
  },
  medical: {
    shortEffect: 'One-day recovery',
    effect: 'Starts treatment of one reduced friendly regiment in an eligible city covered by the medical company. The patient heals after one complete game day (on the second date advance).',
    usedBy: 'Medical company',
    spend: 'Remove one medical card; movement or an enemy attack cancels treatment.',
    pages: '23, 25–27',
  },
  'at-weapons': {
    shortEffect: '+1 AP vs armor',
    effect: 'Adds the anti-tank-company attack bonus against an armored or self-propelled target.',
    usedBy: 'Anti-tank company',
    spend: 'Remove one anti-tank card for the declared active bonus.',
    pages: '23, 25–27',
  },
}

export const EQUIPMENT_TOKENS: readonly EquipmentToken[] = [
  {
    "id": "assault-red",
    "kind": "assault",
    "color": "red",
    "src": "/equipment/assault-red.webp",
    "title": "Assault gear (red)"
  },
  {
    "id": "engineer-yellow",
    "kind": "engineer",
    "color": "yellow",
    "src": "/equipment/engineer-yellow.webp",
    "title": "Engineering tools (yellow)"
  },
  {
    "id": "recon-grey",
    "kind": "recon",
    "color": "grey",
    "src": "/equipment/recon-grey.webp",
    "title": "Recon / ammo box (grey)"
  },
  {
    "id": "mines-red",
    "kind": "mines",
    "color": "red",
    "src": "/equipment/mines-red.webp",
    "title": "Mines (red)"
  },
  {
    "id": "at-weapons-grey",
    "kind": "at-weapons",
    "color": "grey",
    "src": "/equipment/at-weapons-grey.webp",
    "title": "AT weapons (grey)"
  },
  {
    "id": "at-weapons-yellow",
    "kind": "at-weapons",
    "color": "yellow",
    "src": "/equipment/at-weapons-yellow.webp",
    "title": "AT weapons (yellow)"
  },
  {
    "id": "ammo-150-red",
    "kind": "ammo-150",
    "color": "red",
    "src": "/equipment/ammo-150-red.webp",
    "title": "150 mm (red)"
  },
  {
    "id": "ammo-75-red",
    "kind": "ammo-75",
    "color": "red",
    "src": "/equipment/ammo-75-red.webp",
    "title": "75 mm (red)"
  },
  {
    "id": "at-weapons-teal",
    "kind": "at-weapons",
    "color": "teal",
    "src": "/equipment/at-weapons-teal.webp",
    "title": "AT weapons (teal)"
  },
  {
    "id": "ammo-75-teal",
    "kind": "ammo-75",
    "color": "teal",
    "src": "/equipment/ammo-75-teal.webp",
    "title": "75 mm (teal)"
  },
  {
    "id": "assault-teal",
    "kind": "assault",
    "color": "teal",
    "src": "/equipment/assault-teal.webp",
    "title": "Assault gear (teal)"
  },
  {
    "id": "assault-grey",
    "kind": "assault",
    "color": "grey",
    "src": "/equipment/assault-grey.webp",
    "title": "Assault gear (grey)"
  },
  {
    "id": "assault-yellow",
    "kind": "assault",
    "color": "yellow",
    "src": "/equipment/assault-yellow.webp",
    "title": "Assault gear (yellow)"
  },
  {
    "id": "engineer-red",
    "kind": "engineer",
    "color": "red",
    "src": "/equipment/engineer-red.webp",
    "title": "Engineering tools (red)"
  },
  {
    "id": "ammo-20-red",
    "kind": "ammo-20",
    "color": "red",
    "src": "/equipment/ammo-20-red.webp",
    "title": "20 mm (red)"
  },
  {
    "id": "ammo-75-yellow",
    "kind": "ammo-75",
    "color": "yellow",
    "src": "/equipment/ammo-75-yellow.webp",
    "title": "75 mm (yellow)"
  },
  {
    "id": "ammo-20-yellow",
    "kind": "ammo-20",
    "color": "yellow",
    "src": "/equipment/ammo-20-yellow.webp",
    "title": "20 mm (yellow)"
  },
  {
    "id": "at-weapons-red",
    "kind": "at-weapons",
    "color": "red",
    "src": "/equipment/at-weapons-red.webp",
    "title": "AT weapons (red)"
  },
  {
    "id": "ammo-150-yellow",
    "kind": "ammo-150",
    "color": "yellow",
    "src": "/equipment/ammo-150-yellow.webp",
    "title": "150 mm (yellow)"
  },
  {
    "id": "ammo-88-red",
    "kind": "ammo-88",
    "color": "red",
    "src": "/equipment/ammo-88-red.webp",
    "title": "88 mm (red)"
  },
  {
    "id": "medical-red",
    "kind": "medical",
    "color": "red",
    "src": "/equipment/medical-red.webp",
    "title": "Medical kit (red)"
  }
] as const

const BY_ID = new Map(EQUIPMENT_TOKENS.map((t) => [t.id, t]))

export function equipmentById(id: string): EquipmentToken | undefined {
  return BY_ID.get(id)
}

export function equipmentRule(kind: EquipmentKind): EquipmentRule {
  return EQUIPMENT_RULES[kind]
}

export function isEquipmentId(raw: unknown): raw is string {
  return typeof raw === 'string' && BY_ID.has(raw)
}

/** Max equipment cards on one regiment (division sheet slots). */
export const UNIT_GEAR_SLOTS = 3 as const
