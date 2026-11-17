import {
  CHARACTERS,
  characterById,
  rosterFormations,
  type CharacterId,
} from '../game/characters'
import type { CharacterAssignment } from '../map/model/types'
import { SIDE_LABELS } from '../game/roster'
import { CloseGlyph } from './sheetIcons'

interface CharactersSheetProps {
  assignments: CharacterAssignment[]
  onAssign: (characterId: CharacterId, formation: string | null) => void
  onClose: () => void
}

export function CharactersSheet({ assignments, onAssign, onClose }: CharactersSheetProps) {
  const formations = rosterFormations()
  const byChar = new Map(assignments.map((a) => [a.characterId, a]))

  return (
    <section className="aid aid--characters" aria-label="Characters">
      <header className="aid__head">
        <h2 className="aid__title">Characters</h2>
        <button type="button" className="aid__close" onClick={onClose} aria-label="Close characters">
          <CloseGlyph size={10} />
        </button>
      </header>
      <p className="aid__note aid__note--lead">
        Attach a card to a division. Faction-wide cards still need a formation pick for tracking.
      </p>
      <ul className="char-list">
        {CHARACTERS.map((ch) => {
          const asg = byChar.get(ch.id)
          return (
            <li key={ch.id} className="char-card">
              <img className="char-card__art" src={ch.src} alt={ch.name} draggable={false} />
              <div className="char-card__body">
                <div className="char-card__name">{ch.name}</div>
                <div className="char-card__meta">
                  {ch.role} · {SIDE_LABELS[ch.side]}
                </div>
                <p className="char-card__bonus">{ch.bonus}</p>
                <label className="char-card__assign">
                  <span>Division</span>
                  <select
                    value={asg?.formation ?? ''}
                    onChange={(e) => {
                      const v = e.target.value
                      onAssign(ch.id, v ? v : null)
                    }}
                  >
                    <option value="">— not in play —</option>
                    {formations.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </li>
          )
        })}
      </ul>
      {assignments.length ? (
        <p className="aid__note">
          In play:{' '}
          {assignments
            .map((a) => {
              const ch = characterById(a.characterId)
              return ch ? `${ch.name}${a.formation ? ` → ${a.formation}` : ''}` : a.characterId
            })
            .join(' · ')}
        </p>
      ) : null}
    </section>
  )
}
