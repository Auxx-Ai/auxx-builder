/**
 * The field registry of the grid: one declaration per field type with its format, editor seed,
 * parse, copy, paste coercion and aggregate, replacing the per-type switches spread over auxxai's
 * renderers, editors and `cell-coercion.ts`. Pure: no React.
 *
 * Choice and yes/no fields are edited through the grid's `Command` list and its check box. A link
 * field shows its text as a link that the grid hands to the host's `onActivateCell`.
 *
 * Numbers are parsed by the one number parser (`src/units/number-text.ts`, spreadsheet grammar)
 * and formatted in the host's locale and currency (`GridFormatContext`), never a fixed en-US/USD.
 */
import {
  parseNumberText as parseNumber,
  SPREADSHEET_NUMBER,
  splitNumberText,
} from '../../units/number-text'
import type { ReactNode } from 'react'
import { quickMath } from './quick-math'
import type { CoerceReason, CopyCellPayload, GridRow, ParseResult } from './types'

export type GridFieldType =
  | 'text'
  | 'number'
  | 'amount'
  | 'money'
  | 'percent'
  | 'code'
  | 'choice'
  | 'boolean'
  | 'link'

/** One entry of a choice field: the value written and the text shown. */
export interface GridChoice {
  value: string
  label: string
}

/** What a choice column's picker is given to draw its list in the cell's popover. */
export interface GridPickerEditor {
  rowId: string
  /** The cell's choice value, or null (empty, or opened by typing). */
  value: string | null
  /** The typed text the cell was opened with. */
  initialQuery: string
  /** A pick: commits the choice's value. */
  onPick(value: string): void
  /** Tab on the highlighted choice: commits it and moves across. */
  onTab(value: string, shift: boolean): void
  /**
   * Closes the list and leaves the cell as it was (Escape's), for a pinned action that opens
   * something of the host's instead of picking a value (an estimate's New code…, `CF-L`).
   */
  onCancel?(): void
}

/**
 * A choice column's own list (`GridField.picker`), drawn by the host (the shared filter picker,
 * `filterGridPicker`) so the grid stays design-free; it commits choice values.
 */
export interface GridPicker {
  render(editor: GridPickerEditor): ReactNode
  /** Room for a table, not a list. */
  wide?: boolean
}

/**
 * What the host's formula editor (`GridFormulaEditor.render`) is given while it is open on a cell.
 * The text it commits is the formula as shown, with or without its leading `=`; the grid writes it
 * as one `GridEdit` whose value is a `GridFormulaValue`, or null when nothing is left after the `=`
 * (the cell is cleared).
 */
export interface GridFormulaEditorProps {
  rowId: string
  columnId: string
  /** The text it opens with, always starting with `=`: the cell's formula, or what was typed. */
  initial: string
  /** Opened by typing (`=`, or a draft that became `=…`) rather than on the cell's formula. */
  typed: boolean
  /**
   * Commits and, as Enter does, moves down; `{ move: false }` stays on the cell (a blur: a press
   * elsewhere in the grid blurs the editor, which should commit as the text editor does). False
   * when the grid refused the text and the editor stays open.
   */
  onCommit(text: string, options?: { move?: boolean }): boolean
  /** Tab: commits and moves right (Shift: left). */
  onTab(text: string, shift: boolean): boolean
  /** Escape: leaves the cell as it was. */
  onCancel(): void
  /**
   * Pointing (CF16): while a handler is registered, a press on another cell of the grid is
   * offered to it instead of moving the selection; when it returns true the grid keeps the
   * selection, the editor and the focus where they are. Returns the unregister function (an
   * effect's cleanup); the grid drops the handler when the editor closes.
   */
  registerPointing(handler: GridFormulaPointHandler): () => void
}

/** A press on `row`'s `columnId` cell while a formula is open; true: the host took it. */
export type GridFormulaPointHandler = (row: GridRow, columnId: string) => boolean

/**
 * A column's formula editor (`GridField.formula`), drawn by the host in the overlay at the cell
 * (the grid imports no app component), as `GridPicker` is. Typing `=` over the cell, or as the
 * first character in its text editor, opens it; Enter, F2, a double click or a click to edit on a
 * cell that holds a formula (`formulaOf`) opens it with the formula. Quick math that starts with an
 * operator over a formula cell wraps the formula (`*2` over `=F` writes `=(F)*2`); a plain value
 * replaces it, which the host writes as it likes.
 */
export interface GridFormulaEditor {
  render(editor: GridFormulaEditorProps): ReactNode
  /** The formula the cell holds, without the `=`, or null when it holds a value. */
  formulaOf(row: GridRow, columnId: string): string | null
  /**
   * Why the cell cannot hold a formula (a heading's Quantity, an assembly member's), or null when
   * it can; the grid shows it (`onMessage`) when `=` is typed there. Absent: every editable cell
   * of the column can.
   */
  refusal?(row: GridRow, columnId: string): string | null
  /** The editor's least width, px (default 320): it widens past a narrow cell to the right. */
  minWidth?: number
  /**
   * Where the column's formulas mean what they say (the estimate's id; CF11): a copy of a formula
   * cell carries its formula with this scope (the same-tab copy and the clipboard HTML), and a
   * paste or a fill into a column of the same scope writes the formula, not its value. Absent:
   * copies and pastes are values only.
   */
  clipScope?: string
  /**
   * A formula copied from row `from` as a paste or a fill writes it into row `to` (CF11: a
   * reference to the line's own fields follows to the new line, others stay). Absent: as copied.
   */
  relocate?(text: string, from: string, to: string): string
}

/**
 * A formula written through the adapter (`CellUpdate.value`, `newRows` values): the formula's text
 * without its `=`. The host tells it from a value with `isGridFormulaValue`.
 */
export interface GridFormulaValue {
  formula: string
}

export function isGridFormulaValue(value: unknown): value is GridFormulaValue {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as GridFormulaValue).formula === 'string'
  )
}

/** An amount with its unit. Amounts of different units never add up. */
export interface Quantity {
  amount: number
  unit: string
}

/**
 * One clipboard cell of a value: the TSV text, and the number a spreadsheet should read (the HTML
 * copy carries it as `x:num`, with `format` naming its number format), so Excel takes numbers as
 * numbers, not as text like "$1,200.00" or "120 SF".
 */
export interface ClipCell {
  text: string
  number?: number
  format?: 'number' | 'money' | 'percent'
}

/**
 * How footers and the grand total total a column (the quantity engine's `QuantityField.aggregate`
 * kinds, so schedules can move onto the grid): `sum` adds numbers and amounts per unit; `count`
 * counts the lines with a value; `totalLength` adds lengths (numbers, formatted by the field);
 * `ratio` reads other columns' sums (`GridField.ratio`), never adding its own lines' values.
 */
export type GridAggregate = 'sum' | 'count' | 'totalLength' | 'ratio' | 'none'

/**
 * A `ratio` column's total: the sum of column `of` divided by the sum of column `per`, or with no
 * `per` the sum of `of` as it stands. Both are columns of the row model, shown or not, and total by
 * `sum`. No value when a sum is zero or, as a divisor, over several units: amounts of different
 * units never add up, so a ratio over them means nothing. Either may list columns: the first that
 * holds a sum in the group is read.
 */
export interface GridRatio {
  of: string | readonly string[]
  per?: string | readonly string[]
}

export interface GridField {
  type: GridFieldType
  align: 'start' | 'end'
  /** At-rest text of a value (empty for null). */
  format(value: unknown): string
  /** The editor's draft for a value: full precision, no symbols. */
  seed(value: unknown): string
  /** Typed or pasted text to a value; empty text clears (null). */
  parse(text: string): ParseResult
  /**
   * Quick math (`quick-math.ts`): the editor's text worked out as a calculation, on `current`, the
   * cell's value, for text that starts with an operator; null when the text is no calculation, for
   * `parse` to read. Only the cell editor reads it: paste, fill and find go through `parse`.
   */
  calc?(text: string, current: unknown): ParseResult | null
  aggregate: GridAggregate
  /** `aggregate: 'ratio'`: what it divides. */
  ratio?: GridRatio
  /**
   * The clipboard cells of a value. Amounts copy as two, the number and the unit, so a
   * spreadsheet sums the numbers; a paste of the two into an amount column joins them again.
   */
  clip(value: unknown): ClipCell[]
  /** Amounts: whether text is one of the field's units (a pasted unit column). */
  isUnit?(text: string): boolean
  /**
   * Choice fields: the list the editor offers (a `Command` list; `choices` may depend on the row,
   * see `choiceField`'s `choicesFor`).
   */
  choices?: readonly GridChoice[]
  /**
   * A list of the host's own (the shared filter picker: search, filters, headings; a checklist).
   * On a choice field it replaces the plain list and commits the picked choice's value. On a text
   * field a click, Enter or F2 opens it and typing still opens the text editor; paste and fill read
   * `parse` either way.
   */
  picker?: GridPicker
  /**
   * Formulas: the host's formula editor for this column's cells. Absent: `=` is text like any
   * other, and the cell editor is the plain one.
   */
  formula?: GridFormulaEditor
  /** Whether a value copied from a field of the same type fits this one (choice lists differ). */
  accepts?(value: unknown): boolean
  /**
   * How a cell draws its value at rest, in place of `format`'s text (an estimate's Type badges);
   * null or absent: the text. Copy, export and find keep `format`.
   */
  display?(value: unknown): ReactNode
}

export interface GridColumn {
  id: string
  header: string
  /**
   * A quieter word after `header` in the header cell, also its tooltip (the takeoff workbook's work
   * item: what prices it). Absent: the header alone, as every grid had.
   */
  subHeader?: string
  width: number
  field: GridField
  /** False for results and other read-only columns. */
  editable: boolean
  /** Its band over the header (`columnBandSpans`): columns side by side of one id share it. */
  band?: GridColumnBand
  /** A click opens this column's editor, with the rest of the grid as it is (`editOnClick`). */
  editOnClick?: boolean
  /** A pick from this choice column's list keeps the cell; other columns move down. */
  stayOnChoice?: boolean
  /** The last column stays at the grid's right edge while the others scroll under it. */
  pinEnd?: boolean
}

/** A named band of columns over the header row. `tone` tints it; absent: the header's own. */
export interface GridColumnBand {
  id: string
  label: string
  /** `workItem`: the takeoff workbook's work items (the mockup's teal). */
  tone?: 'takeoff' | 'calculated' | 'bid' | 'workItem'
}

/** The locale and currency numbers are shown in: the host's (the document's, the user's). */
export interface GridFormatContext {
  /** A BCP 47 locale (`en-US`, `en-GB`). */
  locale: string
  /** An ISO 4217 currency code (`USD`, `CAD`). */
  currency: string
}

/** Used only where a host passes no context (tests, the harness). */
export const DEFAULT_FORMAT: GridFormatContext = { locale: 'en-US', currency: 'USD' }

const fail = (reason: CoerceReason): ParseResult => ({ ok: false, reason })
const isBlank = (text: string) => text.trim() === ''

/**
 * A number as typed or pasted, in spreadsheet grammar: thousands separators, a currency sign, a
 * minus or (1.5) for negatives, exponents.
 */
export function parseNumberText(text: string): number | null {
  return parseNumber(text, SPREADSHEET_NUMBER)
}

const formats = new Map<string, Intl.NumberFormat>()
function numberFormat(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${locale}|${JSON.stringify(options)}`
  let format = formats.get(key)
  if (!format) formats.set(key, (format = new Intl.NumberFormat(locale, options)))
  return format
}

const asNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

const textOf = (value: unknown) => (value == null ? '' : String(value))

/** A count footer of a text-like column: the number of lines with a value. */
const formatCount = (value: unknown, format: (v: unknown) => string) =>
  typeof value === 'number' ? String(value) : format(value)

export function textField(options: { aggregate?: 'none' | 'count' } = {}): GridField {
  return {
    type: 'text',
    align: 'start',
    format: (value) => formatCount(value, textOf),
    seed: textOf,
    parse: (text) => ({ ok: true, value: isBlank(text) ? null : text }),
    aggregate: options.aggregate ?? 'none',
    clip: (value) => [{ text: textOf(value) }],
  }
}

export function numberField(
  decimals = 2,
  context: GridFormatContext = DEFAULT_FORMAT,
  aggregate: GridAggregate = 'sum',
): GridField {
  const display = numberFormat(context.locale, { maximumFractionDigits: decimals })
  return {
    type: 'number',
    align: 'end',
    format: (value) => {
      const n = asNumber(value)
      return n === null ? '' : display.format(n)
    },
    seed: (value) => (asNumber(value) === null ? '' : String(value)),
    parse: (text) => {
      if (isBlank(text)) return { ok: true, value: null }
      const n = parseNumberText(text)
      return n === null ? fail('not-a-number') : { ok: true, value: n }
    },
    calc: calcNumber,
    aggregate,
    clip: (value) => numberClip(value, 'number'),
  }
}

/** Quick math for a number or money cell: the result, or `not-a-number` for a broken calculation. */
function calcNumber(text: string, current: unknown): ParseResult | null {
  const result = quickMath(text, current)
  if (!result) return null
  return result.ok ? { ok: true, value: result.value } : fail('not-a-number')
}

/** A number's clipboard cell: plain digits (no grouping, no symbol), read as a number. */
function numberClip(value: unknown, format: ClipCell['format']): ClipCell[] {
  const n = asNumber(value)
  return [n === null ? { text: '' } : { text: String(n), number: n, format }]
}

const isQuantity = (value: unknown): value is Quantity =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Quantity).amount === 'number' &&
  typeof (value as Quantity).unit === 'string'

/**
 * An amount with a unit (`120 SF`); a bare number takes `defaultUnit`. Totals add per unit, so a
 * subtotal over several units is a list (never SF and CY added).
 */
export function amountField(
  units: readonly string[],
  defaultUnit = units[0] ?? '',
  context: GridFormatContext = DEFAULT_FORMAT,
): GridField {
  const known = new Map(units.map((unit) => [unit.toUpperCase(), unit]))
  const display = numberFormat(context.locale, { maximumFractionDigits: 3 })
  const one = (q: Quantity) => `${display.format(q.amount)} ${q.unit}`
  const listText = (list: readonly unknown[]) => list.filter(isQuantity).map(one).join(' · ')
  return {
    type: 'amount',
    align: 'end',
    format: (value) =>
      Array.isArray(value) ? listText(value) : isQuantity(value) ? one(value) : '',
    seed: (value) => (isQuantity(value) ? `${value.amount} ${value.unit}` : ''),
    parse: (text) => {
      if (isBlank(text)) return { ok: true, value: null }
      const split = splitNumberText(text, SPREADSHEET_NUMBER)
      if (!split) return fail('not-a-number')
      if (split.rest !== '' && !/^[A-Za-z]+$/.test(split.rest)) return fail('not-a-number')
      const unit = split.rest ? known.get(split.rest.toUpperCase()) : defaultUnit
      if (!unit) return fail('wrong-unit')
      return { ok: true, value: { amount: split.value, unit } satisfies Quantity }
    },
    aggregate: 'sum',
    clip: (value) => {
      if (isQuantity(value))
        return [
          { text: String(value.amount), number: value.amount, format: 'number' },
          { text: value.unit },
        ]
      // A subtotal over several units stays one text cell (the amounts do not add up).
      if (Array.isArray(value)) return [{ text: listText(value) }, { text: '' }]
      return [{ text: '' }, { text: '' }]
    },
    isUnit: (text) => known.has(text.trim().toUpperCase()),
  }
}

export function moneyField(context: GridFormatContext = DEFAULT_FORMAT): GridField {
  const display = numberFormat(context.locale, { style: 'currency', currency: context.currency })
  return {
    type: 'money',
    align: 'end',
    format: (value) => {
      const n = asNumber(value)
      return n === null ? '' : display.format(n)
    },
    seed: (value) => (asNumber(value) === null ? '' : String(value)),
    parse: (text) => {
      if (isBlank(text)) return { ok: true, value: null }
      const n = parseNumberText(text)
      return n === null ? fail('not-a-number') : { ok: true, value: n }
    },
    calc: calcNumber,
    aggregate: 'sum',
    clip: (value) => numberClip(value, 'money'),
  }
}

/** A fraction shown as a percentage: 0.05 is `5%`; typed `5` or `5%` is 0.05, as in Excel. */
export function percentField(context: GridFormatContext = DEFAULT_FORMAT): GridField {
  const display = numberFormat(context.locale, { style: 'percent', maximumFractionDigits: 2 })
  const plain = (n: number) => `${Number((n * 100).toPrecision(12))}%`
  return {
    type: 'percent',
    align: 'end',
    format: (value) => {
      const n = asNumber(value)
      return n === null ? '' : display.format(n)
    },
    seed: (value) => {
      const n = asNumber(value)
      return n === null ? '' : plain(n)
    },
    parse: (text) => {
      if (isBlank(text)) return { ok: true, value: null }
      const n = parseNumberText(text.replace(/%\s*$/, ''))
      return n === null ? fail('not-a-number') : { ok: true, value: n / 100 }
    },
    aggregate: 'none',
    // "5%" is what Excel itself writes, and reads back as the number 0.05.
    clip: (value) => {
      const n = asNumber(value)
      return [n === null ? { text: '' } : { text: plain(n), number: n, format: 'percent' }]
    },
  }
}

/** A classification code (`03 30 00`): normalised to upper case, checked by `isCode`. */
export function codeField(isCode: (code: string) => boolean = () => true): GridField {
  return {
    type: 'code',
    align: 'start',
    format: textOf,
    seed: textOf,
    parse: (text) => {
      if (isBlank(text)) return { ok: true, value: null }
      const code = text.trim().replace(/\s+/g, ' ').toUpperCase()
      return isCode(code) ? { ok: true, value: code } : fail('not-a-code')
    },
    aggregate: 'none',
    clip: (value) => [{ text: textOf(value) }],
  }
}

const choiceKey = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase()

/**
 * A value from a list (a category, a role): shown by its label, typed or pasted as its label or its
 * value (case and spacing ignored), edited through the grid's `Command` list. `null` is no value;
 * `blank` names it in the list when the column offers it ("(No value)"). A cell with nothing at all
 * (`undefined`: a group or total row, which adds no choice up) stays empty. Counts in footers when
 * `aggregate` is `count`.
 */
export function choiceField(
  choices: readonly GridChoice[],
  options: { aggregate?: 'none' | 'count'; blank?: string } = {},
): GridField {
  const byValue = new Map(choices.map((choice) => [choice.value, choice]))
  const byText = new Map<string, GridChoice>()
  for (const choice of choices) {
    byText.set(choiceKey(choice.value), choice)
    byText.set(choiceKey(choice.label), choice)
  }
  const blank = options.blank
  const labelOf = (value: unknown) =>
    value === undefined
      ? ''
      : value === null
        ? (blank ?? '')
        : (byValue.get(String(value))?.label ?? String(value))
  const listed: GridChoice[] = blank ? [{ value: '', label: blank }, ...choices] : [...choices]
  return {
    type: 'choice',
    align: 'start',
    format: (value) => formatCount(value, labelOf),
    seed: (value) => (value == null ? '' : labelOf(value)),
    parse: (text) => {
      if (isBlank(text) || (blank && choiceKey(text) === choiceKey(blank)))
        return { ok: true, value: null }
      const choice = byText.get(choiceKey(text))
      return choice ? { ok: true, value: choice.value } : fail('not-a-choice')
    },
    aggregate: options.aggregate ?? 'none',
    clip: (value) => [{ text: value == null ? '' : labelOf(value) }],
    choices: listed,
    accepts: (value) => value === null || byValue.has(String(value)),
  }
}

const YES = new Set(['true', 'yes', 'y', '1', 'x', '✓', 'on'])
const NO = new Set(['false', 'no', 'n', '0', 'off'])

/**
 * Yes or no, drawn as a check box: a click or Space toggles it, typing or pasting `TRUE`, `yes`,
 * `x` or `1` checks it (`FALSE`, `no`, `0` clears it), as a spreadsheet's TRUE / FALSE. Empty text
 * is no value (null), which shows unchecked. Copies as `TRUE` / `FALSE`, as Excel writes them.
 */
export function booleanField(): GridField {
  return {
    type: 'boolean',
    align: 'start',
    format: (value) =>
      typeof value === 'number'
        ? String(value)
        : value === true
          ? 'Yes'
          : value === false
            ? 'No'
            : '',
    seed: (value) => (value === true ? 'TRUE' : value === false ? 'FALSE' : ''),
    parse: (text) => {
      if (isBlank(text)) return { ok: true, value: null }
      const key = choiceKey(text)
      if (YES.has(key)) return { ok: true, value: true }
      if (NO.has(key)) return { ok: true, value: false }
      return fail('not-yes-or-no')
    },
    aggregate: 'none',
    clip: (value) => [{ text: value === true ? 'TRUE' : value === false ? 'FALSE' : '' }],
    accepts: (value) => value === null || typeof value === 'boolean',
  }
}

/**
 * Text shown as a link (the builder schedules' link column): a click on the text, or Enter on the
 * active cell, calls the grid's `onActivateCell` with the row and the column, and the host follows
 * it (opens the page, selects the item). The value is the link's text; where it leads is the
 * host's, by row. It copies, sorts and exports as its text.
 */
export function linkField(options: { aggregate?: 'none' | 'count' } = {}): GridField {
  return { ...textField(options), type: 'link' }
}

/** The clipboard text and same-tab value of one cell. */
export function copyPayload(field: GridField, value: unknown): CopyCellPayload {
  return { display: field.format(value), raw: value, fieldType: field.type }
}

/**
 * Whether a copied or filled cell can land in `field`, and the value it writes (auxxai's
 * `coerceForPaste`). The same field type takes the copied value as is (lossless in the same tab);
 * anything else goes through the field's parse of the text.
 */
export function coerceForPaste(source: CopyCellPayload, field: GridField): ParseResult {
  if (
    source.fieldType === field.type &&
    source.raw !== undefined &&
    (field.accepts?.(source.raw) ?? true)
  ) {
    return { ok: true, value: source.raw }
  }
  return field.parse(source.display ?? '')
}

export function reasonLabel(reason: CoerceReason): string {
  switch (reason) {
    case 'read-only':
      return 'read-only'
    case 'not-a-number':
      return 'not a number'
    case 'wrong-unit':
      return 'unknown unit'
    case 'not-a-code':
      return 'not a code'
    case 'not-a-choice':
      return 'not one of the choices'
    case 'not-yes-or-no':
      return 'not yes or no'
    case 'unknown-column':
      return 'no column there'
    case 'out-of-bounds':
      return 'beyond the grid'
  }
}
