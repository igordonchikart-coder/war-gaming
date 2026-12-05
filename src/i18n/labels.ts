import type { CharacterId } from '../game/characters'
import type { EquipmentToken } from '../game/equipment'
import type { CampaignMonth, Terrain, HexSideKind, TurnPhase } from '../map/model/types'
import type { Side, UnitPerk } from '../game/roster'
import type { Weather } from '../game/tables'
import { unitAbility, type UnitAbilityDef } from '../game/unitAbilities'
import { t } from './t'
import type { MessageKey } from './messages'

export function sideLabelI18n(side: Side): string {
  return t(`side.${side}` as MessageKey)
}

export function weatherLabelI18n(weather: Weather): string {
  return t(`weather.${weather}` as MessageKey)
}

export function weatherNoteI18n(weather: Weather): string {
  return t(`weather.note.${weather}` as MessageKey)
}

export function terrainLabelI18n(terrain: Terrain): string {
  return t(`terrain.${terrain}` as MessageKey)
}

export function hexSideLabelI18n(kind: HexSideKind): string {
  return t(`hexSide.${kind}` as MessageKey)
}

export function phaseLabelI18n(phase: TurnPhase): string {
  return t(`phase.${phase}` as MessageKey)
}

export function monthNameI18n(month: CampaignMonth): string {
  return t(`month.${month}` as MessageKey)
}

export function monthGenitiveI18n(month: CampaignMonth): string {
  return t(`month.${month}.gen` as MessageKey)
}

export function monthShortI18n(month: CampaignMonth): string {
  return t(`month.${month}.short` as MessageKey)
}

export function formatCampaignDateI18n(date: { month: CampaignMonth; day: number }): string {
  return `${date.day} ${monthGenitiveI18n(date.month)}`
}

export function formatCampaignShortI18n(date: { month: CampaignMonth; day: number }): string {
  return `${date.day} ${monthShortI18n(date.month)}`
}

export function characterRoleI18n(id: CharacterId): string {
  return t(`char.${id}.role` as MessageKey)
}

export function characterBonusI18n(id: CharacterId): string {
  return t(`char.${id}.bonus` as MessageKey)
}

export function characterConditionI18n(id: CharacterId): string {
  return t(`char.${id}.condition` as MessageKey)
}

export function equipmentTitleI18n(token: Pick<EquipmentToken, 'kind' | 'color' | 'title'>): string {
  const kindKey = `equip.kind.${token.kind}` as MessageKey
  const colorKey = `equip.color.${token.color}` as MessageKey
  const kind = t(kindKey)
  const color = t(colorKey)
  if (kind === kindKey || color === colorKey) return token.title
  return `${kind} (${color})`
}

export function unitAbilityI18n(perk: UnitPerk | null | undefined): UnitAbilityDef | null {
  const ability = unitAbility(perk)
  if (!ability || !perk) return null
  return {
    ...ability,
    name: t(`ability.perk.${perk}.name` as MessageKey),
    effect: t(`ability.perk.${perk}.effect` as MessageKey),
    condition: t(`ability.perk.${perk}.condition` as MessageKey),
    cost: t(`ability.perk.${perk}.cost` as MessageKey),
  }
}

export function unitAbilityTitleI18n(perk: UnitPerk | null | undefined): string | undefined {
  const ability = unitAbilityI18n(perk)
  if (!ability || !perk) return undefined
  return `${ability.name}: ${ability.effect} ${ability.condition} ${ability.cost} ${t('route.rulesPp', { pages: ability.pages })}`
}
