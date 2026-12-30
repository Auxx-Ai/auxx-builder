/**
 * Which on-screen keyboard a cell's editor asks for and which signs the keys over it add
 * (`cell-keys.tsx`), read from what the field takes: its own `parse`, tried with a text of each
 * kind, and its sums (`calc`).
 */
import type { GridField } from './fields'

export interface CellSign {
  text: string
  shown: string
  name: string
}

/** The signs of quick math (`quick-math.ts`). */
export const SUM_SIGNS: readonly CellSign[] = [
  { text: '+', shown: '+', name: 'Plus' },
  { text: '-', shown: '−', name: 'Minus' },
  { text: '*', shown: '×', name: 'Times' },
  { text: '/', shown: '÷', name: 'Divided by' },
  { text: '%', shown: '%', name: 'Percent' },
  { text: '(', shown: '(', name: 'Open parenthesis' },
  { text: ')', shown: ')', name: 'Close parenthesis' },
]

/** Signs of a value itself, each with a text that has it. */
const VALUE_SIGNS: readonly (CellSign & { probe: string })[] = [
  { text: '-', shown: '−', name: 'Minus', probe: '-1' },
  { text: "'", shown: '′', name: 'Feet', probe: "1'" },
  { text: '"', shown: '″', name: 'Inches', probe: '1"' },
  { text: '/', shown: '/', name: 'Fraction', probe: '1/2"' },
  { text: '%', shown: '%', name: 'Percent', probe: '1%' },
]

/** Values no number keypad with those signs can type: a length in feet or with its unit. */
const LETTER_PROBES = ["1'", '1 mm', '1:2']

const NUMERIC_FIELDS: ReadonlySet<string> = new Set(['number', 'amount', 'money', 'percent'])

export function cellKeyboard(
  field: GridField | undefined,
  /** The text the editor opens with: a sum or a unit in it needs the letters. */
  initial: string,
): { inputMode: 'decimal' | undefined; signs: readonly CellSign[] } {
  if (!field) return { inputMode: undefined, signs: [] }
  const numeric = NUMERIC_FIELDS.has(field.type)
  const takes = (text: string) => field.parse(text).ok
  // A formula has its own keys: parentheses come with it.
  const sums = field.formula ? SUM_SIGNS.slice(0, 5) : SUM_SIGNS
  return {
    inputMode:
      numeric && !field.isUnit && /^[-\d.,\s$%]*$/.test(initial) && !LETTER_PROBES.some(takes)
        ? 'decimal'
        : undefined,
    signs: field.calc ? sums : numeric ? VALUE_SIGNS.filter((sign) => takes(sign.probe)) : [],
  }
}

/**
 * What a cell's editor selects as it opens. On touch the old value, so typing replaces it: a cell
 * there opens from a tap, with no key that starts a new value. Else the cursor goes after it.
 */
export function openingSelection(
  length: number,
  { touch, typed }: { touch: boolean; typed: boolean },
): [start: number, end: number] {
  return [touch && !typed ? 0 : length, length]
}

/**
 * The draft after a sign key, and where the cursor goes. Over the whole value (as a cell opens on
 * touch) the sign joins it instead of replacing it: 250 and × read 250×.
 */
export function withSign(
  draft: string,
  [start, end]: readonly [number, number],
  sign: string,
  /** The field takes sums: a minus subtracts; else it is the value's own. */
  sums: boolean,
): { draft: string; at: number } {
  if (!draft || start !== 0 || end !== draft.length)
    return { draft: draft.slice(0, start) + sign + draft.slice(end), at: start + sign.length }
  const leads = sign === '(' || (sign === '-' && !sums)
  const next = leads ? sign + draft : draft + sign
  return { draft: next, at: next.length }
}
