import { useState } from 'react'
import { useT } from '../i18n'
import { CloseGlyph } from './sheetIcons'

const PAGE_COUNT = 53

const RULE_JUMPS = [
  { page: 1, label: 'Start' },
  { page: 5, label: 'Sequence' },
  { page: 8, label: 'Abilities' },
  { page: 13, label: 'Garrisons' },
  { page: 15, label: 'Engineers' },
  { page: 20, label: 'Recon' },
  { page: 22, label: 'Equipment' },
  { page: 25, label: 'Division cards' },
  { page: 27, label: 'Trophies' },
  { page: 28, label: 'Movement' },
  { page: 32, label: 'Combat' },
  { page: 38, label: 'Calendar' },
  { page: 44, label: 'Events' },
  { page: 48, label: 'Scenario' },
  { page: 53, label: 'End' },
] as const

interface RulesSheetProps {
  onClose: () => void
}

export function RulesSheet({ onClose }: RulesSheetProps) {
  const t = useT()
  const [page, setPage] = useState(1)
  const src = `/rules/page-${String(page).padStart(2, '0')}.jpg`

  return (
    <section className="aid aid--rules" aria-label={t('rules.title')}>
      <header className="aid__head">
        <h2 className="aid__title">{t('rules.title')}</h2>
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
        {RULE_JUMPS.map(({ page: jumpPage, label }) => (
          <button
            key={jumpPage}
            type="button"
            className={`nav-btn${page === jumpPage ? ' is-active' : ''}`}
            onClick={() => setPage(jumpPage)}
            title={`Page ${jumpPage}: ${label}`}
          >
            <b>{jumpPage}</b> {label}
          </button>
        ))}
      </div>
    </section>
  )
}
