/**
 * Whether the primary pointer is a finger (`pointer: coarse`): the one test behind every change
 * the on-screen keyboard asks for, the same query as the `@media (pointer: coarse)` rules in
 * `app/styles.css`. Read at event or render time, never cached: a tablet changes it when a mouse
 * is attached. False where there is no `window` (static rendering in unit tests).
 */
export function coarsePointer(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches
}

/**
 * `autoFocus` of a field that takes the focus as its dialog or popover opens: with a mouse it
 * does, on touch it would raise the keyboard over the surface before anything was read.
 */
export function autoFocusOnOpen(): boolean {
  return !coarsePointer()
}

/**
 * For a control whose one purpose is typing (Search), called in its click: iOS raises the keyboard
 * only for a field focused inside the gesture, and the dialog's own field is not mounted yet. An
 * unseen field takes the focus at once and goes as the real one takes over; the keyboard stays up.
 * With a mouse it does nothing.
 */
export function raiseKeyboardInTap(page: Document) {
  if (!coarsePointer()) return
  // `page`: the window's the tap was in.
  const field = page.createElement('input')
  field.setAttribute('aria-hidden', 'true')
  field.tabIndex = -1
  // 16 px text: iOS zooms the page to a smaller field.
  field.style.cssText =
    'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;border:0;padding:0;font-size:16px;pointer-events:none'
  field.addEventListener('blur', () => field.remove(), { once: true })
  page.body.append(field)
  field.focus({ preventScroll: true })
}

/**
 * `onOpenAutoFocus` of a dialog that is a search field and its results: on touch too the field
 * takes the focus, the exception to `keepKeyboardClosedOnOpen`.
 */
export function focusSearchOnOpen(event: Event) {
  if (!coarsePointer()) return
  const field = (event.currentTarget as HTMLElement | null)?.querySelector('input')
  if (!field) return
  event.preventDefault()
  field.focus({ preventScroll: true })
}

/**
 * `onOpenAutoFocus` of a dialog or popover. Radix focuses the first field of an opening surface;
 * on touch the surface takes the focus itself, so the keyboard stays down until a field is
 * tapped. With a mouse it does nothing and Radix focuses as before.
 */
export function keepKeyboardClosedOnOpen(event: Event) {
  if (event.defaultPrevented || !coarsePointer()) return
  event.preventDefault()
  ;(event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true })
}
