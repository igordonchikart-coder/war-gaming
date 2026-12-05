import { MapEditor } from './editor/MapEditor'
import { isTrustedAdminEmbed } from './game/access'
import { LocaleProvider, useT } from './i18n'
import './App.css'

function AccessGate() {
  const t = useT()
  return (
    <main className="admin-access-gate">
      <div className="admin-access-gate__card">
        <span className="admin-access-gate__eyebrow">München 1944</span>
        <h1>{t('gate.title')}</h1>
        <p>{t('gate.body')}</p>
        <a href={`${import.meta.env.VITE_ADMIN_ORIGIN || 'https://donchikart.com'}/admin/game`}>
          {t('gate.link')}
        </a>
      </div>
    </main>
  )
}

export default function App() {
  return (
    <LocaleProvider>
      {isTrustedAdminEmbed() ? <MapEditor /> : <AccessGate />}
    </LocaleProvider>
  )
}
