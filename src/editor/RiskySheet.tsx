import { useState } from 'react'
import { unitById } from '../game/roster'
import type { RiskyWithdrawalResult } from '../game/move'
import { CloseGlyph } from './sheetIcons'

export type RiskyAttempt = {
  unitId: string
  q: number
  r: number
  cost: number
}

interface RiskySheetProps {
  attempt: RiskyAttempt
  onResolve: (die: number) => RiskyWithdrawalResult | { error: string }
  onClose: () => void
}

/**
 * VI.17 — player picks or rolls the D6 before the risky withdrawal resolves.
 */
export function RiskySheet({ attempt, onResolve, onClose }: RiskySheetProps) {
  const [dieFace, setDieFace] = useState(1)
  const [result, setResult] = useState<RiskyWithdrawalResult | null>(null)
  const def = unitById(attempt.unitId)
  const name = def ? `${def.badge} ${def.name}` : attempt.unitId

  function applyDie(die: number) {
    const next = onResolve(die)
    if ('error' in next) return
    setResult(next)
  }

  return (
    <section className="aid aid--combat" aria-label="Risky withdrawal">
      <header className="aid__head combat-head">
        <div>
          <span className="combat-kicker">VI.17</span>
          <h2 className="aid__title">Risky withdrawal</h2>
        </div>
        <button type="button" className="aid__close" onClick={onClose} aria-label="Close">
          <CloseGlyph size={10} />
        </button>
      </header>

      <p className="combat-message">
        {name} pays <strong>{attempt.cost} OP</strong> to attempt hex {attempt.q},{attempt.r}.
        The points are spent whether the check succeeds or fails. Movement ends after the roll.
      </p>

      {!result ? (
        <section className="combat-roll">
          <div>
            <span className="combat-section__eyebrow">D6 check</span>
            <h3>Roll for withdrawal</h3>
            <p>1 — fail + damage · 2 — fail · 3–6 — move</p>
          </div>
          <button
            type="button"
            className="combat-roll__primary"
            onClick={() => applyDie(1 + Math.floor(Math.random() * 6))}
          >
            <span className="combat-die-icon" aria-hidden>
              ⚄
            </span>
            <span>
              <b>Roll D6</b>
              <small>Resolve withdrawal</small>
            </span>
          </button>
          <details className="combat-manual" open>
            <summary>Manual die</summary>
            <div>
              {[1, 2, 3, 4, 5, 6].map((face) => (
                <button
                  key={face}
                  type="button"
                  className={dieFace === face ? 'is-active' : ''}
                  onClick={() => setDieFace(face)}
                >
                  {face}
                </button>
              ))}
              <button
                type="button"
                className="combat-manual__resolve"
                onClick={() => applyDie(dieFace)}
              >
                Resolve D{dieFace}
              </button>
            </div>
          </details>
        </section>
      ) : (
        <section
          className={`combat-result combat-result--${
            result.moved ? 'success' : result.damaged ? 'danger' : 'warning'
          }`}
        >
          <div className="combat-result__code">D{result.die}</div>
          <div>
            <span>Paid {result.cost} OP · no further move · no attack today</span>
            <h3>
              {result.moved
                ? 'Withdrawal succeeded'
                : result.destroyed
                  ? 'Failed — regiment destroyed'
                  : result.damaged
                    ? 'Failed — 1 damage'
                    : 'Failed — no damage'}
            </h3>
            <p>{result.notes.join(' · ')}</p>
          </div>
        </section>
      )}

      {result ? (
        <button type="button" className="combat-manual__resolve" onClick={onClose}>
          Done
        </button>
      ) : null}
    </section>
  )
}
