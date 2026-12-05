import { tokenArmInfo, visibleTokenKinds } from '../game/tokenAvailability'
import { TOKEN_DEFS, type TokenKind } from '../game/tokens'
import type { Side } from '../game/roster'
import type { MapData, TurnPhase } from '../map/model/types'
import { CloseGlyph } from './sheetIcons'

interface TokensSheetProps {
  map: MapData
  armed: TokenKind | null
  turnPhase?: TurnPhase
  /** Phasing side in Play — filters faction-only marks. */
  activeSide?: Side
  onArm: (kind: TokenKind | null) => void
  /** Fired when the player clicks a chip that is locked. */
  onBlocked?: (kind: TokenKind, reason: string) => void
  /** Hover a chip → floating card + status (incl. why gray/locked). */
  onTip?: (info: { kind: TokenKind; tip: string; ok: boolean } | null) => void
  onClose: () => void
}

export function TokensSheet({
  map,
  armed,
  turnPhase,
  activeSide,
  onArm,
  onBlocked,
  onTip,
  onClose,
}: TokensSheetProps) {
  const kinds = visibleTokenKinds(activeSide)
  const phaseNote =
    turnPhase === 'combat'
      ? 'Combat: marks locked until attacks are resolved.'
      : turnPhase === 'declaration'
        ? 'Declaration: Attack is armed automatically — click enemies on the map. Stuka stays here for Loyalists.'
        : turnPhase === 'movement'
          ? 'Movement: support and engineering marks for your side. Attacks are declared after you finish movement.'
          : 'Edit: support marks (Attack is declared in play, not from this list).'

  return (
    <section
      className="aid aid--tokens"
      aria-label="Tokens"
      onMouseLeave={() => onTip?.(null)}
    >
      <header className="aid__head">
        <h2 className="aid__title">Tokens</h2>
        <button type="button" className="aid__close" onClick={onClose} aria-label="Close tokens">
          <CloseGlyph size={10} />
        </button>
      </header>
      <p className="aid__note aid__note--lead">
        Only marks available to the active side. Hover a chip for details; click then a hex.
      </p>
      <p className="aid__note">{phaseNote}</p>
      <ul className="token-grid">
        {kinds.map((kind) => {
          const tok = TOKEN_DEFS.find((d) => d.id === kind)!
          const info = tokenArmInfo(map, kind, turnPhase)
          const active = armed === kind
          const locked = info.state === 'blocked'
          const tipPayload = { kind, tip: info.tip, ok: !locked }
          return (
            <li key={kind}>
              <button
                type="button"
                className={`token-chip${active ? ' is-active' : ''}${locked ? ' is-locked' : ''}`}
                aria-disabled={locked}
                title={info.tip}
                onMouseEnter={() => onTip?.(tipPayload)}
                onFocus={() => onTip?.(tipPayload)}
                onBlur={() => onTip?.(null)}
                onClick={() => {
                  if (locked) {
                    onBlocked?.(kind, info.tip)
                    onTip?.(tipPayload)
                    return
                  }
                  onArm(active ? null : kind)
                }}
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
          Armed: <strong>{TOKEN_DEFS.find((t) => t.id === armed)?.title}</strong>
          {' · '}
          {tokenArmInfo(map, armed, turnPhase).tip}
        </p>
      ) : null}
    </section>
  )
}
