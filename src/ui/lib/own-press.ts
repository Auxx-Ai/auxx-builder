import type { MouseEvent, PointerEvent } from 'react'

const pressed = new WeakSet<EventTarget>()

/**
 * Spread on the root of keys that appear under a finger (the number pad, a cell's keys): the tap
 * that opened them still sends its click, which lands on whatever key now lies there. Only a press
 * that began on this element may click in it; each opening mounts a new one. A click without a
 * pointer (`detail` 0: a key on a focused button, assistive technology, `click()`) always counts.
 */
export const OWN_PRESSES = {
  onPointerDownCapture: (event: PointerEvent<HTMLElement>) => {
    pressed.add(event.currentTarget)
  },
  // The opening tap's emulated press takes no focus either.
  onMouseDownCapture: (event: MouseEvent<HTMLElement>) => {
    if (!pressed.has(event.currentTarget)) refuse(event)
  },
  onClickCapture: (event: MouseEvent<HTMLElement>) => {
    if (event.detail !== 0 && !pressed.has(event.currentTarget)) refuse(event)
  },
}

function refuse(event: MouseEvent) {
  event.preventDefault()
  event.stopPropagation()
}
