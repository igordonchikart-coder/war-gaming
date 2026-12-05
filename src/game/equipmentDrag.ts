export const EQUIPMENT_DRAG_MIME = 'application/x-munchen-equipment'

export interface EquipmentDragPayload {
  tokenId: string
  /** Present when moving a card that is already assigned to a printed slot. */
  gearId?: string
}

export function writeEquipmentDrag(dataTransfer: DataTransfer, payload: EquipmentDragPayload): void {
  const encoded = JSON.stringify(payload)
  dataTransfer.setData(EQUIPMENT_DRAG_MIME, encoded)
  dataTransfer.setData('text/plain', encoded)
  dataTransfer.effectAllowed = 'copyMove'
}

export function readEquipmentDrag(dataTransfer: DataTransfer): EquipmentDragPayload | null {
  const raw = dataTransfer.getData(EQUIPMENT_DRAG_MIME) || dataTransfer.getData('text/plain')
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (typeof parsed.tokenId !== 'string') return null
    return {
      tokenId: parsed.tokenId,
      ...(typeof parsed.gearId === 'string' ? { gearId: parsed.gearId } : {}),
    }
  } catch {
    return null
  }
}
