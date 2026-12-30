import { isHTMLElement } from '../../app-windows/dom-guards'
import { useEffect } from 'react'
import { coarsePointer } from './coarse-pointer'
import { mainWindowWidth } from './device-layout'

/**
 * The shell and the on-screen keyboard. Nothing in the layout follows the keyboard by itself:
 * with `interactive-widget=resizes-visual` (index.html) only the visual viewport shrinks, and the
 * browser pans the page to show the focused field. This module is the one listener of
 * `window.visualViewport`. On a coarse pointer it
 * - sets `--keyboard-inset` (px) on the root element: the height the keyboard covers at the bottom
 *   of the layout viewport, 0 while it is closed. Dialogs subtract it (ui/theme.css)
 * - puts the page back at the top when the browser panned it and the focused field is visible
 *   without the pan
 * - freezes the shell height (`--shell-height`, app/styles.css) while a text field has the focus,
 *   so a `dvh` change or a browser that resizes the layout for the keyboard does not resize the
 *   canvas and re-frame the camera under the field being edited.
 * With a mouse none of it runs. Inside the Shopify iframe the host page owns the keyboard: the
 * frame's visual viewport does not report it, so the inset stays 0 there and only the frozen
 * height applies.
 */

/** What the inset is computed from, in CSS px of the layout viewport. */
export interface ViewportMetrics {
  /** Height of the layout viewport (the root element's client height). */
  layoutHeight: number
  /** `visualViewport.height`. */
  viewportHeight: number
  /** `visualViewport.offsetTop`: how far the browser panned the visual viewport down. */
  offsetTop: number
  /** `visualViewport.scale`: 1 unless the page is pinch-zoomed. */
  scale: number
}

/** A page counts as pinch-zoomed beyond this distance from scale 1. */
const ZOOM_TOLERANCE = 0.01
/** The keyboard's closing animation: the frozen shell height is released after it. */
const KEYBOARD_SETTLE_MS = 350

export const pageZoomed = (scale: number) => Math.abs(scale - 1) > ZOOM_TOLERANCE

/**
 * The height the on-screen keyboard covers at the bottom of the layout viewport. A pinch-zoomed
 * page has a smaller visual viewport for another reason and counts as no keyboard; a visual
 * viewport taller than the layout viewport (a collapsed URL bar) is no keyboard either.
 */
export function keyboardInset({
  layoutHeight,
  viewportHeight,
  offsetTop,
  scale,
}: ViewportMetrics): number {
  if (pageZoomed(scale)) return 0
  const inset = Math.round(layoutHeight - viewportHeight - offsetTop)
  return inset > 0 ? inset : 0
}

/**
 * Whether a field whose bottom edge is at `fieldBottom` (layout viewport px, page at the top) is
 * under the keyboard. Such a field keeps the browser's pan: pinning the page would hide it.
 */
export function coveredByKeyboard(fieldBottom: number, layoutHeight: number, inset: number) {
  return inset > 0 && fieldBottom > layoutHeight - inset
}

/** The parts of a focused element that decide whether it raises the keyboard. */
export interface KeyboardField {
  tagName: string
  type?: string
  readOnly?: boolean
  inputMode?: string
  isContentEditable?: boolean
}

/** Input types that take no typed text. */
const KEYLESS_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
])

/**
 * Whether focusing this element raises the on-screen keyboard: a text field that is not read
 * only. `inputMode="none"` (a field typed through an in-app keypad) does not.
 */
export function opensKeyboard(field: KeyboardField | null): boolean {
  if (!field) return false
  if (field.inputMode === 'none') return false
  if (field.isContentEditable) return true
  const tag = field.tagName.toUpperCase()
  if (field.readOnly) return false
  if (tag === 'TEXTAREA') return true
  return tag === 'INPUT' && !KEYLESS_INPUT_TYPES.has(field.type ?? 'text')
}

const keyboardField = (target: EventTarget | null) =>
  isHTMLElement(target) && opensKeyboard(target) ? target : null

/** Mounted once with the editor shell. */
export function useVisualViewport() {
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const page = window.document
    const root = page.documentElement
    let frozenWidth: number | null = null
    let release = 0

    const freeze = () => {
      // Measured with the property removed, so a second freeze (a rotated device) reads the live
      // height and not the frozen one.
      root.style.removeProperty('--shell-height')
      const shell = page.getElementById('root')
      if (!shell) return
      root.style.setProperty('--shell-height', `${shell.getBoundingClientRect().height}px`)
      frozenWidth = mainWindowWidth()
    }
    const unfreeze = () => {
      root.style.removeProperty('--shell-height')
      frozenWidth = null
    }

    const update = () => {
      if (!coarsePointer()) {
        root.style.removeProperty('--keyboard-inset')
        return
      }
      const field = keyboardField(page.activeElement)
      // A rotated device has another height: the frozen one is measured again.
      if (frozenWidth !== null && frozenWidth !== mainWindowWidth()) freeze()
      const layoutHeight = root.clientHeight
      const inset = field
        ? keyboardInset({
            layoutHeight,
            viewportHeight: viewport.height,
            offsetTop: viewport.offsetTop,
            scale: viewport.scale,
          })
        : 0
      root.style.setProperty('--keyboard-inset', `${inset}px`)
      // A zoomed page is panned by the user, and a field under the keyboard by the browser: both
      // stay. The field is measured after the inset is set, so a dialog has already made room.
      if (pageZoomed(viewport.scale)) return
      if (!window.scrollY && !window.scrollX && !viewport.offsetTop) return
      const bottom = field ? field.getBoundingClientRect().bottom + window.scrollY : 0
      if (!coveredByKeyboard(bottom, layoutHeight, inset)) window.scrollTo(0, 0)
    }

    const focusIn = (event: FocusEvent) => {
      if (!coarsePointer() || !keyboardField(event.target)) return
      window.clearTimeout(release)
      if (frozenWidth === null) freeze()
    }
    const focusOut = () => {
      if (frozenWidth === null) return
      // Focus moving to another field arrives as `focusin` first and cancels this.
      window.clearTimeout(release)
      release = window.setTimeout(() => {
        if (keyboardField(page.activeElement)) return
        unfreeze()
        update()
      }, KEYBOARD_SETTLE_MS)
    }

    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    page.addEventListener('focusin', focusIn)
    page.addEventListener('focusout', focusOut)
    return () => {
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
      page.removeEventListener('focusin', focusIn)
      page.removeEventListener('focusout', focusOut)
      window.clearTimeout(release)
      unfreeze()
      root.style.removeProperty('--keyboard-inset')
    }
  }, [])
}
