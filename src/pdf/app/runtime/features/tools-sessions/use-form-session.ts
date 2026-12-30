/**
 * The Edit form session's hooks:
 * - `useFormSession` (where `formSessionDocument` stood): creates `formSessionFeature` (which binds
 *   `runningCommand`) and gives the root the session's refs and commands under their old names;
 * - `useFormTabCycle` (where `formTabRef` stood): Tab and Shift+Tab step through the boxes of the
 *   page while the session rests in Select, through a listener whose lifetime is `shown` (the
 *   root's `[shown]` effect, R until PA-6g in effects-review.md §1).
 */
import { useEffect, useRef } from 'react'
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import { isElement } from '../../../../../app-windows/dom-guards'
import { listenAppWindows } from '../../../../../app-windows/listen'
import type { PdfAppRuntime } from '../../core'
import { type FormSessionDeps, formSessionFeature } from './form-session'

export function useFormSession(runtime: PdfAppRuntime, deps: FormSessionDeps) {
  return useRuntimeFeature(runtime, formSessionFeature, deps)
}

/**
 * `cycle`: this render's step through the field boxes (`formWiring.cycle`, true: taken), or null
 * while the session does not rest in Select.
 */
export function useFormTabCycle(shown: boolean, cycle: ((step: 1 | -1) => boolean) | null) {
  const formTabRef = useRef<((step: 1 | -1) => boolean) | null>(null)
  formTabRef.current = cycle
  useEffect(() => {
    if (!shown) return
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || event.defaultPrevented) return
      if (event.altKey || event.ctrlKey || event.metaKey) return
      const target = event.target
      if (
        isElement(target) &&
        target.closest(
          'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]',
        )
      )
        return
      if (formTabRef.current?.(event.shiftKey ? -1 : 1)) event.preventDefault()
    }
    return listenAppWindows('window', 'keydown', key)
  }, [shown])
}
