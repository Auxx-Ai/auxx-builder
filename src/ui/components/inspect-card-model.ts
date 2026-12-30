/**
 * The inspection card kit's logic, apart from its React parts (`inspect-card.tsx`): the card's
 * size, its keys, the steady height and the chips' words. Plain TypeScript, so it is tested alone.
 */
import { createContext, type ComponentProps } from 'react'
import type { AnchoredCardGrip } from './anchored-card'

export const INSPECT_CARD_WIDTH = 320
/** The card keeps to the canvas; its body takes what the header, notices and footer leave. */
export const INSPECT_CARD_MAX_HEIGHT = 'min(70vh, var(--inspect-card-max-height, 560px))'
/** Marks the grip, which takes the arrow keys itself (`cardKeyDown` skips it). */
export const INSPECT_CARD_GRIP_ATTRIBUTE = 'data-inspect-card-grip'

/** The grip props a host gives its card (`useAnchoredCardMove`); none: the card has no grip. */
export const InspectCardGripContext = createContext<Omit<
  ComponentProps<typeof AnchoredCardGrip>,
  'label'
> | null>(null)

/** What `cardKeyDown` reads of a key event (a React `KeyboardEvent` is one). */
export interface InspectCardKeyEvent {
  key: string
  target: EventTarget
  defaultPrevented: boolean
  preventDefault(): void
  stopPropagation(): void
}
export type InspectCardRoot = Pick<HTMLElement, 'contains' | 'querySelectorAll'>

/**
 * A card's keys, as the `/` popover's: Escape closes, the arrows walk its controls, Tab and the
 * keys typed into a field stay inside; none reaches the canvas's shortcuts.
 */
export function cardKeyDown(
  event: InspectCardKeyEvent,
  root: InspectCardRoot | null,
  onClose: () => void,
) {
  const target = event.target as HTMLElement
  // Menus and popovers are portalled but their events still bubble through React to this card.
  if (
    event.defaultPrevented ||
    !root?.contains(target) ||
    target.closest('[role="combobox"],[role="listbox"]')
  ) {
    event.stopPropagation()
    return
  }
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    onClose()
    return
  }
  if (target.matches('input,select,textarea')) {
    event.stopPropagation()
    return
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    event.stopPropagation()
    const controls = [
      // The grip takes the arrows itself, so they must not land on it.
      ...root.querySelectorAll<HTMLElement>(
        `button:not(:disabled,[${INSPECT_CARD_GRIP_ATTRIBUTE}]),select,input`,
      ),
    ]
    const index = controls.indexOf(target)
    controls[
      (index + (event.key === 'ArrowDown' ? 1 : -1) + controls.length) % controls.length
    ]?.focus()
  }
  if (event.key === 'Enter') event.stopPropagation()
}

/**
 * The card's least height after it measured `height` with `floor` kept so far: it grows, never
 * shrinks while it shows one thing. Null: keep the floor.
 */
export function steadyFloor(floor: number, height: number): number | null {
  return height > floor ? height : null
}

/** The `min-height` that holds a floor, under the card's own limit. */
export function steadyMinHeight(floor: number, maxHeight: number | string) {
  return `min(${floor}px, ${typeof maxHeight === 'number' ? `${maxHeight}px` : maxHeight})`
}

/** "1 column", "2 walls"; `plural` for a noun that does not take an s. */
export function inspectCountLabel(count: number, noun: string, plural = `${noun}s`) {
  return `${count} ${count === 1 ? noun : plural}`
}

/** A chip's words: its parts that are given, joined by " · " ("2 walls · 238′-10″"). */
export function inspectChipLabel(...parts: readonly (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(' · ')
}
