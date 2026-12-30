/**
 * Find's keys in the PDF app: ⌘/Ctrl F, F3 and ⇧F3 are never the browser's (its find bar cannot
 * read text drawn on a canvas), and Esc ends search mode once nothing else takes it. Bound on every
 * app window in the capture phase, ahead of the key engine (`usePdfKeys`) and the page's Escape
 * (`page-interactions.ts`), so the order does not depend on which listener was added first:
 *
 * - **⌘/Ctrl F, F3, ⇧F3**: the browser's default is always prevented. The action the keymap binds
 *   the key to runs here when it is Find, Find next or Find previous, also from a field (the search
 *   field itself: ⌘F selects its text again) and in a session; a key the user bound to another
 *   action is left to the key engine. Nothing runs from a menu, a dialog or a text being edited.
 * - **Find's other keys** (the search-mode ⌘/Ctrl G and ⇧⌘/Ctrl G, FN2, FN15, and any key the
 *   user gives Find, Find next or Find previous): run here when the keymap, read with the active
 *   key modes (`activeKeyModes('pdf')`), binds them to one of the three, so they step from the
 *   search field too; the key engine then skips the prevented press, so nothing runs twice.
 *   Outside search mode ⌘/Ctrl G is Group's and stays the key engine's.
 * - **Esc**: `escape` decides (FN6, `searchModeTakesEscape`): a running tool or session takes the
 *   press first, through its own listener; then search mode ends; the selection comes after.
 *   The search field's own Esc is the field's (`PdfLeftPanelHost`).
 */
import { useEffect, useRef } from 'react'
import { listenAppWindows } from '../../app-windows/listen'
import {
  activeKeyModes,
  applyKeymap,
  type KeyedDefinition,
  pressAction,
} from '../../shell/actions/keys'
import { useAppShown } from '../../shell/app-visibility'

/** The actions whose keys this layer runs. */
export const PDF_FIND_ACTION_IDS: ReadonlySet<string> = new Set([
  'find',
  'find-next',
  'find-previous',
])

type KeyLike = Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>

/** ⌘/Ctrl F, F3 or ⇧F3: a key that opens or steps the browser's find bar. */
export function isBrowserFindKey(event: KeyLike): boolean {
  const mod = event.metaKey || event.ctrlKey
  if (event.altKey) return false
  if (mod) return !event.shiftKey && event.key.toLowerCase() === 'f'
  return event.key === 'F3'
}

const OVERLAY = '[role=dialog], [role=menu], [role=menubar], [role=listbox]'
/**
 * An open layer anywhere in the window (dialog, menu, popover, select list, tooltip): it takes Esc
 * even with the focus left on the page, and a prevented Esc would keep a Radix layer open.
 */
export const OPEN_LAYER =
  '[role=dialog], [role=alertdialog], [role=menu], [role=listbox], [role=tooltip], [data-radix-popper-content-wrapper]'

/** An open layer in the window of `target` (`OPEN_LAYER`): Esc is its, not search mode's. */
export function hasOpenLayer(target: EventTarget | null): boolean {
  const doc = (target as Node | null)?.ownerDocument ?? (target as Document | null)
  return typeof doc?.querySelector === 'function' && doc.querySelector(OPEN_LAYER) !== null
}
const EDITED_TEXT = '[contenteditable=""], [contenteditable="true"]'

/**
 * What a browser find key does (`isBrowserFindKey`): `bound` is the action the keymap gives it.
 * `run`: run that action here; `engine`: leave it to the key engine (another action's key);
 * `block`: only keep the browser's find bar shut.
 */
export function browserFindKeyRoute(
  bound: string | undefined,
  target: { closest?: (selector: string) => unknown } | null,
): 'run' | 'engine' | 'block' {
  if (bound !== undefined && !PDF_FIND_ACTION_IDS.has(bound)) return 'engine'
  if (bound === undefined) return 'block'
  if (target?.closest && (target.closest(OVERLAY) || target.closest(EDITED_TEXT))) return 'block'
  return 'run'
}

/**
 * What a key that is not a browser find key does when the keymap gives it `bound`: `run` when it is
 * Find, Find next or Find previous on a pressed key (a ⌘/Ctrl or Alt combination or a function key,
 * never a typed character) outside menus, dialogs and edited text; otherwise `engine`.
 */
export function findActionKeyRoute(
  event: KeyLike,
  bound: string | undefined,
  target: { closest?: (selector: string) => unknown } | null,
): 'run' | 'engine' {
  if (bound === undefined || !PDF_FIND_ACTION_IDS.has(bound)) return 'engine'
  const pressedKey = event.metaKey || event.ctrlKey || event.altKey || /^F\d{1,2}$/.test(event.key)
  if (!pressedKey) return 'engine'
  if (target?.closest && (target.closest(OVERLAY) || target.closest(EDITED_TEXT))) return 'engine'
  return 'run'
}

export function usePdfFindKeys(options: {
  definitions: readonly KeyedDefinition[]
  /** Runs Find, Find next or Find previous as its key would (disabled ones do nothing). */
  run(id: string): void
  /** Esc reached the app: true when it ended search mode. */
  escape(event: KeyboardEvent): boolean
}): void {
  const latest = useRef(options)
  latest.current = options
  // A hidden PDF app (kept mounted by the router) takes no key.
  const shown = useAppShown()
  useEffect(() => {
    if (!shown) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      if (event.key === 'Escape') {
        // Not stopped: the key engine still drops a held chord letter. An open layer has it first.
        if (hasOpenLayer(event.target)) return
        if (latest.current.escape(event)) event.preventDefault()
        return
      }
      const browserKey = isBrowserFindKey(event)
      if (
        !browserKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        event.key.length === 1
      )
        return
      // The keys as of this press, with search mode's bindings while it lasts (FN15).
      const keyed = applyKeymap(latest.current.definitions, 'pdf')
      const bound = pressAction(keyed, event, 'either', activeKeyModes('pdf'))?.id
      const target = event.target as Element | null
      const route = browserKey
        ? browserFindKeyRoute(bound, target)
        : findActionKeyRoute(event, bound, target)
      if (route === 'engine') return
      event.preventDefault()
      if (route === 'run' && bound) latest.current.run(bound)
    }
    return listenAppWindows('window', 'keydown', onKeyDown, { capture: true })
  }, [shown])
}
