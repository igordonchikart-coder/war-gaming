import {
  useCallback,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'

interface FloatingAidProps {
  label: string
  /** Stack order; higher is on top. */
  zIndex: number
  initial: { x: number; y: number }
  /** Preferred width of the floating panel. */
  width?: number
  onRaise: () => void
  children: ReactNode
}

/**
 * Draggable overlay for player aids. Drag from the title bar (not from buttons).
 */
export function FloatingAid({
  label,
  zIndex,
  initial,
  width = 340,
  onRaise,
  children,
}: FloatingAidProps) {
  const [pos, setPos] = useState(initial)
  const rootRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
  } | null>(null)

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement
      if (!target.closest('.aid__head')) return
      if (target.closest('button, a, input, select, textarea')) return
      e.preventDefault()
      onRaise()
      dragRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originX: pos.x,
        originY: pos.y,
      }
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    [onRaise, pos.x, pos.y],
  )

  const onPointerMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    const parent = e.currentTarget.offsetParent as HTMLElement | null
    const parentW = parent?.clientWidth ?? window.innerWidth
    const parentH = parent?.clientHeight ?? window.innerHeight
    const el = rootRef.current
    const elW = el?.offsetWidth ?? width
    const elH = el?.offsetHeight ?? 120
    const nextX = drag.originX + (e.clientX - drag.startX)
    const nextY = drag.originY + (e.clientY - drag.startY)
    setPos({
      x: Math.min(Math.max(8, nextX), Math.max(8, parentW - elW - 8)),
      y: Math.min(Math.max(8, nextY), Math.max(8, parentH - Math.min(elH, 80) - 8)),
    })
  }, [width])

  const endDrag = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    dragRef.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
  }, [])

  return (
    <div
      ref={rootRef}
      className="floating-aid"
      role="dialog"
      aria-label={label}
      style={{
        transform: `translate(${pos.x}px, ${pos.y}px)`,
        zIndex,
        width,
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onFocusCapture={onRaise}
    >
      {children}
    </div>
  )
}
