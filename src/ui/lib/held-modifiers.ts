/**
 * Modifier keys as the app shows them, read from events in every app window. A key press in a field
 * belongs to the field: heard, it would render the whole app for each capital typed. So a press
 * with an editable target changes nothing, and a release there only lifts: it clears a key pressed
 * outside the field, and never turns one on (a letter's release reads `shiftKey` too). A gesture
 * does not read this: pointer events carry their own modifiers (`usePdfToolSnapAssist`).
 */
import { isInputLike } from '../../app-windows/dom-guards'

/** Shift and Alt, as shown (the snap toolbar, Select text's cursor). */
export interface HeldModifiers {
  shift: boolean
  alt: boolean
}

export const NO_HELD_MODIFIERS: HeldModifiers = Object.freeze({ shift: false, alt: false })

type HeldKeyEvent = Pick<KeyboardEvent, 'type' | 'target' | 'shiftKey' | 'altKey'>
type HeldPointerEvent = Pick<PointerEvent, 'target' | 'shiftKey' | 'altKey'>
type HeldFocusEvent = Pick<FocusEvent, 'target' | 'relatedTarget'>

const same = (a: HeldModifiers, b: HeldModifiers) => a.shift === b.shift && a.alt === b.alt

/**
 * Whether a key event may change what is shown: any outside a field; in one, only a release that
 * `lifts` (leaves the answer at nothing held). The rule for a reader with one answer per event.
 */
export const keyEventCounts = (event: Pick<KeyboardEvent, 'type' | 'target'>, lifts: boolean) =>
  !isInputLike(event.target) || (event.type === 'keyup' && lifts)

/**
 * The readers of one listening run, publishing through `update` (handed the answer shown, it returns
 * the next, the same object when nothing changed). What the keyboard last said is kept apart from
 * what is shown, so a key pressed in a field shows when focus leaves for something not editable: no
 * key event says so then, and a focus event carries no modifiers. A pointer move outside a field
 * shows the modifiers too, as it does for the gesture it may be, with focus still in a field.
 */
export function heldModifierReaders(
  update: (change: (current: HeldModifiers) => HeldModifiers) => void,
) {
  let keyboard = NO_HELD_MODIFIERS
  const show = (next: HeldModifiers) => update((current) => (same(current, next) ? current : next))
  return {
    key(event: HeldKeyEvent) {
      keyboard = { shift: event.shiftKey, alt: event.altKey }
      if (!isInputLike(event.target)) return show(keyboard)
      if (event.type !== 'keyup') return
      update((current) => {
        const next = { shift: current.shift && event.shiftKey, alt: current.alt && event.altKey }
        return same(current, next) ? current : next
      })
    },
    focusOut(event: HeldFocusEvent) {
      if (isInputLike(event.target) && !isInputLike(event.relatedTarget)) show(keyboard)
    },
    pointer(event: HeldPointerEvent) {
      if (isInputLike(event.target)) return
      keyboard = { shift: event.shiftKey, alt: event.altKey }
      show(keyboard)
    },
    /** The window lost focus: a release there is not seen. */
    reset() {
      keyboard = NO_HELD_MODIFIERS
      show(NO_HELD_MODIFIERS)
    },
  }
}
