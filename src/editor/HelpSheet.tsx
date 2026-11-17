import { CloseGlyph } from './sheetIcons'

export function HelpSheet({ onClose }: { onClose: () => void }) {
  return (
    <section className="aid aid--help" aria-label="Help">
      <header className="aid__head">
        <h2 className="aid__title">Help</h2>
        <button type="button" className="aid__close" onClick={onClose} aria-label="Close help">
          <CloseGlyph size={10} />
        </button>
      </header>

      <p className="aid__note aid__note--lead">
        Two modes: <strong>Play</strong> moves counters; <strong>Edit</strong> paints the map. Combat is a
        reference table only — results are not applied yet.
      </p>

      <h3 className="aid__subtitle">Play / Edit</h3>
      <ul className="help-list">
        <li>
          <strong>Play</strong> — select a counter on the map, then click a green hex to move. Terrain tools
          are hidden.
        </li>
        <li>
          <strong>Start</strong> — after loading, choose <strong>New game</strong> or <strong>Load…</strong> on
          the dimmed map. Toolbar Save asks where to write the JSON; Load asks which file to open.
        </li>
        <li>
          <strong>Edit</strong> — Setup holds view, layers, underlay, align, size, and file. The terrain
          palette paints hexes and river/bridge sides.
        </li>
      </ul>

      <h3 className="aid__subtitle">Turn</h3>
      <ul className="help-list">
        <li>
          <strong>New turn</strong> restores OP, advances one day, and rolls that month&apos;s weather die.
        </li>
        <li>
          Open <strong>Calendar</strong> to set the day; open <strong>Weather</strong> for movement costs.
        </li>
      </ul>

      <h3 className="aid__subtitle">Counters</h3>
      <ul className="help-list">
        <li>
          <strong>Counters</strong> opens as an overlay: pick a faction, drag a card onto a hex.
        </li>
        <li>
          <strong>AP</strong> is combat strength; <strong>OP</strong> is the movement budget for the turn.
        </li>
        <li>
          Drag a counter onto a hex to place it. Hover and press ↺ to flip. With Counters open, click a piece
          on the map to select it, then × to take it off.
        </li>
      </ul>

      <h3 className="aid__subtitle">Move</h3>
      <ul className="help-list">
        <li>
          In <strong>Play</strong>, click a counter, then a green hex. The piece marches along the path.
        </li>
        <li>
          <strong>Green</strong> — reachable cost. <strong>Amber</strong> — enter enemy ZOC and stop.{' '}
          <strong>Red outline</strong> — enemy ZOC you can still reach with remaining OP.
        </li>
        <li>You may pass through a friendly counter, but not end on an occupied hex.</li>
        <li>
          You cannot step from one enemy ZOC hex straight into another. <strong>Back</strong> undoes the last
          step.
        </li>
      </ul>

      <h3 className="aid__subtitle">Keys</h3>
      <ul className="help-list">
        <li>
          <strong>N</strong> — New turn (Play)
        </li>
        <li>
          <strong>Esc</strong> — clear armed counter / selected mover
        </li>
        <li>
          <strong>Backspace</strong> or <strong>Z</strong> — undo last move step
        </li>
      </ul>

      <h3 className="aid__subtitle">Not in this build</h3>
      <ul className="help-list">
        <li>Combat resolution from the CRT, step losses, and retreats.</li>
        <li>Printed abilities (Forest Wolves, artillery, ammo cards, and so on) do not change moves yet.</li>
      </ul>
    </section>
  )
}
