/** Shared drag session so the map can preview a counter while HTML5 DnD hides payload data. */

export const UNIT_DRAG_MIME = 'application/x-war-gaming-unit'

export type UnitDragPayload = {
  id: string
  step: 0 | 1
}

let session: UnitDragPayload | null = null
const listeners = new Set<() => void>()

function notify() {
  for (const listener of listeners) listener()
}

export function beginUnitDrag(payload: UnitDragPayload): void {
  session = payload
  notify()
}

export function endUnitDrag(): void {
  if (!session) return
  session = null
  notify()
}

export function currentUnitDrag(): UnitDragPayload | null {
  return session
}

export function subscribeUnitDrag(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function parseUnitDragPayload(raw: string): UnitDragPayload | null {
  try {
    const parsed = JSON.parse(raw) as { id?: unknown; step?: unknown }
    if (typeof parsed.id !== 'string' || !parsed.id) return null
    return { id: parsed.id, step: parsed.step === 1 ? 1 : 0 }
  } catch {
    return null
  }
}
