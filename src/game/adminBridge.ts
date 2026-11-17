import type { MapData } from '../map/model/types'
import { adminMessageTargetOrigin } from './access'
import type { StatOverrides } from './roster'

export const GAME_BRIDGE_CHANNEL = 'munchen-1944-admin-v1'

export interface AdminGameSnapshot {
  version: 1
  map: MapData
  unitStats: StatOverrides
  savedAt: string
}

type GameToAdminMessage =
  | { channel: typeof GAME_BRIDGE_CHANNEL; type: 'ready' }
  | { channel: typeof GAME_BRIDGE_CHANNEL; type: 'snapshot'; snapshot: AdminGameSnapshot }

type AdminToGameMessage =
  | { channel: typeof GAME_BRIDGE_CHANNEL; type: 'hydrate'; snapshot: AdminGameSnapshot }
  | { channel: typeof GAME_BRIDGE_CHANNEL; type: 'request-snapshot' }

function targetOrigin(): string {
  return adminMessageTargetOrigin()
}

function post(message: GameToAdminMessage): void {
  if (window.parent === window) return
  window.parent.postMessage(message, targetOrigin())
}

export function announceAdminBridgeReady(): void {
  post({ channel: GAME_BRIDGE_CHANNEL, type: 'ready' })
}

export function publishAdminSnapshot(snapshot: AdminGameSnapshot): void {
  post({ channel: GAME_BRIDGE_CHANNEL, type: 'snapshot', snapshot })
}

export function subscribeAdminBridge(handlers: {
  onHydrate: (snapshot: AdminGameSnapshot) => void
  onRequestSnapshot: () => void
}): () => void {
  const allowedOrigin = adminMessageTargetOrigin()
  const onMessage = (event: MessageEvent<AdminToGameMessage>) => {
    if (event.source !== window.parent) return
    if (allowedOrigin !== '*' && event.origin !== allowedOrigin) return
    const message = event.data
    if (!message || message.channel !== GAME_BRIDGE_CHANNEL) return
    if (message.type === 'hydrate') handlers.onHydrate(message.snapshot)
    if (message.type === 'request-snapshot') handlers.onRequestSnapshot()
  }
  window.addEventListener('message', onMessage)
  return () => window.removeEventListener('message', onMessage)
}
