import { useEffect, useRef } from 'react'
import {
  CAMPAIGN_MONTHS,
  WEATHER_DICE,
  dieFaceSrc,
  formatCampaignDate,
  isSunday,
  monthCells,
  type DieFace,
} from '../game/calendar'
import type { CampaignDate, CampaignMonth } from '../map/model/types'
import { weatherLabel, weatherNote } from '../game/move'
import { useT } from '../i18n'
import type { Weather } from '../game/tables'
import { CloseGlyph } from './sheetIcons'

function adjacentMonth(month: CampaignMonth, delta: -1 | 1): CampaignMonth | null {
  const index = CAMPAIGN_MONTHS.findIndex((row) => row.month === month)
  const next = CAMPAIGN_MONTHS[index + delta]
  return next ? next.month : null
}

/** Full left board: months + weather table. Pixel size of public/calendar/board.jpg */
const BOARD = {
  src: '/calendar/board.jpg?v=1',
  w: 3620,
  h: 13302,
} as const

/**
 * Day-cell grids on the board (Mon→Sun columns). Measured on the printed art.
 * Shared column edges; per-month row edges.
 */
const MONTH_GRID: Record<
  CampaignMonth,
  { cols: readonly number[]; rows: readonly number[] }
> = {
  8: {
    cols: [916, 1300, 1684, 2068, 2452, 2836, 3220, 3564],
    rows: [281, 697, 1113, 1529, 1953, 2349],
  },
  9: {
    cols: [916, 1300, 1684, 2068, 2452, 2836, 3220, 3564],
    rows: [2641, 3057, 3473, 3889, 4308, 4705],
  },
  10: {
    cols: [916, 1300, 1684, 2068, 2452, 2836, 3220, 3564],
    rows: [5051, 5435, 5843, 6264, 6680, 7095, 7454],
  },
  11: {
    cols: [916, 1300, 1684, 2068, 2452, 2836, 3220, 3564],
    rows: [7817, 8240, 8659, 9075, 9491, 9893],
  },
}

/** Y start of the weather / OP cost table on the board. */
const WEATHER_SCROLL_Y = 10200

function pct(n: number, total: number): string {
  return `${(n / total) * 100}%`
}

interface CalendarSheetProps {
  date: CampaignDate
  weather: Weather
  face: DieFace | null
  /** Face shown while the die is spinning; wins over `face` for the highlight. */
  previewFace: DieFace | null
  spinning: boolean
  /** Scroll board to the weather table (Aids → Weather). */
  focusWeather?: boolean
  onDate: (date: CampaignDate) => void
  onRoll: () => void
  onFace: (face: DieFace) => void
  onClose: () => void
}

function dieOdds(month: CampaignDate['month']): string {
  const counts = new Map<Weather, number>()
  for (const kind of WEATHER_DICE[month]) counts.set(kind, (counts.get(kind) ?? 0) + 1)
  return [...counts.entries()].map(([kind, count]) => `${count} ${weatherLabel(kind).toLowerCase()}`).join(' · ')
}

export function CalendarSheet({
  date,
  weather,
  face,
  previewFace,
  spinning,
  focusWeather = false,
  onDate,
  onRoll,
  onFace,
  onClose,
}: CalendarSheetProps) {
  const t = useT()
  const month = CAMPAIGN_MONTHS.find((row) => row.month === date.month)!
  const scrollRef = useRef<HTMLDivElement>(null)
  const shownFace = previewFace ?? face
  const weatherKind = shownFace ? WEATHER_DICE[date.month][shownFace - 1]! : weather

  useEffect(() => {
    const root = scrollRef.current
    if (!root) return
    const imgH = root.querySelector('img')?.clientHeight ?? 0
    if (imgH <= 0) return
    if (focusWeather) {
      root.scrollTop = (WEATHER_SCROLL_Y / BOARD.h) * imgH - 8
      return
    }
    const grid = MONTH_GRID[date.month]
    const top = (grid.rows[0]! / BOARD.h) * imgH
    root.scrollTop = Math.max(0, top - 12)
  }, [date.month, focusWeather])

  return (
    <section className="aid aid--calendar-board" aria-label={t('calendar.title')}>
      <header className="aid__head">
        <h2 className="aid__title">{t('calendar.title')} 1944</h2>
        <button type="button" className="aid__close" onClick={onClose} aria-label={t('calendar.close')}>
          <CloseGlyph size={10} />
        </button>
      </header>
      <div className="cal-turn">
        <div className="cal-turn__date">
          <button
            type="button"
            className="cal-turn__nav"
            disabled={spinning || adjacentMonth(date.month, -1) == null}
            aria-label="Previous month"
            onClick={() => {
              const prev = adjacentMonth(date.month, -1)
              if (prev != null) onDate({ month: prev, day: 1 })
            }}
          >
            ‹
          </button>
          <p className="aid__date">
            {formatCampaignDate(date)}
            {isSunday(date) ? ' · Sunday' : ''}
            {' · '}
            {weatherLabel(weatherKind)}
          </p>
          <button
            type="button"
            className="cal-turn__nav"
            disabled={spinning || adjacentMonth(date.month, 1) == null}
            aria-label="Next month"
            onClick={() => {
              const next = adjacentMonth(date.month, 1)
              if (next != null) onDate({ month: next, day: 1 })
            }}
          >
            ›
          </button>
        </div>
        <button type="button" className="die-roll" onClick={onRoll} disabled={spinning}>
          Roll
        </button>
      </div>
      <div className={`die-row${spinning ? ' is-spinning' : ''}`}>
        <div className="die-faces" role="group" aria-label={`Die, ${month.name}`}>
          {WEATHER_DICE[date.month].map((kind, index) => {
            const dieFace = (index + 1) as DieFace
            const active = shownFace === dieFace
            return (
              <button
                key={dieFace}
                type="button"
                className={`die-face${active ? ' is-rolled' : ''}${spinning && active ? ' is-spin' : ''}`}
                aria-pressed={active}
                aria-label={`${weatherLabel(kind)}, face ${dieFace}`}
                title={`${weatherLabel(kind)}, face ${dieFace}`}
                disabled={spinning}
                onClick={() => onFace(dieFace)}
              >
                <img src={dieFaceSrc(date.month, dieFace)} alt="" />
              </button>
            )
          })}
        </div>
      </div>
      <p className="die-odds">{dieOdds(date.month)}</p>
      <div className="cal-board-scroll" ref={scrollRef}>
        <div className="cal-photo cal-photo--board">
          <img src={BOARD.src} alt="Campaign calendar and weather table" width={BOARD.w} height={BOARD.h} />
          {CAMPAIGN_MONTHS.map((row) => {
            const grid = MONTH_GRID[row.month]
            const cells = monthCells(row.month, row.days)
            const colWidths = grid.cols.slice(1).map((edge, index) => `${edge - grid.cols[index]!}fr`).join(' ')
            const rowHeights = grid.rows.slice(1).map((edge, index) => `${edge - grid.rows[index]!}fr`).join(' ')
            return (
              <div
                key={row.month}
                className="cal-photo__month"
                style={{
                  left: pct(grid.cols[0]!, BOARD.w),
                  width: pct(grid.cols[grid.cols.length - 1]! - grid.cols[0]!, BOARD.w),
                  top: pct(grid.rows[0]!, BOARD.h),
                  height: pct(grid.rows[grid.rows.length - 1]! - grid.rows[0]!, BOARD.h),
                  gridTemplateColumns: colWidths,
                  gridTemplateRows: rowHeights,
                }}
              >
                {cells.map((day, index) => {
                  if (day == null) return <span key={`${row.month}-gap-${index}`} />
                  const cell = { month: row.month, day }
                  const sunday = isSunday(cell)
                  const today = date.month === row.month && date.day === day
                  return (
                    <button
                      key={`${row.month}-${day}`}
                      type="button"
                      className={`cal-photo__day${today ? ' is-today' : ''}`}
                      aria-current={today ? 'date' : undefined}
                      aria-label={`${day} ${row.name}${sunday ? ', Sunday' : ''}`}
                      disabled={spinning}
                      onClick={() => onDate(cell)}
                    />
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>
      <p className="aid__note">
        A new turn advances the date and rolls this month's die. Red days are Sundays. Weather costs are on the
        bottom of this sheet. {weatherNote(weather)}
      </p>
    </section>
  )
}
