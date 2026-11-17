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
    note: 'Request → next turn strike. Max 3. Flak 155 blocks.',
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
    note: 'Declare after movement. Resolve when the side finishes moving.',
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
    note: 'Red Cross. Two full days without move/attack, then flip to full.',
  },
  {
    id: 'pontoon',
    title: 'Pontoon',
    src: '/marks/bridge.png',
    anchor: 'hex',
    note: 'Pontoon crossing. Fog forbids building.',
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
