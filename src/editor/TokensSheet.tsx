import { TOKEN_DEFS, type TokenKind } from '../game/tokens'
import { CloseGlyph } from './sheetIcons'

interface TokensSheetProps {
  armed: TokenKind | null
  onArm: (kind: TokenKind | null) => void
  onClose: () => void
}

export function TokensSheet({ armed, onArm, onClose }: TokensSheetProps) {
  return (
    <section className="aid aid--tokens" aria-label="Tokens">
      <header className="aid__head">
        <h2 className="aid__title">Tokens</h2>
        <button type="button" className="aid__close" onClick={onClose} aria-label="Close tokens">
          <CloseGlyph size={10} />
        </button>
      </header>
      <p className="aid__note aid__note--lead">
        Click a token, then a hex. Unit tokens need a regiment on the hex. Click again to remove.
      </p>
      <ul className="token-grid">
        {TOKEN_DEFS.map((tok) => {
          const active = armed === tok.id
          return (
            <li key={tok.id}>
              <button
                type="button"
                className={`token-chip${active ? ' is-active' : ''}`}
                onClick={() => onArm(active ? null : tok.id)}
                title={tok.note}
              >
                <img src={tok.src} alt="" width={48} height={48} draggable={false} />
                <span className="token-chip__label">{tok.title}</span>
              </button>
            </li>
          )
        })}
      </ul>
      {armed ? (
        <p className="aid__note">
          Armed: <strong>{TOKEN_DEFS.find((t) => t.id === armed)?.title}</strong>. Click the map.
        </p>
      ) : null}
    </section>
  )
}
