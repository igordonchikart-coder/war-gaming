/**
 * Permanent left rail — empty painted strip from the calendar board.
 * No regiment selected → only Stuka (if available).
 * Regiment selected → that piece’s marks (gray = can’t use yet + tip).
 */

import { trayTokenKinds, tokenArmInfo } from '../game/tokenAvailability'
import { TOKEN_DEFS, type TokenKind } from '../game/tokens'
import type { Side } from '../game/roster'
import type { MapData, TurnPhase } from '../map/model/types'

const TRAY_SRC = '/calendar/tokens-tray.png?v=1'

interface TokenTrayProps {
  map: MapData
  armed: TokenKind | null
  turnPhase?: TurnPhase
  activeSide?: Side
  /** Selected regiment — tray fills from this piece. */
  focusUnitId?: string | null
  onArm: (kind: TokenKind | null) => void
  onBlocked?: (kind: TokenKind, reason: string) => void
  onTip?: (info: { kind: TokenKind; tip: string; ok: boolean } | null) => void
}

export function TokenTray({
  map,
  armed,
  turnPhase,
  activeSide,
  focusUnitId = null,
  onArm,
  onBlocked,
  onTip,
}: TokenTrayProps) {
  const kinds = trayTokenKinds(map, activeSide, turnPhase, focusUnitId, armed)

  return (
    <aside
      className="token-tray"
      aria-label="Tokens"
      onMouseLeave={() => onTip?.(null)}
    >
      <img className="token-tray__bg" src={TRAY_SRC} alt="" draggable={false} />
      <ul className="token-tray__list">
        {kinds.map((kind) => {
          const tok = TOKEN_DEFS.find((d) => d.id === kind)!
          const info = tokenArmInfo(map, kind, turnPhase, focusUnitId)
          const active = armed === kind
          const locked = info.state === 'blocked'
          const tipPayload = { kind, tip: info.tip, ok: !locked }
          return (
            <li key={kind}>
              <button
                type="button"
                className={`token-tray__chip${active ? ' is-active' : ''}${locked ? ' is-locked' : ''}`}
                aria-disabled={locked}
                aria-pressed={active}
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
                <img src={tok.src} alt="" width={56} height={56} draggable={false} />
                <span className="token-tray__label">{tok.title}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </aside>
  )
}
