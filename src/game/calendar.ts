/**
 * August–November 1944 aid. Weather is not printed on a date.
 * Red days are Sundays; the sheet does not say what the mark does.
 */

import type { CampaignDate, CampaignMonth } from '../map/model/types'
import type { Weather } from './tables'

export const CAMPAIGN_MONTHS: readonly {
  month: CampaignMonth
  name: string
  genitive: string
  short: string
  days: number
}[] = [
  { month: 8, name: 'August', genitive: 'August', short: 'Aug', days: 31 },
  { month: 9, name: 'September', genitive: 'September', short: 'Sep', days: 30 },
  { month: 10, name: 'October', genitive: 'October', short: 'Oct', days: 31 },
  { month: 11, name: 'November', genitive: 'November', short: 'Nov', days: 30 },
]

/** Monday is 0. The printed sheet has no weekday letters; Sunday is the last column. */
export const WEEKDAY_LETTERS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const

const SUNDAYS = new Set([
  '8-6',
  '8-13',
  '8-20',
  '8-27',
  '9-3',
  '9-10',
  '9-17',
  '9-24',
  '10-1',
  '10-8',
  '10-15',
  '10-22',
  '10-29',
  '11-5',
  '11-12',
  '11-19',
  '11-26',
])

export const CAMPAIGN_START: CampaignDate = { month: 8, day: 1 }

export function isValidCampaignDate(date: { month: number; day: number }): date is CampaignDate {
  const month = CAMPAIGN_MONTHS.find((row) => row.month === date.month)
  return Boolean(month) && Number.isInteger(date.day) && date.day >= 1 && date.day <= month!.days
}

export function isCampaignStart(date: CampaignDate): boolean {
  return date.month === CAMPAIGN_START.month && date.day === CAMPAIGN_START.day
}

export function campaignDateOf(map: { date?: CampaignDate }): CampaignDate {
  return map.date ?? CAMPAIGN_START
}

/** Days after 1 August, so 1 August is 0. */
export function dayIndex(date: CampaignDate): number {
  let count = date.day - 1
  for (const month of CAMPAIGN_MONTHS) {
    if (month.month === date.month) return count
    count += month.days
  }
  return count
}

/** Monday is 0. 1 August 1944 is Tuesday, and 6 August is Sunday. */
export function weekdayIndex(date: CampaignDate): number {
  return (1 + dayIndex(date)) % 7
}

export function isSunday(date: CampaignDate): boolean {
  return SUNDAYS.has(`${date.month}-${date.day}`)
}

export function nextCampaignDate(date: CampaignDate): CampaignDate | null {
  const month = CAMPAIGN_MONTHS.find((row) => row.month === date.month)
  if (!month) return null
  if (date.day < month.days) return { month: date.month, day: date.day + 1 }
  const index = CAMPAIGN_MONTHS.findIndex((row) => row.month === date.month)
  const next = CAMPAIGN_MONTHS[index + 1]
  return next ? { month: next.month, day: 1 } : null
}

export function formatCampaignDate(date: CampaignDate): string {
  const month = CAMPAIGN_MONTHS.find((row) => row.month === date.month)
  return month ? `${date.day} ${month.genitive}` : `${date.day}`
}

export function formatCampaignShort(date: CampaignDate): string {
  const month = CAMPAIGN_MONTHS.find((row) => row.month === date.month)
  return month ? `${date.day} ${month.short}` : `${date.day}`
}

/**
 * Six faces of the month weather die (art from «Pogoda kubik.psd»).
 * Face art is looked up by weather kind via `dieFaceSrc`.
 */
export const WEATHER_DICE: Record<CampaignMonth, readonly Weather[]> = {
  8: ['sun', 'sun', 'rain', 'sun', 'storm', 'sun'],
  9: ['fog', 'sun', 'rain', 'sun', 'storm', 'sun'],
  10: ['fog', 'sun', 'rain', 'sun', 'rain', 'storm'],
  11: ['fog', 'sun', 'rain', 'snow', 'rain', 'storm'],
}

export type DieFace = 1 | 2 | 3 | 4 | 5 | 6

export function rollMonthDie(month: CampaignMonth): { face: DieFace; weather: Weather } {
  const face = (1 + Math.floor(Math.random() * 6)) as DieFace
  return { face, weather: WEATHER_DICE[month][face - 1]! }
}

export function dieFaceSrc(month: CampaignMonth, face: DieFace): string {
  // Colored tiles from «Pogoda kubik.psd» — one art per weather kind.
  const kind = WEATHER_DICE[month][face - 1]!
  return `/weather/${kind}.webp?v=5`
}

/** Leading blanks, then the days, padded so Sunday stays the last column. */
export function monthCells(month: CampaignMonth, days: number): (number | null)[] {
  const leading = weekdayIndex({ month, day: 1 })
  const cells: (number | null)[] = Array.from({ length: leading }, () => null)
  for (let day = 1; day <= days; day++) cells.push(day)
  while (cells.length % 7 !== 0) cells.push(null)
  return cells
}
