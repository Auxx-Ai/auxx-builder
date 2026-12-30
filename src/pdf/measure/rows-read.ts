/**
 * Reading a Rows field, the one reader both formula engines use: the field resolver
 * (`takeoff/field-values.ts`) and the quantities' formulas (`measure/condition-formulas.ts`). They
 * differ in what they read of the object, so that comes in through `RowsHost`; what a row is, is
 * here.
 *
 * - **A variable's value** (OP20, F7): the row's own, then what a choice typed in the row brings, then
 *   the variable's default, then what a choice defaulted in the row brings. A read-only variable has
 *   its default only (F23). A value brought brings nothing more.
 * - **A name in a row's formula** (OP22): the row's variable first, then the object. No syntax reaches
 *   a name a variable hides (OP44).
 * - **Blanks** (OP40): a number or length the row leaves blank reads 0, a choice blank reads as empty
 *   text and yes/no as no, so a half-filled row counts for what it can, with no flag. A blank read
 *   from the object stays blank (WB77): the row's formula has no value, and neither has the total.
 * - **A row's quantity** is its Repeat (OP23), typed or brought and values only (OP46), and defaults to
 *   1. A row's formula never multiplies by it: `[Qty]` in a row reads as any other name, of the
 *   object. A total adds each row's value × its quantity, and a shown column with Total on reads that
 *   product (OP43, `rowCellShownValue`).
 * - **Filters** (OP42) read the row's choice variables only.
 *
 * Nothing here knows a row's meaning, and nothing is saved.
 */
import {
  evaluateFormula,
  type FormulaNode,
  type FormulaValue,
  formulaDependencies,
  parseFormula,
} from '../../formula/formula'
import { FIELD_FORMULA_SYNTAX } from '../model/condition-formula'
import {
  isFieldFormula,
  type PdfField,
  type PdfFieldPlaceValue,
  type PdfFieldRow,
  type PdfFieldValue,
  type PdfRowsVariable,
  REPEAT_FIELD_ID,
} from '../model/field'
import { fieldValueFrom } from '../model/field-formula-result'
import {
  ROWS_QTY_VARIABLE_ID,
  rowsVariableNamed,
  rowsVariablesOf,
  type RowsTotalFilter,
} from '../model/rows-field'

/** What a name reads of the object: a value, none (blank), an error, or no such name. */
export type RowsOuterRead =
  | { kind: 'value'; value: FormulaValue }
  | { kind: 'blank' }
  | { kind: 'error'; error: string }
  | { kind: 'unknown' }

/** What the object gives a Rows reader. */
export interface RowsHost {
  /** A name no variable of the field holds, as the object reads it (OP22). */
  outer(name: string): RowsOuterRead
  /**
   * A variable of a row is being worked out, by a key of its own and its name. Throws the host's cycle
   * when it already is, which `cycleError` then names.
   */
  enter(key: string, name: string): void
  leave(): void
  /** The message of the cycle thrown through a formula; null: it is no cycle, so it goes on. */
  cycleError(error: unknown): string | null
}

/** How a row's variable got its value: typed in the row, brought by a choice, its default. */
export type RowCellOrigin = 'typed' | 'brought' | 'default'

/** One variable of one row, read. */
export interface RowCell {
  variableId: string
  /** Null: nothing here; a formula then reads a blank by `blankRead` (OP40). */
  value: PdfFieldValue | null
  origin: RowCellOrigin | null
  /** F7: the choice that brought it. */
  broughtBy?: { variableId: string; choice: string }
  /** The formula it follows, its default's or a brought one's. */
  formula?: string
  /** Why the formula gives no value. */
  error?: string
  /** A name it read of the object is blank (OP40, WB77): it has no value, and no 0 stands for it. */
  objectBlank?: true
  /** What clearing the row's own value goes back to: the next of the order. Absent: none below. */
  below?: { value: PdfFieldValue | null; origin: RowCellOrigin }
}

/** A row's quantity (OP23): Repeat, as typed or brought, else 1. */
export interface RowQty {
  value: number
  origin: RowCellOrigin | null
  broughtBy?: { variableId: string; choice: string }
}

/** A total worked out: a number, 0 with no rows; null is blank, by the object (OP40); or an error. */
export interface RowsTotal {
  value: number | null
  error?: string
}

/** The reader of one Rows field's rows on one object. Results are kept until it is dropped. */
export interface RowsReader {
  field: PdfField
  rows: readonly PdfFieldRow[]
  cell(row: PdfFieldRow, variable: PdfRowsVariable): RowCell
  qty(row: PdfFieldRow): RowQty
  /** `variableId` a variable's, or `ROWS_QTY_VARIABLE_ID`; `filters` narrow the rows it adds up. */
  total(variableId: string, filters?: readonly RowsTotalFilter<PdfRowsVariable>[]): RowsTotal
  /** `text` worked out as a formula of `variable`, in `row`. */
  evaluate(
    row: PdfFieldRow,
    variable: Pick<PdfRowsVariable, 'id' | 'name' | 'kind' | 'choices'>,
    text: string,
  ): Pick<RowCell, 'value' | 'error' | 'objectBlank'>
}

const parsed = new Map<string, ReturnType<typeof parseFormula>>()

function parsedFormula(text: string): ReturnType<typeof parseFormula> {
  let result = parsed.get(text)
  if (!result) {
    result = parseFormula(text, FIELD_FORMULA_SYNTAX)
    if (parsed.size > 5_000) parsed.clear()
    parsed.set(text, result)
  }
  return result
}

const fold = (name: string) => name.trim().toLowerCase()

/** OP40: what a row's own blank reads as in a formula, by the variable's kind. */
function blankRead(kind: PdfRowsVariable['kind']): FormulaValue {
  switch (kind) {
    case 'number':
    case 'length':
      return 0
    case 'choice':
      return ''
    case 'boolean':
      return false
  }
}

/** A variable's value as a formula reads it. */
const formulaRead = (value: PdfFieldValue): FormulaValue | undefined =>
  typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean'
    ? value
    : undefined

/** One value of the order, before a `RowCell` is made of it. */
type Candidate = Pick<RowCell, 'value' | 'formula' | 'error' | 'objectBlank' | 'broughtBy'> & {
  origin: RowCellOrigin
}

/** The reader of `rows` of Rows field `field`, reading the object through `host`. */
export function rowsReader(
  field: PdfField,
  rows: readonly PdfFieldRow[],
  host: RowsHost,
): RowsReader {
  const variables = rowsVariablesOf(field)
  const cells = new Map<string, RowCell>()

  /** What choice `chooser`, whose value in the row is `name`, brings the variable `id`. */
  const choiceBrings = (chooser: PdfRowsVariable, name: unknown, id: string) => {
    if (typeof name !== 'string') return undefined
    const choice = chooser.choices?.find((entry) => fold(entry.name) === fold(name))
    const brought = choice?.brings?.[id]
    return choice && brought !== undefined ? { choice: choice.name, brought } : undefined
  }

  /** What a choice held at `level` of the row brings the variable `id` (a chooser not itself). */
  function broughtFor(
    row: PdfFieldRow,
    id: string,
    level: 'typed' | 'default',
  ): { chooser: PdfRowsVariable; choice: string; brought: PdfFieldPlaceValue } | undefined {
    for (const chooser of variables) {
      if (chooser.kind !== 'choice' || chooser.id === id) continue
      const typed = !chooser.readOnly && Object.hasOwn(row.values, chooser.id)
      let name: unknown
      if (level === 'typed') {
        if (!typed) continue
        name = row.values[chooser.id]
      } else {
        // At the default level a choice typed in the row has had its say.
        if (typed || !chooser.default) continue
        if (chooser.default.kind === 'constant') name = chooser.default.value
        else if (!inProgress.has(cellKey(row, chooser))) name = cell(row, chooser).value
      }
      const found = choiceBrings(chooser, name, id)
      if (found) return { chooser, ...found }
    }
    return undefined
  }

  const cellKey = (row: PdfFieldRow, variable: Pick<PdfRowsVariable, 'id'>) =>
    `${row.id}\u0000${variable.id}`
  const inProgress = new Set<string>()

  const evaluate: RowsReader['evaluate'] = (row, variable, text) => {
    const result = parsedFormula(text)
    if (!result.ok) return { value: null, error: `${variable.name}: ${result.error}` }
    const reads = new Map<string, FormulaValue>()
    let blank = false
    try {
      for (const name of formulaDependencies(result.ast)) {
        // F25, OP44: its own name means itself in its own row.
        if (fold(name) === fold(variable.name))
          return { value: null, error: `${variable.name} reads itself.` }
        const local = rowsVariableNamed<PdfRowsVariable>(field, name)
        if (local) {
          const read = cell(row, local)
          if (read.error) return { value: null, error: read.error }
          if (read.value === null) {
            if (read.objectBlank) blank = true
            else reads.set(name, blankRead(local.kind))
          } else {
            const value = formulaRead(read.value)
            if (value === undefined) blank = true
            else reads.set(name, value)
          }
          continue
        }
        const read = host.outer(name)
        if (read.kind === 'unknown')
          return { value: null, error: `${variable.name} reads [${name}], which is no field.` }
        if (read.kind === 'error') return { value: null, error: read.error }
        if (read.kind === 'blank') blank = true
        else reads.set(name, read.value)
      }
    } catch (error) {
      const message = host.cycleError(error)
      if (message === null) throw error
      return { value: null, error: message }
    }
    if (blank) return { value: null, objectBlank: true }
    const evaluated = evaluateFormula(result.ast as FormulaNode, (name) => reads.get(name))
    if (!evaluated.ok) return { value: null, error: `${variable.name}: ${evaluated.error}` }
    return fieldValueFrom(variable, evaluated.value)
  }

  const candidateOfBrought = (
    row: PdfFieldRow,
    variable: PdfRowsVariable,
    held: { chooser: PdfRowsVariable; choice: string; brought: PdfFieldPlaceValue },
  ): Candidate => {
    const broughtBy = { variableId: held.chooser.id, choice: held.choice }
    return isFieldFormula(held.brought)
      ? {
          ...evaluate(row, variable, held.brought.text),
          origin: 'brought',
          broughtBy,
          formula: held.brought.text,
        }
      : { value: held.brought, origin: 'brought', broughtBy }
  }

  /** The values of the order, strongest first, one per place that gives one. */
  function* candidatesOf(row: PdfFieldRow, variable: PdfRowsVariable): Generator<Candidate> {
    if (!variable.readOnly) {
      if (Object.hasOwn(row.values, variable.id))
        yield { value: row.values[variable.id], origin: 'typed' }
      const brought = broughtFor(row, variable.id, 'typed')
      if (brought) yield candidateOfBrought(row, variable, brought)
    }
    const given = variable.default
    if (given?.kind === 'constant') yield { value: given.value, origin: 'default' }
    else if (given)
      yield { ...evaluate(row, variable, given.text), origin: 'default', formula: given.text }
    else if (!variable.readOnly) {
      const brought = broughtFor(row, variable.id, 'default')
      if (brought) yield candidateOfBrought(row, variable, brought)
    }
  }

  const cell: RowsReader['cell'] = (row, variable) => {
    const key = cellKey(row, variable)
    const known = cells.get(key)
    if (known) return known
    host.enter(key, `${field.name} · ${variable.name}`)
    inProgress.add(key)
    const candidates = candidatesOf(row, variable)
    let out: RowCell
    try {
      const first = candidates.next()
      out = first.done
        ? { variableId: variable.id, value: null, origin: null }
        : { variableId: variable.id, ...first.value }
    } finally {
      inProgress.delete(key)
      host.leave()
    }
    cells.set(key, out)
    // F5: what Reset shows, worked out with this value known.
    if (out.origin) {
      const next = candidates.next()
      if (!next.done) out.below = { value: next.value.value, origin: next.value.origin }
    }
    return out
  }

  const qty: RowsReader['qty'] = (row) => {
    const held = row.values[REPEAT_FIELD_ID]
    if (typeof held === 'number') return { value: held, origin: 'typed' }
    const brought =
      broughtFor(row, REPEAT_FIELD_ID, 'typed') ?? broughtFor(row, REPEAT_FIELD_ID, 'default')
    return brought && typeof brought.brought === 'number'
      ? {
          value: brought.brought,
          origin: 'brought',
          broughtBy: { variableId: brought.chooser.id, choice: brought.choice },
        }
      : { value: 1, origin: null }
  }

  /** Whether `row` passes `filters` (OP42): every one, each by any of its values. */
  const passes = (row: PdfFieldRow, filters: readonly RowsTotalFilter<PdfRowsVariable>[]) =>
    filters.every((filter) => {
      const { value } = cell(row, filter.variable)
      const held = typeof value === 'string' && value.trim() ? fold(value) : null
      return filter.values.includes(held)
    })

  const total: RowsReader['total'] = (variableId, filters = []) => {
    const variable =
      variableId === ROWS_QTY_VARIABLE_ID
        ? undefined
        : variables.find((entry) => entry.id === variableId)
    if (variableId !== ROWS_QTY_VARIABLE_ID && !variable) return { value: 0 }
    let sum = 0
    let blank = false
    for (const row of rows) {
      if (!passes(row, filters)) continue
      const quantity = qty(row).value
      if (!variable) {
        sum += quantity
        continue
      }
      const read = cell(row, variable)
      if (read.error) return { value: null, error: read.error }
      if (typeof read.value === 'number') sum += read.value * quantity
      else if (read.objectBlank) blank = true
      // OP40: a row's own blank adds nothing, and the total stays a number.
    }
    return { value: blank ? null : sum }
  }

  return { field, rows, cell, qty, total, evaluate }
}

/**
 * OP43: what a row's cell shows: a column with Total on reads value × Qty, so it adds up to the total
 * beneath it (a row of three 3' × 7' reads 63 SF), and one with Total off the row's own value. A
 * formula in the row always reads the row's own.
 */
export function rowCellShownValue(
  variable: Pick<PdfRowsVariable, 'total' | 'kind'>,
  value: PdfFieldValue | null,
  qty: number,
): PdfFieldValue | null {
  if (!variable.total || typeof value !== 'number') return value
  return value * qty
}
