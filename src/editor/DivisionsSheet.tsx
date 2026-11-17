import { useEffect, useState } from 'react'
import { DIVISION_SHEETS } from '../game/divisions'
import { CloseGlyph } from './sheetIcons'

interface DivisionsSheetProps {
  /** Formation of the selected mover, if any — used to jump to that sheet. */
  focusFormation?: string | null
  onClose: () => void
}

export function DivisionsSheet({ focusFormation, onClose }: DivisionsSheetProps) {
  const focusIndex = Math.max(
    0,
    DIVISION_SHEETS.findIndex((d) => d.formation === focusFormation),
  )
  const [index, setIndex] = useState(focusIndex)
  useEffect(() => {
    if (focusFormation) setIndex(focusIndex)
  }, [focusFormation, focusIndex])
  const sheet = DIVISION_SHEETS[index]!

  return (
    <section className="aid aid--divisions" aria-label="Divisions">
      <header className="aid__head">
        <h2 className="aid__title">Divisions</h2>
        <div className="rules-nav">
          <button
            type="button"
            className="cal-turn__nav"
            disabled={index <= 0}
            onClick={() => setIndex((i) => Math.max(0, i - 1))}
            aria-label="Previous division"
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
            aria-label="Next division"
          >
            ›
          </button>
        </div>
        <button type="button" className="aid__close" onClick={onClose} aria-label="Close divisions">
          <CloseGlyph size={10} />
        </button>
      </header>
      <p className="aid__subtitle">{sheet.title}</p>
      <img className="div-art" src={sheet.src} alt={sheet.title} draggable={false} />
      <div className="div-jump">
        {DIVISION_SHEETS.map((d, i) => (
          <button
            key={d.id}
            type="button"
            className={`nav-btn${i === index ? ' is-active' : ''}`}
            onClick={() => setIndex(i)}
            title={d.title}
          >
            {d.id.replace(/-/g, ' ').slice(0, 12)}
          </button>
        ))}
      </div>
    </section>
  )
}
