/**
 * Recording a shortcut: the keys pressed while a chip listens (*Type a shortcut…*) turned into one
 * `KeyBinding`. Pure but for the timer it is given.
 *
 * - A modifier held (⌘/Ctrl or ⌥) makes a combination at once: `{ mod, shift, alt, key, code? }`,
 *   the key read from `code` for letters and digits (⌥ turns them into other characters on a Mac;
 *   `code` is kept with ⌥).
 * - Letters and digits typed within the chord window (`INTERACTION_DEFAULTS.chordWindowMs`) make a
 *   chord; one alone, once the window ends, a single key. A third within the window is handed on
 *   as a three-letter chord, which the editing API refuses (KB5).
 * - Shift with a letter alone is handed on as it is (refused: typing takes it).
 * - Escape cancels and Backspace clears what was typed so far (the row decides what Backspace does
 *   with nothing typed); a modifier pressed alone does nothing yet.
 * - Any other key (F5, Delete, `=`) is a key alone, as pressed.
 * - A bracket key is kept by its `code`, as the bindings that hold it by default, whose `key` Shift
 *   would change, so a recorded ⌘[ is that binding and clashes as it.
 */
import type { KeyBinding } from '../../../actions/keys'

/** What the recorder reads of a `KeyboardEvent`. */
export interface RecordedKeyEvent {
  readonly key: string
  readonly code?: string
  readonly metaKey?: boolean
  readonly ctrlKey?: boolean
  readonly altKey?: boolean
  readonly shiftKey?: boolean
}

/** What a press did. */
export type RecorderPress = 'cancel' | 'clear' | 'pending' | 'committed' | 'ignored'

export interface ShortcutRecorder {
  /** Hands a key down to the recorder. */
  press(event: RecordedKeyEvent): RecorderPress
  /** The letters typed so far, upper case (shown in the listening field). */
  pending(): string
  /** Stops the timer (the row stopped listening). */
  dispose(): void
}

/** Schedules `run` after `ms`; returns the cancel. */
export type Schedule = (run: () => void, ms: number) => () => void

const defaultSchedule: Schedule = (run, ms) => {
  const timer = setTimeout(run, ms)
  return () => clearTimeout(timer)
}

const MODIFIER_KEYS = new Set(['Shift', 'Meta', 'Control', 'Alt', 'AltGraph', 'CapsLock', 'OS'])

/** The letter or digit of a key, lower case, from its `code` first (`KeyA`, `Digit3`). */
export function letterOf(event: RecordedKeyEvent): string | undefined {
  const code = event.code ?? ''
  const fromCode = /^Key([A-Z])$/.exec(code)?.[1] ?? /^Digit([0-9])$/.exec(code)?.[1]
  if (fromCode) return fromCode.toLowerCase()
  return /^[a-z0-9]$/i.test(event.key) ? event.key.toLowerCase() : undefined
}

const BRACKET_KEYS: Readonly<Record<string, string>> = { BracketLeft: '[', BracketRight: ']' }

/** A combination or other key as a binding (not a chord). */
export function pressedBinding(event: RecordedKeyEvent): KeyBinding {
  const mod = !!(event.metaKey || event.ctrlKey)
  const alt = !!event.altKey
  const shift = !!event.shiftKey
  const letter = letterOf(event)
  const bracket = BRACKET_KEYS[event.code ?? '']
  const key = letter ?? bracket ?? (event.key.length === 1 ? event.key.toLowerCase() : event.key)
  return {
    ...(mod ? { mod: true } : {}),
    ...(shift ? { shift: true } : {}),
    ...(alt ? { alt: true } : {}),
    key,
    ...((alt || bracket) && event.code ? { code: event.code } : {}),
  }
}

export function createShortcutRecorder({
  windowMs,
  onCommit,
  onPending,
  schedule = defaultSchedule,
}: {
  /** The chord window (`INTERACTION_DEFAULTS.chordWindowMs`). */
  windowMs: number
  /** A shortcut was recorded. */
  onCommit: (binding: KeyBinding) => void
  /** The letters typed so far changed. */
  onPending?: (pending: string) => void
  schedule?: Schedule
}): ShortcutRecorder {
  let letters = ''
  let cancelTimer: (() => void) | null = null
  const stop = () => {
    cancelTimer?.()
    cancelTimer = null
  }
  const setLetters = (next: string) => {
    letters = next
    onPending?.(letters.toUpperCase())
  }
  const commitLetters = () => {
    stop()
    const typed = letters
    setLetters('')
    if (!typed) return
    onCommit(typed.length === 1 ? { key: typed } : { chord: typed })
  }
  return {
    press(event) {
      const plain = !event.metaKey && !event.ctrlKey && !event.altKey
      if (MODIFIER_KEYS.has(event.key)) return 'ignored'
      if (plain && !event.shiftKey && event.key === 'Escape') {
        stop()
        setLetters('')
        return 'cancel'
      }
      if (plain && !event.shiftKey && event.key === 'Backspace') {
        stop()
        setLetters('')
        return 'clear'
      }
      const letter = letterOf(event)
      if (plain && !event.shiftKey && letter) {
        stop()
        setLetters(letters + letter)
        if (letters.length >= 3) {
          commitLetters()
          return 'committed'
        }
        cancelTimer = schedule(commitLetters, windowMs)
        return 'pending'
      }
      stop()
      setLetters('')
      onCommit(pressedBinding(event))
      return 'committed'
    },
    pending: () => letters.toUpperCase(),
    dispose: stop,
  }
}
