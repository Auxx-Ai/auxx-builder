import {
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  type ChangeEvent,
  type FocusEvent,
  type KeyboardEvent,
} from 'react'
import {
  escapeLeavesField,
  MeasurementFieldSession,
  MIXED_PLACEHOLDER,
  type MeasurementFieldOptions,
} from './measurement-field'

/**
 * Draft, commit and cancel handling shared by the measurement inputs: inspector length rows, joist
 * zone values, canvas measurement badges and object distance helpers. The lifecycle and key rules
 * live in `MeasurementFieldSession`; each surface supplies its own parsing, validation and apply
 * step through `commit`, so their messages and stale-draft rules stay their own.
 */
export function useMeasurementField(
  options: MeasurementFieldOptions & {
    /** Editor only: on mount, focus the input and select its text (`all`) or put the caret at the end. */
    mountSelection?: 'all' | 'end'
    /**
     * Row only: the selected items differ. The field shows empty text with the placeholder "Mixed";
     * the caller's `displayText` is empty and its commit treats untouched text as no change.
     */
    mixed?: boolean
  },
) {
  const latest = useRef(options)
  useLayoutEffect(() => {
    latest.current = options
  })
  const session = useRef<MeasurementFieldSession | null>(null)
  if (!session.current) session.current = new MeasurementFieldSession(() => latest.current)
  const field = session.current
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  const input = useRef<HTMLInputElement>(null)
  // A digit can open the editor. Focus and position the caret before the next key arrives.
  useLayoutEffect(() => {
    const { lifecycle, mountSelection } = latest.current
    if (lifecycle !== 'editor' || !mountSelection) return
    input.current?.focus()
    if (mountSelection === 'all') input.current?.select()
    else {
      const end = input.current?.value.length ?? 0
      input.current?.setSelectionRange(end, end)
    }
  }, [])
  // The session owns the latest parser and command. Keep the DOM handlers
  // across revisions so unchanged rows can skip input work without hiding
  // a change of units, validation or the document used for stale checks.
  const handlers = useMemo(
    () => ({
      commitText: (text: string) => {
        field.change(text)
        field.key('Enter', false)
        rerender()
        return field.error
      },
      onFocus: (_event: FocusEvent<HTMLInputElement>) => {
        field.focus()
        rerender()
      },
      onChange: (event: ChangeEvent<HTMLInputElement>) => {
        field.change(event.target.value)
        rerender()
      },
      onBlur: (_event: FocusEvent<HTMLInputElement>) => {
        field.blur()
        rerender()
      },
      onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
        const effect = field.key(event.key, event.shiftKey)
        if (effect.stopPropagation) event.stopPropagation()
        if (effect.preventDefault) event.preventDefault()
        if (effect.action) rerender()
        // The draft is closed, so the blur commits nothing.
        if (escapeLeavesField(latest.current.lifecycle, effect)) event.currentTarget.blur()
      },
    }),
    [field],
  )
  const error = field.error
  return {
    /** Draft text, or null while a row field shows its display text. */
    text: field.text,
    /** Touch confirmation enters through the same parser, stale context and command owner. */
    canAdvance: !!options.onAdvance,
    advanceText: (text: string) => {
      field.change(text)
      field.key('Tab', false)
      rerender()
      return field.error
    },
    commitText: handlers.commitText,
    /** Commits as leaving the field does, for a caller that reads leaving itself: the error or null. */
    commitOnLeave: () => {
      field.blur()
      rerender()
      return field.error
    },
    error,
    inputRef: input,
    /**
     * Runs a key the field owns without a key event: the touch bar's and the keypad's Next (Tab),
     * Done (Enter) and Cancel (Escape) commit, advance and cancel as the keys do.
     */
    press: (key: 'Enter' | 'Tab' | 'Escape', shiftKey = false) => {
      field.key(key, shiftKey)
      rerender()
    },
    /** Replaces the draft text as typing does (the in-app keypad). */
    setText: (text: string) => {
      field.change(text)
      rerender()
    },
    inputProps: {
      value: field.text ?? options.displayText,
      ...(options.mixed ? { placeholder: MIXED_PLACEHOLDER } : {}),
      'aria-invalid': !!error,
      onFocus: handlers.onFocus,
      onBlur: handlers.onBlur,
      onChange: handlers.onChange,
      onKeyDown: handlers.onKeyDown,
    },
  }
}
