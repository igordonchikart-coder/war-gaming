/** Action / state tokens from rules pp. 32–37. Art in public/marks. */

import type { TokenKind } from '../map/model/types'

export type { TokenKind }

/** Where the token sits. Unit-bound tokens also keep q/r of the host hex for drawing. */
export type TokenAnchor = 'hex' | 'unit'

export interface TokenDef {
  id: TokenKind
  title: string
  src: string
  anchor: TokenAnchor
  /** Short English note for the palette. */
  note: string
}

export const TOKEN_DEFS: readonly TokenDef[] = [
  {
    id: 'transport',
    title: 'Transport',
    src: '/marks/transport.png',
    anchor: 'unit',
    note: '+2 OP. Attach to a regiment.',
  },
  {
    id: 'apc',
    title: 'APC',
    src: '/marks/apc.png',
    anchor: 'unit',
    note: '+1 AP / +2 OP. Attach to a regiment.',
  },
  {
    id: 'mines',
    title: 'Mines',
    src: '/marks/skull.png',
    anchor: 'hex',
    note: 'Mined hex. Pioneers clear with gear.',
  },
  {
    id: 'stuka',
    title: 'Ju 87 Stuka',
    src: '/marks/plane.png',
    anchor: 'hex',
    note: 'Loyalist strategic request (p.33) · not an Attack marker. City / bridge / pontoon → strike next day → Destroy the day after. Max 3. Flak ZOC blocks / cancels.',
  },
  {
    id: 'repair',
    title: 'Repair',
    src: '/marks/tools.png',
    anchor: 'hex',
    note: 'Engineering work. Needed before a pontoon.',
  },
  {
    id: 'attack',
    title: 'Attack',
    src: '/marks/arrow-red.png',
    anchor: 'hex',
    note: 'Declare after movement. Resolve rolls CRT (ratio), retreat, advance.',
  },
  {
    id: 'destroy',
    title: 'Destroyed',
    src: '/marks/fire.png',
    anchor: 'hex',
    note: 'Destroyed / struck hex or result of a Stuka strike.',
  },
  {
    id: 'hospital',
    title: 'Field hospital',
    src: '/marks/medic.png',
    anchor: 'unit',
    note: 'Red Cross. One full day without move/attack, then flip to full.',
  },
  {
    id: 'pontoon',
    title: 'Pontoon',
    src: '/marks/bridge.png',
    anchor: 'hex',
    note: 'p.37 · pioneer + engineering gear · river section · 1 day → pontoon on the edge. Fog / enemy ZOC forbid.',
  },
  {
    id: 'recon',
    title: 'Stealth move',
    src: '/equipment/recon-grey.webp',
    anchor: 'unit',
    note: 'Spend recon equipment to ignore enemy ZOC for this day. Luchs may block it.',
  },
]

const BY_ID = new Map(TOKEN_DEFS.map((d) => [d.id, d]))

export function tokenDef(kind: TokenKind): TokenDef | undefined {
  return BY_ID.get(kind)
}

export function isTokenKind(raw: unknown): raw is TokenKind {
  return typeof raw === 'string' && BY_ID.has(raw as TokenKind)
}

let tokenSeq = 0

export function newTokenId(): string {
  tokenSeq += 1
  return `tok-${Date.now().toString(36)}-${tokenSeq}`
}
