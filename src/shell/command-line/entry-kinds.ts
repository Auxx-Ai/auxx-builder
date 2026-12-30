/**
 * Building blocks of bar entries: the value grammar of each control kind, shared by the
 * `StatusField` adapter (`status-bar-entries.ts`) and the apps' translators of their own field
 * kinds (R6). Each takes what the control shows and the write it does on a click, so a typed value
 * writes through the same path.
 */
import type { BarCommandEntry, BarCommandKind, BarCommandResult } from './contracts'

/** One option of a choice: its value, what it reads, and its short names (CL11). */
export interface ChoiceOption {
  value: string
  label: string
  aliases?: readonly string[]
}

const words = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)

/**
 * How well `typed` names `name` (lower is better), or null: 0 the name itself, 1 the name starts
 * with it, 2 every typed word starts a word of the name in order ("ext f" → "Exterior face"),
 * 3 the name contains it.
 */
export function nameMatch(name: string, typed: string): number | null {
  const n = name.trim().toLowerCase()
  const t = typed.trim().toLowerCase()
  if (!t) return null
  if (n === t) return 0
  if (n.startsWith(t)) return 1
  if (wordsInOrder(words(n), words(t))) return 2
  return n.includes(t) ? 3 : null
}

/** Whether each typed word starts a word of the name, in order. */
function wordsInOrder(nameWords: readonly string[], typedWords: readonly string[]): boolean {
  if (!typedWords.length) return false
  let at = 0
  for (const word of typedWords) {
    while (at < nameWords.length && !nameWords[at]!.startsWith(word)) at++
    if (at === nameWords.length) return false
    at++
  }
  return true
}

/** The best match of `typed` among a label and its aliases (`nameMatch`), or null. */
export const bestMatch = (
  label: string,
  aliases: readonly string[],
  typed: string,
): number | null => {
  let best: number | null = null
  for (const name of [label, ...aliases]) {
    const score = nameMatch(name, typed)
    if (score !== null && (best === null || score < best)) best = score
  }
  return best
}

/** Text without the quotes around it (`text "Kitchen"`). */
export const unquoted = (rest: string): string => {
  const trimmed = rest.trim()
  const quoted = /^(["'“‘])(.*)(["'”’])$/u.exec(trimmed)
  return quoted ? quoted[2]! : trimmed
}

/** A row the field refuses: its reason, and Enter does nothing. */
export const refused = (id: string, detail: string, invalid: string): BarCommandResult => ({
  id,
  detail,
  invalid,
  apply: () => {},
})

interface EntryBase {
  id: string
  label: string
  aliases?: readonly string[]
}

const base = ({ id, label, aliases }: EntryBase) =>
  aliases?.length ? { id, label, aliases } : { id, label }

/** An on/off switch: the name alone toggles; `on`, `off` (and yes/no, true/false, 1/0) set it. */
export function switchEntry(
  entry: EntryBase & { on: boolean; set: (on: boolean) => void },
): BarCommandEntry {
  const state = (on: boolean) => (on ? 'on' : 'off')
  return {
    ...base(entry),
    kind: 'switch',
    current: state(entry.on),
    resolve: (rest) => {
      const typed = rest.trim().toLowerCase()
      let on: boolean
      if (!typed || typed === 'toggle') on = !entry.on
      else if (['on', 'yes', 'true', '1'].includes(typed)) on = true
      else if (['off', 'no', 'false', '0'].includes(typed)) on = false
      else return [refused('invalid', typed, 'Type on or off')]
      return [{ id: state(on), detail: state(on), apply: () => entry.set(on) }]
    },
  }
}

/**
 * A choice among options: the name alone lists the current option first, then the others; typed
 * text lists the options it names, best first (label or alias: the name, its start, the starts of
 * its words, then any part of it).
 */
export function choiceEntry(
  entry: EntryBase & {
    /** The chosen value; absent when mixed or none. */
    value?: string
    /** What the field reads when no option is chosen ("Mixed"). */
    current?: string
    options: readonly ChoiceOption[]
    pick: (value: string) => void
    kind?: BarCommandKind
  },
): BarCommandEntry {
  const chosen = entry.options.find((option) => option.value === entry.value)
  const row = (option: ChoiceOption): BarCommandResult => ({
    id: option.value,
    detail: option.label,
    apply: () => entry.pick(option.value),
  })
  const current = chosen?.label ?? entry.current
  return {
    ...base(entry),
    kind: entry.kind ?? 'choice',
    ...(current !== undefined ? { current } : {}),
    resolve: (rest) => {
      const typed = unquoted(rest)
      if (!typed)
        return [
          ...(chosen ? [chosen] : []),
          ...entry.options.filter((option) => option !== chosen),
        ].map(row)
      const ranked = entry.options
        .map((option, index) => ({
          option,
          index,
          score: bestMatch(option.label, option.aliases ?? [], typed),
        }))
        .filter((item) => item.score !== null)
        .sort((a, b) => a.score! - b.score! || a.index - b.index)
      return ranked.length
        ? ranked.map((item) => row(item.option))
        : [refused('invalid', typed, `No ${entry.label.toLowerCase()} “${typed}”`)]
    },
  }
}

/** The number in `text`, with an optional unit after it ("40", "40 %", "2.5pt"), or null. */
export const parsedNumber = (text: string, unit?: string): number | null => {
  let trimmed = text.trim()
  if (unit && trimmed.toLowerCase().endsWith(unit.toLowerCase()))
    trimmed = trimmed.slice(0, -unit.length).trim()
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(trimmed)) return null
  return Number(trimmed)
}

/**
 * A number within limits (a count, a slider, a size): parsed, refused outside `min` to `max` or
 * off whole numbers with the reason, else set.
 */
export function numberEntry(
  entry: EntryBase & {
    kind: 'count' | 'slider' | 'number'
    value?: number
    current?: string
    min?: number
    max?: number
    integer?: boolean
    unit?: string
    set: (value: number) => void
  },
): BarCommandEntry {
  const show = (value: number) => (entry.unit ? `${value} ${entry.unit}` : String(value))
  const current = entry.current ?? (entry.value !== undefined ? show(entry.value) : undefined)
  const noun = entry.label.toLowerCase()
  return {
    ...base(entry),
    kind: entry.kind,
    ...(current !== undefined ? { current } : {}),
    resolve: (rest) => {
      const typed = rest.trim()
      if (!typed) return [refused('current', current ?? '', `Type a ${noun}`)]
      const value = parsedNumber(typed, entry.unit)
      if (value === null) return [refused('invalid', typed, `Type a number for ${noun}`)]
      if (entry.integer && !Number.isInteger(value))
        return [refused('invalid', typed, `${entry.label} takes a whole number`)]
      const { min, max } = entry
      if ((min !== undefined && value < min) || (max !== undefined && value > max))
        return [
          refused(
            'invalid',
            show(value),
            min !== undefined && max !== undefined
              ? `${entry.label} is from ${min} to ${max}`
              : min !== undefined
                ? `${entry.label} is at least ${min}`
                : `${entry.label} is at most ${max}`,
          ),
        ]
      return [{ id: String(value), detail: show(value), apply: () => entry.set(value) }]
    },
  }
}

/** Free text: typed text (quotes around it dropped) sets it; blank is refused. */
export function textEntry(
  entry: EntryBase & { value: string; set: (text: string) => void },
): BarCommandEntry {
  return {
    ...base(entry),
    kind: 'text',
    current: entry.value,
    resolve: (rest) => {
      const text = unquoted(rest)
      if (!text.trim())
        return [refused('current', entry.value, `Type a ${entry.label.toLowerCase()}`)]
      return [{ id: text, detail: text, apply: () => entry.set(text) }]
    },
  }
}

/** A button: the name presses it; `disabledReason` refuses with the button's own reason. */
export function buttonEntry(
  entry: EntryBase & { press: () => void; disabledReason?: string },
): BarCommandEntry {
  return {
    ...base(entry),
    kind: 'button',
    resolve: () => [
      entry.disabledReason
        ? refused('press', 'press', entry.disabledReason)
        : { id: 'press', detail: 'press', apply: entry.press },
    ],
  }
}

/**
 * A color: `#rrggbb` (the `#` optional, three digits widened) or, when `allowNone`, `none`; set as
 * lowercase `#rrggbb` or null for None.
 */
export function colorEntry(
  entry: EntryBase & {
    /** `#rrggbb`, null for None, undefined when mixed. */
    value: string | null | undefined
    allowNone: boolean
    set: (color: string | null) => void
  },
): BarCommandEntry {
  const current = entry.value === undefined ? 'Mixed' : (entry.value ?? 'None')
  return {
    ...base(entry),
    kind: 'text',
    current,
    resolve: (rest) => {
      const typed = rest.trim().toLowerCase()
      if (!typed) return [refused('current', current, 'Type a color as #rrggbb')]
      if (typed === 'none')
        return entry.allowNone
          ? [{ id: 'none', detail: 'None', apply: () => entry.set(null) }]
          : [refused('invalid', 'None', `${entry.label} cannot be None`)]
      const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(typed)?.[1]
      if (!hex) return [refused('invalid', typed, 'Type a color as #rrggbb')]
      const color = `#${hex.length === 3 ? [...hex].map((digit) => digit + digit).join('') : hex}`
      return [{ id: color, detail: color, apply: () => entry.set(color) }]
    },
  }
}
