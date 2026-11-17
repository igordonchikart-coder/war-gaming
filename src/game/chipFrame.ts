/** Shared full counter edge. Tray CSS vars + map canvas use the same geometry. */
/**
 * Tray card width (CSS px) in the counters aid panel (~20rem / 3 cols).
 * Map scales border + radius from this so proportions match the tray.
 */
export const CHIP_FRAME_REF = 92

/** Fill under transparent anti-aliased corners. */
export const CHIP_FRAME_PANEL = '#f3e6cc'

export const CHIP_FRAME = {
  // Original 241px art has an outer corner radius of roughly 18px.
  radiusPx: 7,
  borderPx: 1.25,
  depthPx: 2.2,
  shadowBlurPx: 4.5,
  idle: 'rgba(104, 84, 57, 0.52)',
  hot: 'rgb(126, 91, 46)',
  selected: 'rgb(214, 171, 78)',
  edge: 'rgb(137, 105, 63)',
  edgeHot: 'rgb(112, 78, 40)',
  edgeSelected: 'rgb(177, 132, 47)',
  highlight: 'rgba(255, 253, 244, 0.82)',
  shade: 'rgba(58, 40, 24, 0.38)',
  shadow: 'rgba(38, 27, 17, 0.38)',
} as const

export type ChipFrameTone = 'idle' | 'hot' | 'selected'

export function chipFrameStroke(tone: ChipFrameTone): string {
  if (tone === 'selected') return CHIP_FRAME.selected
  if (tone === 'hot') return CHIP_FRAME.hot
  return CHIP_FRAME.idle
}

export function chipFrameEdge(tone: ChipFrameTone): string {
  if (tone === 'selected') return CHIP_FRAME.edgeSelected
  if (tone === 'hot') return CHIP_FRAME.edgeHot
  return CHIP_FRAME.edge
}

/** Selected edge reads slightly thicker without changing the art rectangle. */
export function chipFrameBorderScale(tone: ChipFrameTone): number {
  return tone === 'selected' ? 1.55 : tone === 'hot' ? 1.2 : 1
}

/** Keep tray CSS in lockstep with map canvas. */
export function applyChipFrameCss() {
  const root = document.documentElement.style
  root.setProperty('--chip-frame-radius', `${CHIP_FRAME.radiusPx}px`)
  root.setProperty('--chip-frame-border', `${CHIP_FRAME.borderPx}px`)
  root.setProperty('--chip-frame-idle', CHIP_FRAME.idle)
  root.setProperty('--chip-frame-hot', CHIP_FRAME.hot)
  root.setProperty('--chip-frame-selected', CHIP_FRAME.selected)
  root.setProperty('--chip-frame-depth', `${CHIP_FRAME.depthPx}px`)
  root.setProperty('--chip-frame-shadow-blur', `${CHIP_FRAME.shadowBlurPx}px`)
  root.setProperty('--chip-frame-edge', CHIP_FRAME.edge)
  root.setProperty('--chip-frame-edge-hot', CHIP_FRAME.edgeHot)
  root.setProperty('--chip-frame-edge-selected', CHIP_FRAME.edgeSelected)
  root.setProperty('--chip-frame-highlight', CHIP_FRAME.highlight)
  root.setProperty('--chip-frame-shade', CHIP_FRAME.shade)
  root.setProperty('--chip-frame-shadow', CHIP_FRAME.shadow)
}
