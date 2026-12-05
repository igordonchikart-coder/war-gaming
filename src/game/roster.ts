/** The 30 finished counters. Stats are full side, then reduced side. */

export type Side = 'free' | 'loyal' | 'bears' | 'fenrir'

export type Echelon = 'II' | 'III'

/** Printed role. A perk is set only when pages 5–12 give that unit a rule. */
export type UnitPerk =
  | 'forestWolves'
  | 'panzerjaeger'
  | 'armoredBreakthrough'
  | 'artillery'
  | 'flak'
  | 'assaultGun'
  | 'luchs'
  | 'sturm'
  | 'medical'
  | 'recon'
  | 'pioneer'
  | 'sapper'
  | 'garrison'

export interface UnitDef {
  id: string
  side: Side
  formation: string
  name: string
  /** Number or letters printed on the counter. */
  badge: string
  echelon: Echelon
  ap: readonly [number, number]
  op: readonly [number, number]
  perk: UnitPerk | null
}

const ROSTER_BY_ID = new Map<string, UnitDef>()

const STATS_STORAGE_KEY = 'war-gaming-unit-stats-v1'

export type UnitStatOverride = {
  ap: [number, number]
  op: [number, number]
}

export type StatOverrides = Record<string, UnitStatOverride>

function loadStatOverrides(): StatOverrides {
  try {
    const raw = localStorage.getItem(STATS_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return {}
    const out: StatOverrides = {}
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue
      const row = value as { ap?: unknown; op?: unknown }
      const ap = parsePair(row.ap)
      const op = parsePair(row.op)
      if (ap && op) out[id] = { ap, op }
    }
    return out
  } catch {
    return {}
  }
}

function parsePair(raw: unknown): [number, number] | null {
  if (!Array.isArray(raw) || raw.length < 2) return null
  const a = Number(raw[0])
  const b = Number(raw[1])
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null
  return [Math.max(0, Math.round(a)), Math.max(0, Math.round(b))]
}

let statOverrides: StatOverrides =
  typeof localStorage !== 'undefined' ? loadStatOverrides() : {}
let rosterEpoch = 0
const rosterListeners = new Set<() => void>()

function bumpRoster() {
  rosterEpoch += 1
  for (const listener of rosterListeners) listener()
}

/** Subscribe to AP/OP edits so React trays can re-render. */
export function subscribeRoster(listener: () => void): () => void {
  rosterListeners.add(listener)
  return () => rosterListeners.delete(listener)
}

export function getRosterEpoch(): number {
  return rosterEpoch
}

/** Serializable balance changes for the Donchik Art admin bridge. */
export function getUnitStatOverrides(): StatOverrides {
  return structuredClone(statOverrides)
}

/** Replace every balance override from a trusted admin snapshot. */
export function replaceUnitStatOverrides(raw: unknown): void {
  const next: StatOverrides = {}
  if (raw && typeof raw === 'object') {
    for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!ROSTER_BY_ID.has(id) || !value || typeof value !== 'object') continue
      const row = value as { ap?: unknown; op?: unknown }
      const ap = parsePair(row.ap)
      const op = parsePair(row.op)
      if (ap && op) next[id] = { ap, op }
    }
  }
  statOverrides = next
  try {
    if (Object.keys(next).length > 0) {
      localStorage.setItem(STATS_STORAGE_KEY, JSON.stringify(next))
    } else {
      localStorage.removeItem(STATS_STORAGE_KEY)
    }
  } catch {
    // The database copy remains authoritative when storage is unavailable.
  }
  bumpRoster()
}

/** Printed counter field. Fenrir's sheet color is not named; the chip is only an editor tint. */
export const SIDE_COLORS: Record<Side, { fill: string; ink: string }> = {
  free: { fill: '#c4a15a', ink: '#241c10' },
  loyal: { fill: '#8ea4b8', ink: '#1a222a' },
  bears: { fill: '#9c3a32', ink: '#f6efe6' },
  fenrir: { fill: '#3d4450', ink: '#f3efe4' },
}

/** Hex selection / hover ring — one solid per faction. */
export const SIDE_HEX_OUTLINE: Record<Side, string> = {
  free: '#c4a15a',
  loyal: '#8ea4b8',
  bears: '#9c3a32',
  fenrir: '#5a6578',
}

/** Cardboard chip rim / drop-edge — faction ink (replaces kraft brown). */
export const SIDE_FRAME: Record<Side, { stroke: string; edge: string }> = {
  free: { stroke: 'rgba(168, 132, 58, 0.92)', edge: 'rgb(122, 94, 40)' },
  loyal: { stroke: 'rgba(110, 132, 158, 0.92)', edge: 'rgb(72, 92, 114)' },
  bears: { stroke: 'rgba(154, 58, 48, 0.92)', edge: 'rgb(110, 38, 30)' },
  fenrir: { stroke: 'rgba(72, 80, 94, 0.92)', edge: 'rgb(42, 48, 58)' },
}

/** Same rim, darker — selected / armed counter. */
export const SIDE_FRAME_SELECTED: Record<Side, { stroke: string; edge: string }> = {
  free: { stroke: 'rgb(110, 82, 28)', edge: 'rgb(72, 52, 16)' },
  loyal: { stroke: 'rgb(58, 78, 102)', edge: 'rgb(36, 50, 68)' },
  bears: { stroke: 'rgb(104, 28, 22)', edge: 'rgb(68, 16, 12)' },
  fenrir: { stroke: 'rgb(36, 42, 52)', edge: 'rgb(18, 22, 28)' },
}

export const SIDE_LABELS: Record<Side, string> = {
  free: 'Free Army',
  loyal: 'Loyalists',
  bears: 'Red Bears',
  fenrir: 'Order of Fenrir',
}

export function unitById(id: string): UnitDef | undefined {
  const base = ROSTER_BY_ID.get(id)
  if (!base) return undefined
  const override = statOverrides[id]
  if (!override) return base
  return { ...base, ap: override.ap, op: override.op }
}

export function unitBaseById(id: string): UnitDef | undefined {
  return ROSTER_BY_ID.get(id)
}

export function setUnitStats(id: string, stats: UnitStatOverride): void {
  if (!ROSTER_BY_ID.has(id)) return
  const next: UnitStatOverride = {
    ap: [Math.max(0, Math.round(stats.ap[0])), Math.max(0, Math.round(stats.ap[1]))],
    op: [Math.max(0, Math.round(stats.op[0])), Math.max(0, Math.round(stats.op[1]))],
  }
  const base = ROSTER_BY_ID.get(id)!
  const same =
    next.ap[0] === base.ap[0] &&
    next.ap[1] === base.ap[1] &&
    next.op[0] === base.op[0] &&
    next.op[1] === base.op[1]
  if (same) {
    if (!(id in statOverrides)) return
    delete statOverrides[id]
  } else {
    statOverrides = { ...statOverrides, [id]: next }
  }
  try {
    localStorage.setItem(STATS_STORAGE_KEY, JSON.stringify(statOverrides))
  } catch {
    // ignore quota
  }
  bumpRoster()
}

export function resetUnitStats(id: string): void {
  if (!(id in statOverrides)) return
  const next = { ...statOverrides }
  delete next[id]
  statOverrides = next
  try {
    localStorage.setItem(STATS_STORAGE_KEY, JSON.stringify(statOverrides))
  } catch {
    // ignore
  }
  bumpRoster()
}

/** Restore every balance override to the values defined in the shipped roster. */
export function resetAllUnitStats(): void {
  if (Object.keys(statOverrides).length === 0) return
  statOverrides = {}
  try {
    localStorage.removeItem(STATS_STORAGE_KEY)
  } catch {
    // ignore storage restrictions
  }
  bumpRoster()
}

export function unitStatsAreCustom(id: string): boolean {
  return id in statOverrides
}

export const ROSTER: readonly UnitDef[] = [
  { id: '90pg-190', side: 'free', formation: '90. Panzergrenadier', name: 'StuG III', badge: '190', echelon: 'II', ap: [4, 2], op: [6, 3], perk: 'assaultGun' },
  { id: '90pg-155', side: 'free', formation: '90. Panzergrenadier', name: 'Sd.Kfz. 10/4', badge: '155', echelon: 'III', ap: [5, 2], op: [6, 3], perk: 'flak' },
  { id: '90pg-200', side: 'free', formation: '90. Panzergrenadier', name: 'Panzerjägerkompanie', badge: '200', echelon: 'III', ap: [5, 2], op: [6, 3], perk: 'panzerjaeger' },

  { id: '2gd-136', side: 'free', formation: '2. Gebirgs', name: 'Jägerkompanie', badge: '136', echelon: 'III', ap: [3, 1], op: [5, 2], perk: 'forestWolves' },
  { id: '2gd-137', side: 'free', formation: '2. Gebirgs', name: 'Jägerkompanie', badge: '137', echelon: 'III', ap: [3, 1], op: [5, 2], perk: 'forestWolves' },
  { id: '2gd-111', side: 'free', formation: '2. Gebirgs', name: '15cm sFH 13', badge: '111', echelon: 'III', ap: [1, 0], op: [3, 1], perk: 'artillery' },

  { id: '5pg-5', side: 'free', formation: '5. Panzergrenadier', name: 'Pz.Kpfw. II Luchs', badge: '5', echelon: 'II', ap: [4, 2], op: [6, 3], perk: 'luchs' },
  { id: '5pg-55', side: 'free', formation: '5. Panzergrenadier', name: 'Sturmkompanie', badge: '55', echelon: 'III', ap: [5, 2], op: [6, 3], perk: 'sturm' },
  { id: '5pg-56', side: 'free', formation: '5. Panzergrenadier', name: 'Pionierkompanie', badge: '56', echelon: 'III', ap: [5, 2], op: [6, 3], perk: 'pioneer' },

  { id: '1sich-mindelheim', side: 'free', formation: '1. Sicherungs', name: 'Ortskampfgruppe Mindelheim', badge: 'M', echelon: 'III', ap: [1, 0], op: [2, 1], perk: 'garrison' },
  { id: '1sich-augsburg', side: 'free', formation: '1. Sicherungs', name: 'Ortskampfgruppe Augsburg', badge: 'A', echelon: 'III', ap: [1, 0], op: [2, 1], perk: 'garrison' },
  { id: '1sich-landsberg', side: 'free', formation: '1. Sicherungs', name: 'Ortskampfgruppe Landsberg', badge: 'L', echelon: 'III', ap: [1, 0], op: [2, 1], perk: 'garrison' },

  { id: 'gd-tiger', side: 'loyal', formation: 'Großdeutschland', name: 'Pz.Kpfw. VI Tiger', badge: 'Abt', echelon: 'II', ap: [4, 2], op: [6, 3], perk: 'armoredBreakthrough' },
  { id: 'gd-hummel', side: 'loyal', formation: 'Großdeutschland', name: '15 cm Hummel', badge: 'FR', echelon: 'III', ap: [4, 2], op: [6, 3], perk: 'artillery' },
  { id: 'gd-pj', side: 'loyal', formation: 'Großdeutschland', name: 'Panzerjägerkompanie', badge: 'GR', echelon: 'III', ap: [5, 2], op: [6, 3], perk: 'panzerjaeger' },

  { id: '17gd-17', side: 'loyal', formation: '17. Grenadier', name: 'Pionierkompanie', badge: '17', echelon: 'III', ap: [2, 1], op: [3, 1], perk: 'pioneer' },
  { id: '17gd-18', side: 'loyal', formation: '17. Grenadier', name: 'Minenräumkompanie', badge: '18', echelon: 'III', ap: [2, 1], op: [3, 1], perk: 'sapper' },
  { id: '17gd-19', side: 'loyal', formation: '17. Grenadier', name: 'Sanitätskompanie', badge: '19', echelon: 'III', ap: [2, 1], op: [3, 1], perk: 'medical' },

  { id: '133-muenchen', side: 'loyal', formation: '133. Festungs', name: 'Volkssturm München', badge: 'M', echelon: 'III', ap: [1, 0], op: [2, 1], perk: 'garrison' },
  { id: '133-augsburg', side: 'loyal', formation: '133. Festungs', name: 'Volkssturm Augsburg', badge: 'A', echelon: 'III', ap: [1, 0], op: [2, 1], perk: 'garrison' },
  { id: '133-landsberg', side: 'loyal', formation: '133. Festungs', name: 'Volkssturm Landsberg', badge: 'L', echelon: 'III', ap: [1, 0], op: [2, 1], perk: 'garrison' },

  { id: '33rpd-33', side: 'loyal', formation: '33. Reserve-Panzer', name: 'E-10', badge: '33', echelon: 'III', ap: [4, 2], op: [5, 2], perk: 'assaultGun' },
  { id: '33rpd-104', side: 'loyal', formation: '33. Reserve-Panzer', name: 'Sturmkompanie', badge: '104', echelon: 'III', ap: [4, 2], op: [5, 2], perk: 'sturm' },
  { id: '33rpd-105', side: 'loyal', formation: '33. Reserve-Panzer', name: 'Sturmkompanie', badge: '105', echelon: 'III', ap: [4, 2], op: [5, 2], perk: 'sturm' },

  { id: 'brb-4', side: 'bears', formation: 'The Red Bears', name: 'Aufklärungskompanie', badge: '4', echelon: 'III', ap: [2, 1], op: [5, 2], perk: 'recon' },
  { id: 'brb-5', side: 'bears', formation: 'The Red Bears', name: 'Sturmkompanie', badge: '5', echelon: 'III', ap: [2, 1], op: [5, 2], perk: 'sturm' },
  { id: 'brb-6', side: 'bears', formation: 'The Red Bears', name: 'Sturmkompanie', badge: '6', echelon: 'III', ap: [2, 1], op: [5, 2], perk: 'sturm' },

  { id: 'fenrir-1', side: 'fenrir', formation: 'Order of Fenrir', name: 'E-50', badge: '1', echelon: 'III', ap: [5, 2], op: [6, 3], perk: 'armoredBreakthrough' },
  { id: 'fenrir-2', side: 'fenrir', formation: 'Order of Fenrir', name: 'Sturmkompanie', badge: '2', echelon: 'III', ap: [5, 2], op: [6, 3], perk: 'sturm' },
  { id: 'fenrir-3', side: 'fenrir', formation: 'Order of Fenrir', name: 'Panzerjägerkompanie', badge: '3', echelon: 'III', ap: [5, 2], op: [6, 3], perk: 'panzerjaeger' },
]

for (const unit of ROSTER) ROSTER_BY_ID.set(unit.id, unit)
