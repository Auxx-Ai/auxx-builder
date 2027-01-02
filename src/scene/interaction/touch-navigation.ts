import { isElement, isNode } from '../../app-windows/dom-guards'

/** Lifetime ownership of touchscreen navigation, independent of the current contact count. */
export const TOUCH_NAVIGATION_CANCEL = 'auxx-touch-navigation-cancel'
const COMPATIBILITY_MS = 350
const previewCancellations = new WeakSet<Event>()

export function createTouchNavigationOwnership() {
  const contacts = new Set<number>()
  let navigating = false
  let suppressUntil = 0
  return {
    down(id: number) {
      if (!contacts.size) {
        navigating = false
        suppressUntil = 0
      }
      contacts.add(id)
      const started = !navigating && contacts.size > 1
      navigating ||= contacts.size > 1
      return started
    },
    owns(id: number) {
      return navigating && contacts.has(id)
    },
    has(id: number) {
      return contacts.has(id)
    },
    up(id: number, now: number) {
      const owned = navigating && contacts.has(id)
      contacts.delete(id)
      if (!contacts.size && navigating) {
        navigating = false
        suppressUntil = now + COMPATIBILITY_MS
      }
      return owned
    },
    suppressed(now: number) {
      return navigating || now < suppressUntil
    },
    reset() {
      contacts.clear()
      navigating = false
      suppressUntil = 0
    },
  }
}

/**
 * Capture above all scene/session handlers. Camera input is forwarded before edit input is
 * stopped. A synthetic cancellation reaches existing drag owners without ending the camera's
 * contact stream. The first single touch retains its defaults (required for WebKit clicks).
 */
export function installTouchNavigation(
  canvas: HTMLCanvasElement,
  navigate: (event: PointerEvent) => void,
) {
  const source = canvas.parentElement ?? canvas
  // The window, not the document: a grip's drag stops its pointer events on the window, and a missed
  // release would count its finger as still down and turn the next touch into a pinch.
  const events = canvas.ownerDocument.defaultView ?? canvas.ownerDocument
  const ownership = createTouchNavigationOwnership()
  const starts = new Map<number, { event: PointerEvent; target: EventTarget | null }>()
  // Selection can insert an overlay beneath the finger before the browser emits its click.
  // Keep that click owned by the original canvas press rather than the newly mounted control.
  let canvasRelease: { pointerId: number; at: number } | null = null
  const editable = (target: EventTarget | null) =>
    isElement(target) &&
    !!target.closest('input,textarea,select,[contenteditable]:not([contenteditable=false])')
  const within = (target: EventTarget | null) => isNode(target) && source.contains(target)
  const stop = (event: Event) => {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  const cancelPreview = () => {
    canvas.dataset.touchNavigation = 'true'
    canvas.dataset.scenePan = 'true'
    for (const { event, target } of starts.values()) {
      const cancel = new PointerEvent('pointercancel', {
        bubbles: true,
        pointerId: event.pointerId,
        pointerType: 'touch',
        clientX: event.clientX,
        clientY: event.clientY,
        isPrimary: event.isPrimary,
      })
      // Layout-facing pointer kind also ignores this cancellation of edit previews.
      Object.defineProperty(cancel, 'auxxPreviewCancel', { value: true })
      previewCancellations.add(cancel)
      ;(target ?? canvas).dispatchEvent(cancel)
    }
    canvas.dispatchEvent(new Event(TOUCH_NAVIGATION_CANCEL))
  }
  const pointer = (event: PointerEvent) => {
    if (previewCancellations.has(event) || event.pointerType !== 'touch') return
    if (event.type === 'pointerdown') {
      canvasRelease = null
      if (
        !within(event.target) ||
        editable(event.target) ||
        (isElement(event.target) &&
          event.target.closest(
            'button,a,[role=button],[role=dialog],[role=menu],[role=listbox],[data-measurement-helper],[data-distance-helper],main[data-shared-view] .section-box-overlay',
          ))
      )
        return
      starts.set(event.pointerId, { event, target: event.target })
      if (ownership.down(event.pointerId)) cancelPreview()
      navigate(event)
      if (ownership.owns(event.pointerId)) stop(event)
      return
    }
    if (!ownership.has(event.pointerId)) return
    const owned = ownership.owns(event.pointerId)
    navigate(event)
    if (event.type === 'pointerup' || event.type === 'pointercancel') {
      if (event.type === 'pointerup' && !owned && starts.get(event.pointerId)?.target === canvas)
        canvasRelease = { pointerId: event.pointerId, at: performance.now() }
      ownership.up(event.pointerId, performance.now())
      starts.delete(event.pointerId)
      if (!starts.size) canvas.dataset.touchNavigation = 'false'
    }
    if (owned) stop(event)
  }
  const compatibility = (event: MouseEvent) => {
    const pointerEvent = event as PointerEvent
    if (
      event.type === 'click' &&
      event.detail !== 0 &&
      pointerEvent.pointerType !== 'mouse' &&
      canvasRelease &&
      performance.now() - canvasRelease.at < COMPATIBILITY_MS &&
      (!pointerEvent.pointerId || pointerEvent.pointerId === canvasRelease.pointerId)
    ) {
      canvasRelease = null
      if (event.target !== canvas) {
        stop(event)
        return
      }
    }
    if (!within(event.target) || editable(event.target)) return
    // A real mouse/trackpad right click keeps desktop behavior on hybrid devices.
    if ((event as PointerEvent).pointerType === 'mouse' && !starts.size) return
    if (ownership.suppressed(performance.now())) stop(event)
  }
  const reset = () => {
    canvasRelease = null
    starts.clear()
    ownership.reset()
    canvas.dataset.touchNavigation = 'false'
  }
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'])
    events.addEventListener(type, pointer as EventListener, { capture: true, passive: false })
  for (const type of ['click', 'dblclick', 'contextmenu'])
    events.addEventListener(type, compatibility as EventListener, true)
  events.addEventListener('blur', reset)
  return () => {
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'])
      events.removeEventListener(type, pointer as EventListener, true)
    for (const type of ['click', 'dblclick', 'contextmenu'])
      events.removeEventListener(type, compatibility as EventListener, true)
    events.removeEventListener('blur', reset)
    reset()
  }
}

const appOwnership = createTouchNavigationOwnership()
export const shouldSuppressTouchContextMenu = () => appOwnership.suppressed(performance.now())
/** App surfaces share menu suppression, including tree/toolbar Radix triggers; text editors keep native actions. */
export function installAppTouchContextSuppression(container: HTMLElement) {
  const doc = container.ownerDocument
  const events = doc.defaultView ?? doc
  const editable = (target: EventTarget | null) =>
    isElement(target) &&
    !!target.closest('input,textarea,select,[contenteditable]:not([contenteditable=false])')
  const down = (event: PointerEvent) => {
    if (
      event.pointerType !== 'touch' ||
      editable(event.target) ||
      !isNode(event.target) ||
      !container.contains(event.target)
    )
      return
    appOwnership.down(event.pointerId)
  }
  const up = (event: PointerEvent) => {
    if (event.pointerType === 'touch' && !previewCancellations.has(event))
      appOwnership.up(event.pointerId, performance.now())
  }
  const context = (event: MouseEvent) => {
    if (
      !shouldSuppressTouchContextMenu() ||
      editable(event.target) ||
      (event as PointerEvent).pointerType === 'mouse'
    )
      return
    if (!isNode(event.target) || !container.contains(event.target)) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  const reset = () => appOwnership.reset()
  events.addEventListener('pointerdown', down as EventListener, true)
  events.addEventListener('pointerup', up as EventListener, true)
  events.addEventListener('pointercancel', up as EventListener, true)
  doc.addEventListener('contextmenu', context, true)
  doc.defaultView?.addEventListener('blur', reset)
  return () => {
    events.removeEventListener('pointerdown', down as EventListener, true)
    events.removeEventListener('pointerup', up as EventListener, true)
    events.removeEventListener('pointercancel', up as EventListener, true)
    doc.removeEventListener('contextmenu', context, true)
    doc.defaultView?.removeEventListener('blur', reset)
    reset()
  }
}
