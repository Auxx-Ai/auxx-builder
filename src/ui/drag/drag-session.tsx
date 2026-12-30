/**
 * The drag session (tree list drag plan): drags that start in one place and drop onto rows
 * somewhere else, such as objects from the selection chip, the Markups List or the selection bar's
 * handle dropped onto a Takeoff condition. A **source** calls `startDrag(event, { type, ids, cards
 * })` from its `pointerdown`; a **target** registers rows that take a payload type with
 * `useDropRows({ type, accepts, onDrop })` and spreads `dropRowProps(id)` on each row. The row
 * under the pointer that accepts the payload is outlined ("into"); a row that refuses it shows the
 * reason as the drag's status line under the ghost (T8), and a release there changes nothing.
 *
 * A target may also follow the pointer while it is over one of its rows (`onOver`, `onLeave`; drag
 * views onto sheets): `onOver` is called on every move and edge-scroll tick over an accepting row
 * and may answer a frame (`DragFrame`) that the ghost springs into from its cards, such as the size
 * of a viewport on a sheet. Leaving the row, or a drag that ends anywhere but on it, calls
 * `onLeave`; a drop calls `onDrop` instead.
 *
 * It shares the drag engine (`drag-engine.ts`: the 5 px threshold, Escape, edge scrolling, the
 * dropped click) and the stacked `DragGhost` with `useListDrag`. The live state is a store outside
 * React state (as the PDF live camera of `PRP-0`): only the ghost and the hovered target re-render.
 * Used by the PDF app only for now (T7).
 */
import { type MotionValue, useMotionValue, useReducedMotion } from 'motion/react'
import {
  createContext,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react'
import { ownerDocument, ownerWindow } from '../../app-windows/owner'
import { DragGhost } from '../components/drag-ghost'
import { isDragPress, scrollerOf, startPointerDrag } from './drag-engine'

/** What a session drags: ids of one kind (`type`, such as `pdf-markups`). */
export interface DragPayload {
  type: string
  ids: readonly string[]
}

/** A source's drag: the payload and its ghost cards (the first on top; at most four are drawn). */
export interface DragSource extends DragPayload {
  cards: readonly ReactNode[]
  /** The element the ghost is grabbed from and goes back to; default the event's `currentTarget`. */
  from?: HTMLElement
}

/** A target's rows: which payloads they take and what a drop does. */
export interface DropRowsOptions {
  /** The payload type the rows take; other drags pass over them. */
  type: string
  /** Null when row `id` takes the payload, else why not (shown under the ghost). */
  accepts: (id: string, payload: DragPayload) => string | null
  /** `at`: the release point, viewport px (a board places its clips there). */
  onDrop: (
    id: string,
    payload: DragPayload,
    at: { x: number; y: number },
    /** The row's element under the release. */
    row: Element | null,
  ) => void
  /**
   * The pointer is over accepting row `id` at `at` (viewport px), on every move and edge-scroll
   * tick. A frame answered here replaces the ghost's cards; null or nothing keeps the cards.
   */
  onOver?: (
    id: string,
    payload: DragPayload,
    at: { x: number; y: number },
    /** The row's element under the pointer (a surface finds its canvas in it). */
    row: Element | null,
  ) => DragFrame | null
  /** The pointer left accepting row `id`, or the drag ended without a drop on it. */
  onLeave?: (id: string, payload: DragPayload) => void
}

/** A rectangle the ghost becomes over a target that follows the pointer (`onOver`). */
export interface DragFrame {
  /** Screen px. */
  width: number
  height: number
  /** How far inside the frame's top-left corner the pointer holds it, px. */
  inset: number
  /** Drawn in the frame (a view's name and scale). */
  label?: ReactNode
  /** A line under the frame (not a refusal: the drop is taken). */
  note?: ReactNode
}

/** Whether two frames draw alike (the store re-renders the ghost only when they do not). */
export function sameFrame(a: DragFrame | null, b: DragFrame | null): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return (
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5 &&
    a.inset === b.inset &&
    a.label === b.label &&
    a.note === b.note
  )
}

/** Whether `over` is a row that takes the drop (a row the target follows). */
const accepting = (over: DragSessionOver | null): over is DragSessionOver =>
  !!over && over.refusal === null

/**
 * The row the pointer leaves when the session's row changes from `before` to `after`: the earlier
 * accepting row, unless the pointer is still over it and it still accepts; else null.
 */
export function leftRow(
  before: DragSessionOver | null,
  after: DragSessionOver | null,
): DragSessionOver | null {
  if (!accepting(before)) return null
  return accepting(after) && after.key === before.key && after.id === before.id ? null : before
}

/** The row under the pointer that takes the payload's type: `refusal` null when it accepts. */
export interface DragSessionOver {
  /** The `useDropRows` the row belongs to. */
  key: string
  id: string
  refusal: string | null
}

/** The session's state while dragging and while its ghost settles. */
export interface DragSessionView {
  payload: DragPayload
  cards: readonly ReactNode[]
  /** Where the pointer holds the source, px from its top-left corner. */
  grab: { x: number; y: number }
  phase: 'dragging' | 'settling'
  over: DragSessionOver | null
  /** The frame the hovered target answered (`onOver`); null: the cards. */
  frame: DragFrame | null
  /** Where the ghost settles (viewport px) after the release. */
  settleTo: { left: number; top: number } | null
  /** The document of the drag's window (the source's), where the ghost is drawn. */
  document: Document
}

/** The drop row attributes: the rows' `useDropRows` key and the row's id. */
const ROW_KEY = 'data-drop-row'
const ROW_ID = 'data-drop-row-id'

/** The drop row an element is in, from its `dropRowProps` attributes; null outside every row. */
export function dropRowAt(element: Element | null): { key: string; id: string } | null {
  const row = element?.closest?.(`[${ROW_KEY}][${ROW_ID}]`)
  const key = row?.getAttribute(ROW_KEY)
  const id = row?.getAttribute(ROW_ID)
  return key && id !== null && id !== undefined ? { key, id } : null
}

/**
 * The session's target for the drop row `hit` (`dropRowAt`): null over no row, a row of no
 * registered target or one that takes another type; else the row with its refusal (null: accepts).
 */
export function sessionDropTarget(
  hit: { key: string; id: string } | null,
  payload: DragPayload,
  targets: ReadonlyMap<string, Pick<DropRowsOptions, 'type' | 'accepts'>>,
): DragSessionOver | null {
  if (!hit) return null
  const target = targets.get(hit.key)
  if (!target || target.type !== payload.type) return null
  return { key: hit.key, id: hit.id, refusal: target.accepts(hit.id, payload) }
}

const sameOver = (a: DragSessionOver | null, b: DragSessionOver | null) =>
  a === b || (!!a && !!b && a.key === b.key && a.id === b.id && a.refusal === b.refusal)

/** The session's store: the view, the registered targets and their subscribers. */
class DragSessionStore {
  view: DragSessionView | null = null
  readonly targets = new Map<string, { current: DropRowsOptions }>()
  private readonly listeners = new Set<() => void>()

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  readonly getView = () => this.view

  set(view: DragSessionView | null) {
    if (view === this.view) return
    this.view = view
    for (const listener of this.listeners) listener()
  }

  /** The targets' latest options, for `sessionDropTarget`. */
  options(): Map<string, DropRowsOptions> {
    return new Map([...this.targets].map(([key, ref]) => [key, ref.current]))
  }
}

interface DragSessionContextValue {
  store: DragSessionStore
  pointer: { x: MotionValue<number>; y: MotionValue<number> }
  startDrag: (event: ReactPointerEvent<HTMLElement>, source: DragSource) => boolean
  settled: () => void
}

const DragSessionContext = createContext<DragSessionContextValue | null>(null)

/** The rows of `key` with `id` (attribute selector). */
const rowSelector = (key: string, id: string) =>
  `[${ROW_KEY}="${CSS.escape(key)}"][${ROW_ID}="${CSS.escape(id)}"]`

/** The nearest scroll area at the pointer in `doc` that holds drop rows (edge scrolling). */
function dropScrollerAt(doc: Document, x: number, y: number): HTMLElement | null {
  let scroller = scrollerOf(doc.elementFromPoint(x, y))
  while (scroller && !scroller.querySelector(`[${ROW_KEY}]`)) scroller = scrollerOf(scroller)
  return scroller
}

/** Provides the drag session to its children and draws its ghost. */
export function DragSessionProvider({ children }: { children: ReactNode }) {
  const store = useMemo(() => new DragSessionStore(), [])
  const x = useMotionValue(0)
  const y = useMotionValue(0)
  const reduceMotion = useReducedMotion() ?? false
  const reduce = useRef(reduceMotion)
  reduce.current = reduceMotion
  const ended = useRef<(() => void) | null>(null)

  const settled = useCallback(() => store.set(null), [store])

  const startDrag = useCallback(
    (event: ReactPointerEvent<HTMLElement>, source: DragSource) => {
      if (store.view || !source.ids.length || !isDragPress(event)) return false
      const element = source.from ?? event.currentTarget
      const doc = ownerDocument(element)
      const box = element.getBoundingClientRect()
      const payload: DragPayload = { type: source.type, ids: [...source.ids] }
      const grab = { x: event.clientX - box.left, y: event.clientY - box.top }
      let scroller: HTMLElement | null = null
      const update = (px: number, py: number) => {
        const view = store.view
        if (!view || view.phase !== 'dragging') return
        const hit = dropRowAt(doc.elementFromPoint(px, py))
        const over = sessionDropTarget(hit, payload, store.options())
        const left = leftRow(view.over, over)
        if (left) store.targets.get(left.key)?.current.onLeave?.(left.id, payload)
        const frame = accepting(over)
          ? (store.targets
              .get(over.key)
              ?.current.onOver?.(
                over.id,
                payload,
                { x: px, y: py },
                doc.querySelector(rowSelector(over.key, over.id)),
              ) ?? null)
          : null
        // `onOver` and `onLeave` may have changed the store's view (a target's render).
        const latest = store.view
        if (!latest || latest.phase !== 'dragging') return
        if (!sameOver(over, latest.over) || !sameFrame(frame, latest.frame))
          store.set({ ...latest, over, frame })
      }
      const press = startPointerDrag(event, {
        onStart: (drag) => {
          x.set(drag.x)
          y.set(drag.y)
          store.set({
            payload,
            cards: source.cards,
            grab,
            phase: 'dragging',
            over: null,
            frame: null,
            settleTo: null,
            document: doc,
          })
        },
        onMove: (drag) => {
          x.set(drag.x)
          y.set(drag.y)
          scroller = dropScrollerAt(doc, drag.x, drag.y)
          update(drag.x, drag.y)
        },
        scroller: () => scroller,
        onScroll: (drag) => update(drag.x, drag.y),
        onEnd: (drag, released) => {
          ended.current = null
          const view = store.view
          if (!drag.dragging || !view) return
          const over = view.over
          const drop = released && over && over.refusal === null ? over : null
          if (drop)
            store.targets
              .get(drop.key)
              ?.current.onDrop(
                drop.id,
                payload,
                { x: drag.x, y: drag.y },
                doc.querySelector(rowSelector(drop.key, drop.id)),
              )
          else if (accepting(over)) store.targets.get(over.key)?.current.onLeave?.(over.id, payload)
          // A frame dropped is where the placed item now is: nothing flies back.
          if (reduce.current || (drop && view.frame)) {
            store.set(null)
            return
          }
          store.set({ ...view, phase: 'settling', over: null, frame: null })
          // A frame later, once the target rendered the drop: the ghost goes onto the row it was
          // dropped on, or back to its source.
          ownerWindow(doc).requestAnimationFrame(() => {
            const current = store.view
            if (!current || current.phase !== 'settling') return
            const to = drop
              ? doc.querySelector<HTMLElement>(rowSelector(drop.key, drop.id))
              : element.isConnected
                ? element
                : null
            if (!to) {
              store.set(null)
              return
            }
            const rect = to.getBoundingClientRect()
            store.set({ ...current, settleTo: { left: rect.left, top: rect.top } })
          })
        },
      })
      if (!press) return false
      ended.current = press.cancel
      return true
    },
    [store, x, y],
  )

  useEffect(() => () => ended.current?.(), [])

  const value = useMemo(
    () => ({ store, pointer: { x, y }, startDrag, settled }),
    [store, x, y, startDrag, settled],
  )
  return (
    <DragSessionContext.Provider value={value}>
      {children}
      <DragSessionGhost />
    </DragSessionContext.Provider>
  )
}

/** The session's ghost with the hovered row's refusal under it. */
function DragSessionGhost() {
  const session = useContext(DragSessionContext)
  const store = session?.store
  const view = useSyncExternalStore(
    store?.subscribe ?? noSubscribe,
    store?.getView ?? noView,
    store?.getView ?? noView,
  )
  if (!session || !view) return null
  return (
    <DragGhost
      pointer={session.pointer}
      grab={view.grab}
      cards={view.cards}
      count={view.payload.ids.length}
      settleTo={view.settleTo}
      onSettled={session.settled}
      container={view.document.body}
      status={view.phase === 'dragging' ? (view.over?.refusal ?? null) : null}
      frame={view.phase === 'dragging' ? view.frame : null}
    />
  )
}

const noSubscribe = () => () => {}
const noView = () => null

/**
 * A source's start: call `startDrag(event, source)` from `pointerdown` (it answers whether a
 * press was taken). Without a provider it does nothing.
 */
export function useDragSource(): {
  startDrag: (event: ReactPointerEvent<HTMLElement>, source: DragSource) => boolean
} {
  const session = useContext(DragSessionContext)
  return { startDrag: session?.startDrag ?? noStart }
}

const noStart = () => false

/**
 * Registers drop rows (a target): spread `dropRowProps(id)` on each row's element (`TreeRow`'s
 * `rowProps`). The row the pointer is over gets `data-drop="into"` and the outline when it accepts
 * the drag, `data-drop="refused"` when it refuses it. `dragging`: a drag of the rows' payload type
 * is under way (a target can show rows only then, as the Sets dialog's empty No folder).
 */
export function useDropRows(options: DropRowsOptions): {
  dropRowProps: (id: string) => {
    [ROW_KEY]: string
    [ROW_ID]: string
    'data-drop'?: 'into' | 'refused'
    className?: string
  }
  dragging: boolean
} {
  const session = useContext(DragSessionContext)
  const store = session?.store
  const key = useId()
  const latest = useRef(options)
  latest.current = options
  useEffect(() => {
    if (!store) return
    store.targets.set(key, latest)
    return () => {
      store.targets.delete(key)
    }
  }, [store, key])
  const over = useSyncExternalStore(
    store?.subscribe ?? noSubscribe,
    () => {
      const current = store?.view?.over ?? null
      return current?.key === key ? current : null
    },
    () => null,
  )
  const dragging = useSyncExternalStore(
    store?.subscribe ?? noSubscribe,
    () => store?.view?.phase === 'dragging' && store.view.payload.type === options.type,
    () => false,
  )
  return {
    dragging,
    dropRowProps: (id) => {
      const here = over?.id === id ? over : null
      return {
        [ROW_KEY]: key,
        [ROW_ID]: id,
        ...(here
          ? here.refusal === null
            ? { 'data-drop': 'into' as const, className: 'rounded-md ring-2 ring-info' }
            : { 'data-drop': 'refused' as const }
          : {}),
      }
    },
  }
}
