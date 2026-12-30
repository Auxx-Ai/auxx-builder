/**
 * Which pointer the editor is used with right now (touch and mobile): `touch` after a touch pointer
 * event, `mouse` after a mouse pointer event or a key of a physical keyboard. Before the first
 * event the primary pointer decides (`(pointer: coarse)`). The touch keys of the action bar and
 * every other touch-only control read it, so mouse and keyboard behaviour stays as it is.
 *
 * It lives under `ui` because `ui`, `scene` and `app` all read it (nothing below `app` may import
 * `app`); `app/use-pointer-kind.ts` re-exports it.
 */
import { useSyncExternalStore } from 'react'
import { listenAppWindows } from '../../app-windows/listen'
import { setLivePointerType, TOUCH_POINTER } from '../../config/touch-pointer'

/** A touch held this long is a long press; here for the grid, which may read only `ui/lib`. */
export const LONG_PRESS_MS = TOUCH_POINTER.longPressMs

export type PointerKind = 'touch' | 'mouse'

/** What the store is told: a pointer event with its `pointerType`, or a physical key press. */
export type PointerKindEvent = { type: 'pointer'; pointerType: string } | { type: 'key' }

/**
 * The kind after `event`. A pen keeps the kind it met: on a tablet it stands in for the finger, on
 * a desktop for the mouse.
 */
export function nextPointerKind(current: PointerKind, event: PointerKindEvent): PointerKind {
  if (event.type === 'key') return 'mouse'
  if (event.pointerType === 'touch') return 'touch'
  return event.pointerType === 'mouse' ? 'mouse' : current
}

export interface PointerKindStore {
  get: () => PointerKind
  /** Layout-facing kind: a canvas press publishes it after release/click. */
  getPresentation: () => PointerKind
  flush: () => void
  /** Tells the store an event; listeners run only when the kind changed. */
  dispatch: (event: PointerKindEvent, deferPresentation?: boolean) => void
  subscribe: (listener: () => void) => () => void
}

/** A store over `nextPointerKind`, starting at `initial`. */
export function createPointerKindStore(initial: PointerKind): PointerKindStore {
  let kind = initial
  let presentation = initial
  const listeners = new Set<() => void>()
  const flush = () => {
    if (presentation === kind) return
    presentation = kind
    listeners.forEach((listener) => listener())
  }
  return {
    get: () => kind,
    getPresentation: () => presentation,
    flush,
    dispatch(event, deferPresentation = false) {
      const next = nextPointerKind(kind, event)
      kind = next
      if (!deferPresentation) flush()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/**
 * A key that tells of a physical keyboard. An on-screen keyboard types into a field only, so a key
 * typed into one says nothing; neither does a key without a name (Android's on-screen keyboard
 * sends `Unidentified`) or a composition.
 */
export function isPhysicalKey(event: {
  key: string
  isComposing?: boolean
  target: unknown
}): boolean {
  if (event.isComposing || event.key === 'Unidentified' || event.key === 'Process') return false
  const target = event.target as { closest?: (selector: string) => unknown } | null
  return !target?.closest?.('input,textarea,select,[contenteditable=true]')
}

let store: PointerKindStore | null = null

/** The page's store, listening to the window from its first read. */
export function pointerKindStore(): PointerKindStore {
  if (store) return store
  if (typeof window === 'undefined') return (store = createPointerKindStore('mouse'))
  const created = createPointerKindStore(
    window.matchMedia?.('(pointer: coarse)').matches ? 'touch' : 'mouse',
  )
  setLivePointerType(created.get)
  const updateAttribute = () => {
    if (document.documentElement)
      document.documentElement.dataset.pointerKind = created.getPresentation()
  }
  updateAttribute()
  created.subscribe(updateAttribute)
  const contacts = new Set<number>()
  let publish: ReturnType<typeof setTimeout> | null = null
  const pointer = (event: PointerEvent) => {
    // Changing toolbar geometry between a touch press and its click moves the click's target: a
    // canvas pick, or the button that was tapped (the touch toolbar is larger, so a first tap on
    // a toolbar button would land beside it). Picking reads the real kind immediately; only layout
    // subscribers wait until release.
    if (event.type === 'pointerdown' && event.pointerType === 'touch') contacts.add(event.pointerId)
    if (publish) {
      clearTimeout(publish)
      publish = null
    }
    created.dispatch({ type: 'pointer', pointerType: event.pointerType }, contacts.size > 0)
  }
  const release = (event: PointerEvent) => {
    if ((event as PointerEvent & { auxxPreviewCancel?: boolean }).auxxPreviewCancel) return
    contacts.delete(event.pointerId)
    if (!contacts.size)
      publish = setTimeout(() => {
        publish = null
        created.flush()
      }, 0)
  }
  const blur = () => {
    contacts.clear()
    created.flush()
  }
  const key = (event: KeyboardEvent) => {
    if (isPhysicalKey(event)) created.dispatch({ type: 'key' })
  }
  // Capture phase: a handler that stops the event does not hide it from the store.
  const options = { capture: true, passive: true }
  // Every app window: a touch in a tile window switches the whole app.
  listenAppWindows('window', 'pointerdown', pointer, options)
  listenAppWindows('window', 'pointermove', pointer, options)
  listenAppWindows('window', 'keydown', key, options)
  listenAppWindows('window', 'pointerup', release, options)
  listenAppWindows('window', 'pointercancel', release, options)
  listenAppWindows('window', 'blur', blur)
  return (store = created)
}

/** The pointer kind right now, for code outside React (event handlers, the scene's listeners). */
export const pointerKind = (): PointerKind => pointerKindStore().get()

/** Touch mode is on: the last pointer was a touch (or the primary pointer is coarse). */
export const isTouchPointer = (): boolean => pointerKind() === 'touch'

const subscribe = (listener: () => void) => pointerKindStore().subscribe(listener)

/** The pointer kind, re-rendering when it changes. */
export function usePointerKind(): PointerKind {
  return useSyncExternalStore(
    subscribe,
    () => pointerKindStore().getPresentation(),
    () => 'mouse',
  )
}

/** Touch mode is on (`isTouchPointer`), re-rendering when it changes. */
export const useTouchPointer = (): boolean => usePointerKind() === 'touch'
