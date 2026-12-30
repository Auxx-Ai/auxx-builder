import type * as React from 'react'
import { cloneElement, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { SimpleTooltip, type SimpleTooltipProps } from './tooltip'

/**
 * A row control whose Radix parts (a ⋯ menu, a tooltip) mount only once they are needed (views
 * built when shown: a large design's sidebar mounted a `DropdownMenu`, its poppers and providers
 * for each of about 1,000 rows in one commit). Until then the row draws a plain button of the same
 * look, name and attributes; pointing at it or focusing it mounts the real control, which then
 * stays mounted.
 *
 * - `idle`: the placeholder.
 * - `live`: the real control, closed.
 * - `open`: the real control, mounted open (a press or a key reached the placeholder first).
 */
export type LazyControlState = 'idle' | 'live' | 'open'

/** What reached the placeholder: the parts of a DOM event the next state depends on. */
export type LazyControlEvent =
  | { type: 'focus'; keyboard: boolean }
  | { type: 'pointerenter'; pointerType: string }
  | { type: 'pointerdown'; button: number; ctrlKey: boolean }
  | { type: 'keydown'; key: string }

/** The keys that open a Radix menu from its trigger. */
const OPEN_KEYS = new Set(['Enter', ' ', 'ArrowDown'])

/**
 * The state after `event`. `opens`: the control opens on a press or a key, as a menu trigger
 * does (a left press without Ctrl, Enter, Space or ↓); a tooltip only mounts, and not on a press,
 * which would replace the element under a click. Neither does a touch's arrival (its press
 * follows in the same task, before the real control could render), nor a focus a press gave
 * (not `:focus-visible`): the click that follows must find the element it pressed.
 */
export function nextLazyControlState(
  state: LazyControlState,
  event: LazyControlEvent,
  opens: boolean,
): LazyControlState {
  if (state !== 'idle') return state
  switch (event.type) {
    case 'pointerenter':
      return event.pointerType === 'touch' ? 'idle' : 'live'
    case 'focus':
      return event.keyboard ? 'live' : 'idle'
    case 'pointerdown':
      if (!opens) return 'idle'
      return event.button === 0 && !event.ctrlKey ? 'open' : 'live'
    case 'keydown':
      return opens && OPEN_KEYS.has(event.key) ? 'open' : 'idle'
  }
}

/** The handlers a placeholder takes: they mount the real control. */
export interface LazyControlPlaceholderProps {
  onPointerEnter: React.PointerEventHandler<HTMLElement>
  onFocus: React.FocusEventHandler<HTMLElement>
  onPointerDown: React.PointerEventHandler<HTMLElement>
  onKeyDown: React.KeyboardEventHandler<HTMLElement>
}

/**
 * The state of one lazy control, with the placeholder's handlers and a ref for the real control's
 * focusable element: the placeholder's focus moves to it once it mounts (the placeholder's element
 * is replaced, so the keyboard keeps its place). `initial`: a control that starts mounted.
 */
export function useLazyControl({
  opens,
  initial = 'idle',
}: {
  opens: boolean
  initial?: LazyControlState
}) {
  const [state, setState] = useState<LazyControlState>(initial)
  const refocus = useRef(false)
  const target = useRef<HTMLElement | null>(null)
  const targetRef = useCallback((element: HTMLElement | null) => {
    target.current = element
  }, [])
  useLayoutEffect(() => {
    if (state === 'idle' || !refocus.current) return
    refocus.current = false
    const element = target.current
    const active = element?.ownerDocument.activeElement
    // Only a focus that went nowhere when the placeholder left: never take it from elsewhere.
    if (element && (!active || active === element.ownerDocument.body))
      element.focus({ preventScroll: true })
  }, [state])
  const apply = (event: LazyControlEvent) => {
    const next = nextLazyControlState(state, event, opens)
    if (next !== state) setState(next)
    return next
  }
  const placeholderProps: LazyControlPlaceholderProps = {
    onPointerEnter: (event) => {
      apply({ type: 'pointerenter', pointerType: event.pointerType })
    },
    onFocus: (event) => {
      const keyboard = event.currentTarget.matches(':focus-visible')
      if (apply({ type: 'focus', keyboard }) !== state) refocus.current = true
    },
    onPointerDown: (event) => {
      // As a Radix trigger: the opening menu takes the focus, not the button.
      if (apply({ type: 'pointerdown', button: event.button, ctrlKey: event.ctrlKey }) === 'open')
        event.preventDefault()
    },
    onKeyDown: (event) => {
      if (apply({ type: 'keydown', key: event.key }) === 'open') event.preventDefault()
    },
  }
  return { state, live: state !== 'idle', open: state === 'open', targetRef, placeholderProps }
}

/** A placeholder handler run after the child's own one of the same event. */
function after<E>(own: ((event: E) => void) | undefined, lazy: (event: E) => void) {
  return (event: E) => {
    own?.(event)
    lazy(event)
  }
}

/**
 * A `SimpleTooltip` around `children` that mounts once the trigger is pointed at, focused or
 * pressed: until then `children` is drawn alone, with the closed trigger's `data-state`. The
 * trigger's element is replaced when the tooltip mounts; a focus on it moves to the new one.
 */
export function LazyTooltip({
  children,
  ...tooltip
}: SimpleTooltipProps & {
  children: React.ReactElement<React.HTMLAttributes<HTMLElement> & { ref?: React.Ref<HTMLElement> }>
}) {
  const lazy = useLazyControl({ opens: false })
  const own = children.props
  if (!lazy.live) {
    const handlers = lazy.placeholderProps
    return cloneElement(children, {
      'data-state': 'closed',
      onPointerEnter: after(own.onPointerEnter, handlers.onPointerEnter),
      onFocus: after(own.onFocus, handlers.onFocus),
      onPointerDown: after(own.onPointerDown, handlers.onPointerDown),
    } as React.HTMLAttributes<HTMLElement>)
  }
  const ownRef = own.ref
  const ref = (element: HTMLElement | null) => {
    lazy.targetRef(element)
    if (typeof ownRef === 'function') ownRef(element)
    else if (ownRef) (ownRef as React.RefObject<HTMLElement | null>).current = element
  }
  return (
    <SimpleTooltip {...tooltip}>
      {cloneElement(children, { ref } as React.HTMLAttributes<HTMLElement>)}
    </SimpleTooltip>
  )
}
