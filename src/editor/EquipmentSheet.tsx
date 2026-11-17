import { EQUIPMENT_TOKENS } from '../game/equipment'
import { CloseGlyph } from './sheetIcons'

interface EquipmentSheetProps {
  armed: string | null
  onArm: (tokenId: string | null) => void
  onClose: () => void
}

export function EquipmentSheet({ armed, onArm, onClose }: EquipmentSheetProps) {
  return (
    <section className="aid aid--equipment" aria-label="Equipment">
      <header className="aid__head">
        <h2 className="aid__title">Equipment</h2>
        <button type="button" className="aid__close" onClick={onClose} aria-label="Close equipment">
          <CloseGlyph size={10} />
        </button>
      </header>
      <p className="aid__note aid__note--lead">
        Arm a card, then click a regiment. Up to three per unit. Same card again removes it.
      </p>
      <ul className="equip-grid">
        {EQUIPMENT_TOKENS.map((tok) => {
          const active = armed === tok.id
          return (
            <li key={tok.id}>
              <button
                type="button"
                className={`equip-chip${active ? ' is-active' : ''}`}
                onClick={() => onArm(active ? null : tok.id)}
                title={tok.title}
              >
                <img src={tok.src} alt="" width={56} height={118} draggable={false} />
                <span className="equip-chip__label">{tok.title}</span>
              </button>
            </li>
          )
        })}
      </ul>
      {armed ? (
        <p className="aid__note">
          Armed: <strong>{EQUIPMENT_TOKENS.find((t) => t.id === armed)?.title}</strong>
        </p>
      ) : null}
    </section>
  )
}
