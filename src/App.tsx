import { MapEditor } from './editor/MapEditor'
import { isTrustedAdminEmbed } from './game/access'
import './App.css'

export default function App() {
  if (!isTrustedAdminEmbed()) {
    return (
      <main className="admin-access-gate">
        <div className="admin-access-gate__card">
          <span className="admin-access-gate__eyebrow">München 1944</span>
          <h1>Game access is restricted</h1>
          <p>Open the game from the Donchik Art administration panel.</p>
          <a href={`${import.meta.env.VITE_ADMIN_ORIGIN || 'https://donchikart.com'}/admin/game`}>
            Go to admin
          </a>
        </div>
      </main>
    )
  }
  return <MapEditor />
}
