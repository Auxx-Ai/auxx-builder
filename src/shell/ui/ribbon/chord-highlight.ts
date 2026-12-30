/**
 * The typed-chord highlight of the ribbon badges: while a chord's first letter waits for its
 * second, the ribbon roots of the document the key was typed in carry
 * `data-chord-prefix="<letter>"` and the badges whose chord starts with it `data-chord-match`;
 * static CSS (ribbon.css) highlights those and fades the rest. Only attribute writes, no React
 * state, so a key renders nothing. The canvas letter engines (`createCanvasKeys` in
 * src/app/editor-keys.ts, `createLetterKeys` in src/shell/actions/keys.ts) show and clear it at
 * their own chord state's changes; `createChordHighlight` adds the end of the chord window, which
 * those engines only read lazily at the next key.
 */
import { focusedAppWindow } from '../../../app-windows/registry'
import { INTERACTION_DEFAULTS } from '../../../config/editor-policy'

const ROOT = '[data-ribbon]'
const BADGE = '[data-ribbon-badge]'
const CHORD = 'data-badge-chord'
const PREFIX = 'data-chord-prefix'
const MATCH = 'data-chord-match'

/**
 * Marks every ribbon root of `doc` with the typed `letter` and every badge whose chord starts with
 * it; a badge that no longer matches loses its mark. Writes only the attributes that change.
 */
export function showChordPrefix(doc: Document, letter: string): void {
  for (const root of doc.querySelectorAll(ROOT)) {
    if (root.getAttribute(PREFIX) !== letter) root.setAttribute(PREFIX, letter)
    for (const badge of root.querySelectorAll(BADGE)) {
      const match = badge.getAttribute(CHORD)?.startsWith(letter) ?? false
      if (match === badge.hasAttribute(MATCH)) continue
      if (match) badge.setAttribute(MATCH, '')
      else badge.removeAttribute(MATCH)
    }
  }
}

/** Removes the prefix and the matches from `doc`; nothing is written when none is set. */
export function clearChordPrefix(doc: Document): void {
  for (const root of doc.querySelectorAll(`[${PREFIX}]`)) root.removeAttribute(PREFIX)
  for (const badge of doc.querySelectorAll(`[${MATCH}]`)) badge.removeAttribute(MATCH)
}

/** One letter engine's highlight: the pending first letter, or none. */
export interface ChordHighlight {
  /** A chord starting with `letter` is pending: light its badges for the chord window. */
  show(letter: string): void
  /** No chord is pending (completed, another key, Escape, blur); free when nothing is lit. */
  clear(): void
}

export interface ChordHighlightTiming {
  windowMs: number
  setTimer: (run: () => void, ms: number) => unknown
  clearTimer: (timer: unknown) => void
}

const DEFAULT_TIMING: ChordHighlightTiming = {
  windowMs: INTERACTION_DEFAULTS.chordWindowMs,
  setTimer: (run, ms) => setTimeout(run, ms),
  clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
}

/** The document of the app window that has the focus: where a key was just typed (tile windows). */
const focusedDocument = (): Document | undefined => focusedAppWindow()?.document

/**
 * A letter engine's highlight: `show` lights the document `documentOf` names (by default the
 * focused app window's) and clears it after `windowMs`, when the chord can no longer complete;
 * `clear` clears the document it lit. Absent document (Node, tests): nothing happens.
 */
export function createChordHighlight(
  documentOf: () => Document | null | undefined = focusedDocument,
  partialTiming: Partial<ChordHighlightTiming> = {},
): ChordHighlight {
  const timing = { ...DEFAULT_TIMING, ...partialTiming }
  let lit: Document | null = null
  let timer: unknown = null
  const stop = () => {
    if (timer !== null) timing.clearTimer(timer)
    timer = null
  }
  const clear = () => {
    stop()
    if (!lit) return
    clearChordPrefix(lit)
    lit = null
  }
  return {
    show(letter) {
      const doc = documentOf()
      if (lit && lit !== doc) clear()
      stop()
      if (!doc) return
      showChordPrefix(doc, letter)
      lit = doc
      timer = timing.setTimer(clear, timing.windowMs)
    },
    clear,
  }
}
