import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import {
  ROSTER,
  SIDE_FRAME,
  SIDE_FRAME_SELECTED,
  setUnitStats,
  unitById,
  type Side,
} from '../game/roster'
import { drawCounterStatBadge, drawCounterStats, ensureCounterFont } from '../game/counterFont'
import type { MapData, PlacedUnit } from '../map/model/types'
import { UNIT_DRAG_MIME, beginUnitDrag, endUnitDrag } from '../game/unitDrag'
import { counterSheetHeight } from '../map/view/HexCanvas'
import { characterUnitEffects } from '../game/characters'
import {
  characterBonusI18n,
  characterConditionI18n,
  sideLabelI18n,
  unitAbilityI18n,
  unitAbilityTitleI18n,
  useT,
} from '../i18n'
import { CloseGlyph } from './sheetIcons'

const SIDE_ORDER: readonly Side[] = ['free', 'loyal', 'bears', 'fenrir']

function CounterStatField({
  name,
  face,
  kind,
  value,
  onChange,
}: {
  name: string
  face: 0 | 1
  kind: 'ap' | 'op'
  value: number
  onChange: (value: number) => void
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    let alive = true
    const paint = () => {
      if (!alive) return
      const canvas = canvasRef.current
      const ctx = canvas?.getContext('2d')
      if (!canvas || !ctx) return
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      drawCounterStatBadge(
        ctx,
        canvas.width / 2,
        canvas.height / 2,
        Math.min(canvas.width, canvas.height) - 2,
        value,
        kind === 'ap' ? '#b48885' : '#f3f0c7',
      )
    }
    paint()
    void ensureCounterFont().then(paint)
    return () => {
      alive = false
    }
  }, [kind, value])

  return (
    <label
      className={`unit-tray__stat unit-tray__stat--${kind}${value === 0 ? ' is-zero' : ''}`}
      title={`${kind.toUpperCase()} · saved automatically`}
    >
      <canvas ref={canvasRef} width={128} height={128} aria-hidden="true" />
      <input
        type="number"
        min={0}
        max={9}
        value={value}
        aria-label={`${name}, ${face === 0 ? 'full' : 'reduced'} ${kind.toUpperCase()}`}
        draggable={false}
        onPointerDown={(event) => event.stopPropagation()}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
        onDragStart={(event) => {
          event.preventDefault()
          event.stopPropagation()
        }}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
      />
    </label>
  )
}

/** Cursor ghost matches on-map counter size; the map also snaps a full preview to the hex. */
function makeDragGhost(
  source: HTMLImageElement,
  viewScale: number,
  stats?: { ap: number; op: number },
): { element: HTMLCanvasElement; hotspotX: number; hotspotY: number } | null {
  if (!source.complete || source.naturalWidth <= 0 || source.naturalHeight <= 0) return null
  const sheetH = counterSheetHeight()
  const sheetW = sheetH * (source.naturalWidth / source.naturalHeight)
  const cssH = Math.max(28, Math.round(sheetH * viewScale))
  const cssW = Math.max(20, Math.round(sheetW * viewScale))
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(cssW * dpr))
  canvas.height = Math.max(1, Math.round(cssH * dpr))
  canvas.style.width = `${cssW}px`
  canvas.style.height = `${cssH}px`
  canvas.style.position = 'fixed'
  canvas.style.left = '-9999px'
  canvas.style.top = '0'
  canvas.style.pointerEvents = 'none'
  canvas.style.zIndex = '-1'
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.globalAlpha = 0.9
  ctx.drawImage(source, 0, 0, cssW, cssH)
  if (stats) drawCounterStats(ctx, 0, 0, cssW, cssH, stats.ap, stats.op)
  document.body.appendChild(canvas)
  window.setTimeout(() => canvas.remove(), 0)
  return { element: canvas, hotspotX: cssW / 2, hotspotY: cssH / 2 }
}

function CounterCard({
  unitId,
  map,
  name,
  step,
  selected,
  eliminated,
  viewScale,
  onArm,
  onFlip,
  onStatsChange,
}: {
  unitId: string
  map: MapData
  name: string
  step: 0 | 1
  selected: boolean
  eliminated: boolean
  viewScale: number
  onArm: (id: string, step: 0 | 1) => void
  onFlip: (id: string, next: 0 | 1) => void
  onStatsChange: () => void
}) {
  const t = useT()
  const skipClickRef = useRef(false)
  const flipping = step === 1
  const stats = unitById(unitId)
  const ability = unitAbilityI18n(stats?.perk)
  const abilityTitle = unitAbilityTitleI18n(stats?.perk)
  const characterEffects = characterUnitEffects(map, unitId)
  const frame = stats ? (selected ? SIDE_FRAME_SELECTED[stats.side] : SIDE_FRAME[stats.side]) : null

  function saveStat(face: 0 | 1, kind: 'ap' | 'op', raw: number) {
    const current = unitById(unitId)
    if (!current || !Number.isFinite(raw)) return
    const value = Math.max(0, Math.min(9, Math.round(raw)))
    const ap: [number, number] = [current.ap[0], current.ap[1]]
    const op: [number, number] = [current.op[0], current.op[1]]
    if (kind === 'ap') ap[face] = value
    else op[face] = value
    setUnitStats(unitId, { ap, op })
    onStatsChange()
  }

  function statInput(face: 0 | 1, kind: 'ap' | 'op') {
    const value = stats?.[kind][face] ?? 0
    return (
      <CounterStatField
        name={name}
        face={face}
        kind={kind}
        value={value}
        onChange={(next) => saveStat(face, kind, next)}
      />
    )
  }

  return (
    <div
      role="button"
      tabIndex={eliminated ? -1 : 0}
      draggable={!eliminated}
      className={`unit-tray__card${selected ? ' is-active' : ''}${flipping ? ' is-flipped' : ''}${eliminated ? ' is-eliminated' : ''}`}
      style={
        frame
          ? ({
              '--chip-frame-idle': frame.stroke,
              '--chip-frame-hot': frame.stroke,
              '--chip-frame-selected': frame.stroke,
              '--chip-card-edge': frame.edge,
              '--chip-frame-edge': frame.edge,
              '--chip-frame-edge-hot': frame.edge,
              '--chip-frame-edge-selected': frame.edge,
            } as CSSProperties)
          : undefined
      }
      title={
        eliminated
          ? t('tray.eliminated', { name })
          : `${t('tray.dragPlace', { name })}${abilityTitle ? `\n${abilityTitle}` : ''}${
              characterEffects.length
                ? `\n${characterEffects.map((effect) => `${effect.name}: ${characterBonusI18n(effect.characterId)} ${characterConditionI18n(effect.characterId)}`).join('\n')}`
                : ''
            }`
      }
      aria-label={`${name}, ${eliminated ? t('tray.eliminatedShort') : step === 0 ? t('tray.fullFace') : t('tray.reducedFace')}${ability ? `, ${ability.badge}, ${ability.name}` : ''}${characterEffects.map((effect) => `, ${effect.name}, ${effect.badge}`).join('')}`}
      onClick={() => {
        if (eliminated) return
        if (skipClickRef.current) {
          skipClickRef.current = false
          return
        }
        onArm(unitId, step)
      }}
      onKeyDown={(e) => {
        if (eliminated) return
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onArm(unitId, step)
        }
      }}
      onDragStart={(e) => {
        if (eliminated) {
          e.preventDefault()
          return
        }
        skipClickRef.current = true
        onArm(unitId, step)
        beginUnitDrag({ id: unitId, step })
        const payload = JSON.stringify({ id: unitId, step })
        e.dataTransfer.setData(UNIT_DRAG_MIME, payload)
        e.dataTransfer.setData('text/plain', payload)
        e.dataTransfer.effectAllowed = 'copyMove'
        const art = e.currentTarget.querySelector<HTMLImageElement>(
          step === 0 ? '.unit-tray__face--full .unit-tray__art' : '.unit-tray__face--reduced .unit-tray__art',
        )
        if (art) {
          const ghost = makeDragGhost(
            art,
            viewScale,
            stats ? { ap: stats.ap[step], op: stats.op[step] } : undefined,
          )
          if (ghost) e.dataTransfer.setDragImage(ghost.element, ghost.hotspotX, ghost.hotspotY)
          else e.dataTransfer.setDragImage(art, art.clientWidth / 2, art.clientHeight / 2)
        }
      }}
      onDragEnd={() => {
        endUnitDrag()
        window.setTimeout(() => {
          skipClickRef.current = false
        }, 0)
      }}
    >
      <button
        type="button"
        className="unit-tray__turn"
        title={step === 0 ? 'Show reduced face' : 'Show full face'}
        aria-label={step === 0 ? 'Flip to reduced face' : 'Flip to full face'}
        disabled={eliminated}
        draggable={false}
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          e.preventDefault()
          const next: 0 | 1 = step === 0 ? 1 : 0
          onFlip(unitId, next)
          onArm(unitId, next)
          e.currentTarget.blur()
        }}
      >
        ↺
      </button>
      <div className="unit-tray__flipper">
        <div className="unit-tray__face unit-tray__face--full">
          <img className="unit-tray__art" src={`/units/${unitId}-0.webp`} alt="" draggable={false} />
          {statInput(0, 'ap')}
          {statInput(0, 'op')}
        </div>
        <div className="unit-tray__face unit-tray__face--reduced">
          <img className="unit-tray__art" src={`/units/${unitId}-1.webp`} alt="" draggable={false} />
          {statInput(1, 'ap')}
          {statInput(1, 'op')}
        </div>
      </div>
    </div>
  )
}

export function UnitTray({
  map,
  units,
  eliminated,
  armedId,
  armedStep,
  onArm,
  onSetStep,
  onRemove,
  onStatsChange,
  viewScale = 1,
}: {
  map: MapData
  units: readonly PlacedUnit[]
  eliminated: readonly string[]
  armedId: string | null
  armedStep: 0 | 1
  onArm: (id: string, step?: 0 | 1) => void
  onSetStep: (id: string, step: 0 | 1) => void
  onRemove: (id: string) => void
  onStatsChange: () => void
  viewScale?: number
}) {
  const t = useT()
  const placed = useMemo(() => new Map(units.map((unit) => [unit.id, unit])), [units])
  const lost = useMemo(() => new Set(eliminated), [eliminated])
  const armed = armedId ? unitById(armedId) : undefined
  const armedWhere = armedId ? placed.get(armedId) : undefined
  const armedAbility = unitAbilityI18n(armed?.perk)
  const armedCharacterEffects = armedId ? characterUnitEffects(map, armedId) : []
  const [side, setSide] = useState<Side>(() => armed?.side ?? 'free')
  const [faces, setFaces] = useState<Record<string, 0 | 1>>({})

  // When a counter is taken off the map, put it back in this faction list.
  const placedRef = useRef(placed)
  useEffect(() => {
    for (const id of placedRef.current.keys()) {
      if (placed.has(id)) continue
      const def = unitById(id)
      if (def) setSide(def.side)
      if (id === armedId) {
        setFaces((prev) => ({ ...prev, [id]: armedStep }))
      }
    }
    placedRef.current = placed
  }, [armedId, armedStep, placed])

  // Map click selects a placed unit — jump the tray to that faction.
  useEffect(() => {
    if (armed) setSide(armed.side)
  }, [armed, armedId])

  const roster = useMemo(
    () => ROSTER.filter((unit) => unit.side === side && !placed.has(unit.id)),
    [placed, side],
  )
  const formations = useMemo(() => {
    const order: string[] = []
    const buckets = new Map<string, typeof roster>()
    for (const unit of roster) {
      if (!buckets.has(unit.formation)) {
        buckets.set(unit.formation, [])
        order.push(unit.formation)
      }
      buckets.get(unit.formation)!.push(unit)
    }
    return order.map((name) => ({ name, units: buckets.get(name)! }))
  }, [roster])

  function faceOf(id: string): 0 | 1 {
    if (id === armedId) return armedStep
    return faces[id] ?? 0
  }

  return (
    <div className="unit-tray">
      <div className="unit-tray__factions" role="tablist" aria-label="Faction">
        {SIDE_ORDER.map((id) => {
          const total = ROSTER.filter((unit) => unit.side === id).length
          const left = ROSTER.filter((unit) => unit.side === id && !placed.has(unit.id) && !lost.has(unit.id)).length
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={side === id}
              className={`unit-tray__faction unit-tray__faction--${id}${side === id ? ' is-active' : ''}`}
              onClick={() => setSide(id)}
            >
              <span className="unit-tray__faction-name">{sideLabelI18n(id)}</span>
              <span className="unit-tray__faction-count">
                {left}/{total}
              </span>
            </button>
          )
        })}
      </div>

      {armed ? (
        <div className="unit-tray__toolbar">
          <img
            className="unit-tray__toolbar-art"
            src={`/units/${armedId}-${armedStep}.webp`}
            alt=""
            draggable={false}
          />
          <span className="unit-tray__toolbar-copy">
            <span className="unit-tray__toolbar-label">
              {armed.badge} {armed.name}
              {armedStep === 1 ? t('tray.reduced') : ''}
              {armedWhere ? ` · ${armedWhere.q},${armedWhere.r}` : t('tray.readyPlace')}
            </span>
            {armedAbility ? (
              <span className="unit-tray__ability-detail">
                <strong>
                  <b>{armedAbility.badge}</b>
                  {armedAbility.name}
                </strong>
                <span>{armedAbility.effect}</span>
                <span><em>{t('char.when')}</em> {armedAbility.condition}</span>
                <span><em>{t('tray.cost')}</em> {armedAbility.cost} · {t('tray.rulesPp', { pages: armedAbility.pages })}</span>
              </span>
            ) : null}
            {armedCharacterEffects.map((effect) => (
              <span key={effect.characterId} className="unit-tray__ability-detail unit-tray__ability-detail--character">
                <strong>
                  <b>{effect.active === true ? '★' : '☆'} {effect.badge}</b>
                  {effect.name}
                </strong>
                <span>{characterBonusI18n(effect.characterId)}</span>
                <span><em>{t('char.when')}</em> {characterConditionI18n(effect.characterId)}</span>
                <span>
                  {effect.active === true
                    ? t('char.activeNow')
                    : effect.active === false
                      ? t('char.activeNo')
                      : t('char.activeLater')}
                  {' · '}{t('char.rulesPages')}
                </span>
              </span>
            ))}
          </span>
          {armedWhere ? (
            <button
              type="button"
              className="unit-tray__toolbar-remove"
              title={t('tray.removeMap')}
              aria-label={t('tray.removeAria', { badge: armed.badge })}
              onClick={() => armedId && onRemove(armedId)}
            >
              <CloseGlyph size={11} />
            </button>
          ) : null}
        </div>
      ) : (
        <p className="nav-menu__hint">
          {t('tray.hint')}
        </p>
      )}

      <div className="unit-tray__list" role="tabpanel">
        {formations.length === 0 ? (
          <p className="nav-menu__hint">All counters of this faction are on the map.</p>
        ) : (
          formations.map((group) => (
            <section key={group.name} className="unit-tray__formation">
              <h3 className="unit-tray__side">{group.name}</h3>
              <div className="unit-tray__grid">
                {group.units.map((unit) => {
                  const step = faceOf(unit.id)
                  return (
                    <CounterCard
                      key={unit.id}
                      unitId={unit.id}
                      map={map}
                      name={`${unit.badge} ${unit.name}`}
                      step={step}
                      selected={unit.id === armedId}
                      eliminated={lost.has(unit.id)}
                      viewScale={viewScale}
                      onArm={(id, nextStep) => {
                        setSide(unit.side)
                        onArm(id, nextStep)
                      }}
                      onFlip={(id, next) => {
                        setFaces((prev) => ({ ...prev, [id]: next }))
                        onSetStep(id, next)
                      }}
                      onStatsChange={onStatsChange}
                    />
                  )
                })}
              </div>
            </section>
          ))
        )}
      </div>
    </div>
  )
}
