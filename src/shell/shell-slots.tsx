/**
 * The shell's slots (projects plan). The root route draws one frame (`ui/shell-frame.tsx`): the app
 * bar region, the project's tab bar and rail, the window's one file-drop layer and one Toaster.
 * Each app fills the frame's slots through `useShellSlots()`:
 *
 * - **element slots** (`notices`: the band under the app bar; the layout's parts): the app
 *   renders into an element of its own per slot (a portal, `ShellSlot`), which the frame's outlet
 *   (`ShellSlotOutlet`) holds while that app is shown and takes out of the page while it is hidden,
 *   as `AppSlot` does with the app itself, so a hidden app's slot keeps its state and is never seen;
 * - **value slots** (`fileDrop`: what a drop outside every target does; `menus`, `title` and
 *   `brand`: what the shell's one app bar shows of the app; `settingsPages`: the document's section
 *   of the one settings dialog; `ribbon`: the app's ribbon): the frame reads the shown app's value.
 *
 * The app's canvas area (toolbar, side panels, canvas, status bar: `AppFrame`'s layout) stays in
 * the app's own slot (`AppSlot`), between the frame's app bar and its status line.
 *
 * Outside the router (the Shopify embed, tests) there is no provider: `ShellSlot` renders in place
 * and `inShell` is false, so every app draws its whole frame as before.
 */
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react'
import { createPortal } from 'react-dom'
import { isHTMLElement } from '../app-windows/dom-guards'
import { ownerWindow } from '../app-windows/owner'
import type { AppBarBrand, AppBarMenus, AppBarTitle } from './app-bar'
import { type KeptAppKind, useAppVisibility } from './app-visibility'
import { OUTLET_FADE_MS, SHELL_EASE_CSS } from './motion'
import {
  type AppSettingsPages,
  createShellSettings,
  type ShellSettingsStore,
} from './settings-pages'
import type { FileDropTarget } from './ui/file-drop/targets'
import type { LentRibbon } from './ui/ribbon/contracts'

/**
 * The element slots an app fills: the notices under the app bar, the left panel, the canvas
 * column's toolbar row, canvas area (overlays, workspace, action bar) and status bar, and the right
 * panel. (The app bar is the shell's since `PRM-3`: the app lends it values.)
 */
export type ShellElementSlot = 'notices' | 'left' | 'toolbar' | 'canvas' | 'status' | 'right'
/** The value slots an app fills, with their values. */
export interface ShellValueSlots {
  /** `AppFrame.fileDrop`: null for a layer with no default, absent for none. */
  fileDrop: FileDropTarget | null
  /** The side panels shown (`AppFrame.leftOpen`, `rightOpen`); absent: the app draws no layout yet. */
  layout: ShellLayout
  /** The app's menus in the shell's app bar; absent: its chunk is loading. */
  menus: AppBarMenus
  /** The open document's name, status and settings entry in the app bar. */
  title: AppBarTitle
  /** The app's brand and switcher in the app bar outside a project. */
  brand: AppBarBrand
  /** The document's section of the one settings dialog; absent: none (a board). */
  settingsPages: AppSettingsPages
  /**
   * The app's ribbon: its shown tabs, resolved actions and docks (`AppBarProps.ribbon`); absent:
   * its chunk is loading or it lends none yet.
   */
  ribbon: LentRibbon
}

/** The frame's layout as the shown app asks for it. */
export interface ShellLayout {
  leftOpen: boolean
  rightOpen: boolean
  /** `AppFrame.onLayoutPointerDownCapture`, as a native capture listener on the layout. */
  onPointerDownCapture?: (event: PointerEvent) => void
  /** Opens or closes the app's left panel (P13, the project rail); absent: the shell cannot. */
  setLeftOpen?: (open: boolean) => void
  /**
   * The side panels' widths and the right panel's setters: in a split across apps the newly
   * focused app takes the other's panels (`shell-frame.tsx`, `carrySplitPanels`), so the canvases
   * do not move when the focus changes tile. Absent: the app does not lend them.
   */
  leftWidth?: number
  rightWidth?: number
  setLeftWidth?: (width: number) => void
  setRightWidth?: (width: number) => void
  setRightOpen?: (open: boolean) => void
}
export type ShellValueSlot = keyof ShellValueSlots

/** The frame's side of the slots (one per page, `createShellSlots`). */
export interface ShellSlotsStore {
  /** The element `app` renders slot `slot` into (made on first ask, the same afterwards). */
  host(app: KeptAppKind, slot: ShellElementSlot): HTMLElement
  /** Sets (`undefined`: clears) `app`'s value of `slot`. */
  setValue<K extends ShellValueSlot>(
    app: KeptAppKind,
    slot: K,
    value: ShellValueSlots[K] | undefined,
  ): void
  value<K extends ShellValueSlot>(app: KeptAppKind, slot: K): ShellValueSlots[K] | undefined
  subscribe(listener: () => void): () => void
  /** The frame's top region (app bar and project tabs), measured by `AppFrame` for its height. */
  chrome: { current: HTMLElement | null }
  /** The frame's layout element (`main.editor-layout`), lent to the shown app (`layoutRef`). */
  layout: { current: HTMLElement | null }
  /** The shell's app bar (`header.app-bar`), lent to the shown app (`headerRef`). */
  bar: { current: HTMLElement | null }
  /** The one settings dialog's state and page elements. */
  settings: ShellSettingsStore
}

export function createShellSlots(): ShellSlotsStore {
  const hosts = new Map<string, HTMLElement>()
  const values = new Map<string, unknown>()
  const listeners = new Set<() => void>()
  return {
    host(app, slot) {
      const key = `${app}:${slot}`
      let element = hosts.get(key)
      if (!element) {
        element = document.createElement('div')
        element.dataset.shellSlot = slot
        element.dataset.shellApp = app
        element.style.display = 'contents'
        hosts.set(key, element)
      }
      return element
    },
    setValue(app, slot, value) {
      const key = `${app}:${slot}`
      if (values.get(key) === value && (value !== undefined || !values.has(key))) return
      if (value === undefined) values.delete(key)
      else values.set(key, value)
      for (const listener of listeners) listener()
    },
    value(app, slot) {
      return values.get(`${app}:${slot}`) as never
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    chrome: { current: null },
    layout: { current: null },
    bar: { current: null },
    settings: createShellSettings(),
  }
}

const ShellSlotsContext = createContext<ShellSlotsStore | null>(null)
export const ShellSlotsProvider = ShellSlotsContext.Provider

/** What an app hears of the shell. */
export interface ShellSlots {
  /** The app is drawn inside the shell's frame (false: it draws its whole frame itself). */
  inShell: boolean
  /** The element of `slot` for this app, or null outside the shell. */
  host(slot: ShellElementSlot): HTMLElement | null
  /** Sets this app's value of a value slot (no-op outside the shell). */
  setValue<K extends ShellValueSlot>(slot: K, value: ShellValueSlots[K] | undefined): void
  /** This app's value of a value slot (undefined outside the shell). */
  value<K extends ShellValueSlot>(slot: K): ShellValueSlots[K] | undefined
  /** The frame's top region, or null outside the shell. */
  chrome(): HTMLElement | null
  /** The frame's layout element, or null outside the shell. */
  layout(): HTMLElement | null
  /** The shell's app bar, or null outside the shell. */
  bar(): HTMLElement | null
}

/** The calling app's slots: an app's frame fills them instead of drawing them. */
export function useShellSlots(): ShellSlots {
  const store = useContext(ShellSlotsContext)
  const { kind } = useAppVisibility()
  return useMemo(
    () =>
      store && kind
        ? {
            inShell: true,
            host: (slot) => store.host(kind, slot),
            setValue: (slot, value) => store.setValue(kind, slot, value),
            value: (slot) => store.value(kind, slot),
            chrome: () => store.chrome.current,
            layout: () => store.layout.current,
            bar: () => store.bar.current,
          }
        : {
            inShell: false,
            host: () => null,
            setValue: () => {},
            value: () => undefined,
            chrome: () => null,
            layout: () => null,
            bar: () => null,
          },
    [store, kind],
  )
}

/** Renders `children` into the app's element of `slot` inside the shell, else in place. */
export function ShellSlot({ name, children }: { name: ShellElementSlot; children: ReactNode }) {
  const host = useShellSlots().host(name)
  return host ? createPortal(children, host) : <>{children}</>
}

/** Fills value slot `name` with `value` while mounted (and while the value is not undefined). */
export function useShellSlotValue<K extends ShellValueSlot>(
  name: K,
  value: ShellValueSlots[K] | undefined,
): void {
  const slots = useShellSlots()
  // A layout effect: the frame shows the app's layout before the browser paints.
  const lent = useRef(value)
  useLayoutEffect(() => {
    lent.current = value
    slots.setValue(name, value)
  }, [slots, name, value])
  // On unmount the value is cleared only while it is still this lender's: an app that swaps one
  // frame for another (the Estimator's welcome screen for an estimate) mounts the new frame, which
  // lends in a layout effect, before the old frame's passive cleanup runs. Clearing blindly would
  // drop the new frame's layout (the whole workspace hidden) and its settings section.
  useEffect(
    () => () => {
      if (slots.value(name) === lent.current) slots.setValue(name, undefined)
    },
    [slots, name],
  )
}

/** The frame's store (the frame itself; null outside the shell). */
export function useShellSlotsStore(): ShellSlotsStore | null {
  return useContext(ShellSlotsContext)
}

/** The shown app's value of `slot`, following changes (the frame). */
export function useShownSlotValue<K extends ShellValueSlot>(
  store: ShellSlotsStore,
  app: KeptAppKind | null,
  slot: K,
): ShellValueSlots[K] | undefined {
  const read = useCallback(() => (app ? store.value(app, slot) : undefined), [store, app, slot])
  return useSyncExternalStore(store.subscribe, read, read)
}

/**
 * Where the frame shows element slot `name`: the shown app's element, attached here; the others'
 * out of the page.
 *
 * With `crossfade` (the toolbar row and the status bar, project routes plan) a change of app
 * crossfades the two over `OUTLET_FADE_MS`: the leaving app's element is laid over at the place and
 * height it had (so the two never stack and the canvas below does not move for it), fading out,
 * then taken out of the page; the new one fades in. A switch during the fade takes over from the
 * opacity it reached.
 */
export function ShellSlotOutlet({
  store,
  app,
  name,
  crossfade = false,
}: {
  store: ShellSlotsStore
  app: KeptAppKind | null
  name: ShellElementSlot
  crossfade?: boolean
}) {
  const place = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const anchor = place.current
    if (!anchor) return
    const host = app ? store.host(app, name) : null
    const leaving =
      crossfade && host
        ? [...anchor.children].find(
            (child): child is HTMLElement =>
              child !== host && isHTMLElement(child) && !!child.dataset.shellSlot,
          )
        : undefined
    // A host taken back from a fading overlay starts from the opacity the overlay reached.
    const overlaid = host?.parentElement?.hasAttribute(LEAVING) ? host.parentElement : null
    const from = overlaid ? Number(ownerWindow(overlaid).getComputedStyle(overlaid).opacity) : 0
    const over = leaving ? overlayOf(anchor, leaving) : null
    for (const child of [...anchor.children]) if (child !== host) child.remove()
    if (host && host.parentNode !== anchor) anchor.prepend(host)
    if (!leaving || !host) return
    if (over) {
      over.append(leaving)
      anchor.append(over)
      fade(over, 1, 0)?.addEventListener('finish', () => over.remove())
    }
    for (const child of host.children) fade(child, from, 1)
  }, [store, app, name, crossfade])
  return <div ref={place} data-shell-outlet={name} style={{ display: 'contents' }} />
}

/** The attribute of a leaving element's overlay (`ShellSlotOutlet`'s crossfade). */
const LEAVING = 'data-shell-outlet-leaving'
/** The id of the crossfade's animations, to cancel one taken over by the next switch. */
const FADE_ID = 'shell-outlet-crossfade'

/**
 * An absolutely placed overlay for `leaving` (an element slot's host, `display: contents`) at the
 * box its children fill now, against the outlet's containing block (the canvas column); null when
 * it shows nothing or the page cannot animate (tests).
 */
function overlayOf(anchor: HTMLElement, leaving: HTMLElement): HTMLElement | null {
  const container = anchor.parentElement
  if (!container || typeof container.animate !== 'function') return null
  const boxes = [...leaving.children]
    .map((child) => child.getBoundingClientRect())
    .filter((box) => box.width > 0 && box.height > 0)
  if (!boxes.length) return null
  const frame = container.getBoundingClientRect()
  const top = Math.min(...boxes.map((box) => box.top))
  const left = Math.min(...boxes.map((box) => box.left))
  const bottom = Math.max(...boxes.map((box) => box.bottom))
  const right = Math.max(...boxes.map((box) => box.right))
  const overlay = document.createElement('div')
  overlay.setAttribute(LEAVING, '')
  overlay.setAttribute('aria-hidden', 'true')
  overlay.inert = true
  Object.assign(overlay.style, {
    position: 'absolute',
    top: `${top - frame.top + container.scrollTop}px`,
    left: `${left - frame.left + container.scrollLeft}px`,
    width: `${right - left}px`,
    height: `${bottom - top}px`,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    pointerEvents: 'none',
  })
  return overlay
}

/** Fades `element` from opacity `from` to `to` (the crossfade), cancelling one it is in. */
function fade(element: Element, from: number, to: number): Animation | null {
  if (typeof element.animate !== 'function') return null
  for (const running of element.getAnimations?.() ?? [])
    if (running.id === FADE_ID) running.cancel()
  if (from === to) return null
  return element.animate([{ opacity: from }, { opacity: to }], {
    id: FADE_ID,
    duration: OUTLET_FADE_MS,
    easing: SHELL_EASE_CSS,
  })
}
