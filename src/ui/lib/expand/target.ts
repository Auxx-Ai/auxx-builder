/**
 * Which list the expand and collapse keys act on: whichever happened last, a pointer move or a
 * focus change, resolved to the nearest registered list. A key event carries no position, so the
 * pointer's element is tracked; each app window has its own events (`listenAppWindows`) and its own
 * `activeElement`.
 *
 * - Pointing at a list targets the whole list; a focused row with children, that row's subtree; a
 *   focused row without, the whole list.
 * - A section's header targets the section. In a section's body its inner list is the target, also
 *   over the body's empty space; a body with no inner list targets the section.
 * - A row that went away (it closed under the pointer or the focus) leaves its list the target, so
 *   the next press still reaches it.
 *
 * Kept free of `window`; the DOM reads go through `ExpandElement`, so it is unit-tested.
 */
import { listenAppWindows } from '../../../app-windows/listen'
import {
  type ExpandCommand,
  expandChange,
  expandRootOf,
  hasExpandLevels,
  isEmptyExpandChange,
} from './levels'
import {
  EXPAND_HEADER_ATTRIBUTE,
  EXPAND_ROW_ATTRIBUTE,
  EXPAND_SCOPE_ATTRIBUTE,
  EXPAND_SECTION_ATTRIBUTE,
  expandSourceOf,
} from './scope'

/** What this module reads of an element. */
export interface ExpandElement {
  closest(selector: string): ExpandElement | null
  querySelector(selector: string): ExpandElement | null
  getAttribute(name: string): string | null
  hasAttribute(name: string): boolean
  contains(other: ExpandElement | null): boolean
  readonly isConnected: boolean
  readonly ownerDocument: { readonly activeElement: unknown } | null
}

const SCOPE = `[${EXPAND_SCOPE_ATTRIBUTE}]`
const INNER_LIST = `${SCOPE}:not([${EXPAND_SECTION_ATTRIBUTE}])`
const HEADER = `[${EXPAND_HEADER_ATTRIBUTE}], [data-split-section-header]`
const ROW = `[${EXPAND_ROW_ATTRIBUTE}]`

/** The list an element belongs to (the rules of the module comment). */
export function expandScopeElement(element: ExpandElement): ExpandElement | null {
  const nearest = element.closest(SCOPE)
  if (!nearest?.hasAttribute(EXPAND_SECTION_ATTRIBUTE) || element.closest(HEADER)) return nearest
  return nearest.querySelector(INNER_LIST) ?? nearest
}

interface Place {
  readonly element: ExpandElement
  /** Its list as of then: where the press goes once the element has gone. */
  readonly scope: ExpandElement | null
}

let pointed: Place | null = null
let focused: Place | null = null
let latest: 'pointer' | 'focus' | null = null

/** The pointer moved over `element`. */
export function notePointerPlace(element: ExpandElement): void {
  latest = 'pointer'
  if (pointed?.element !== element) pointed = { element, scope: expandScopeElement(element) }
}

/** The focus moved to `element`. */
export function noteFocusPlace(element: ExpandElement): void {
  latest = 'focus'
  if (focused?.element !== element) focused = { element, scope: expandScopeElement(element) }
}

/** Tests only: nothing seen yet. */
export function resetExpandTargetForTests(): void {
  pointed = focused = latest = null
}

/** The list of a place, with the element if it is still there. */
const live = (place: Place | null): Place | null => {
  if (!place) return null
  if (place.element.isConnected) return { ...place, scope: expandScopeElement(place.element) }
  return place.scope?.isConnected ? { element: place.scope, scope: place.scope } : null
}

/** A focus still held: an element that lost it to nothing (a click on the page) is no target. */
const liveFocus = (): Place | null => {
  const place = live(focused)
  if (!place || !focused?.element.isConnected) return place
  return place.element.ownerDocument?.activeElement === place.element ? place : null
}

interface ExpandTarget {
  readonly scope: ExpandElement
  /** The focus is on it (the pointer targets the whole list). */
  readonly focus: Place | null
}

function currentTarget(): ExpandTarget | null {
  const focus = liveFocus()
  const place = latest === 'focus' ? (focus ?? live(pointed)) : (live(pointed) ?? focus)
  if (!place?.scope) return null
  return { scope: place.scope, focus: place === focus ? focus : null }
}

/** The row a focus in `scope` is on, if the list says or the element sits in a marked row. */
function focusedRowOf(target: ExpandTarget, own: (() => string | null) | undefined) {
  if (!target.focus) return null
  if (own) return own()
  const row = target.focus.element.closest(ROW)
  return row && target.scope.contains(row) ? row.getAttribute(EXPAND_ROW_ATTRIBUTE) : null
}

/**
 * Runs `command` on the target. True when the target has levels, the press done or nothing left to
 * do at that end (the key is taken); false with no target or none to act on, so a ⌘ key keeps its
 * browser default and a grid types the character. `within`: a press in a dialog acts on a list of
 * that dialog only, never on one behind it.
 */
export function runExpandCommand(command: ExpandCommand, within?: ExpandElement | null): boolean {
  const target = currentTarget()
  if (within && target && !within.contains(target.scope)) return false
  const source = expandSourceOf(target?.scope.getAttribute(EXPAND_SCOPE_ATTRIBUTE))
  if (!target || !source) return false
  const nodes = source.nodes()
  if (!hasExpandLevels(nodes)) return false
  const rootId = expandRootOf(nodes, focusedRowOf(target, source.focusedRow?.bind(source)))
  const change = expandChange(nodes, command, rootId)
  if (!isEmptyExpandChange(change)) source.apply(change, { command, rootId })
  return true
}

/** Menus, dialogs and the command search own their keys, a grid's input among them or not. */
const OVERLAY = '[role=dialog], [role=menu], [role=menubar], [role=listbox]'

/**
 * Whether a key event sits on the hidden input of a grid that takes these keys. The apps ignore
 * keys in a text input, but this one only waits to start an edit: `pdfKeyIgnored` and its like let
 * the expand keys through here. A real cell editor is another element and stays ignored.
 *
 * A key with no ⌘, Ctrl or Alt on a grid whose active cell is editable (`data-grid-input-editable`)
 * is the cell's: it starts an edit, as a formula `[Name]` does. That goes for any character, not
 * just the brackets: the bindings match by `code` (the key `ü` on a German layout) and can be
 * rebound. ⌘[ and ⌘] are the keys' either way. A grid that does not take the keys gives them to
 * no section around it.
 */
export function isExpandGridInputKey(event: {
  target: EventTarget | null
  defaultPrevented: boolean
  isComposing?: boolean
  metaKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
}): boolean {
  if (event.defaultPrevented || event.isComposing) return false
  const target = event.target as Partial<ExpandElement> & {
    matches?: (selector: string) => boolean
  }
  const plain = !event.metaKey && !event.ctrlKey && !event.altKey
  if (plain && target?.matches?.('[data-grid-input-editable]')) return false
  const scope = target?.closest?.(SCOPE)
  return (
    !!target?.matches?.('[data-grid-input]') &&
    !!scope &&
    !scope.hasAttribute(EXPAND_SECTION_ATTRIBUTE) &&
    !target.closest?.(OVERLAY)
  )
}

const FIELD = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]'
const MENU = '[role=menu], [role=menubar], [role=listbox]'

/**
 * The dialog a key event was pressed in, where the expand keys act on that dialog's lists (the
 * Visibility/Graphics table, a template's): the target sits in a dialog, not in a field or a menu,
 * and no one took the key. Null: no dialog's key, left to the app's own handler, which ignores
 * dialogs. A popover is a dialog too, so a press in an open one reaches no list behind it.
 */
export function expandDialogOf(event: {
  target: EventTarget | null
  defaultPrevented: boolean
  isComposing?: boolean
}): ExpandElement | null {
  if (event.defaultPrevented || event.isComposing) return null
  const target = asElement(event.target)
  const dialog = target?.closest('[role=dialog]')
  if (!target || !dialog || target.closest(FIELD) || target.closest(MENU)) return null
  return dialog
}

const asElement = (target: EventTarget | null): ExpandElement | null => {
  const element = target as Partial<ExpandElement> | null
  return element?.closest ? (element as ExpandElement) : null
}

/**
 * A `focus` event, on an element or on a window. A window coming back with nothing focused in it
 * (a click on a tile window's list, ⌘Tab back) moves no focus, so the pointer's list stays the
 * target; one coming back to a focused element is a focus change.
 */
export function noteFocusEvent(target: EventTarget | null): void {
  const held = (target as { document?: { activeElement: unknown; body: unknown } } | null)?.document
  if (held && held.activeElement === held.body) return
  const element = asElement((held?.activeElement ?? target) as EventTarget | null)
  if (element) noteFocusPlace(element)
}

let tracking = 0
let stopTracking: (() => void) | null = null

/**
 * Follows the pointer and the focus in every app window while any app that has these keys is
 * shown; returns the stop. `focus` in the capture phase hears elements (it does not bubble) and the
 * windows themselves, so coming back to a tile window counts as a focus change.
 */
export function trackExpandTarget(): () => void {
  tracking += 1
  if (tracking === 1) {
    const onPointer = (event: Event) => {
      const element = asElement(event.target)
      if (element) notePointerPlace(element)
    }
    const onFocus = (event: Event) => noteFocusEvent(event.target)
    const options = { capture: true, passive: true }
    const stops = [
      listenAppWindows('window', 'pointermove', onPointer, options),
      listenAppWindows('window', 'pointerdown', onPointer, options),
      listenAppWindows('window', 'focus', onFocus, options),
    ]
    stopTracking = () => {
      for (const stop of stops) stop()
    }
  }
  let stopped = false
  return () => {
    if (stopped) return
    stopped = true
    tracking -= 1
    if (tracking > 0) return
    stopTracking?.()
    stopTracking = null
  }
}
