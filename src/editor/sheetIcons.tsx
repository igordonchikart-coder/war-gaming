import type { ReactNode } from 'react'
import type { Terrain } from '../map/model/types'
import type { Weather } from '../game/tables'

/** Cropped from `public/calendar/weather.jpg` header row. */
export type TerrainArtKind = Terrain | 'all' | 'river' | 'bridge'

/** `?v=` busts cache after re-crops from weather.jpg. */
const TERRAIN_ART_SRC: Record<TerrainArtKind, string> = {
  all: '/terrain/all.webp?v=3',
  road: '/terrain/road.webp?v=3',
  field: '/terrain/field.webp?v=3',
  forest: '/terrain/forest.webp?v=3',
  town: '/terrain/town.webp?v=3',
  swamp: '/terrain/swamp.webp?v=3',
  bridge: '/terrain/bridge.webp?v=3',
  river: '/terrain/river.webp?v=3',
}

/** Weather-sheet terrain thumbnails for the Edit palette. */
export function TerrainArt({ kind }: { kind: TerrainArtKind }) {
  return (
    <img
      className="terrain-art"
      src={TERRAIN_ART_SRC[kind]}
      alt=""
      draggable={false}
      width={44}
      height={44}
    />
  )
}

function Frame({
  size,
  children,
}: {
  size: number
  children: ReactNode
}) {
  return (
    <svg className="sheet-glyph" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      {children}
    </svg>
  )
}

export function TerrainGlyph({ kind, size = 26 }: { kind: Terrain | 'river' | 'bridge'; size?: number }) {
  if (kind === 'road') {
    return (
      <Frame size={size}>
        <rect width="32" height="32" rx="4" fill="#d9c4a0" />
        <path d="M4 24c6-2 8-10 12-12s8-2 12-6" fill="none" stroke="#8a6240" strokeWidth="5" strokeLinecap="round" />
        <path d="M6 22c5-1 7-8 11-10" fill="none" stroke="#f0e2c8" strokeWidth="1" strokeLinecap="round" />
      </Frame>
    )
  }
  if (kind === 'field') {
    return (
      <Frame size={size}>
        <rect width="32" height="32" rx="4" fill="#e2d28a" />
        <path d="M6 22c2-6 3-6 4 0M12 20c2-7 3-7 4 0M18 22c2-6 3-6 4 0M24 21c1.5-5 2.5-5 3.5 0" fill="none" stroke="#a68b3c" strokeWidth="1.4" strokeLinecap="round" />
        <circle cx="10" cy="12" r="1.2" fill="#f0e2a8" />
        <circle cx="20" cy="10" r="1.2" fill="#f0e2a8" />
      </Frame>
    )
  }
  if (kind === 'forest') {
    return (
      <Frame size={size}>
        <rect width="32" height="32" rx="4" fill="#7ea36a" />
        <rect x="8" y="20" width="2.2" height="6" fill="#5a3b24" />
        <rect x="18" y="18" width="2.2" height="8" fill="#5a3b24" />
        <circle cx="9" cy="16" r="5" fill="#2f6b34" />
        <circle cx="19" cy="14" r="6" fill="#245a2c" />
        <circle cx="24" cy="18" r="4" fill="#3d7a3c" />
      </Frame>
    )
  }
  if (kind === 'town') {
    return (
      <Frame size={size}>
        <rect width="32" height="32" rx="4" fill="#e4d2b0" />
        <path d="M7 20 L16 12 L25 20 V27 H7 Z" fill="#c46b4a" />
        <path d="M7 20 L16 12 L25 20" fill="#6e342c" />
        <rect x="14" y="8" width="2.2" height="5" fill="#6e342c" />
        <rect x="13.2" y="21" width="4" height="6" fill="#f3e6cc" />
      </Frame>
    )
  }
  if (kind === 'swamp') {
    return (
      <Frame size={size}>
        <rect width="32" height="32" rx="4" fill="#8aa07a" />
        <ellipse cx="11" cy="18" rx="6" ry="3.2" fill="#4f7d86" />
        <ellipse cx="21" cy="14" rx="5" ry="2.6" fill="#3f6c78" />
        <path d="M7 24c1-4 1-4 2 0M15 25c1-5 1-5 2 0M23 23c1-4 1-4 2 0" fill="none" stroke="#2f4a32" strokeWidth="1.3" strokeLinecap="round" />
      </Frame>
    )
  }
  if (kind === 'river') {
    return (
      <Frame size={size}>
        <rect width="32" height="32" rx="4" fill="#d7c4a2" />
        <path d="M2 12c4 3 6 3 9 0s6-3 9 0 6 3 10 0v8c-4 3-6 3-10 0s-6-3-9 0-5 3-9 0z" fill="#2c6fad" />
      </Frame>
    )
  }
  return (
    <Frame size={size}>
      <rect width="32" height="32" rx="4" fill="#d7c4a2" />
      <path d="M3 20c5 2 7 2 10 0s6-2 9 0 5 2 7 0v4c-3 2-5 2-8 0s-6-2-9 0-5 2-9 0z" fill="#2c6fad" />
      <path d="M6 18h20" stroke="#8a6240" strokeWidth="3" strokeLinecap="round" />
      <path d="M8 15v6M24 15v6" stroke="#6b4a30" strokeWidth="1.4" />
    </Frame>
  )
}

export function WeatherGlyph({ kind, size = 16 }: { kind: Weather; size?: number }) {
  if (kind === 'sun') {
    return (
      <Frame size={size}>
        <circle cx="16" cy="16" r="5" fill="#e2b13c" />
        <g stroke="#e2b13c" strokeWidth="1.6" strokeLinecap="round">
          <path d="M16 5v3M16 24v3M5 16h3M24 16h3M8 8l2 2M22 22l2 2M24 8l-2 2M10 22l-2 2" />
        </g>
      </Frame>
    )
  }
  if (kind === 'fog') {
    return (
      <Frame size={size}>
        <g stroke="#5c6570" strokeWidth="2" strokeLinecap="round">
          <path d="M6 12h20M8 16h16M6 20h20" />
        </g>
      </Frame>
    )
  }
  if (kind === 'snow') {
    return (
      <Frame size={size}>
        <g stroke="#5c6a7c" strokeWidth="1.5" strokeLinecap="round">
          <path d="M16 6v20M8 10l16 12M24 10L8 22" />
          <path d="M16 8l-2 2M16 8l2 2M16 24l-2-2M16 24l2-2" />
        </g>
      </Frame>
    )
  }
  const heavy = kind === 'storm'
  return (
    <Frame size={size}>
      <path d="M8 18a5 5 0 0 1 1-9 6 6 0 0 1 11-1 4.5 4.5 0 0 1 1 9z" fill={heavy ? '#4d5968' : '#8ea0b4'} />
      <g stroke={heavy ? '#2c4f86' : '#5d86b8'} strokeWidth={heavy ? 1.8 : 1.3} strokeLinecap="round">
        <path d="M11 20v5M16 21v6M21 20v5" />
      </g>
    </Frame>
  )
}

/** Centered X for close / remove buttons — avoids font-metric shift of “×”. */
export function CloseGlyph({ size = 12 }: { size?: number }) {
  return (
    <svg className="close-glyph" width={size} height={size} viewBox="0 0 12 12" aria-hidden="true">
      <path
        d="M2.1 2.1l7.8 7.8M9.9 2.1l-7.8 7.8"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  )
}
