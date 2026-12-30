import { type ComponentProps, useRef, useState } from 'react'
import { isElement } from '../../app-windows/dom-guards'
import { formulaStartTextOf, pastedFormula, startsFormula } from './formula-start'

/**
 * `=` at the start of a plain row's value: `start` turns the row into a formula, with the key going
 * no further, so a select does not open or search and the input takes no `=`. Where the field takes
 * no formula (`blocked`, its reason) the row says why and stays as it is. `refocusPlain`, called as
 * the row goes back, focuses the plain control when it is drawn again, so Escape does not drop out
 * of the dialog next. With `paste`, a pasted `=[Area]` is that formula at once (a bare `=` starts
 * one); `paste` answers the refusal, shown like the reason, or null. Without it the paste reaches
 * the control, as where the control's own commit parses the mark (the condition dialog's number
 * rows).
 */
export function useFormulaStartKeyOf(
  blocked: string | null,
  start: () => void,
  disabled?: boolean,
  paste?: (formula: string) => string | null,
) {
  const [notice, setNotice] = useState<string | null>(null)
  const refocus = useRef(false)
  const contentProps: ComponentProps<'div'> = {
    ref: (element) => {
      if (!element || !refocus.current) return
      refocus.current = false
      element.querySelector<HTMLElement>('input:not(:disabled), button:not(:disabled)')?.focus()
    },
    onBlurCapture: () => setNotice(null),
    onKeyDownCapture: (event) => {
      setNotice(null)
      const { target, currentTarget } = event
      // A list open from the row reaches here through its portal: what is typed there is its own.
      if (disabled || !isElement(target) || !currentTarget.contains(target)) return
      if (!startsFormula(event, formulaStartTextOf(target))) return
      event.preventDefault()
      event.stopPropagation()
      if (blocked) setNotice(blocked)
      else start()
    },
    onPasteCapture: (event) => {
      const { target, currentTarget } = event
      if (!paste || disabled || !isElement(target) || !currentTarget.contains(target)) return
      const formula = pastedFormula(
        event.clipboardData.getData('text/plain'),
        formulaStartTextOf(target),
      )
      if (formula === null) return
      event.preventDefault()
      event.stopPropagation()
      if (blocked) setNotice(blocked)
      else if (formula) setNotice(paste(formula))
      else start()
    },
  }
  return {
    notice,
    contentProps,
    refocusPlain: () => {
      refocus.current = true
    },
  }
}
