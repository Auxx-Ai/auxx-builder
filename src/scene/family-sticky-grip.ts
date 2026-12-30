/**
 * Shared sticky click-to-stretch / click-to-move coordination for 3D family grips
 * (`FamilyOriginGrip`, `FamilyLineEndGrips`, `FamilyParameterGrips`), matching the `< 4 px`
 * click-vs-drag threshold and free-hand commit/cancel ergonomics of wall/beam endpoint grips.
 * React-free.
 */
import { isElement } from '../app-windows/dom-guards'
import { listenAppWindows } from '../app-windows/listen'
import { takesNavigationPress } from './ortho-pan-zoom'
import { registerStickyGrip } from './sticky-grip-session'

/** Screen travel before a grip press becomes a press-and-drag rather than click-to-stretch. */
export const STICKY_GRIP_DRAG_PX = 4

/** True when a press-and-release moved less than `STICKY_GRIP_DRAG_PX`, entering sticky mode. */
export function isStickyGripClick(
  start: { x: number; y: number },
  end: { x: number; y: number },
): boolean {
  return Math.hypot(end.x - start.x, end.y - start.y) < STICKY_GRIP_DRAG_PX
}

/** Whether `key` starts or extends a direct-entry buffer (a length, an angle or a slope) while sticky. */
export function isStickyValueKey(key: string): boolean {
  return (
    key.length === 1 &&
    ((key >= '0' && key <= '9') ||
      key === '.' ||
      key === '-' ||
      // relative-badge-typing.md RBT1: `+`/`−` relative, `=` absolute.
      key === '+' ||
      key === '−' ||
      key === '=' ||
      key === '/' ||
      // Slopes: 1: 2, 50%, 26.6°.
      key === ':' ||
      key === '%' ||
      key === '°' ||
      key === "'" ||
      key === '"' ||
      key === ' ' ||
      key === 'm' ||
      key === 'c' ||
      key === 'f' ||
      key === 't' ||
      key === 'i' ||
      key === 'n')
  )
}

export interface StickyGripFollowOptions {
  canvas: HTMLCanvasElement
  /** Called on every pointer move while sticky mode is active. */
  onMove: (event: PointerEvent) => void
  /** Called when the user left-clicks to commit in sticky mode. */
  onCommit: (event: PointerEvent) => void
  /** Called when the user presses Escape, right-clicks, or another sticky grip replaces this one. */
  onCancel: () => void
  /** Optional: called whenever the typed direct-entry buffer changes (null when cleared). */
  onTypedBuffer?: (buffer: string | null) => void
  /** Optional: called when the user presses Enter with a non-empty typed buffer; return true if committed. */
  onTypedCommit?: (buffer: string) => boolean
}

/**
 * Enters sticky click-to-stretch / click-to-move mode on `canvas`:
 * - Suppresses the follow-up `click` from the initial grip click so it never falls through to select.
 * - Tracks `pointermove` across app windows until a left-click commits, right-click or `Escape`
 *   cancels, or `Enter` commits a typed value.
 * - Registers with `registerStickyGrip` so at most one sticky grip is active at a time.
 */
export function startStickyGripFollow(options: StickyGripFollowOptions): () => void {
  const { canvas, onMove, onCommit, onCancel, onTypedBuffer, onTypedCommit } = options
  const abort = new AbortController()
  const { signal } = abort
  let active = true
  let typedBuffer = ''
  let typing = false

  const suppressNext = (type: 'click' | 'contextmenu') => {
    const win = canvas.ownerDocument.defaultView ?? window
    let timer: number | undefined
    const stop = (event: Event) => {
      event.stopPropagation()
      event.preventDefault()
      cleanup()
    }
    const cleanup = () => {
      stopWin()
      canvas.removeEventListener(type, stop, true)
      if (timer !== undefined) win.clearTimeout(timer)
    }
    const stopWin = listenAppWindows('window', type, stop, { capture: true })
    canvas.addEventListener(type, stop, true)
    timer = win.setTimeout(cleanup, 400)
  }

  // Swallow the click event synthesized right after the initial grip pointerup.
  suppressNext('click')

  const teardown = () => {
    if (!active) return
    active = false
    abort.abort()
    unregister()
    onTypedBuffer?.(null)
  }

  const cancel = () => {
    if (!active) return
    teardown()
    onCancel()
  }

  const unregister = registerStickyGrip(cancel)

  const handleMove = (event: PointerEvent) => {
    if (!active) return
    onMove(event)
  }

  const handleDown = (event: PointerEvent) => {
    if (!active) return
    if (event.button === 2) {
      event.preventDefault()
      event.stopPropagation()
      suppressNext('contextmenu')
      cancel()
      return
    }
    if (event.button !== 0 || takesNavigationPress(event, canvas)) return
    if (isElement(event.target) && event.target.closest('[data-measurement-helper="move-axis"]')) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    suppressNext('click')
    teardown()
    onCommit(event)
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (!active) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      cancel()
      return
    }
    if (!onTypedCommit) return
    if (event.key === 'Tab') {
      event.preventDefault()
      event.stopPropagation()
      typing = true
      onTypedBuffer?.(typedBuffer)
      return
    }
    if (event.key === 'Enter' && typedBuffer.trim().length > 0) {
      event.preventDefault()
      event.stopPropagation()
      const text = typedBuffer.trim()
      if (onTypedCommit(text)) {
        teardown()
      }
      return
    }
    if (event.key === 'Backspace' && (typing || typedBuffer.length > 0)) {
      event.preventDefault()
      event.stopPropagation()
      typedBuffer = typedBuffer.slice(0, -1)
      if (!typedBuffer.length) typing = false
      onTypedBuffer?.(typing || typedBuffer.length ? typedBuffer : null)
      return
    }
    if (!event.ctrlKey && !event.metaKey && !event.altKey && isStickyValueKey(event.key)) {
      if (!typing && event.key === ' ') return
      event.preventDefault()
      event.stopPropagation()
      typing = true
      typedBuffer += event.key
      onTypedBuffer?.(typedBuffer)
    }
  }

  const handleContextMenu = (event: MouseEvent) => {
    if (!active) return
    event.preventDefault()
    event.stopPropagation()
    cancel()
  }

  listenAppWindows('window', 'pointermove', handleMove, { signal })
  listenAppWindows('window', 'pointerdown', handleDown, { capture: true, signal })
  listenAppWindows('window', 'keydown', handleKeyDown, { capture: true, signal })
  listenAppWindows('window', 'contextmenu', handleContextMenu, { capture: true, signal })

  return teardown
}
