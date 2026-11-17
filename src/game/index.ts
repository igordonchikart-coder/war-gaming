/**
 * München 1944 rules data.
 * Roster, tables, and movement. Combat is a later step.
 */
export {
  ROSTER,
  setUnitStats,
  resetUnitStats,
  resetAllUnitStats,
  type Echelon,
  type Side,
  type UnitDef,
  type UnitPerk,
  type UnitStatOverride,
} from './roster'
export {
  CRT,
  CRT_COLUMNS,
  EDGE_MOVEMENT,
  MOVEMENT,
  MOVE_TERRAINS,
  OPEN,
  TERRAIN_DEFENSE,
  WEATHERS,
  ZOC_RANGE,
  crossingOf,
  crtColumnIndex,
  crtResult,
  defenseBonus,
  edgeMovementCost,
  enterCost,
  movementCost,
  retreatBlockedBySide,
  type Crossing,
  type CrtResult,
  type EdgeMarks,
  type MoveCell,
  type MoveTerrain,
  type Weather,
} from './tables'
export {
  WEATHER_LABELS,
  WEATHER_NOTES,
  explainHex,
  moverLine,
  pathHexes,
  planMove,
  unitOp,
  unitRemaining,
  unitSpent,
  type MoveOverlay,
  type MovePlan,
} from './move'
