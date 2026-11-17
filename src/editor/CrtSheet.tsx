import { CloseGlyph } from './sheetIcons'

/** Full right board: CRT, terrain defense, ZOC, and VP / strength tracks. */
export function CrtSheet({ onClose }: { onClose: () => void }) {
  return (
    <section className="aid aid--crt-board" aria-label="Combat results">
      <header className="aid__head">
        <h2 className="aid__title">Combat</h2>
        <button type="button" className="aid__close" onClick={onClose} aria-label="Close combat">
          <CloseGlyph size={10} />
        </button>
      </header>
      <div className="crt-board-scroll">
        <img
          className="crt-art crt-art--board"
          src="/crt/board.jpg?v=1"
          alt="Combat Results Table, terrain defense, zone of control, and tracks"
          width={6271}
          height={13302}
        />
      </div>
    </section>
  )
}
