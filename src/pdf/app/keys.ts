/**
 * The PDF app's keyboard: ⌘/Ctrl combinations and the canvas letters (two-letter chords and single
 * keys) of its actions, with the design app's timing (`INTERACTION_DEFAULTS`): two letters within
 * `chordWindowMs` form a chord, and a single key that also starts a chord waits `chordWaitMs` for
 * the second letter. Kept free of `window` so it is unit-tested; `usePdfKeys` binds it.
 *
 * Sessions: an `isLive(id)` predicate, read at every press, says which definitions the keys reach,
 * as the builder's `canvasKeyLive`. Chords, chord waits and single keys read only live definitions,
 * and a live definition's `barKey` counts as its `key`. A key that belongs only to definitions that
 * are not live goes to `onRefused` (the app says why); a key that belongs to no definition stays
 * silent. With no predicate everything is live.
 */
import { listenAppWindows } from '../../app-windows/listen'
import { useCallback, useEffect, useRef } from 'react'
import {
  activeKeyModes,
  applyKeymap,
  createLetterKeys,
  liveKeyDefinitions,
  liveOrRefused,
  pressAction,
  pressFallback,
  takeSharedPress,
  type KeyedDefinition,
  type KeyGate,
  type LetterKeyTiming,
} from '../../shell/actions/keys'
import { isExpandAction } from '../../shell/actions/expand-keys'
import { useAppShown } from '../../shell/app-visibility'
import { useKeymapVersion } from '../../shell/keyboard/use-keymap'
import { isCommandLineKey } from '../../shell/command-line/key'
import { isExpandGridInputKey, trackExpandTarget } from '../../ui/lib/expand/target'
import { useDialogExpandKeys } from '../../shell/keyboard/use-dialog-expand-keys'

/** Which definitions the keys reach now, and where a key of one that is off goes. */
export type PdfKeyGate = KeyGate
/** The letters' timing (`LetterKeyTiming`). */
export type PdfKeyTiming = LetterKeyTiming

/** The letter engine, shared with the other apps (`createLetterKeys`). */
export { createLetterKeys as createPdfCanvasKeys, liveKeyDefinitions }

const EDITABLE = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]'
/** Menus, dialogs and the command search own their keys. */
const OVERLAY = '[role=dialog], [role=menu], [role=menubar], [role=listbox]'

/** Whether a key event belongs to a field, menu or dialog rather than the app. */
export function pdfKeyIgnored(event: { target: EventTarget | null; defaultPrevented: boolean }) {
  if (event.defaultPrevented) return true
  const target = event.target as { closest?: (selector: string) => unknown } | null
  return !!target?.closest && !!(target.closest(EDITABLE) || target.closest(OVERLAY))
}

/**
 * Binds the keys of `definitions` on the window: ⌘/Ctrl combinations, ⌘/Ctrl K for the command
 * search, Shift letters (`shiftKey`) and the canvas letters. `run` receives the action id; disabled actions are the caller's
 * to refuse, returning false: then a ⌘/Ctrl combination or named key keeps the browser's default
 * (⌘/Ctrl C copies selected text when no markup is selected).
 *
 * `gate` is read at every key: a key of a definition that is not live runs nothing and goes to
 * `gate.onRefused`, the letters and chords as `createPdfCanvasKeys` reads them, ⌘/Ctrl
 * combinations, named keys and Alt keys alike; a refused combination or named key does not keep the
 * browser's default either (nothing at all happens but the reason). ⌘/Ctrl K (the command search)
 * is never gated.
 *
 * Returns the letters' `reset`, for a key a running tool claimed ahead of these (`usePdfToolKeys`,
 * capture phase): the chord typed before it does not complete across it. Stable between renders.
 */
export function usePdfKeys(
  definitions: readonly KeyedDefinition[],
  run: (id: string, chord?: string) => boolean | undefined,
  onCommandSearch: () => void,
  gate: PdfKeyGate = {},
  /**
   * Plain `/`: the command line at the cursor; false when it cannot open (touch, no page). Absent:
   * `/` is not the app's.
   */
  onCommandLine?: () => boolean,
): () => void {
  const runRef = useRef(run)
  runRef.current = run
  const searchRef = useRef(onCommandSearch)
  searchRef.current = onCommandSearch
  const gateRef = useRef(gate)
  gateRef.current = gate
  const commandLineRef = useRef(onCommandLine)
  commandLineRef.current = onCommandLine
  // A hidden PDF app (kept mounted by the router) takes no key.
  const shown = useAppShown()
  // The user's keymap: the letters are made again when it changes.
  const keymapVersion = useKeymapVersion()
  const resetRef = useRef<() => void>(() => {})
  const reset = useCallback(() => resetRef.current(), [])
  useEffect(() => {
    if (!shown) return
    // The gate as of this key: the predicate may change between two presses.
    const isLive = (id: string) => gateRef.current.isLive?.(id) ?? true
    // The keymap in effect: the default bindings until the user changes them.
    const keyed = applyKeymap(definitions, 'pdf')
    const letters = createLetterKeys(keyed, (id, chord) => runRef.current(id, chord), undefined, {
      isLive,
      onRefused: (id) => gateRef.current.onRefused?.(id),
    })
    const onKeyDown = (event: KeyboardEvent) => {
      // `/` opens the command line (CL1): a held chord letter is dropped, not run.
      if (isCommandLineKey(event) && commandLineRef.current && !pdfKeyIgnored(event)) {
        letters.reset()
        if (!event.repeat && commandLineRef.current()) event.preventDefault()
        return
      }
      // A held chord prefix (`l` of Line and of Linear's `li`): Escape drops it; any key other
      // than a letter or a bare Shift (which may start a shifted letter) runs it first.
      if (event.key === 'Escape') letters.cancel()
      else if (event.key !== 'Shift' && (event.altKey || !/^[a-z0-9]$/i.test(event.key)))
        letters.flush()
      const modifier = event.metaKey || event.ctrlKey
      if (modifier && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        searchRef.current()
        return
      }
      // A grid's hidden input takes the expand keys and no other (they may fall back from a key).
      const onGrid = isExpandGridInputKey(event)
      if (pdfKeyIgnored(event) && !onGrid) return
      // The keys as of this press: search mode may have come or gone since the letters were made (a
      // mode binding matches only while its mode is on, and wins then).
      const modes = activeKeyModes('pdf')
      const pressKeys = applyKeymap(definitions, 'pdf')
      const live = liveKeyDefinitions(pressKeys, gateRef.current.isLive)
      /** Runs a found action, or refuses one that is off; true when the key is the app's. */
      const take = (found: { action: KeyedDefinition; live: boolean } | undefined) => {
        if (!found) return false
        if (found.live) return runRef.current(found.action.id) !== false
        gateRef.current.onRefused?.(found.action.id)
        return true
      }
      // A pressed key: ⌘/Ctrl combinations (⌥⌘/Ctrl V among them), Alt and Alt Shift keys (a
      // letter by its `code`), and named keys without a modifier (`Delete`, `=`). A Shift letter
      // alone is the letters' (`pressShift`), so it can run a held key first.
      const shiftLetter =
        event.shiftKey && !modifier && !event.altKey && /^[a-z0-9]$/i.test(event.key)
      const pressed = shiftLetter
        ? undefined
        : liveOrRefused(live, pressKeys, (list) => pressAction(list, event, 'either', modes))
      const expands = (action: KeyedDefinition) =>
        isExpandAction(action.id) || !!pressFallback(pressKeys, action, event, 'either', modes)
      if (onGrid && !(pressed && expands(pressed.action))) return
      if (pressed) {
        if (takeSharedPress(pressed, live, pressKeys, event, take, 'either', modes))
          event.preventDefault()
        return
      }
      if (modifier || event.altKey || event.repeat || !/^[a-z0-9]$/i.test(event.key)) return
      const letter = event.key.toLowerCase()
      if (event.shiftKey && letters.pressShift(letter)) {
        event.preventDefault()
        return
      }
      if (letters.press(letter)) event.preventDefault()
    }
    resetRef.current = letters.reset
    const stopKeys = listenAppWindows('window', 'keydown', onKeyDown)
    // A press completes no chord: the held key runs before the press acts, not after the wait,
    // when it would end what the press opened (`v`, then a double-click into Edit sketch).
    const stopPointer = listenAppWindows('window', 'pointerdown', () => letters.flush(), {
      capture: true,
    })
    return () => {
      stopKeys()
      stopPointer()
      letters.cancel()
      resetRef.current = () => {}
    }
  }, [definitions, shown, keymapVersion])
  // Which list the expand keys would act on, followed while the app is shown.
  useEffect(() => (shown ? trackExpandTarget() : undefined), [shown])
  // The expand keys in a dialog, which the handler above ignores.
  useDialogExpandKeys('pdf', shown)
  return reset
}
