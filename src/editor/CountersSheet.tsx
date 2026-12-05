import type { MapData, PlacedUnit } from '../map/model/types'
import { ROSTER, resetAllUnitStats, unitStatsAreCustom } from '../game/roster'
import { CloseGlyph } from './sheetIcons'
import { UnitTray } from './UnitTray'

export function CountersSheet({
  map,
  units,
  eliminated,
  armedId,
  armedStep,
  onArm,
  onSetStep,
  onRemove,
  onStatsChange,
  viewScale,
  onClose,
}: {
  map: MapData
  units: readonly PlacedUnit[]
  eliminated: readonly string[]
  armedId: string | null
  armedStep: 0 | 1
  onArm: (id: string, step?: 0 | 1) => void
  onSetStep: (id: string, step: 0 | 1) => void
  onRemove: (id: string) => void
  onStatsChange: () => void
  viewScale: number
  onClose: () => void
}) {
  const hasCustomStats = ROSTER.some((unit) => unitStatsAreCustom(unit.id))

  return (
    <section className="aid aid--counters" aria-label="Counters">
      <header className="aid__head">
        <h2 className="aid__title">Counters</h2>
        <div className="aid__head-actions">
          <button
            type="button"
            className="aid__defaults"
            disabled={!hasCustomStats}
            title="Reset every AP/OP value to the shipped defaults"
            onClick={() => {
              resetAllUnitStats()
              onStatsChange()
            }}
          >
            Defaults
          </button>
          <button type="button" className="aid__close" onClick={onClose} aria-label="Close counters">
            <CloseGlyph size={10} />
          </button>
        </div>
      </header>
      <UnitTray
        map={map}
        units={units}
        eliminated={eliminated}
        armedId={armedId}
        armedStep={armedStep}
        onArm={onArm}
        onSetStep={onSetStep}
        onRemove={onRemove}
        onStatsChange={onStatsChange}
        viewScale={viewScale}
      />
    </section>
  )
}
