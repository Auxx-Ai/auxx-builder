/** Utility hooks of the PDF app (moved out of `pdf-app.tsx`). */
import { useEffect, useRef } from 'react'
import { listenAppWindows } from '../../../app-windows/listen'
import { useAppShown } from '../../../shell/app-visibility'
import { heldModifierReaders, NO_HELD_MODIFIERS } from '../../../ui/lib/held-modifiers'
import { useQuietState } from '../../../ui/lib/quiet-state'

/**
 * Shift and Alt held (the snap toolbar's Ortho and Snap off while a tool runs). A capital typed in
 * a field is not held (`heldModifierReaders`).
 */
export function useHeldModifiers() {
  const [held, setHeld] = useQuietState(NO_HELD_MODIFIERS)
  // Hidden: no key read, no render on another app's keys.
  const shown = useAppShown()
  useEffect(() => {
    if (!shown) return
    const read = heldModifierReaders(setHeld)
    const stops = [
      listenAppWindows('window', 'keydown', read.key),
      listenAppWindows('window', 'keyup', read.key),
      listenAppWindows('window', 'focusout', read.focusOut),
      listenAppWindows('window', 'pointermove', read.pointer, true),
      listenAppWindows('window', 'blur', read.reset),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }, [shown])
  return held
}

/**
 * The menu actions of the last render while none changed what the menus show, each running the
 * latest render's handler: the menu bar groups its actions again only when the list is new, which
 * was about a third of a render of the app.
 */
export function useKeptActions<A extends { id: string; run: () => void }>(actions: A[]): A[] {
  const latest = useRef(actions)
  latest.current = actions
  const kept = useRef<A[] | null>(null)
  const previous = kept.current
  if (
    previous &&
    previous.length === actions.length &&
    actions.every((action, index) => sameShownAction(action, previous[index]))
  )
    return previous
  const next = actions.map((action, index) => ({
    ...action,
    run: (): void => {
      const now = latest.current
      ;(now[index]?.id === action.id ? now[index] : now.find((a) => a.id === action.id))?.run()
    },
  }))
  kept.current = next
  return next
}

/**
 * `handlers` under one identity, each running the latest render's when called: what a `memo` below
 * takes, or a value lent to the shell compares as unchanged, stays put through the app's renders.
 */
export function useLatestHandlers<H extends { [K in keyof H]: (...args: never[]) => unknown }>(
  handlers: H,
): H {
  const latest = useRef(handlers)
  latest.current = handlers
  const kept = useRef<H | null>(null)
  kept.current ??= Object.fromEntries(
    (Object.keys(handlers) as (keyof H)[]).map((key) => [
      key,
      (...args: never[]) => latest.current[key](...args),
    ]),
  ) as H
  return kept.current
}

/** Two resolved actions show the same (every field but `run`). */
export function sameShownAction(a: object, b: object): boolean {
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const keys = Object.keys(left)
  if (keys.length !== Object.keys(right).length) return false
  return keys.every((key) => key === 'run' || Object.is(left[key], right[key]))
}
