/** Division sheets from «Division 2.psd» — one card per formation. */

export interface DivisionSheet {
  id: string
  /** Matches UnitDef.formation */
  formation: string
  src: string
  title: string
}

export const DIVISION_SHEETS: readonly DivisionSheet[] = [
  {
    id: '90-panzergrenadier',
    formation: '90. Panzergrenadier',
    src: '/divisions/90-panzergrenadier.webp',
    title: '90. Panzergrenadier-Division',
  },
  {
    id: '2-gebirgs',
    formation: '2. Gebirgs',
    src: '/divisions/2-gebirgs.webp',
    title: '2. Gebirgs-Division',
  },
  {
    id: '5-panzergrenadier',
    formation: '5. Panzergrenadier',
    src: '/divisions/5-panzergrenadier.webp',
    title: '5. Panzergrenadier-Division',
  },
  {
    id: '1-sicherungs',
    formation: '1. Sicherungs',
    src: '/divisions/1-sicherungs.webp',
    title: '1. Sicherungs-Division',
  },
  {
    id: 'grossdeutschland',
    formation: 'Großdeutschland',
    src: '/divisions/grossdeutschland.webp',
    title: "Division 'Großdeutschland'",
  },
  {
    id: '17-grenadier',
    formation: '17. Grenadier',
    src: '/divisions/17-grenadier.webp',
    title: '17. Grenadier-Division',
  },
  {
    id: '133-festungs',
    formation: '133. Festungs',
    src: '/divisions/133-festungs.webp',
    title: '133. Festungs-Division',
  },
  {
    id: '33-reserve-panzer',
    formation: '33. Reserve-Panzer',
    src: '/divisions/33-reserve-panzer.webp',
    title: '33. Reserve-Panzer-Division',
  },
  {
    id: 'red-bears',
    formation: 'The Red Bears',
    src: '/divisions/red-bears.webp',
    title: 'The Red Bears',
  },
  {
    id: 'order-of-fenrir',
    formation: 'Order of Fenrir',
    src: '/divisions/order-of-fenrir.webp',
    title: 'The Order of Fenrir',
  },
]
