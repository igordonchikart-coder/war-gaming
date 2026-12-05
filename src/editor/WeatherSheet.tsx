import { useT } from '../i18n'
import { CloseGlyph } from './sheetIcons'

/**
 * Weather / OP cost table — same art as the bottom of the left calendar board.
 * Prefer opening Calendar (Turn) which includes this table; this sheet is a focused crop.
 */
export function WeatherSheet({ onClose }: { onClose: () => void }) {
  const t = useT()
  return (
    <section className="aid" aria-label={t('weatherSheet.aria')}>
      <header className="aid__head">
        <h2 className="aid__title">{t('weatherSheet.title')}</h2>
        <button type="button" className="aid__close" onClick={onClose} aria-label={t('weatherSheet.close')}>
          <CloseGlyph size={10} />
        </button>
      </header>
      <p className="aid__note aid__note--lead">{t('weatherSheet.lead')}</p>
      <div className="cal-weather-crop">
        <img
          className="cal-weather"
          src="/calendar/board.jpg?v=1"
          alt={t('weatherSheet.alt')}
          width={3620}
          height={13302}
        />
      </div>
    </section>
  )
}
