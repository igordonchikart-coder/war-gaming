import { useEffect, useMemo, useRef, useState } from 'react'
import { ROSTER, SIDE_LABELS, setUnitStats, unitById, type Side } from '../game/roster'
import { drawCounterStatBadge, drawCounterStats, ensureCounterFont } from '../game/counterFont'
import type { PlacedUnit } from '../map/model/types'
import { UNIT_DRAG_MIME, beginUnitDrag, endUnitDrag } from '../game/unitDrag'
import { counterSheetHeight } from '../map/view/HexCanvas'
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
  name,
  step,
  selected,
  viewScale,
  onArm,
  onFlip,
  onStatsChange,
}: {
  unitId: string
  name: string
  step: 0 | 1
  selected: boolean
  viewScale: number
  onArm: (id: string, step: 0 | 1) => void
  onFlip: (id: string, next: 0 | 1) => void
  onStatsChange: () => void
}) {
  const skipClickRef = useRef(false)
  const flipping = step === 1
  const stats = unitById(unitId)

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
      tabIndex={0}
      draggable
      className={`unit-tray__card${selected ? ' is-active' : ''}${flipping ? ' is-flipped' : ''}`}
      title={`${name} — drag onto a hex to place`}
      aria-label={`${name}, ${step === 0 ? 'full face' : 'reduced'}`}
      onClick={() => {
        if (skipClickRef.current) {
          skipClickRef.current = false
          return
        }
        onArm(unitId, step)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onArm(unitId, step)
        }
      }}
      onDragStart={(e) => {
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
  units,
  armedId,
  armedStep,
  onArm,
  onSetStep,
  onRemove,
  onStatsChange,
  viewScale = 1,
}: {
  units: readonly PlacedUnit[]
  armedId: string | null
  armedStep: 0 | 1
  onArm: (id: string, step?: 0 | 1) => void
  onSetStep: (id: string, step: 0 | 1) => void
  onRemove: (id: string) => void
  onStatsChange: () => void
  viewScale?: number
}) {
  const placed = useMemo(() => new Map(units.map((unit) => [unit.id, unit])), [units])
  const armed = armedId ? unitById(armedId) : undefined
  const armedWhere = armedId ? placed.get(armedId) : undefined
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
          const left = ROSTER.filter((unit) => unit.side === id && !placed.has(unit.id)).length
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={side === id}
              className={`unit-tray__faction unit-tray__faction--${id}${side === id ? ' is-active' : ''}`}
              onClick={() => setSide(id)}
            >
              <span className="unit-tray__faction-name">{SIDE_LABELS[id]}</span>
              <span className="unit-tray__faction-count">
                {left}/{total}
              </span>
            </button>
          )
        })}
      </div>

      {armedWhere ? (
        <div className="unit-tray__toolbar">
          <img
            className="unit-tray__toolbar-art"
            src={`/units/${armedId}-${armedStep}.webp`}
            alt=""
            draggable={false}
          />
          <span className="unit-tray__toolbar-label">
            {armed?.badge} {armed?.name}
            {armedStep === 1 ? ', reduced' : ''} · {armedWhere.q},{armedWhere.r}
          </span>
          <button
            type="button"
            className="unit-tray__toolbar-remove"
            title="Remove from map"
            aria-label={`Remove ${armed?.badge ?? 'counter'} from map`}
            onClick={() => armedId && onRemove(armedId)}
          >
            <CloseGlyph size={11} />
          </button>
        </div>
      ) : (
        <p className="nav-menu__hint">
          Drag onto a hex to place. Click a counter on the map to select it, then × to take it off. ↺ flips the
          face.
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
                      name={`${unit.badge} ${unit.name}`}
                      step={step}
                      selected={unit.id === armedId}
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
