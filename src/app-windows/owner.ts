/**
 * The window and document of an element or event (tile windows brief, case 2): a drag's move and
 * up after its pointerdown, pointer capture, a view's `requestAnimationFrame`, `ResizeObserver`,
 * `getComputedStyle`, the focused field, `elementFromPoint` and an overlay's `createElement` all
 * belong to the window the element lives in, which for a popped-out tile is not the global one.
 */
import { isDocument, isNode, isWindow } from './dom-guards'
import { mainWindow } from './registry'

/** What the helpers take: a node, a document, a window, an event, or nothing (the main window). */
export type WindowOwner = Node | Window | Event | EventTarget | null | undefined

const isEvent = (value: WindowOwner): value is Event =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Event).type === 'string' &&
  'eventPhase' in value

function windowOf(owner: WindowOwner): Window | null {
  if (isWindow(owner)) return owner
  if (isDocument(owner)) return owner.defaultView
  if (isNode(owner)) return owner.ownerDocument?.defaultView ?? null
  if (isEvent(owner)) {
    const view = (owner as UIEvent).view
    return isWindow(view) ? view : windowOf(owner.target ?? owner.currentTarget)
  }
  return null
}

/**
 * A window with its own globals (`ResizeObserver`, `getComputedStyle`, …), as every real window
 * has; `new (ownerWindow(element).ResizeObserver)(…)` observes through that window's rendering.
 */
export type AppWindow = Window & typeof globalThis

/**
 * The window `owner` belongs to: a node's document's window, an event's view or the window of
 * its target. The main window when there is none (a detached document, no owner).
 */
export function ownerWindow(owner: WindowOwner): AppWindow {
  const found = windowOf(owner) ?? mainWindow()
  if (!found) throw new Error('ownerWindow: no window outside a browser')
  return found as AppWindow
}

/** The document `owner` belongs to (a node's own `ownerDocument`, even one without a window). */
export function ownerDocument(owner: WindowOwner): Document {
  if (isDocument(owner)) return owner
  if (isNode(owner) && owner.ownerDocument) return owner.ownerDocument
  return ownerWindow(owner).document
}
