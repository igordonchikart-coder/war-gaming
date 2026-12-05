import { useT } from '../i18n'
import { CloseGlyph } from './sheetIcons'

export function HelpSheet({ onClose }: { onClose: () => void }) {
  const t = useT()
  return (
    <section className="aid aid--help" aria-label={t('help.title')}>
      <header className="aid__head">
        <h2 className="aid__title">{t('help.title')}</h2>
        <button type="button" className="aid__close" onClick={onClose} aria-label={t('help.close')}>
          <CloseGlyph size={10} />
        </button>
      </header>

      <p className="aid__note aid__note--lead">{t('help.lead')}</p>

      <h3 className="aid__subtitle">{t('help.playEdit')}</h3>
      <ul className="help-list">
        <li>{t('help.playItem')}</li>
        <li>{t('help.startItem')}</li>
        <li>{t('help.editItem')}</li>
      </ul>

      <h3 className="aid__subtitle">{t('help.turn')}</h3>
      <ul className="help-list">
        <li>{t('help.turnItem1')}</li>
        <li>{t('help.turnItem2')}</li>
      </ul>

      <h3 className="aid__subtitle">{t('help.counters')}</h3>
      <ul className="help-list">
        <li>{t('help.counters1')}</li>
        <li>{t('help.counters2')}</li>
        <li>{t('help.counters3')}</li>
      </ul>

      <h3 className="aid__subtitle">{t('help.move')}</h3>
      <ul className="help-list">
        <li>{t('help.move1')}</li>
        <li>{t('help.move2')}</li>
        <li>{t('help.move3')}</li>
        <li>{t('help.move4')}</li>
        <li>{t('help.move5')}</li>
        <li>{t('help.move6')}</li>
        <li>{t('help.move7')}</li>
      </ul>

      <h3 className="aid__subtitle">{t('help.eng')}</h3>
      <ul className="help-list">
        <li>{t('help.eng1')}</li>
        <li>{t('help.eng2')}</li>
        <li>{t('help.eng3')}</li>
        <li>{t('help.eng4')}</li>
      </ul>

      <h3 className="aid__subtitle">{t('help.combat')}</h3>
      <ul className="help-list">
        <li>{t('help.combat1')}</li>
        <li>{t('help.combat2')}</li>
        <li>{t('help.combat3')}</li>
        <li>{t('help.combat4')}</li>
      </ul>

      <h3 className="aid__subtitle">{t('help.keys')}</h3>
      <ul className="help-list">
        <li>{t('help.keys1')}</li>
        <li>{t('help.keys2')}</li>
        <li>{t('help.keys3')}</li>
        <li>{t('help.keys4')}</li>
      </ul>
    </section>
  )
}
