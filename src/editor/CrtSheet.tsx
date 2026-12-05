import { useT } from '../i18n'
import { CloseGlyph } from './sheetIcons'

/** Full right board: CRT, terrain defense, ZOC, and VP / strength tracks. */
export function CrtSheet({ onClose }: { onClose: () => void }) {
  const t = useT()
  return (
    <section className="aid aid--crt-board" aria-label={t('crt.aria')}>
      <header className="aid__head">
        <h2 className="aid__title">{t('crt.title')}</h2>
        <button type="button" className="aid__close" onClick={onClose} aria-label={t('crt.close')}>
          <CloseGlyph size={10} />
        </button>
      </header>
      <div className="crt-board-scroll">
        <img
          className="crt-art crt-art--board"
          src="/crt/board.jpg?v=1"
          alt={t('crt.aria')}
          width={6271}
          height={13302}
        />
      </div>
    </section>
  )
}
