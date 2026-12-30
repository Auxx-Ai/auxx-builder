/**
 * The phone's sheet over the canvas (PT2, PT3): from the bottom, above the dock, at 60% of the
 * height; on its side from the right, beside the dock's rail. Dragged by its handle: down (or out)
 * closes it, by distance or by speed, up makes it tall. A tap outside and Escape close it. The dock
 * stays usable, so it is not a modal dialog.
 */
import { AnimatePresence, type PanInfo, motion, MotionConfig, useDragControls } from 'motion/react'
import { type PointerEventHandler, type ReactNode, useEffect, useRef, useState } from 'react'
import { SHELL_EASE } from '../../motion'
import { phoneSheetRelease } from './phone-sheet-release'
import { usePhoneSideways } from './phone-shell-store'

const TRANSITION = { duration: 0.18, ease: SHELL_EASE }

export interface PhoneSheetProps {
  open: boolean
  label: string
  /** Closed by the person (a drag, a tap outside, Escape), not by a command. */
  onDismiss: () => void
  /** Under the handle, above the scrolling body: the Tools sheet's tabs. */
  header?: ReactNode
  /** Remembers the canvas's focus before a press takes it (`AppBarMenus.captureFocus`). */
  captureFocus?: PointerEventHandler<HTMLElement>
  children: ReactNode
}

export function PhoneSheet({ open, ...props }: PhoneSheetProps) {
  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence>{open && <Sheet key="sheet" {...props} />}</AnimatePresence>
    </MotionConfig>
  )
}

function Sheet({
  label,
  onDismiss,
  header,
  captureFocus,
  children,
}: Omit<PhoneSheetProps, 'open'>) {
  const sideways = usePhoneSideways()
  const axis = sideways ? 'x' : 'y'
  const [tall, setTall] = useState(false)
  const controls = useDragControls()
  const panel = useRef<HTMLElement>(null)
  // A drag's release also clicks the handle it started on.
  const dragged = useRef(false)
  useEffect(() => panel.current?.focus({ preventScroll: true }), [])
  const onDragEnd = (_: unknown, info: PanInfo) => {
    const release = phoneSheetRelease({
      offset: info.offset[axis],
      velocity: info.velocity[axis],
      tall,
    })
    if (release === 'close') onDismiss()
    else setTall(!sideways && release === 'tall')
  }
  const away = { [axis]: '110%' }
  return (
    <>
      <motion.div
        className="phone-sheet-scrim"
        aria-hidden
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={TRANSITION}
        onClick={onDismiss}
      />
      <motion.section
        ref={panel}
        role="dialog"
        aria-label={label}
        tabIndex={-1}
        className="phone-sheet"
        data-phone-sheet=""
        data-tall={tall || undefined}
        initial={away}
        animate={{ [axis]: 0 }}
        exit={away}
        transition={TRANSITION}
        drag={axis}
        dragControls={controls}
        dragListener={false}
        dragConstraints={{ top: 0, bottom: 0, left: 0, right: 0 }}
        dragElastic={sideways ? { left: 0, right: 1 } : { top: 0.15, bottom: 1 }}
        dragMomentum={false}
        onDragStart={() => {
          dragged.current = true
        }}
        onDragEnd={onDragEnd}
        onPointerDownCapture={captureFocus}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || !event.currentTarget.contains(event.target as Node)) return
          event.preventDefault()
          event.stopPropagation()
          onDismiss()
        }}
      >
        <button
          type="button"
          className="phone-sheet-handle"
          aria-label={sideways ? `Close ${label}` : tall ? `Shrink ${label}` : `Enlarge ${label}`}
          onPointerDown={(event) => {
            dragged.current = false
            controls.start(event)
          }}
          onClick={() => {
            if (dragged.current) return
            if (sideways) onDismiss()
            else setTall(!tall)
          }}
        >
          <span aria-hidden />
        </button>
        {header}
        <div className="phone-sheet-body">{children}</div>
      </motion.section>
    </>
  )
}
