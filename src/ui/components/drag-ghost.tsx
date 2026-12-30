import { type MotionValue, animate, motion, useReducedMotion } from 'motion/react'
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { useTileWindow } from '../../app-windows/tile-window-context'
import type { DragFrame } from '../drag/drag-session'
import { useDragTilt } from '../hooks/use-drag-tilt'

/** The cards drawn of a stack: the top one and three behind it. */
const STACK_MAX = 4
/** The least distance of the grab point from the ghost's edges, px. */
const GRAB_INSET_PX = 8
/** The ghost settling into its place with a slight overshoot (as AuxxAI's sidebar, after Define). */
const SETTLE = { duration: 0.35, ease: [0.18, 0.67, 0.6, 1.22] } as const
/** The cards springing into a frame and back (drag views onto sheets, DVS11): a small overshoot. */
const FRAME_SPRING = { type: 'spring', bounce: 0.3, duration: 0.4 } as const
/** How long a settled frame takes to fade, leaving the target's own outline, seconds. */
const FRAME_FADE_S = 0.1

const CARD_CLASS =
  'flex max-w-48 items-center gap-2 rounded-md border bg-popover px-2 py-1 text-sm shadow-md [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground'

/** A dragged item's card in the drag ghost: an icon and a name. */
export function DragCard({ icon, name }: { icon?: ReactNode; name: string }) {
  return (
    <span className={CARD_CLASS}>
      {icon}
      <span className="truncate">{name}</span>
    </span>
  )
}

/**
 * A card of the stack, `index` 0 on top (as AuxxAI's stacked overlay): each lower card is turned a
 * little more to alternating sides, shifted 3 px up and left and scaled down 2 %.
 */
function stackStyle(index: number, count: number): CSSProperties {
  if (index === 0) return { position: 'relative', zIndex: count }
  const turn = (1 + (index - 1) * 0.5) * (index % 2 === 1 ? -1 : 1)
  return {
    position: 'absolute',
    left: 0,
    top: 0,
    zIndex: count - index,
    transform: `translate(${-index * 3}px, ${-index * 3}px) rotate(${turn}deg) scale(${1 - index * 0.02})`,
  }
}

/**
 * The picture that follows the pointer while rows are dragged (`useListDrag`), in a portal on the
 * body: `cards` stacked with the first on top (at most four are drawn), a badge with `count` for
 * several, tilting with the vertical move around the grab point (`useDragTilt`).
 *
 * With `settleTo` (the released drag's place, viewport px) it straightens, moves there and calls
 * `onSettled`. `status` is a line under the cards (the drag session's refusal).
 *
 * With `frame` (a target that follows the pointer, DVS11) the cards spring into a rectangle of the
 * frame's size held at its inset, which fades once settled so the target's own outline remains;
 * without it again, the cards spring back. Under reduced motion both change at once.
 */
export function DragGhost({
  pointer,
  grab,
  cards,
  count,
  settleTo,
  onSettled,
  status,
  container,
  frame = null,
}: {
  pointer: { x: MotionValue<number>; y: MotionValue<number> }
  /** Where the pointer holds the dragged row, px from its top-left corner. */
  grab: { x: number; y: number }
  /** The dragged items' cards, the grabbed one first. */
  cards: readonly ReactNode[]
  count: number
  settleTo: { left: number; top: number } | null
  onSettled: () => void
  /** A line under the cards while dragging (why the row under the pointer refuses the drop). */
  status?: ReactNode
  /** Where the ghost is drawn; default the body of the window it renders in. */
  container?: HTMLElement
  /** The rectangle the cards become over a target that follows the pointer; null: the cards. */
  frame?: DragFrame | null
}) {
  const reduceMotion = useReducedMotion() ?? false
  const tile = useTileWindow()
  const box = useRef<HTMLDivElement>(null)
  // The grab point on the ghost: the row's, kept inside the ghost (which is smaller than a row).
  const [hold, setHold] = useState({
    x: Math.min(grab.x, GRAB_INSET_PX * 2),
    y: Math.min(grab.y, GRAB_INSET_PX * 2),
    right: false,
  })
  // The cards' size, where a frame springs out from (measured with the cards, before any frame).
  const [cardSize, setCardSize] = useState<{ width: number; height: number } | null>(null)
  useLayoutEffect(() => {
    const size = box.current?.getBoundingClientRect()
    if (!size) return
    setCardSize({ width: size.width, height: size.height })
    const inside = (value: number, extent: number) =>
      Math.max(Math.min(GRAB_INSET_PX, extent / 2), Math.min(value, extent - GRAB_INSET_PX))
    const x = inside(grab.x, size.width)
    setHold({ x, y: inside(grab.y, size.height), right: x > size.width / 2 })
  }, [grab.x, grab.y])

  const tilt = useDragTilt({
    y: pointer.y,
    origin: hold,
    grabbedRight: hold.right,
    active: !settleTo && !frame,
  })
  // A frame fades once it has settled at its size; a new frame (re-entering) shows again.
  const [faded, setFaded] = useState(false)
  const framed = !!frame
  useEffect(() => {
    if (!framed) setFaded(false)
  }, [framed])
  const spring = reduceMotion ? { duration: 0 } : FRAME_SPRING

  const done = useRef(onSettled)
  done.current = onSettled
  const left = settleTo?.left
  const top = settleTo?.top
  useEffect(() => {
    if (left === undefined || top === undefined) return
    let live = true
    const moves = [
      animate(pointer.x, left + hold.x, SETTLE),
      animate(pointer.y, top + hold.y, SETTLE),
    ]
    void Promise.all(moves).then(() => {
      if (live) done.current()
    })
    return () => {
      live = false
      for (const move of moves) move.stop()
    }
  }, [left, top, hold.x, hold.y, pointer.x, pointer.y])

  const shown = cards.slice(0, STACK_MAX)
  return createPortal(
    <motion.div
      aria-hidden
      data-drag-ghost
      className="pointer-events-none fixed top-0 left-0 z-[1000]"
      style={{ x: pointer.x, y: pointer.y }}
    >
      {/* The tilted card sits in an unturned box, which is the one measured. */}
      <motion.div
        ref={box}
        className="w-max"
        initial={false}
        animate={{
          marginLeft: -(frame ? frame.inset : hold.x),
          marginTop: -(frame ? frame.inset : hold.y),
        }}
        transition={spring}
      >
        {frame ? (
          <motion.div
            data-drag-ghost-frame
            data-width={Math.round(frame.width)}
            data-height={Math.round(frame.height)}
            className="flex items-start overflow-hidden rounded-sm border-2 border-info bg-info/10 p-1 text-xs font-medium text-info shadow-md"
            initial={
              cardSize ? { width: cardSize.width, height: cardSize.height, opacity: 1 } : false
            }
            animate={{ width: frame.width, height: frame.height, opacity: faded ? 0 : 1 }}
            transition={{
              ...spring,
              opacity: { duration: reduceMotion ? 0 : FRAME_FADE_S },
            }}
            onAnimationComplete={() => setFaded(true)}
          >
            {frame.label ? <span className="truncate">{frame.label}</span> : null}
          </motion.div>
        ) : (
          <motion.div
            {...tilt}
            className="relative"
            initial={cardSize && !reduceMotion ? { scale: 0.6, opacity: 0 } : false}
            animate={{ ...tilt.animate, scale: 1, opacity: 1 }}
            transition={{ ...tilt.transition, scale: spring, opacity: spring }}
          >
            {shown
              .map((card, index) => (
                <div key={index} style={stackStyle(index, shown.length)}>
                  {card}
                </div>
              ))
              .reverse()}
            {count > 1 && (
              <span
                data-drag-ghost-count
                className="absolute -top-2 -right-2 z-[5] inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-info px-1 text-[10px] leading-none font-medium text-white"
              >
                {count}
              </span>
            )}
          </motion.div>
        )}
        {(status ?? frame?.note) ? (
          <div
            data-drag-ghost-status
            className={`mt-2 max-w-64 rounded-md border bg-popover px-2 py-1 text-xs shadow-md ${status ? 'text-destructive' : 'text-muted-foreground'}`}
          >
            {status ?? frame?.note}
          </div>
        ) : null}
      </motion.div>
    </motion.div>,
    container ?? tile.document.body,
  )
}
