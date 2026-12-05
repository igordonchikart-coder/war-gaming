import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { combatAbilityOffers, defaultAbilityUses, type AbilityOffer } from '../game/abilities'
import {
  defaultAeVictim,
  committedAttackerIds,
  eligibleAttackers,
  hexIsRuined,
  legalRetreatHexes,
  peekCombatResult,
  planCombat,
  resolveCombat,
  setAttackParticipants,
  suggestRetreat,
  unitAp,
  type CombatPlan,
  type CombatPlanError,
  type RetreatHex,
} from '../game/combat'
import { casualtiesAfterResolve } from '../game/combatFx'
import { pendingAttacks } from '../game/procedures'
import { unitById } from '../game/roster'
import { activeSideOf, sideLabel, turnPhaseOf } from '../game/turn'
import type { CrtResult } from '../game/tables'
import { getTerrain, placedUnit, unitOnHex } from '../map/model/map'
import type { MapData, MapToken, PlacedUnit } from '../map/model/types'
import type { CasualtyAnim, CombatMapOverlay } from '../map/view/HexCanvas'
import { terrainLabelI18n, useT } from '../i18n'
import type { MessageKey } from '../i18n'
import { CloseGlyph } from './sheetIcons'

interface CombatSheetProps {
  map: MapData
  onMap: (next: MapData) => void
  onStatus: (text: string) => void
  onOverlay?: (overlay: CombatMapOverlay | null) => void
  /**
   * Register a map-click handler for retreat hexes (outcome phase).
   * Returns true when the click was consumed.
   */
  onMapHexPick?: (handler: ((q: number, r: number) => boolean) | null) => void
  /**
   * Staged combat apply: parent plays casualty FX on the fight hex, marches
   * retreats, then optional advance — instead of teleporting the map in one snap.
   */
  onCombatResolved?: (payload: {
    before: MapData
    after: MapData
    hits: CasualtyAnim[]
    notes: string[]
    advance: { id: string; q: number; r: number } | null
    /** Last pending attack — parent ends the side turn after FX. */
    endTurn?: boolean
  }) => void
  /** Drop all Attack marks and pass play (illegal / unwanted declarations). */
  onSkipCombat?: () => void
  onClose: () => void
}

type Phase =
  | { kind: 'setup'; tokenId: string }
  | { kind: 'outcome'; tokenId: string; plan: CombatPlan; die: number; result: CrtResult }

const RESULT_TONE: Record<CrtResult, 'danger' | 'warning' | 'neutral' | 'success'> = {
  AE: 'danger',
  AR: 'warning',
  NE: 'neutral',
  DR: 'success',
  DE: 'danger',
}

function resultCopy(result: CrtResult, t: (key: MessageKey, vars?: Record<string, string | number>) => string) {
  return {
    title: t(`combat.result.${result}` as MessageKey),
    detail: t(`combat.result.${result}.detail` as MessageKey),
    tone: RESULT_TONE[result],
  }
}

/** One CRT damage step destroys a regiment that is already on its reduced face. */
function isLethalDamage(unit: PlacedUnit | null | undefined): boolean {
  return !!unit && unit.step === 1
}

function errorCopy(error: CombatPlanError, t: (key: MessageKey, vars?: Record<string, string | number>) => string) {
  return t(`combat.error.${error}` as MessageKey)
}

function labelUnit(id: string): string {
  const def = unitById(id)
  return def ? `${def.badge} ${def.name}` : id
}

function defenderTerrainNote(
  map: MapData,
  unit: PlacedUnit,
  t: ReturnType<typeof useT>,
): string | null {
  const terrain = getTerrain(map, unit.q, unit.r)
  if (terrain === 'town') {
    return hexIsRuined(map, unit.q, unit.r) ? t('combat.cityRuinedBadge') : t('combat.townBadge')
  }
  if (terrain === 'forest') return t('combat.forestBadge')
  return null
}

function CombatUnitCard({
  unit,
  selected = false,
  target = false,
  disabled = false,
  note,
  onClick,
}: {
  unit: PlacedUnit
  selected?: boolean
  target?: boolean
  disabled?: boolean
  note?: string | null
  onClick?: () => void
}) {
  const def = unitById(unit.id)
  const className = [
    'combat-unit-card',
    `combat-unit-card--${def?.side ?? 'free'}`,
    selected ? 'is-selected' : '',
    target ? 'is-target' : '',
  ].filter(Boolean).join(' ')
  const contents = (
    <>
      <img src={`/units/${unit.id}-${unit.step}.webp`} alt="" draggable={false} />
      <span className="combat-unit-card__body">
        <strong>{labelUnit(unit.id)}</strong>
        <small>{def?.formation ?? 'Regiment'} · hex {unit.q},{unit.r}</small>
        {note ? <em className="combat-unit-card__note">{note}</em> : null}
      </span>
      <span className="combat-unit-card__ap"><b>{unitAp(unit)}</b><small>AP</small></span>
      {selected ? <span className="combat-unit-card__check" aria-hidden>✓</span> : null}
    </>
  )
  if (!onClick) return <div className={className}>{contents}</div>
  return (
    <button type="button" className={className} aria-pressed={selected} disabled={disabled} onClick={onClick}>
      {contents}
    </button>
  )
}

function RetreatChoice({ map, hex, selected, onClick }: {
  map: MapData
  hex: RetreatHex
  selected: boolean
  onClick: () => void
}) {
  const t = useT()
  const terrain = getTerrain(map, hex.q, hex.r) ?? 'field'
  return (
    <button
      type="button"
      className={`combat-retreat-card${selected ? ' is-selected' : ''}${hex.riverDamage ? ' has-danger' : ''}`}
      onClick={onClick}
    >
      <img src={`/terrain/${terrain}.webp?v=3`} alt="" draggable={false} />
      <span>
        <strong>{terrainLabelI18n(terrain)}</strong>
        <small>
          Hex {hex.q},{hex.r}
          {hex.via ? ` · via ${hex.via.q},${hex.via.r}` : ''}
        </small>
        {hex.riverDamage || selected ? (
          <span className="combat-retreat-card__flags">
            {hex.riverDamage ? <b className="combat-retreat-card__danger">{t('combat.riverDamage')}</b> : null}
            {selected ? <b className="combat-retreat-card__selected">{t('combat.selected')}</b> : null}
          </span>
        ) : null}
      </span>
    </button>
  )
}

function CombatSteps({ outcome }: { outcome: boolean }) {
  const t = useT()
  const labels = [t('combat.stepTarget'), t('combat.stepForces'), t('combat.stepD6'), t('combat.stepResult')]
  return (
    <ol className="combat-steps" aria-label={t('combat.aria')}>
      {labels.map((label, index) => {
        const number = index + 1
        const complete = outcome ? number < 4 : number === 1
        const current = outcome ? number === 4 : number === 2
        return (
          <li key={label} className={`${complete ? 'is-complete' : ''}${current ? ' is-current' : ''}`}>
            <span>{complete ? '✓' : number}</span><small>{label}</small>
          </li>
        )
      })}
    </ol>
  )
}

export function CombatSheet({
  map,
  onMap,
  onStatus,
  onOverlay,
  onMapHexPick,
  onCombatResolved,
  onSkipCombat,
  onClose,
}: CombatSheetProps) {
  const t = useT()
  const attacks = pendingAttacks(map)
  const [phase, setPhase] = useState<Phase | null>(null)
  const [dieFace, setDieFace] = useState(1)
  /** Face shown while the combat die is spinning. */
  const [spinFace, setSpinFace] = useState<number | null>(null)
  const [rolling, setRolling] = useState(false)
  const rollTimerRef = useRef<number | null>(null)
  const [aeVictimId, setAeVictimId] = useState<string | null>(null)
  const [advanceId, setAdvanceId] = useState<string | null>(null)
  const [noAdvance, setNoAdvance] = useState(false)
  const [retreats, setRetreats] = useState<Record<string, { q: number; r: number }>>({})
  const [abilityKeys, setAbilityKeys] = useState<string[]>([])

  const clearRollSpin = useCallback(() => {
    if (rollTimerRef.current != null) {
      window.clearTimeout(rollTimerRef.current)
      rollTimerRef.current = null
    }
    setRolling(false)
    setSpinFace(null)
  }, [])

  useEffect(() => () => clearRollSpin(), [clearRollSpin])

  useEffect(() => {
    if (attacks.length === 0) return setPhase(null)
    setPhase((prev) => prev && attacks.some((attack) => attack.id === prev.tokenId)
      ? prev
      : { kind: 'setup', tokenId: attacks[0]!.id })
  }, [attacks])

  // Empty “All attacks resolved / No declared attacks” panel is useless — close it.
  useEffect(() => {
    if (attacks.length === 0) onClose()
  }, [attacks.length, onClose])

  const token: MapToken | null = phase ? attacks.find((attack) => attack.id === phase.tokenId) ?? null : null
  const defender = token ? unitOnHex(map, token.q, token.r) : null
  const phasing = activeSideOf(map)
  const turnPhase = turnPhaseOf(map)
  const committedElsewhere = useMemo(() => committedAttackerIds(map, token?.id), [map, token?.id])
  const candidates = useMemo(
    () => defender
      ? eligibleAttackers(map, defender, phasing).filter((unit) => !committedElsewhere.has(unit.id))
      : [],
    [map, defender, phasing, committedElsewhere],
  )
  const selectedIds = useMemo(() => {
    if (!token || !defender) return []
    if (token.attackerIds == null) return candidates.map((candidate) => candidate.id)
    return token.attackerIds.filter(
      (id) => !committedElsewhere.has(id) && (candidates.some((candidate) => candidate.id === id) || placedUnit(map, id)),
    )
  }, [token, defender, candidates, committedElsewhere, map])
  const abilityOffers: AbilityOffer[] = useMemo(
    () => defender && selectedIds.length ? combatAbilityOffers(map, defender, selectedIds) : [],
    [map, defender, selectedIds],
  )
  /** Re-seed ability toggles only when the fight / attacker set changes — keep player picks. */
  const fightAbilityKey = defender && selectedIds.length
    ? `${defender.id}:${[...selectedIds].sort().join(',')}`
    : ''

  useEffect(() => {
    if (!fightAbilityKey || !defender || !selectedIds.length) {
      setAbilityKeys([])
      return
    }
    setAbilityKeys(defaultAbilityUses(map, defender, selectedIds).map((use) => use.key))
    // map is read once per fight seed; later map ticks must not yank toggles (e.g. 20 mm opt-in).
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional
  }, [fightAbilityKey])

  const setupPlan = useMemo(() => {
    if (!defender || !selectedIds.length) return null
    return planCombat(map, defender, selectedIds, abilityKeys.map((key) => ({ key })))
  }, [map, defender, selectedIds, abilityKeys])

  // Seed best retreats once per outcome — do not wipe a manual pick on later map ticks.
  useEffect(() => {
    if (phase?.kind !== 'outcome') return
    const victim = defaultAeVictim(map, phase.plan.attackerIds)
    setAeVictimId(victim)
    setAdvanceId(phase.plan.attackerIds[0] ?? null)
    setNoAdvance(false)
    const next: Record<string, { q: number; r: number }> = {}
    const attackers = phase.plan.attackerIds
      .map((id) => placedUnit(map, id))
      .filter((unit): unit is PlacedUnit => !!unit)
    const def = placedUnit(map, phase.plan.defenderId)
    if (phase.result === 'AR' || phase.result === 'AE') {
      for (const unit of attackers) {
        // AE casualty already on the reduced face is destroyed — no retreat for them.
        if (phase.result === 'AE' && victim === unit.id && isLethalDamage(unit)) continue
        const suggestion = suggestRetreat(map, unit, def ? [def] : [])
        if (suggestion) next[unit.id] = { q: suggestion.q, r: suggestion.r }
      }
    } else if (def && phase.result === 'DR') {
      const suggestion = suggestRetreat(map, def, attackers)
      if (suggestion) next[def.id] = { q: suggestion.q, r: suggestion.r }
    } else if (def && phase.result === 'DE' && !isLethalDamage(def)) {
      const suggestion = suggestRetreat(map, def, attackers)
      if (suggestion) next[def.id] = { q: suggestion.q, r: suggestion.r }
    }
    setRetreats(next)
    // Only when this CRT outcome opens (token + die + result).
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional
  }, [
    phase?.kind === 'outcome' ? phase.tokenId : null,
    phase?.kind === 'outcome' ? phase.die : null,
    phase?.kind === 'outcome' ? phase.result : null,
  ])

  const combatOverlay = useMemo<CombatMapOverlay | null>(() => {
    if (!token || !defender) return null
    const attackers = selectedIds.map((id) => placedUnit(map, id)).filter((unit): unit is PlacedUnit => !!unit)
    const byHex = new Map<string, { q: number; r: number; riverDamage?: boolean; unitIds: string[] }>()
    const addOptions = (unitId: string, hexes: RetreatHex[]) => {
      for (const hex of hexes) {
        const key = `${hex.q},${hex.r}`
        const row = byHex.get(key)
        if (row) {
          if (!row.unitIds.includes(unitId)) row.unitIds.push(unitId)
          if (hex.riverDamage) row.riverDamage = true
        } else {
          byHex.set(key, {
            q: hex.q,
            r: hex.r,
            riverDamage: hex.riverDamage,
            unitIds: [unitId],
          })
        }
      }
    }
    if (phase?.kind === 'outcome') {
      if (phase.result === 'AR' || phase.result === 'AE') {
        for (const id of phase.plan.attackerIds) {
          const unit = placedUnit(map, id)
          if (!unit) continue
          if (phase.result === 'AE' && aeVictimId === id && isLethalDamage(unit)) continue
          addOptions(id, legalRetreatHexes(map, unit, new Set(phase.plan.attackerIds)))
        }
      } else if (phase.result === 'DR') {
        const unit = placedUnit(map, phase.plan.defenderId)
        if (unit) addOptions(unit.id, legalRetreatHexes(map, unit, new Set([unit.id])))
      } else if (phase.result === 'DE') {
        const unit = placedUnit(map, phase.plan.defenderId)
        // Reduced defender is destroyed by DE — no retreat paths.
        if (unit && !isLethalDamage(unit)) {
          addOptions(unit.id, legalRetreatHexes(map, unit, new Set([unit.id])))
        }
      }
    }
    return {
      target: { q: token.q, r: token.r },
      attackers: attackers.map((unit) => ({ q: unit.q, r: unit.r })),
      retreatHexes: [...byHex.values()],
      selectedRetreats: Object.values(retreats),
      phase: phase?.kind === 'outcome' ? 'outcome' : 'setup',
    }
  }, [token, defender, selectedIds, map, phase, retreats, aeVictimId])

  useEffect(() => { onOverlay?.(combatOverlay) }, [combatOverlay, onOverlay])
  useEffect(() => () => onOverlay?.(null), [onOverlay])

  useEffect(() => {
    if (!onMapHexPick) return
    onMapHexPick((q, r) => {
      if (phase?.kind !== 'outcome' || !combatOverlay) return false
      const hex = combatOverlay.retreatHexes.find((cell) => cell.q === q && cell.r === r)
      if (!hex?.unitIds.length) return false
      // Prefer a unit that has not picked yet, else the first owner of this hex.
      const unitId =
        hex.unitIds.find((id) => {
          const picked = retreats[id]
          return !picked || picked.q !== q || picked.r !== r
        }) ?? hex.unitIds[0]!
      setRetreats((prev) => ({ ...prev, [unitId]: { q, r } }))
      onStatus(`Retreat · ${labelUnit(unitId)} → ${q},${r}`)
      return true
    })
    return () => onMapHexPick(null)
  }, [combatOverlay, onMapHexPick, onStatus, phase, retreats])

  function toggleAttacker(id: string) {
    if (!token || !defender) return
    const selected = new Set(selectedIds)
    if (selected.has(id)) selected.delete(id)
    else selected.add(id)
    onMap(setAttackParticipants(map, token.id, [...selected]))
  }

  function resolveWithDie(die: number) {
    if (!defender || !setupPlan || 'error' in setupPlan || !token) return
    const result = peekCombatResult(setupPlan, die)
    if (!result) return onStatus('Illegal odds — cannot resolve')
    clearRollSpin()
    setDieFace(die)
    setPhase({ kind: 'outcome', tokenId: token.id, plan: setupPlan, die, result })
    onStatus(`Combat · rolled D${die} · ${result}`)
  }

  /** Animated random roll — lands on a face, then opens the outcome. */
  function startRoll(forced?: number) {
    if (rolling) return
    if (!defender || !setupPlan || 'error' in setupPlan || !token) return
    if (turnPhase !== 'combat') return
    const final = forced ?? 1 + Math.floor(Math.random() * 6)
    clearRollSpin()
    setRolling(true)
    setSpinFace(1 + Math.floor(Math.random() * 6))
    onStatus('Combat · rolling…')
    let step = 0
    const total = 14
    const tick = () => {
      step += 1
      if (step >= total) {
        rollTimerRef.current = null
        setSpinFace(final)
        setDieFace(final)
        setRolling(false)
        // Brief hold on the landed face, then open the result panel.
        rollTimerRef.current = window.setTimeout(() => {
          rollTimerRef.current = null
          setSpinFace(null)
          resolveWithDie(final)
        }, 280)
        return
      }
      setSpinFace(step === total - 1 ? final : 1 + Math.floor(Math.random() * 6))
      rollTimerRef.current = window.setTimeout(tick, 36 + step * 14)
    }
    rollTimerRef.current = window.setTimeout(tick, 40)
  }

  /** Fill any missing retreats with the engine default (suggestRetreat). */
  function retreatsWithDefaults(): Record<string, { q: number; r: number }> {
    if (phase?.kind !== 'outcome') return retreats
    const next = { ...retreats }
    const attackers = phase.plan.attackerIds
      .map((id) => placedUnit(map, id))
      .filter((unit): unit is PlacedUnit => !!unit)
    const def = placedUnit(map, phase.plan.defenderId)
    const fill = (unit: PlacedUnit, blockers: PlacedUnit[]) => {
      if (next[unit.id]) return
      const suggestion = suggestRetreat(map, unit, blockers)
      if (suggestion) next[unit.id] = { q: suggestion.q, r: suggestion.r }
    }
    if (phase.result === 'AR' || phase.result === 'AE') {
      for (const unit of attackers) {
        if (phase.result === 'AE' && aeVictimId === unit.id && isLethalDamage(unit)) continue
        fill(unit, def ? [def] : [])
      }
    } else if (def && (phase.result === 'DR' || (phase.result === 'DE' && !isLethalDamage(def)))) {
      fill(def, attackers)
    }
    return next
  }

  function applyOutcome() {
    if (phase?.kind !== 'outcome' || rolling) return
    const before = map
    const finalRetreats = retreatsWithDefaults()
    if (finalRetreats !== retreats) setRetreats(finalRetreats)
    const wantAdvance =
      (phase.result === 'DR' || phase.result === 'DE') && !noAdvance && advanceId
        ? advanceId
        : null
    // Resolve without advance first — winner must not pop onto the hex during the loss FX.
    const resolved = resolveCombat(map, phase.plan, phase.die, {
      aeVictimId: phase.result === 'AE' ? aeVictimId ?? undefined : undefined,
      advanceId: null,
      retreats: finalRetreats,
    })
    const hits = casualtiesAfterResolve(before, resolved.map)
    const left = pendingAttacks(resolved.map)
    // Staged presentation: parent keeps fighters on the battle hex for FX, then marches retreats.
    onCombatResolved?.({
      before,
      after: resolved.map,
      hits,
      notes: resolved.notes,
      advance: wantAdvance
        ? { id: wantAdvance, q: phase.plan.defenderQ, r: phase.plan.defenderR }
        : null,
      endTurn: left.length === 0,
    })
    onStatus(`Combat · ${resolved.notes.join(' · ')}`)
    if (left.length) {
      setPhase({ kind: 'setup', tokenId: left[0]!.id })
      return
    }
    // Last attack done — close the panel; turn passes after FX.
    setPhase(null)
    onClose()
  }

  // Space must see the latest retreats / advance picks — not the outcome-phase snapshot.
  const applyOutcomeRef = useRef(applyOutcome)
  applyOutcomeRef.current = applyOutcome
  const startRollRef = useRef(startRoll)
  startRollRef.current = startRoll

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.code !== 'Space' && e.key !== 'n' && e.key !== 'N') return
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
      const target = e.target
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      if (rolling) {
        e.preventDefault()
        return
      }
      if (phase?.kind === 'outcome') {
        e.preventDefault()
        applyOutcomeRef.current()
        return
      }
      if (
        phase?.kind === 'setup' &&
        turnPhase === 'combat' &&
        setupPlan &&
        !('error' in setupPlan)
      ) {
        e.preventDefault()
        startRollRef.current()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [phase, rolling, setupPlan, turnPhase])

  function retreatOptionsFor(unit: PlacedUnit, blockers: string[]): RetreatHex[] {
    return legalRetreatHexes(map, unit, new Set(blockers))
  }

  const liveDieFace = spinFace ?? (phase?.kind === 'outcome' ? phase.die : dieFace)

  if (!attacks.length) return null

  return (
    <section className="aid aid--combat" aria-label={t('combat.aria')}>
      <header className="aid__head combat-head">
        <div><span className="combat-kicker">{t('combat.kicker')}</span><h2 className="aid__title">{t('combat.title')}</h2></div>
        <span className="combat-head__count">{t('combat.pending', { n: attacks.length })}</span>
        <button type="button" className="aid__close" onClick={onClose} aria-label={t('combat.close')}><CloseGlyph size={10} /></button>
      </header>
      <CombatSteps outcome={phase?.kind === 'outcome'} />

      {turnPhase === 'declaration' ? (
        <div className="combat-phase-note">
          <div><b>{t('combat.declareFirst')}</b><span>{t('combat.declareFirstDetail')}</span></div>
          <button type="button" onClick={onClose}>{t('combat.continueMap')}</button>
        </div>
      ) : null}

      {attacks.length > 1 ? (
        <div className="combat-attacks" aria-label={t('combat.declared')}>
          {attacks.map((attack, index) => {
            const def = unitOnHex(map, attack.q, attack.r)
            return (
              <button key={attack.id} type="button" className={`combat-attack-tab${phase?.tokenId === attack.id ? ' is-active' : ''}`} onClick={() => setPhase({ kind: 'setup', tokenId: attack.id })}>
                <span>{index + 1}</span>{def ? <img src={`/units/${def.id}-${def.step}.webp`} alt="" /> : null}<b>{def ? labelUnit(def.id) : `Hex ${attack.q},${attack.r}`}</b>
              </button>
            )
          })}
        </div>
      ) : null}

      {defender ? (
        <section className="combat-target">
          <span className="combat-section__eyebrow">{t('combat.target', { side: sideLabel(unitById(defender.id)?.side ?? phasing) })}</span>
          <CombatUnitCard unit={defender} target note={defenderTerrainNote(map, defender, t)} />
        </section>
      ) : null}

      {phase?.kind === 'setup' && defender ? (
        <>
          <section className="combat-section">
            <div className="combat-section__heading"><div><span className="combat-section__eyebrow">{t('combat.step2')}</span><h3>{t('combat.attackers')}</h3></div><b>{selectedIds.length}/{candidates.length}</b></div>
            <p className="combat-message">{t('combat.attackersHint')}</p>
            <div className="combat-unit-list">
              {candidates.map((unit) => <CombatUnitCard key={unit.id} unit={unit} selected={selectedIds.includes(unit.id)} disabled={unit.attacked} onClick={() => toggleAttacker(unit.id)} />)}
            </div>
            {!candidates.length ? <p className="combat-message is-danger">{t('combat.noAttackers')}</p> : null}
            {!selectedIds.length && candidates.length ? (
              <p className="combat-message is-danger">{t('combat.keepOne')}</p>
            ) : null}
          </section>

          {abilityOffers.length ? (
            <section className="combat-section">
              <div className="combat-section__heading"><div><span className="combat-section__eyebrow">{t('combat.optionalSupport')}</span><h3>{t('combat.abilities')}</h3></div></div>
              <p className="combat-message">{t('combat.abilitiesHint')}</p>
              <div className="combat-ability-list">
                {abilityOffers.map((offer) => {
                  const ready = offer.eligible && offer.hasAmmo
                  const on = abilityKeys.includes(offer.key)
                  const ammoNote = offer.ammoKind === 'ammo-20'
                    ? (on ? t('combat.spends20') : t('combat.keep20'))
                    : t('combat.spends', { kind: offer.ammoKind })
                  return (
                    <button key={offer.key} type="button" className={`combat-ability${on ? ' is-selected' : ''}`} aria-pressed={on} disabled={!ready} onClick={() => setAbilityKeys((prev) => prev.includes(offer.key) ? prev.filter((key) => key !== offer.key) : [...prev, offer.key])}>
                      <span className="combat-ability__bonus">+{offer.bonusAp}</span><span><strong>{offer.label}</strong><small>{labelUnit(offer.unitId)} · {ready ? ammoNote : offer.reason ?? t('combat.unavailable')}</small></span><b>{on ? '✓' : ready ? t('combat.add') : t('combat.locked')}</b>
                    </button>
                  )
                })}
              </div>
            </section>
          ) : null}

          {setupPlan && !('error' in setupPlan) ? (
            <section className="combat-equation" aria-label={t('combat.odds')}>
              <div className="combat-equation__side is-attack"><span>{t('combat.attack')}</span><strong>{setupPlan.attackAp}</strong><small>{t('combat.units', { n: setupPlan.attackAp - setupPlan.charAttack - setupPlan.abilityAp })}{setupPlan.charAttack ? t('combat.plusChars', { n: setupPlan.charAttack }) : ''}{setupPlan.abilityAp ? t('combat.plusAbilities', { n: setupPlan.abilityAp }) : ''}</small></div>
              <div className="combat-equation__ratio"><span>{t('combat.oddsLabel')}</span><strong>{setupPlan.label}</strong></div>
              <div className="combat-equation__side is-defense"><span>{t('combat.defense')}</span><strong>{setupPlan.defenseAp}</strong><small>{t('combat.unitBase', { n: unitAp(defender) })}{setupPlan.hexBonus && setupPlan.hexTerrain === 'town' ? t('combat.plusTown', { n: setupPlan.hexBonus }) : ''}{setupPlan.hexBonus && setupPlan.hexTerrain === 'forest' ? t('combat.plusForest', { n: setupPlan.hexBonus }) : ''}{setupPlan.hexBonus && setupPlan.hexTerrain !== 'town' && setupPlan.hexTerrain !== 'forest' ? t('combat.plusTerrain', { n: setupPlan.hexBonus }) : ''}{setupPlan.cityRuined ? t('combat.cityRuined') : ''}{setupPlan.waterBonus ? t('combat.plusWater', { n: setupPlan.waterBonus }) : ''}{setupPlan.supportAp ? t('combat.plusSupport', { n: setupPlan.supportAp }) : ''}{setupPlan.charDefense ? t('combat.plusCharDef', { n: setupPlan.charDefense }) : ''}{setupPlan.encircled ? t('combat.encircled') : ''}</small></div>
            </section>
          ) : setupPlan && 'error' in setupPlan ? <p className="combat-message is-danger">{errorCopy(setupPlan.error, t)}</p> : <p className="combat-message">{t('combat.selectAttacker')}</p>}

          {turnPhase === 'combat' ? (
            <section className={`combat-roll${rolling ? ' is-rolling' : ''}`}>
              <div>
                <span className="combat-section__eyebrow">{t('combat.step3')}</span>
                <h3>{t('combat.rollTitle')}</h3>
                <p>{rolling ? t('combat.rolling') : t('combat.rollHint')}</p>
              </div>
              <div
                className={`combat-die-face${rolling ? ' is-spin' : ''}`}
                aria-live="polite"
                aria-label={rolling ? `${t('combat.rolling')} ${liveDieFace}` : `D${liveDieFace}`}
              >
                <b>{liveDieFace}</b>
                <small>D6</small>
              </div>
              <button
                type="button"
                className="combat-roll__primary"
                disabled={rolling || !setupPlan || 'error' in setupPlan}
                onClick={() => startRoll()}
                title={t('combat.rollHint')}
              >
                <span className="combat-die-icon" aria-hidden>⚄</span>
                <span>
                  <b>{rolling ? t('combat.rolling') : t('combat.rollD6')}</b>
                  <small>{rolling ? t('combat.randomizing') : t('combat.space')}</small>
                </span>
              </button>
              <details className="combat-manual">
                <summary>{t('combat.manualDie')}</summary>
                <div>
                  {[1, 2, 3, 4, 5, 6].map((face) => (
                    <button
                      key={face}
                      type="button"
                      className={dieFace === face ? 'is-active' : ''}
                      disabled={rolling}
                      onClick={() => setDieFace(face)}
                    >
                      {face}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="combat-manual__resolve"
                    disabled={rolling || !setupPlan || 'error' in setupPlan}
                    onClick={() => startRoll(dieFace)}
                  >
                    {t('combat.resolveD', { n: dieFace })}
                  </button>
                </div>
              </details>
            </section>
          ) : setupPlan && 'error' in setupPlan ? (
            <footer className="combat-actions">
              {token ? (
                <button
                  type="button"
                  className="combat-action combat-action--secondary"
                  onClick={() => {
                    onMap({
                      ...map,
                      tokens: (map.tokens ?? []).filter((row) => row.id !== token.id),
                    })
                    onStatus(t('combat.markRemoved'))
                  }}
                >
                  {t('combat.removeAttack')}
                </button>
              ) : null}
              {onSkipCombat ? (
                <button type="button" className="combat-action combat-action--primary" onClick={onSkipCombat}>
                  {t('combat.endTurn')}
                </button>
              ) : null}
            </footer>
          ) : (
            <p className="combat-message">{t('combat.dieAfterDeclare')}</p>
          )}
        </>
      ) : null}

      {phase?.kind === 'outcome' ? (
        <>
          {(() => {
            const copy = resultCopy(phase.result, t)
            const def = placedUnit(map, phase.plan.defenderId)
            const title =
              phase.result === 'DE' && isLethalDamage(def) ? t('combat.result.DE.destroyed') : copy.title
            const detail =
              phase.result === 'DE' && isLethalDamage(def)
                ? t('combat.result.DE.destroyedDetail')
                : copy.detail
            return (
              <section className={`combat-result combat-result--${copy.tone}`}>
                <div className="combat-result__code">{phase.result}</div>
                <div>
                  <span>
                    {t('combat.ratioRolled', { label: phase.plan.label })} <b>D{phase.die}</b>
                  </span>
                  <h3>{title}</h3>
                  <p>{detail}</p>
                </div>
                <div className="combat-die-face combat-die-face--landed" aria-label={`Rolled ${phase.die}`}>
                  <b>{phase.die}</b>
                  <small>{t('combat.rolled')}</small>
                </div>
              </section>
            )
          })()}

          {phase.result === 'AE' ? (
            <section className="combat-section"><div className="combat-section__heading"><div><span className="combat-section__eyebrow">{t('combat.requiredDamage')}</span><h3>{t('combat.chooseCasualty')}</h3></div></div><div className="combat-unit-list">
              {phase.plan.attackerIds.map((id) => { const unit = placedUnit(map, id); return unit ? <CombatUnitCard key={id} unit={unit} selected={aeVictimId === id} onClick={() => setAeVictimId(id)} /> : null })}
            </div>
            {isLethalDamage(aeVictimId ? placedUnit(map, aeVictimId) : null) ? (
              <p className="combat-message is-danger">{t('combat.casualtyLethal')}</p>
            ) : null}
            </section>
          ) : null}

          {(phase.result === 'AR' || phase.result === 'AE') && phase.plan.attackerIds.map((id) => {
            const unit = placedUnit(map, id)
            if (!unit) return null
            if (phase.result === 'AE' && aeVictimId === id && isLethalDamage(unit)) {
              return (
                <p key={id} className="combat-message is-danger">
                  {t('combat.destroyedNoRetreat', { unit: labelUnit(id) })}
                </p>
              )
            }
            const options = retreatOptionsFor(unit, phase.plan.attackerIds)
            const picked = retreats[id]
            return <RetreatSection key={id} title={labelUnit(id)} options={options} picked={picked} map={map} onPick={(hex) => setRetreats((prev) => ({ ...prev, [id]: { q: hex.q, r: hex.r } }))} />
          })}

          {(phase.result === 'DR' || phase.result === 'DE') && (() => {
            const def = placedUnit(map, phase.plan.defenderId)
            if (!def) {
              return (
                <>
                  <p className="combat-message">{t('combat.defenderDestroyedAdvance')}</p>
                  <section className="combat-section"><div className="combat-section__heading"><div><span className="combat-section__eyebrow">{t('combat.optionalPursuit')}</span><h3>{t('combat.advance')}</h3></div></div>
                    <button type="button" className={`combat-no-advance${noAdvance ? ' is-selected' : ''}`} onClick={() => { setNoAdvance(true); setAdvanceId(null) }}>{t('combat.hold')}</button>
                    <div className="combat-unit-list">{phase.plan.attackerIds.map((id) => { const unit = placedUnit(map, id); return unit ? <CombatUnitCard key={id} unit={unit} selected={!noAdvance && advanceId === id} onClick={() => { setNoAdvance(false); setAdvanceId(id) }} /> : null })}</div>
                  </section>
                </>
              )
            }
            const lethal = phase.result === 'DE' && isLethalDamage(def)
            return <>
              {lethal ? (
                <p className="combat-message is-danger">
                  {t('combat.defenderLethal', { unit: labelUnit(def.id) })}
                </p>
              ) : (
                <RetreatSection title={t('combat.defenderDest')} options={retreatOptionsFor(def, [def.id])} picked={retreats[def.id]} map={map} onPick={(hex) => setRetreats((prev) => ({ ...prev, [def.id]: { q: hex.q, r: hex.r } }))} />
              )}
              <section className="combat-section"><div className="combat-section__heading"><div><span className="combat-section__eyebrow">{t('combat.optionalPursuit')}</span><h3>{t('combat.advance')}</h3></div></div>
                <button type="button" className={`combat-no-advance${noAdvance ? ' is-selected' : ''}`} onClick={() => { setNoAdvance(true); setAdvanceId(null) }}>{t('combat.hold')}</button>
                <div className="combat-unit-list">{phase.plan.attackerIds.map((id) => { const unit = placedUnit(map, id); return unit ? <CombatUnitCard key={id} unit={unit} selected={!noAdvance && advanceId === id} onClick={() => { setNoAdvance(false); setAdvanceId(id) }} /> : null })}</div>
              </section>
            </>
          })()}

          <footer className="combat-actions">
            <button
              type="button"
              className="combat-action combat-action--secondary"
              disabled={rolling}
              onClick={() => setPhase({ kind: 'setup', tokenId: phase.tokenId })}
            >
              {t('combat.changeForces')}
            </button>
            <button
              type="button"
              className="combat-action combat-action--primary"
              disabled={rolling}
              onClick={applyOutcome}
              title={t('combat.applyTitle')}
            >
              {t('combat.apply')}
            </button>
          </footer>
        </>
      ) : null}
    </section>
  )
}

function RetreatSection({ title, options, picked, map, onPick }: {
  title: string
  options: RetreatHex[]
  picked?: { q: number; r: number }
  map: MapData
  onPick: (hex: RetreatHex) => void
}) {
  const t = useT()
  return (
    <section className="combat-section">
      <div className="combat-section__heading"><div><span className="combat-section__eyebrow">{t('combat.retreat')}</span><h3>{title}</h3></div></div>
      {!options.length ? (
        <p className="combat-message is-danger">{t('combat.noRetreat')}</p>
      ) : (
        <>
          <p className="combat-message">
            {t('combat.retreatHint')}
          </p>
          <div className="combat-retreat-grid">
            {options.map((hex) => (
              <RetreatChoice
                key={`${hex.q},${hex.r}`}
                map={map}
                hex={hex}
                selected={picked?.q === hex.q && picked?.r === hex.r}
                onClick={() => onPick(hex)}
              />
            ))}
          </div>
        </>
      )}
    </section>
  )
}
