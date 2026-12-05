import {
  useCallback,
  useLayoutEffect,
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

function clampPos(
  x: number,
  y: number,
  elW: number,
  elH: number,
  parentW: number,
  parentH: number,
) {
  const maxX = Math.max(8, parentW - elW - 8)
  const maxY = Math.max(8, parentH - elH - 8)
  return {
    x: Math.min(Math.max(8, x), maxX),
    y: Math.min(Math.max(8, y), maxY),
  }
}

/**
 * Draggable overlay for player aids. Drag from the title bar (not from buttons).
 * Keeps the panel inside the viewport when content grows (e.g. Battle console).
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

  const keepInView = useCallback(() => {
    const el = rootRef.current
    if (!el) return
    const parent = el.offsetParent as HTMLElement | null
    const parentW = parent?.clientWidth ?? window.innerWidth
    const parentH = parent?.clientHeight ?? window.innerHeight
    const elW = el.offsetWidth || width
    const elH = el.offsetHeight || 120
    setPos((prev) => {
      const next = clampPos(prev.x, prev.y, elW, elH, parentW, parentH)
      if (next.x === prev.x && next.y === prev.y) return prev
      return next
    })
  }, [width])

  useLayoutEffect(() => {
    keepInView()
    const el = rootRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => keepInView())
    ro.observe(el)
    window.addEventListener('resize', keepInView)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', keepInView)
    }
  }, [keepInView, children])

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

  const onPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const drag = dragRef.current
      if (!drag || drag.pointerId !== e.pointerId) return
      const parent = e.currentTarget.offsetParent as HTMLElement | null
      const parentW = parent?.clientWidth ?? window.innerWidth
      const parentH = parent?.clientHeight ?? window.innerHeight
      const el = rootRef.current
      const elW = el?.offsetWidth ?? width
      const elH = el?.offsetHeight ?? 120
      setPos(
        clampPos(
          drag.originX + (e.clientX - drag.startX),
          drag.originY + (e.clientY - drag.startY),
          elW,
          elH,
          parentW,
          parentH,
        ),
      )
    },
    [width],
  )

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
      onFocusCapture={() => {
        onRaise()
        keepInView()
      }}
    >
      {children}
    </div>
  )
}
