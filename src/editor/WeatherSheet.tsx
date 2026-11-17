import { CloseGlyph } from './sheetIcons'

/**
 * Weather / OP cost table — same art as the bottom of the left calendar board.
 * Prefer opening Calendar (Turn) which includes this table; this sheet is a focused crop.
 */
export function WeatherSheet({ onClose }: { onClose: () => void }) {
  return (
    <section className="aid" aria-label="Weather table">
      <header className="aid__head">
        <h2 className="aid__title">Weather</h2>
        <button type="button" className="aid__close" onClick={onClose} aria-label="Close weather table">
          <CloseGlyph size={10} />
        </button>
      </header>
      <p className="aid__note aid__note--lead">
        Base movement cost under clear weather. Weather modifiers add to that cost.
      </p>
      <div className="cal-weather-crop">
        <img
          className="cal-weather"
          src="/calendar/board.jpg?v=1"
          alt="Movement cost by weather"
          width={3620}
          height={13302}
        />
      </div>
    </section>
  )
}
