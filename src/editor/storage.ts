/**
 * Bump when shipped underlay / calibration changes so stale localStorage
 * cannot override a fresh board.
 * v34: force full shipped rivers/bridges + city/bridge center marks.
 * v33: unique city-center hexes + shipped town/bridge marks in defaultBoard.
 * v32: hand-verified rivers/bridges promoted to defaultBoard.json.
 * v31: promote the user-verified localhost calibration to the shipped default.
 * v30: original sheet, one scale, native aspect (no stretch).
 * v29: manual hex-corner points (no shipped auto-calib warp).
 * v28: fill-sheet affine only (no warpMesh gutters — fixes edge smear).
 * v27: Y-vertex seed lattice + per-hex refine TPS + image-border gutters.
 * v26: full-res detect → webp TPS + image-border gutters (no left crop).
 * v25: dense TPS warpMesh on map.webp (5120×2976).
 * v24: single map.webp (5120×2976 lossless), empty fitWidth calib — user recalibrates.
 */
export const STORAGE_KEY = 'war-gaming-map-v34'
/** Separate key for last calibration snapshot (mirrors mapAlign in the map JSON). */
export const ALIGN_STORAGE_KEY = 'war-gaming-map-align-v34'
/** Play save slot (units, date, weather, board). Bump when fields change incompatibly. */
export const GAME_SAVE_KEY = 'war-gaming-game-v2'
export const LEGACY_GAME_SAVE_KEYS = ['war-gaming-game-v1'] as const
/**
 * Older map slots. Migrate board into v27 when empty — strip mapAlign so the
 * shipped dense warpMesh is not overwritten by a stale align.
 */
export const LEGACY_MAP_KEYS = [
  'war-gaming-map-v31',
  'war-gaming-map-v30',
  'war-gaming-map-v29',
  'war-gaming-map-v28',
  'war-gaming-map-v27',
  'war-gaming-map-v26',
  'war-gaming-map-v25',
  'war-gaming-map-v24',
  'war-gaming-map-v23',
  'war-gaming-map-v22',
  'war-gaming-map-v21',
  'war-gaming-map-v20',
  'war-gaming-map-v16',
  'war-gaming-map-v15',
  'war-gaming-map-v14',
  'war-gaming-map-v13',
  'war-gaming-map-v12',
  'war-gaming-map-v11',
  'war-gaming-map-v10',
  'war-gaming-map-v9',
  'war-gaming-map-v8',
  'war-gaming-map-v7',
  'war-gaming-map-v6',
  'war-gaming-map-v5',
  'war-gaming-map-v4',
  'war-gaming-map-v3',
  'war-gaming-map-v2',
  'war-gaming-map-v1',
] as const
export const LEGACY_ALIGN_KEYS = [
  'war-gaming-map-align-v31',
  'war-gaming-map-align-v30',
  'war-gaming-map-align-v29',
  'war-gaming-map-align-v28',
  'war-gaming-map-align-v27',
  'war-gaming-map-align-v26',
  'war-gaming-map-align-v25',
  'war-gaming-map-align-v24',
  'war-gaming-map-align-v23',
  'war-gaming-map-align-v22',
  'war-gaming-map-align-v21',
  'war-gaming-map-align-v20',
  'war-gaming-map-align-v16',
  'war-gaming-map-align-v15',
  'war-gaming-map-align-v14',
  'war-gaming-map-align-v13',
  'war-gaming-map-align-v12',
  'war-gaming-map-align-v11',
  'war-gaming-map-align-v10',
  'war-gaming-map-align-v9',
  'war-gaming-map-align-v8',
  'war-gaming-map-align-v7',
  'war-gaming-map-align-v6',
  'war-gaming-map-align-v5',
  'war-gaming-map-align-v4',
  'war-gaming-map-align-v3',
  'war-gaming-map-align-v2',
  'war-gaming-map-align-v1',
] as const
/** Dropped without migrate — older slots lacked full bridge/city marks. */
const DISCARD_STORAGE_KEYS = [
  'war-gaming-map-v33',
  'war-gaming-map-align-v33',
  'war-gaming-map-v32',
  'war-gaming-map-align-v32',
] as const
export const LEGACY_STORAGE_KEYS = [
  ...LEGACY_MAP_KEYS,
  ...LEGACY_ALIGN_KEYS,
  ...DISCARD_STORAGE_KEYS,
] as const

/** Current Play save, then older game slots. */
export function readGameSaveFromStorage(): string | null {
  try {
    const current = localStorage.getItem(GAME_SAVE_KEY)
    if (current) return current
    for (const key of LEGACY_GAME_SAVE_KEYS) {
      const raw = localStorage.getItem(key)
      if (raw) return raw
    }
  } catch {
    // ignore quota / private mode
  }
  return null
}

/** Copy newest legacy board into current slot when empty; drop stale align keys. */
export function migrateAndClearLegacyStorage() {
  try {
    if (!localStorage.getItem(STORAGE_KEY)) {
      for (const key of LEGACY_MAP_KEYS) {
        const raw = localStorage.getItem(key)
        if (raw) {
          try {
            const parsed = JSON.parse(raw) as Record<string, unknown>
            if (parsed && typeof parsed === 'object' && 'mapAlign' in parsed) {
              delete parsed.mapAlign
              localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed))
            } else {
              localStorage.setItem(STORAGE_KEY, raw)
            }
          } catch {
            localStorage.setItem(STORAGE_KEY, raw)
          }
          break
        }
      }
    }
    for (const key of LEGACY_STORAGE_KEYS) localStorage.removeItem(key)
  } catch {
    // ignore quota / private mode
  }
}
