/**
 * Promote an exported board JSON to the shipped default.
 *
 * Usage:
 *   node scripts/promote-default-board.mjs path/to/defaultBoard.json
 *
 * Writes:
 *   src/map/defaultBoard.json
 *   public/war-gaming-map.json
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const src = process.argv[2]
if (!src) {
  console.error('Usage: node scripts/promote-default-board.mjs <exported-board.json>')
  process.exit(1)
}

const raw = JSON.parse(readFileSync(resolve(src), 'utf8'))
if (raw.version !== 1 || !Array.isArray(raw.tiles)) {
  console.error('Not a map JSON (need version:1 and tiles[])')
  process.exit(1)
}

const board = {
  version: 1,
  width: raw.width,
  height: raw.height,
  tiles: raw.tiles,
}
if (Array.isArray(raw.sides) && raw.sides.length) board.sides = raw.sides
if (raw.mapAlign && typeof raw.mapAlign === 'object') board.mapAlign = raw.mapAlign
if (Array.isArray(raw.cityCenters) && raw.cityCenters.length) board.cityCenters = raw.cityCenters
if (Array.isArray(raw.bridgeCenters) && raw.bridgeCenters.length) board.bridgeCenters = raw.bridgeCenters

const json = `${JSON.stringify(board, null, 2)}\n`
const root = resolve(import.meta.dirname, '..')
writeFileSync(resolve(root, 'src/map/defaultBoard.json'), json)
writeFileSync(resolve(root, 'public/war-gaming-map.json'), json)

const sides = board.sides?.length ?? 0
const bridges = board.sides?.filter((s) => s.bridge).length ?? 0
const rivers = board.sides?.filter((s) => s.river).length ?? 0
console.log(
  JSON.stringify(
    {
      wrote: ['src/map/defaultBoard.json', 'public/war-gaming-map.json'],
      size: `${board.width}x${board.height}`,
      sides,
      rivers,
      bridges,
      cityCenters: board.cityCenters?.length ?? 0,
      bridgeCenters: board.bridgeCenters?.length ?? 0,
    },
    null,
    2,
  ),
)
