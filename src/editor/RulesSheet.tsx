import { useState } from 'react'
import { CloseGlyph } from './sheetIcons'

const PAGE_COUNT = 37

interface RulesSheetProps {
  onClose: () => void
}

export function RulesSheet({ onClose }: RulesSheetProps) {
  const [page, setPage] = useState(1)
  const src = `/rules/page-${String(page).padStart(2, '0')}.jpg`

  return (
    <section className="aid aid--rules" aria-label="Rules">
      <header className="aid__head">
        <h2 className="aid__title">Rules</h2>
        <div className="rules-nav">
          <button
            type="button"
            className="cal-turn__nav"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            aria-label="Previous page"
          >
            ‹
          </button>
          <span className="rules-nav__page">
            {page} / {PAGE_COUNT}
          </span>
          <button
            type="button"
            className="cal-turn__nav"
            disabled={page >= PAGE_COUNT}
            onClick={() => setPage((p) => Math.min(PAGE_COUNT, p + 1))}
            aria-label="Next page"
          >
            ›
          </button>
        </div>
        <button type="button" className="aid__close" onClick={onClose} aria-label="Close rules">
          <CloseGlyph size={10} />
        </button>
      </header>
      <img className="rules-art" src={src} alt={`Rules page ${page}`} draggable={false} />
      <div className="rules-jump">
        {[1, 5, 8, 12, 28, 32, 37].map((n) => (
          <button
            key={n}
            type="button"
            className={`nav-btn${page === n ? ' is-active' : ''}`}
            onClick={() => setPage(n)}
          >
            {n}
          </button>
        ))}
      </div>
    </section>
  )
}
