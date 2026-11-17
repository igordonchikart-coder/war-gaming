/** Circular badges from the calendar rail and rules §V tokens. */

export interface SheetMark {
  id: string
  src: string
  title: string
}

export const SHEET_MARKS: SheetMark[] = [
  { id: 'transport', src: '/marks/transport.png', title: 'Transport (+2 OP)' },
  { id: 'apc', src: '/marks/apc.png', title: 'APC (+1 AP / +2 OP)' },
  { id: 'plane', src: '/marks/plane.png', title: 'Ju 87 Stuka' },
  { id: 'fire', src: '/marks/fire.png', title: 'Destroyed' },
  { id: 'arrow-red', src: '/marks/arrow-red.png', title: 'Attack' },
  { id: 'arrow-blue', src: '/marks/arrow-blue.png', title: 'Blue arrow' },
  { id: 'arrow-yellow', src: '/marks/arrow-yellow.png', title: 'Yellow arrow' },
  { id: 'arrow-teal', src: '/marks/arrow-teal.png', title: 'Teal arrow' },
  { id: 'tools', src: '/marks/tools.png', title: 'Repair' },
  { id: 'skull', src: '/marks/skull.png', title: 'Mines' },
  { id: 'medic', src: '/marks/medic.png', title: 'Field hospital' },
  { id: 'bridge', src: '/marks/bridge.png', title: 'Pontoon' },
]
