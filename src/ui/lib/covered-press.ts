/**
 * A press the page only delivered because an element ignores an open modal layer's pointer block.
 * A modal Radix menu turns the page's pointer events off (`body { pointer-events: none }`); a canvas
 * keeping R3F's own `pointer-events: auto` still takes presses then, also where other UI (the
 * action bar) covers it. `coveredPress` tells such a press apart, `swallowPress` keeps it from
 * reaching anything, its release and click included.
 */
import { isElement } from '../../app-windows/dom-guards'
import { listenAppWindows } from '../../app-windows/listen'

/** Whether the press's target is not what shows where it was pressed, under an open layer's block. */
export function coveredPress(event: PointerEvent): boolean {
  const target = event.target
  if (!isElement(target)) return false
  const doc = target.ownerDocument
  const body = doc.body
  if (body.style.pointerEvents !== 'none') return false
  const held = body.style.pointerEvents
  body.style.pointerEvents = ''
  try {
    const shown = doc.elementFromPoint(event.clientX, event.clientY)
    return !!shown && shown !== target && !target.contains(shown)
  } finally {
    body.style.pointerEvents = held
  }
}

/** Stops the press here (call in the capture phase on its window), and its release and click. */
export function swallowPress(event: PointerEvent): void {
  event.stopPropagation()
  event.preventDefault()
  const win = event.view ?? window
  const stop = (next: Event) => {
    next.stopPropagation()
    next.preventDefault()
  }
  const release = (next: PointerEvent) => {
    if (next.pointerId === event.pointerId) stop(next)
  }
  const done = () => {
    win.removeEventListener('pointerup', release, true)
    win.removeEventListener('click', click, true)
  }
  const click = (next: Event) => {
    stop(next)
    done()
  }
  win.addEventListener('pointerup', release, true)
  win.addEventListener('click', click, true)
  // A press with no click (a drag, a cancel) leaves nothing behind.
  win.setTimeout(done, 1000)
}

/**
 * Whether a click lands on a canvas though its press began on something else. A finger's click goes
 * to what is under it at the release: a button whose press opened a modal menu has its pointer
 * events off by then, so the canvas behind the button's popover got the tap (a door was placed).
 */
export function strayCanvasClick(pressed: EventTarget | null, click: MouseEvent): boolean {
  // `detail` 0: a key or a script clicked, no press to compare with.
  if (!pressed || click.detail === 0 || pressed === click.target) return false
  return isElement(click.target) && click.target.localName === 'canvas'
}

/** Keeps stray clicks (`strayCanvasClick`) from every canvas of the app's windows. */
export function guardCanvasClicks(): () => void {
  let pressed: EventTarget | null = null
  const stopPress = listenAppWindows(
    'window',
    'pointerdown',
    (event) => {
      pressed = event.target
    },
    true,
  )
  const stopClick = listenAppWindows(
    'window',
    'click',
    (event) => {
      if (!strayCanvasClick(pressed, event)) return
      event.stopPropagation()
      event.preventDefault()
    },
    true,
  )
  return () => {
    stopPress()
    stopClick()
  }
}
