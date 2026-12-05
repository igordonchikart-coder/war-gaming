import {
  CRT,
  CRT_MIN_RATIO,
  CRT_RATIO_LABELS,
  crtColumnIndex,
  crtOdds,
  crtResult,
  crtResultFromAp,
} from '../src/game/tables'

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg)
}

assert(CRT.length === 6, 'CRT rows')
assert(CRT.every((row) => row.length === 7), 'CRT cols')
assert(crtColumnIndex(0.32) == null, 'below 1:3 forbidden')
assert(crtColumnIndex(CRT_MIN_RATIO) === 0, '1:3 uses 1:2')
assert(crtColumnIndex(0.49) === 0, 'under 1:2 still 1:2')
assert(crtColumnIndex(0.5) === 0, 'exact 1:2')
assert(crtColumnIndex(1.0) === 1, '1:1')
assert(crtColumnIndex(1.75) === 2, '1.75 floors to 3:2')
assert(crtColumnIndex(1.99) === 2, '1.99 floors to 3:2')
assert(crtColumnIndex(2.0) === 3, '2:1')
assert(crtColumnIndex(4.9) === 5, '4.9 floors to 4:1')
assert(crtColumnIndex(5) === 6, '5:1+')
assert(crtColumnIndex(12) === 6, 'above 5 stays 5:1+')

assert(crtResult(1.75, 5) === 'DR', 'page 44 example 3:2 roll 5 = DR')
assert(crtResult(0.5, 1) === 'AE', 'weak attack roll 1')
assert(crtResult(5, 6) === 'DE', 'strong attack roll 6')
assert(crtResult(0.2, 3) == null, 'illegal ratio')

const sample = crtResultFromAp(14, 8, 5)
assert(sample, 'sample odds')
assert(Math.abs(sample.ratio - 1.75) < 1e-9, '14/8')
assert(sample.label === '3:2', `label ${sample.label}`)
assert(sample.result === 'DR', `result ${sample.result}`)
assert(CRT_RATIO_LABELS[sample.column] === '3:2', 'column label')

assert(crtOdds(5, 0) == null, 'zero defense')
assert(crtResultFromAp(1, 4, 1) == null, '1:4 forbidden')

console.log(
  JSON.stringify(
    {
      example: sample,
      matrix: CRT.map((row, i) => ({ die: i + 1, row: [...row] })),
    },
    null,
    2,
  ),
)
