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

export function isEquipmentId(raw: unknown): raw is string {
  return typeof raw === 'string' && BY_ID.has(raw)
}

/** Max equipment cards on one regiment (division sheet slots). */
export const UNIT_GEAR_SLOTS = 3 as const
