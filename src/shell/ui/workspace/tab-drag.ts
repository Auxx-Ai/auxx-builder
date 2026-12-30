/**
 * Dragging a workspace tab (TW5) with pointer events instead of the browser's drag and drop. The
 * pointer is captured by the tab, so its moves and its release are heard in the tab's window even
 * outside every window: the release lands at once (no macOS slide-back before `dragend`), works
 * the same from a tile window (whose `dragend` Electron did not deliver), and no other app (an
 * editor that accepts drops) can take the drag. The target, a tile or a place in a tab row of any
 * app window, is found by hit testing that window's document at the pointer's screen point.
 *
 * One drag at a time, in a store every window's layout reads for its insertion line. A press on a
 * tab of a selection of two or more drags the whole selection (tab multi-select, TMS4, TMSQ6).
 */
import { useSyncExternalStore } from 'react'
import { focusedAppWindow, appWindows } from '../../../app-windows/registry'
import { isHTMLElement } from '../../../app-windows/dom-guards'
import { ownerWindow } from '../../../app-windows/owner'
import type { TileDragGhost } from '../../../app-windows/tile-window-host'
import type { TabDropSide } from '../../workspace/contracts'
import { outsideEveryWindow, type ScreenPoint, screenRectOf } from './tile-window-model'

/** How far the pointer moves before a press on a tab becomes a drag, px. */
const TAB_DRAG_THRESHOLD_PX = 5

/**
 * Where a dragged tab lands: tile `tileId`, before tab `before` in its tab row (null: at the
 * end), or anywhere on the tile (undefined: to the end of another tile). Off the tab row, `side`
 * names the tile's edge under the pointer, or with `outer` the edge of its window's tiles (tile
 * drop zones, DZ5); whether that edge makes a layout is the workspace's to say.
 */
export interface TabDropTarget {
  tileId: string
  before?: string | null
  side?: TabDropSide
  outer?: boolean
  /** The window the tile is in (null: the main window). */
  windowId?: string | null
}

/** The running drag: its tab and the target under the pointer (null: none, or outside). */
export interface TabDrag {
  /** The pressed tab. */
  presentationId: string
  /** The selected tabs dragged together, in tile order (absent: the pressed tab alone). */
  presentationIds?: readonly string[]
  target: TabDropTarget | null
}

let current: TabDrag | null = null
const listeners = new Set<() => void>()
const setDrag = (next: TabDrag | null) => {
  if (
    current?.presentationId === next?.presentationId &&
    current?.presentationIds === next?.presentationIds &&
    current?.target?.tileId === next?.target?.tileId &&
    current?.target?.before === next?.target?.before &&
    current?.target?.side === next?.target?.side &&
    current?.target?.outer === next?.target?.outer
  )
    return
  current = next
  for (const listener of [...listeners]) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The running tab drag, or null. */
export function useTabDrag(): TabDrag | null {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  )
}

type WindowFrame = Pick<
  Window,
  'screenX' | 'screenY' | 'outerWidth' | 'outerHeight' | 'innerWidth' | 'innerHeight'
>

/**
 * Screen point `at` in the client coordinates of window `win`: past its title bar and, where the
 * system draws them (Windows), its side and bottom borders of equal width.
 */
export function clientPointIn(win: WindowFrame, at: ScreenPoint): ScreenPoint {
  const side = Math.max(0, (win.outerWidth - win.innerWidth) / 2)
  const top = Math.max(0, win.outerHeight - win.innerHeight - side)
  return { x: at.x - win.screenX - side, y: at.y - win.screenY - top }
}

/** The tab a drop on the tab at `index` of `ids` goes before: past its middle, the next one. */
export function tabDropBefore(
  ids: readonly string[],
  index: number,
  after: boolean,
): string | null {
  return after ? (ids[index + 1] ?? null) : ids[index]
}

/** The app window under screen point `at`: `source` first, then the focused one, then the rest. */
function windowAt(at: ScreenPoint, source: Window): Window | undefined {
  const order = [source, focusedAppWindow(), ...appWindows()]
  return order.find(
    (win): win is Window => !!win && !win.closed && !outsideEveryWindow(at, [screenRectOf(win)]),
  )
}

/** The band along a window's outer edge that adds a column or row across its tiles (DZ5), px. */
const OUTER_BAND_PX = 24
/** A tile's edge band: this share of its width or height, within the bounds below (DZ5). */
const EDGE_BAND_SHARE = 0.25
const EDGE_BAND_MIN_PX = 40
const EDGE_BAND_MAX_PX = 160

/**
 * The edge of `tile` (or, within the outer band, of its window's tiles `layout`) point `point` is
 * on, or null in the tile's middle. The bottom strip has only the outer bottom edge.
 */
export function edgeAt(
  point: ScreenPoint,
  tile: DOMRectReadOnly,
  layout: DOMRectReadOnly,
  strip: boolean,
): { side: TabDropSide; outer: boolean } | null {
  const nearest = (distances: [TabDropSide, number, number][]) => {
    const within = distances.filter(([, distance, band]) => distance >= 0 && distance < band)
    within.sort((a, b) => a[1] / a[2] - b[1] / b[2])
    return within[0]?.[0] ?? null
  }
  const outer = nearest([
    ['left', point.x - layout.left, OUTER_BAND_PX],
    ['right', layout.right - point.x, OUTER_BAND_PX],
    ['top', point.y - layout.top, OUTER_BAND_PX],
    ['bottom', layout.bottom - point.y, OUTER_BAND_PX],
  ])
  if (outer && (!strip || outer === 'bottom')) return { side: outer, outer: true }
  if (strip) return null
  const band = (extent: number) =>
    Math.min(EDGE_BAND_MAX_PX, Math.max(EDGE_BAND_MIN_PX, extent * EDGE_BAND_SHARE))
  const side = nearest([
    ['left', point.x - tile.left, band(tile.width)],
    ['right', tile.right - point.x, band(tile.width)],
    ['top', point.y - tile.top, band(tile.height)],
    ['bottom', tile.bottom - point.y, band(tile.height)],
  ])
  return side ? { side, outer: false } : null
}

/**
 * The drop target at client point `point` of document `doc`, or null off every tile; with
 * `zones` off (⌥/Alt held, DZ11), or in a layout showing one tile, never an edge.
 */
function targetAt(doc: Document, point: ScreenPoint, zones: boolean): TabDropTarget | null {
  const under = doc.elementFromPoint(point.x, point.y)
  const tile = under?.closest('.workspace-tile[data-tile-id]')
  if (!under || !isHTMLElement(tile)) return null
  const tileId = tile.dataset.tileId!
  if (!under.closest('.workspace-tabs')) {
    const layout = tile.closest('.workspace-layout')
    if (!zones || !isHTMLElement(layout) || layout.dataset.filled !== undefined) return { tileId }
    const edge = edgeAt(
      point,
      tile.getBoundingClientRect(),
      layout.getBoundingClientRect(),
      tile.dataset.strip !== undefined,
    )
    return edge ? { tileId, ...edge, windowId: layout.dataset.windowId ?? null } : { tileId }
  }
  const tabs = [...tile.querySelectorAll('.workspace-tabs .workspace-tab')].filter(isHTMLElement)
  const tab = under.closest('.workspace-tab')
  const index = tab ? tabs.indexOf(tab as HTMLElement) : -1
  if (index < 0) return { tileId, before: null }
  const box = tabs[index].getBoundingClientRect()
  const ids = tabs.map((entry) => entry.dataset.presentationId!)
  return { tileId, before: tabDropBefore(ids, index, point.x > box.left + box.width / 2) }
}

/**
 * A copy of the dragged tab that follows the pointer in whichever app window it is over (none
 * outside them: nothing of a page can draw there), held at `grip`, where the press took the tab
 * from its top left corner; with `count` above one (a set of tabs), a badge with that number.
 */
function tabGhost(tab: HTMLElement, grip: ScreenPoint, count: number) {
  let ghost: HTMLElement | null = null
  return {
    show(doc: Document | null, point: ScreenPoint) {
      if (!doc) {
        ghost?.remove()
        ghost = null
        return
      }
      if (ghost?.ownerDocument !== doc) {
        ghost?.remove()
        const box = tab.getBoundingClientRect()
        ghost = doc.createElement('div')
        ghost.className = 'workspace-tab-ghost'
        ghost.style.width = `${box.width}px`
        ghost.style.height = `${box.height}px`
        const copy = doc.importNode(tab, true)
        for (const name of ['data-dragging', 'data-drop', 'data-selected'])
          copy.removeAttribute(name)
        ghost.append(copy)
        if (count > 1) {
          const badge = doc.createElement('span')
          badge.className = 'workspace-tab-ghost-count'
          badge.textContent = String(count)
          ghost.append(badge)
        }
        doc.body.append(ghost)
      }
      ghost.style.transform = `translate(${point.x - grip.x}px, ${point.y - grip.y}px)`
    },
    remove() {
      ghost?.remove()
      ghost = null
    },
  }
}

/** What a finished tab drag does. */
export interface TabDragHandlers {
  /** Released over a tile of an app window. */
  onDrop: (target: TabDropTarget) => void
  /**
   * Released outside every app window, at screen point `at`; `grab` is where the pointer held the
   * tab's window, from its top left corner.
   */
  onOutside: (at: ScreenPoint, grab: ScreenPoint) => void
  /**
   * The platform's picture of the tab outside every window, and the tile window the tab is in
   * (null: the main window); absent: no picture there.
   */
  outsideGhost?: { ghost: TileDragGhost; windowId: string | null }
  /**
   * The selected tabs dragged together with the pressed one, in tile order (tab multi-select,
   * TMSQ6); absent or null: the pressed tab alone.
   */
  presentationIds?: readonly string[] | null
  /** The press became a drag (past the threshold). */
  onStart?: () => void
}

/**
 * Starts watching a press on tab `presentationId` (its element is the event's `currentTarget`):
 * past the threshold it becomes a drag with the pointer captured; Escape cancels it.
 */
export function startTabDrag(
  event: PointerEvent | { nativeEvent: PointerEvent; currentTarget: EventTarget },
  presentationId: string,
  handlers: TabDragHandlers,
): void {
  const press = 'nativeEvent' in event ? event.nativeEvent : event
  const element = event.currentTarget
  if (press.button !== 0 || !isHTMLElement(element)) return
  const win = ownerWindow(element)
  const start = { x: press.screenX, y: press.screenY }
  const grab = { x: press.screenX - win.screenX, y: press.screenY - win.screenY }
  const pointerId = press.pointerId
  let dragging = false
  let target: TabDropTarget | null = null
  let outside = false
  const pressed = element.getBoundingClientRect()
  const grip = { x: press.clientX - pressed.left, y: press.clientY - pressed.top }
  const set = handlers.presentationIds?.length ? handlers.presentationIds : undefined
  const ghost = tabGhost(element, grip, set?.length ?? 1)
  const outsideGhost = handlers.outsideGhost
  /** The tabs that show they are dragged: the pressed one and the rest of its set in its tab row. */
  const draggedTabs = (): HTMLElement[] => {
    if (!set) return [element]
    const row = element.closest('.workspace-tablist') ?? element.parentElement
    const others = [...(row?.querySelectorAll('.workspace-tab[data-presentation-id]') ?? [])]
      .filter(isHTMLElement)
      .filter((tab) => tab !== element && set.includes(tab.dataset.presentationId!))
    return [element, ...others]
  }
  let marked: HTMLElement[] = []

  const track = (moved: PointerEvent) => {
    const at = { x: moved.screenX, y: moved.screenY }
    const over = windowAt(at, win)
    outside = !over
    const point = !over
      ? null
      : over === win
        ? { x: moved.clientX, y: moved.clientY }
        : clientPointIn(over, at)
    target = over && point ? targetAt(over.document, point, !moved.altKey) : null
    ghost.show(over && point ? over.document : null, point ?? at)
    outsideGhost?.ghost.move(over ? null : { x: at.x - grip.x, y: at.y - grip.y })
    setDrag({ presentationId, ...(set && { presentationIds: set }), target })
  }
  const onMove = (moved: PointerEvent) => {
    if (moved.pointerId !== pointerId) return
    if (!dragging) {
      const distance = Math.hypot(moved.screenX - start.x, moved.screenY - start.y)
      if (distance < TAB_DRAG_THRESHOLD_PX) return
      dragging = true
      element.setPointerCapture(pointerId)
      const box = element.getBoundingClientRect()
      outsideGhost?.ghost.prepare(outsideGhost.windowId, {
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
      })
      marked = draggedTabs()
      for (const tab of marked) tab.dataset.dragging = ''
      handlers.onStart?.()
    }
    track(moved)
  }
  const finish = () => {
    win.removeEventListener('pointermove', onMove, true)
    win.removeEventListener('pointerup', onUp, true)
    win.removeEventListener('pointercancel', onCancel, true)
    win.removeEventListener('keydown', onKey, true)
    for (const tab of marked) delete tab.dataset.dragging
    ghost.remove()
    if (dragging) outsideGhost?.ghost.end()
    if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId)
    setDrag(null)
  }
  // The click that follows a drag's release would activate a tab under it: swallowed once.
  const swallowClick = () => {
    const swallow = (click: Event) => {
      click.stopPropagation()
      click.preventDefault()
    }
    win.addEventListener('click', swallow, { capture: true, once: true })
    win.setTimeout(() => win.removeEventListener('click', swallow, true), 0)
  }
  const onUp = (released: PointerEvent) => {
    if (released.pointerId !== pointerId) return
    if (!dragging) return finish()
    track(released)
    const dropped = target
    const out = outside
    finish()
    swallowClick()
    if (dropped) handlers.onDrop(dropped)
    else if (out) handlers.onOutside({ x: released.screenX, y: released.screenY }, grab)
  }
  const onCancel = (cancelled: PointerEvent) => {
    if (cancelled.pointerId === pointerId) finish()
  }
  const onKey = (key: KeyboardEvent) => {
    if (key.key !== 'Escape' || !dragging) return
    key.preventDefault()
    key.stopPropagation()
    finish()
  }
  // On the window: moves before the capture may leave the tab already.
  win.addEventListener('pointermove', onMove, true)
  win.addEventListener('pointerup', onUp, true)
  win.addEventListener('pointercancel', onCancel, true)
  win.addEventListener('keydown', onKey, true)
}
