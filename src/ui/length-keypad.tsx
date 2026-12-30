import { Delete } from 'lucide-react'
import type { ReactNode } from 'react'

/** The text of a field and its selection (`selectionStart`, `selectionEnd`; equal: a caret). */
export interface TextSelection {
  text: string
  start: number
  end: number
}

/** The text after an edit and where the caret sits. */
export interface TextEdit {
  text: string
  caret: number
}

/** The selection in order and inside the text (a field without a selection reports the end). */
const range = ({ text, start, end }: TextSelection): [number, number] => {
  const clamp = (index: number) => Math.min(Math.max(index, 0), text.length)
  const a = clamp(start),
    b = clamp(end)
  return a <= b ? [a, b] : [b, a]
}

/** Types `insert` at the caret, or over the selected text. */
export function insertAtSelection(selection: TextSelection, insert: string): TextEdit {
  const [start, end] = range(selection)
  return {
    text: selection.text.slice(0, start) + insert + selection.text.slice(end),
    caret: start + insert.length,
  }
}

/** Backspace: removes the selected text, or the character before the caret. */
export function backspaceAtSelection(selection: TextSelection): TextEdit {
  const [start, end] = range(selection)
  const from = start === end ? Math.max(start - 1, 0) : start
  return { text: selection.text.slice(0, from) + selection.text.slice(end), caret: from }
}

/**
 * The keypad's keys in the order they are read; `LengthKeypad` lays them out. A text key types `insert`; the
 * marks are the typographic ones the length labels show (`parseLength` reads them as `'` and `"`).
 * `angle`: the key also applies to an angle in degrees (`parseDegrees`: sign, digits, a point).
 */
export const LENGTH_KEYPAD_KEYS = [
  { id: '7', label: '7', name: '7', insert: '7', angle: true },
  { id: '8', label: '8', name: '8', insert: '8', angle: true },
  { id: '9', label: '9', name: '9', insert: '9', angle: true },
  { id: 'backspace', label: '⌫', name: 'Backspace', insert: null, angle: true },
  { id: '4', label: '4', name: '4', insert: '4', angle: true },
  { id: '5', label: '5', name: '5', insert: '5', angle: true },
  { id: '6', label: '6', name: '6', insert: '6', angle: true },
  { id: 'foot', label: '′', name: 'Feet', insert: '′', angle: false },
  { id: '1', label: '1', name: '1', insert: '1', angle: true },
  { id: '2', label: '2', name: '2', insert: '2', angle: true },
  { id: '3', label: '3', name: '3', insert: '3', angle: true },
  { id: 'inch', label: '″', name: 'Inches', insert: '″', angle: false },
  { id: '0', label: '0', name: '0', insert: '0', angle: true },
  { id: 'point', label: '.', name: 'Decimal point', insert: '.', angle: true },
  { id: 'slash', label: '/', name: 'Fraction slash', insert: '/', angle: false },
  { id: 'minus', label: '-', name: 'Minus', insert: '-', angle: true },
  { id: 'space', label: 'space', name: 'Space', insert: ' ', angle: false },
  { id: 'mm', label: 'mm', name: 'Millimeters', insert: ' mm', angle: false },
  { id: 'next', label: 'Next', name: 'Next', insert: null, angle: true },
  { id: 'done', label: 'Done', name: 'Done', insert: null, angle: true },
] as const

export type LengthKeypadKey = (typeof LENGTH_KEYPAD_KEYS)[number]
export type LengthKeypadKeyId = LengthKeypadKey['id'] | 'colon' | 'percent' | 'degree' | 'equal'

/**
 * What a key does to the field's text: the edit of a text key or of Backspace, null for Next and
 * Done (they commit, the field's owner runs them).
 */
export function keypadEdit(selection: TextSelection, id: LengthKeypadKeyId): TextEdit | null {
  if (id === 'colon' || id === 'percent' || id === 'degree' || id === 'equal')
    return insertAtSelection(
      selection,
      id === 'colon' ? ':' : id === 'percent' ? '%' : id === 'equal' ? '=' : '°',
    )
  if (id === 'backspace') return backspaceAtSelection(selection)
  const key = LENGTH_KEYPAD_KEYS.find((item) => item.id === id)
  return key?.insert ? insertAtSelection(selection, key.insert) : null
}

/** The text after `ids` are tapped in turn, starting from `selection` (default: an empty field). */
export function keypadText(
  ids: readonly LengthKeypadKeyId[],
  selection: TextSelection = { text: '', start: 0, end: 0 },
): string {
  let current = selection
  for (const id of ids) {
    const edit = keypadEdit(current, id)
    if (edit) current = { text: edit.text, start: edit.caret, end: edit.caret }
  }
  return current.text
}

const KEY_ICONS: Partial<Record<LengthKeypadKeyId, ReactNode>> = {
  backspace: <Delete size={18} aria-hidden="true" />,
}

type KeypadKind = 'length' | 'angle' | 'slope' | 'scale'

/** The signs a kind types beyond the length keys. */
const EXTRA_KEYS: Record<KeypadKind, readonly { id: LengthKeypadKeyId; label: string }[]> = {
  length: [],
  angle: [],
  slope: [
    { id: 'colon', label: ':' },
    { id: 'percent', label: '%' },
    { id: 'degree', label: '°' },
  ],
  scale: [
    { id: 'colon', label: ':' },
    { id: 'equal', label: '=' },
  ],
}

/** Whether `kind` types this key; Next and Done are the sheet's own buttons. */
function keyApplies(kind: KeypadKind, key: LengthKeypadKey): boolean {
  if (key.id === 'next' || key.id === 'done') return false
  if (kind === 'length') return true
  if (kind === 'scale') return key.id !== 'mm'
  return key.angle || (kind === 'slope' && (key.id === 'slash' || key.id === 'space'))
}

/**
 * The in-app keypad of a length, angle or count field in touch mode (touch and mobile), in the
 * entry sheet of `TouchNumericInput`. Its field has `inputMode="none"`, so the system keyboard
 * stays closed. The keys never take the focus (the `mousedown` is prevented), so the field keeps
 * its caret; `onKey` gets the tapped key and the field's owner edits the text (`keypadEdit`). Only
 * keys the kind reads are shown, each at its place of `touch-numeric-input.css`.
 */
export function LengthKeypad({
  kind = 'length',
  onKey,
  integer = false,
}: {
  integer?: boolean
  kind?: KeypadKind
  onKey: (id: LengthKeypadKeyId) => void
}) {
  return (
    <div
      className="length-keypad"
      role="group"
      aria-label="Keypad"
      data-length-keypad={kind}
      // The focus is kept at `mousedown` (a tap sends one too), not at `pointerdown`: WebKit sends
      // no click for a tap whose `pointerdown` was prevented, so the keys would be dead there.
      onMouseDown={(event) => event.preventDefault()}
    >
      {EXTRA_KEYS[kind].map(({ id, label }) => (
        <button
          key={id}
          type="button"
          tabIndex={-1}
          className="length-keypad-key"
          data-keypad-key={id}
          onClick={() => onKey(id)}
        >
          {label}
        </button>
      ))}
      {LENGTH_KEYPAD_KEYS.filter((key) => keyApplies(kind, key)).map((key) => (
        <button
          key={key.id}
          type="button"
          tabIndex={-1}
          className="length-keypad-key"
          data-keypad-key={key.id}
          aria-label={key.name}
          disabled={integer && key.id === 'point'}
          onClick={() => onKey(key.id)}
        >
          {KEY_ICONS[key.id] ?? key.label}
        </button>
      ))}
    </div>
  )
}
