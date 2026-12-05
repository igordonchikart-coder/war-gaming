import { useEffect, useRef, useState } from 'react'
import { CHARACTERS, type CharacterId } from '../game/characters'
import { DIVISION_SHEETS } from '../game/divisions'
import { EQUIPMENT_TOKENS, equipmentById } from '../game/equipment'
import { readEquipmentDrag, writeEquipmentDrag } from '../game/equipmentDrag'
import {
  compatibleEquipmentKinds,
  equipmentAssignedCount,
  equipmentColorForSide,
  equipmentSpentCount,
  gearOnUnit,
} from '../game/equipmentOps'
import { ROSTER } from '../game/roster'
import { UNIT_DRAG_MIME, beginUnitDrag, endUnitDrag } from '../game/unitDrag'
import {
  characterBonusI18n,
  characterRoleI18n,
  equipmentTitleI18n,
  useT,
} from '../i18n'
import type { MessageKey } from '../i18n'
import type { MapData } from '../map/model/types'
import { CloseGlyph } from './sheetIcons'

interface DivisionsSheetProps {
  /** Formation of the selected mover, if any — used to jump to that sheet. */
  focusFormation?: string | null
  map: MapData
  armedUnitId: string | null
  onArmUnit: (unitId: string, step?: 0 | 1) => void
  onRemoveUnit: (unitId: string) => void
  onAssignCharacter: (characterId: CharacterId, formation: string | null, inPlay?: boolean) => void
  onAssignGear: (tokenId: string, unitId: string, slot: 0 | 1 | 2, gearId?: string) => void
  onRemoveGear: (gearId: string) => void
  onClose: () => void
}

const SLOT_LEFT = [21.1, 31.25, 41.4] as const
const SLOT_TOP = [15.4, 43.5, 71.7] as const

const LOCAL_DIV_TITLE: Record<string, MessageKey> = {
  'red-bears': 'div.formation.red-bears',
  'order-of-fenrir': 'div.formation.order-of-fenrir',
}

export function DivisionsSheet({
  focusFormation,
  map,
  armedUnitId,
  onArmUnit,
  onRemoveUnit,
  onAssignCharacter,
  onAssignGear,
  onRemoveGear,
  onClose,
}: DivisionsSheetProps) {
  const t = useT()
  const focusIndex = Math.max(
    0,
    DIVISION_SHEETS.findIndex((d) => d.formation === focusFormation),
  )
  const [index, setIndex] = useState(focusIndex)
  useEffect(() => {
    if (focusFormation) setIndex(focusIndex)
  }, [focusFormation, focusIndex])
  const sheet = DIVISION_SHEETS[index]!
  const sheetTitle = LOCAL_DIV_TITLE[sheet.id] ? t(LOCAL_DIV_TITLE[sheet.id]!) : sheet.title
  const units = ROSTER.filter((unit) => unit.formation === sheet.formation)
  const side = units[0]?.side
  const characters = side ? CHARACTERS.filter((character) => character.side === side) : []
  const assignments = new Map((map.characters ?? []).map((assignment) => [assignment.characterId, assignment]))
  const displayedCharacters = characters.filter((character) => {
    const assignment = assignments.get(character.id)
    return character.attach === 'division'
      ? assignment?.formation === sheet.formation
      : !!assignment
  })
  const equipment = side
    ? EQUIPMENT_TOKENS.filter((token) => token.color === equipmentColorForSide(side))
    : []
  const [pickedTokenId, setPickedTokenId] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState<string | null>(null)
  const [draggingTokenId, setDraggingTokenId] = useState<string | null>(null)
  const [draggingGearId, setDraggingGearId] = useState<string | null>(null)
  const skipUnitClickRef = useRef(false)
  const unitDragGhostRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => () => unitDragGhostRef.current?.remove(), [])
  const activeTokenId = draggingTokenId ?? pickedTokenId

  function assign(tokenId: string, unitId: string, slot: 0 | 1 | 2, gearId?: string) {
    onAssignGear(tokenId, unitId, slot, gearId)
    if (!gearId) setPickedTokenId(null)
  }

  return (
    <section className="aid aid--divisions" aria-label={t('div.title')}>
      <header className="aid__head">
        <h2 className="aid__title">{t('div.title')}</h2>
        <div className="rules-nav">
          <button
            type="button"
            className="cal-turn__nav"
            disabled={index <= 0}
            onClick={() => setIndex((i) => Math.max(0, i - 1))}
            aria-label={t('div.prev')}
          >
            ‹
          </button>
          <span className="rules-nav__page">
            {index + 1} / {DIVISION_SHEETS.length}
          </span>
          <button
            type="button"
            className="cal-turn__nav"
            disabled={index >= DIVISION_SHEETS.length - 1}
            onClick={() => setIndex((i) => Math.min(DIVISION_SHEETS.length - 1, i + 1))}
            aria-label={t('div.next')}
          >
            ›
          </button>
        </div>
        <button type="button" className="aid__close" onClick={onClose} aria-label={t('div.close')}>
          <CloseGlyph size={10} />
        </button>
      </header>
      <p className="aid__subtitle">{sheetTitle}</p>
      <section className="div-command" aria-label={`${sheetTitle} · ${t('div.characters')}`}>
        <div className="div-command__head">
          <strong>{t('div.characters')}</strong>
          <span>{t('div.charactersHint')}</span>
        </div>
        <div className="div-character-pool">
          {characters.map((character) => {
            const assignment = assignments.get(character.id)
            const attachedHere = character.attach === 'division' && assignment?.formation === sheet.formation
            const active = character.attach === 'division' ? attachedHere : !!assignment
            const elsewhere = character.attach === 'division' && assignment?.formation && !attachedHere
            return (
              <button
                key={character.id}
                type="button"
                className={`div-character${active ? ' is-active' : ''}${elsewhere ? ' is-elsewhere' : ''}`}
                aria-pressed={active}
                onClick={() => {
                  if (character.attach === 'division') {
                    onAssignCharacter(character.id, attachedHere ? null : sheet.formation, true)
                  } else {
                    onAssignCharacter(character.id, null, !assignment)
                  }
                }}
              >
                <img src={character.src} alt="" draggable={false} />
                <span>
                  <strong>{character.name}</strong>
                  <small>
                    {active
                      ? character.attach === 'division' ? t('div.commanderHere') : t('div.inPlayFaction')
                      : elsewhere
                        ? t('div.attachedTo', { formation: assignment!.formation! })
                        : characterRoleI18n(character.id)}
                  </small>
                </span>
              </button>
            )
          })}
        </div>
      </section>
      <p className="aid__note div-gear-help">{t('div.gearHelp')}</p>
      <div className="div-art-wrap">
        <img className="div-art" src={sheet.src} alt={sheetTitle} draggable={false} />
        {units.map((unit, row) => {
          const placed = (map.units ?? []).find((piece) => piece.id === unit.id)
          const eliminated = (map.eliminated ?? []).includes(unit.id)
          const step = placed?.step ?? 0
          return (
            <div
              key={unit.id}
              role="button"
              tabIndex={eliminated ? -1 : 0}
              className={`div-unit-home is-side-${unit.side}${armedUnitId === unit.id ? ' is-armed' : ''}${placed ? ' is-on-map' : ''}${eliminated ? ' is-eliminated' : ''}`}
              style={{ top: `${SLOT_TOP[row] ?? SLOT_TOP[2]}%` }}
              draggable={!eliminated}
              onClick={() => {
                if (skipUnitClickRef.current) {
                  skipUnitClickRef.current = false
                  return
                }
                onArmUnit(unit.id, step)
              }}
              onKeyDown={(event) => {
                if (!eliminated && (event.key === 'Enter' || event.key === ' ')) {
                  event.preventDefault()
                  onArmUnit(unit.id, step)
                }
              }}
              onDragStart={(event) => {
                if (eliminated) {
                  event.preventDefault()
                  return
                }
                skipUnitClickRef.current = true
                onArmUnit(unit.id, step)
                beginUnitDrag({ id: unit.id, step })
                const payload = JSON.stringify({ id: unit.id, step })
                event.dataTransfer.setData(UNIT_DRAG_MIME, payload)
                event.dataTransfer.setData('text/plain', payload)
                event.dataTransfer.effectAllowed = 'copyMove'
                unitDragGhostRef.current?.remove()
                const transparentGhost = document.createElement('div')
                Object.assign(transparentGhost.style, {
                  position: 'fixed',
                  left: '-10000px',
                  top: '-10000px',
                  width: '1px',
                  height: '1px',
                  opacity: '0.01',
                  pointerEvents: 'none',
                })
                document.body.appendChild(transparentGhost)
                unitDragGhostRef.current = transparentGhost
                event.dataTransfer.setDragImage(transparentGhost, 0, 0)
              }}
              onDragEnd={() => {
                endUnitDrag()
                unitDragGhostRef.current?.remove()
                unitDragGhostRef.current = null
                window.setTimeout(() => {
                  skipUnitClickRef.current = false
                }, 0)
              }}
              title={
                eliminated
                  ? t('div.eliminated', { badge: unit.badge, name: unit.name })
                  : placed
                    ? t('div.onMap', { badge: unit.badge, name: unit.name, q: placed.q, r: placed.r })
                    : t('div.inReserve', { badge: unit.badge, name: unit.name })
              }
              aria-label={`${unit.badge} ${unit.name}, ${
                eliminated
                  ? t('div.ariaEliminated')
                  : placed
                    ? t('div.ariaOnMap', { q: placed.q, r: placed.r })
                    : t('div.ariaReserve')
              }`}
            >
              <img src={`/units/${unit.id}-${step}.webp`} alt="" draggable={false} />
              {eliminated ? (
                <span>{t('div.lost')}</span>
              ) : placed ? (
                <span>{t('div.mapAt', { q: placed.q, r: placed.r })}</span>
              ) : null}
              {placed ? (
                <button
                  type="button"
                  className="div-unit-home__remove"
                  aria-label={t('div.returnUnit', { badge: unit.badge, name: unit.name })}
                  title={t('div.returnUnitTitle')}
                  draggable={false}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation()
                    onRemoveUnit(unit.id)
                  }}
                >
                  ×
                </button>
              ) : null}
            </div>
          )
        })}
        {displayedCharacters.length ? (
          <div className={`div-commander-card${displayedCharacters.length > 1 ? ' is-stack' : ''}`}>
            {displayedCharacters.map((character) => (
              <img
                key={character.id}
                src={character.src}
                alt={`${character.name} · ${sheetTitle}`}
                title={`${character.name} · ${characterBonusI18n(character.id)}`}
                draggable={false}
              />
            ))}
          </div>
        ) : (
          <div className="div-commander-empty" aria-hidden>
            <span>{t('div.characters')}</span>
            <small>{t('div.chooseCharacters')}</small>
          </div>
        )}
        {units.flatMap((unit, row) => ([0, 1, 2] as const).map((slot) => {
          const gear = gearOnUnit(map, unit.id).find((item) => item.slot === slot)
          const token = gear ? equipmentById(gear.tokenId) : undefined
          const activeToken = activeTokenId ? equipmentById(activeTokenId) : undefined
          const canAcceptActive = !!activeToken && !gear &&
            compatibleEquipmentKinds(unit.id).has(activeToken.kind) &&
            activeToken.color === equipmentColorForSide(unit.side)
          const key = `${unit.id}:${slot}`
          return (
            <div
              key={key}
              className={`div-gear-slot${gear ? ' is-filled' : ''}${dragOver === key ? ' is-drag-over' : ''}${activeTokenId && !gear ? canAcceptActive ? ' is-drop-ready' : ' is-drop-blocked' : ''}`}
              style={{
                left: `${SLOT_LEFT[slot]}%`,
                top: `${SLOT_TOP[row] ?? SLOT_TOP[2]}%`,
              }}
              role="button"
              tabIndex={0}
              aria-label={
                token
                  ? t('div.slotFilled', {
                      badge: unit.badge,
                      name: unit.name,
                      n: slot + 1,
                      title: equipmentTitleI18n(token),
                    })
                  : t('div.slotEmpty', { badge: unit.badge, name: unit.name, n: slot + 1 })
              }
              title={
                token
                  ? t('div.slotTitleFilled', { title: equipmentTitleI18n(token) })
                  : t('div.slotTitleEmpty', { badge: unit.badge, name: unit.name })
              }
              onClick={() => {
                if (!gear && pickedTokenId) assign(pickedTokenId, unit.id, slot)
              }}
              onKeyDown={(event) => {
                if ((event.key === 'Enter' || event.key === ' ') && !gear && pickedTokenId) {
                  event.preventDefault()
                  assign(pickedTokenId, unit.id, slot)
                }
              }}
              onDragOver={(event) => {
                if (gear) return
                event.preventDefault()
                event.dataTransfer.dropEffect = draggingGearId ? 'move' : 'copy'
                setDragOver(key)
              }}
              onDragLeave={(event) => {
                if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
                setDragOver((current) => current === key ? null : current)
              }}
              onDrop={(event) => {
                event.preventDefault()
                setDragOver(null)
                const payload = readEquipmentDrag(event.dataTransfer)
                if (payload) assign(payload.tokenId, unit.id, slot, payload.gearId)
              }}
            >
              {gear && token ? (
                <div
                  className="div-gear-card"
                  draggable
                  onDragStart={(event) => {
                    setDraggingTokenId(gear.tokenId)
                    setDraggingGearId(gear.id)
                    writeEquipmentDrag(event.dataTransfer, { tokenId: gear.tokenId, gearId: gear.id })
                    const preview = event.currentTarget.querySelector('img')
                    if (preview) {
                      event.dataTransfer.setDragImage(preview, preview.clientWidth / 2, preview.clientHeight / 2)
                    }
                  }}
                  onDragEnd={() => {
                    setDraggingTokenId(null)
                    setDraggingGearId(null)
                    setDragOver(null)
                  }}
                >
                  <img src={token.src} alt={equipmentTitleI18n(token)} draggable={false} />
                  <button
                    type="button"
                    className="div-gear-remove"
                    onClick={(event) => {
                      event.stopPropagation()
                      onRemoveGear(gear.id)
                    }}
                    aria-label={t('div.removeGear', { title: equipmentTitleI18n(token) })}
                    title={t('div.returnGear')}
                  >
                    ×
                  </button>
                </div>
              ) : null}
            </div>
          )
        }))}
      </div>
      <div className="div-equip-pool" aria-label={t('div.equipPool', { title: sheetTitle })}>
        {equipment.flatMap((token) => {
          const assigned = equipmentAssignedCount(map, token.id)
          const spent = equipmentSpentCount(map, token.id)
          const live = (
            <div
              key={token.id}
              role="button"
              tabIndex={0}
              draggable
              className={`div-equip-card${pickedTokenId === token.id ? ' is-picked' : ''}`}
              onClick={() => {
                setPickedTokenId((current) => current === token.id ? null : token.id)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  setPickedTokenId((current) => current === token.id ? null : token.id)
                }
              }}
              onDragStart={(event) => {
                setDraggingTokenId(token.id)
                setDraggingGearId(null)
                writeEquipmentDrag(event.dataTransfer, { tokenId: token.id })
                const preview = event.currentTarget.querySelector('img')
                if (preview) {
                  event.dataTransfer.setDragImage(preview, preview.clientWidth / 2, preview.clientHeight / 2)
                }
              }}
              onDragEnd={() => {
                setDraggingTokenId(null)
                setDraggingGearId(null)
                setDragOver(null)
              }}
              title={t('div.dragSlot', { title: equipmentTitleI18n(token) })}
              aria-pressed={pickedTokenId === token.id}
            >
              <img src={token.src} alt="" draggable={false} />
              <span>{equipmentTitleI18n(token)}</span>
              <small aria-hidden>
                {assigned > 0 ? t('div.inSlotsCount', { n: assigned }) : t('div.available')}
              </small>
            </div>
          )
          const spentCards = Array.from({ length: spent }, (_, index) => (
            <div
              key={`${token.id}:spent:${index}`}
              className="div-equip-card is-unavailable"
              title={`${equipmentTitleI18n(token)} · ${t('div.spentLost')}`}
              aria-disabled
            >
              <img src={token.src} alt="" draggable={false} />
              <span>{equipmentTitleI18n(token)}</span>
              <small aria-hidden>{t('div.spent')}</small>
            </div>
          ))
          return [live, ...spentCards]
        })}
      </div>
      <p className="aid__note div-gear-note">
        {t('div.gearNote')}
        {activeTokenId
          ? (() => {
              const selected = equipmentById(activeTokenId)
              return t('div.selected', {
                title: selected ? equipmentTitleI18n(selected) : activeTokenId,
              })
            })()
          : ''}
      </p>
      <div className="div-jump">
        {DIVISION_SHEETS.map((d, i) => (
          <button
            key={d.id}
            type="button"
            className={`nav-btn${i === index ? ' is-active' : ''}`}
            onClick={() => setIndex(i)}
            title={LOCAL_DIV_TITLE[d.id] ? t(LOCAL_DIV_TITLE[d.id]!) : d.title}
          >
            {d.id.replace(/-/g, ' ').slice(0, 12)}
          </button>
        ))}
      </div>
    </section>
  )
}
