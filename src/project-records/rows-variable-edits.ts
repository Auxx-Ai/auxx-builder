/**
 * Edits of a Rows field's variables, over any list of the same shape: the Fields dialog's on the
 * PDF side and the template editor's on the book's, which may not import each other. Each answers
 * the whole new list, which the caller writes as one edit of the field (`editFieldMutation(id, {
 * variables })`, `editField(id, { variables })`). Pure: nothing here knows what a table's rows
 * mean.
 */
import { FIELD_FORMULA_SYNTAX } from '../formula/condition-formula'
import { scanFormula } from '../formula/formula'
import {
  ROWS_QTY_NAME,
  ROWS_QTY_VARIABLE_ID,
  ROWS_TOTAL_MARK,
  type RowsNamedField,
  rowsTotalName,
  rowsVariableNamed,
} from './rows-names'
import { parseTotalRead, totalReadText } from './total-formula'

const fold = (name: string) => name.trim().toLowerCase()

/** What is held at a choice's brings or a default, as these edits read it. */
interface HeldFormula {
  kind: 'formula'
  text: string
}

/** A choice of a variable, as these edits read it. */
export interface RowsEditChoice {
  id: string
  name: string
  brings?: Readonly<Record<string, unknown>>
}

/** A variable of either side, as these edits read it. */
export interface RowsEditVariable {
  id: string
  name: string
  kind: string
  quantity?: string
  unit?: string
  choices?: readonly RowsEditChoice[]
  default?: { kind: 'constant'; value: unknown } | HeldFormula
  readOnly?: true
  showInRow?: true
  total?: true
}

/** The kinds a variable can be (`PDF_ROWS_VARIABLE_KINDS`), with the words a table shows. */
export const ROWS_VARIABLE_KIND_LABELS = {
  choice: 'Choice',
  number: 'Number',
  length: 'Length',
  boolean: 'Yes/no',
} as const

export type RowsVariableKindName = keyof typeof ROWS_VARIABLE_KIND_LABELS

/** Whether a variable of `kind` can add up. */
export const rowsKindTotals = (kind: string): boolean => kind === 'number' || kind === 'length'

const isFormula = (held: unknown): held is HeldFormula =>
  typeof held === 'object' && held !== null && (held as { kind?: unknown }).kind === 'formula'

/** Why `name` cannot name a variable of `field`, or null (OP21, OP41). `exceptId`: its own. */
export function rowsVariableNameRefusal(
  field: { name: string; variables?: readonly { id: string; name: string }[] },
  name: string,
  exceptId?: string,
): string | null {
  const tidy = name.trim()
  if (!tidy) return 'A variable needs a name.'
  if (fold(tidy) === fold(ROWS_QTY_NAME))
    return `${ROWS_QTY_NAME} is a row's quantity, so no variable can take the name.`
  if (tidy.includes(ROWS_TOTAL_MARK) || /[|=\][]/.test(tidy) || tidy.includes('"'))
    return `A variable's name cannot hold ${ROWS_TOTAL_MARK} | = " [ or ].`
  const taken = (field.variables ?? []).some(
    (variable) => variable.id !== exceptId && fold(variable.name) === fold(tidy),
  )
  return taken ? `${field.name} already has a variable "${tidy}".` : null
}

/** The words for a variable's name hiding the object's of that name (OP22, OP44). */
export const rowsVariableHidesMessage = (name: string): string =>
  `In its rows, [${name.trim()}] reads this variable and hides the object's [${name.trim()}]. To read the object's, rename the variable.`

/** "Variable 1", "Variable 2", …: the first name the list has not. */
export function newRowsVariableName(variables: readonly { name: string }[]): string {
  const taken = new Set(variables.map((variable) => fold(variable.name)))
  for (let n = 1; ; n++) if (!taken.has(`variable ${n}`)) return `Variable ${n}`
}

/** "Choice 1", "Choice 2", …: the first name the variable has not. */
export function newRowsChoiceName(variable: { choices?: readonly { name: string }[] }): string {
  const taken = new Set((variable.choices ?? []).map((choice) => fold(choice.name)))
  for (let n = 1; ; n++) if (!taken.has(`choice ${n}`)) return `Choice ${n}`
}

/** `list` with a new number variable last, with a cell in the row so it is seen there. */
export function rowsVariableAdded<V extends RowsEditVariable>(list: readonly V[], id: string): V[] {
  return [...list, { id, name: newRowsVariableName(list), kind: 'number', showInRow: true } as V]
}

/** `list` with variable `id` patched; a key given as `undefined` goes. */
export function rowsVariablePatched<V extends RowsEditVariable>(
  list: readonly V[],
  id: string,
  patch: Partial<Omit<V, 'id'>>,
): V[] {
  return list.map((variable) => {
    if (variable.id !== id) return variable
    const next = { ...variable, ...patch }
    for (const key of Object.keys(next) as (keyof V)[])
      if (next[key] === undefined) delete next[key]
    return next
  })
}

/** `list` with what its choices bring of variable `id` gone. */
function withoutBrought<V extends RowsEditVariable>(list: readonly V[], id: string): V[] {
  return list.map((variable) => {
    if (!variable.choices?.some((choice) => choice.brings?.[id] !== undefined)) return variable
    return {
      ...variable,
      choices: variable.choices.map((choice) => {
        if (choice.brings?.[id] === undefined) return choice
        const { [id]: _gone, ...brings } = choice.brings
        const { brings: _old, ...rest } = choice
        return Object.keys(brings).length ? { ...rest, brings } : rest
      }),
    }
  })
}

/**
 * `list` with variable `id` gone, and what choices bring of it. Whether a formula still reads it is
 * the caller's to refuse (F4).
 */
export function rowsVariableRemoved<V extends RowsEditVariable>(
  list: readonly V[],
  id: string,
): V[] {
  return withoutBrought(
    list.filter((variable) => variable.id !== id),
    id,
  )
}

/** `list` with variable `id` at `toIndex`. */
export function rowsVariableMoved<V extends RowsEditVariable>(
  list: readonly V[],
  id: string,
  toIndex: number,
): V[] {
  const next = [...list]
  const from = next.findIndex((variable) => variable.id === id)
  if (from < 0) return next
  const [moved] = next.splice(from, 1)
  next.splice(Math.max(0, Math.min(next.length, toIndex)), 0, moved)
  return next
}

/**
 * `list` with variable `id` of `kind`: what no longer fits goes, its constant default, its unit, its
 * choices and its Total, and what choices bring of it. Between a number and a length a formula and the
 * Total stay. The name and Show in row stay.
 */
export function rowsVariableWithKind<V extends RowsEditVariable>(
  list: readonly V[],
  id: string,
  kind: RowsVariableKindName,
): V[] {
  const before = list.find((variable) => variable.id === id)
  if (!before || before.kind === kind) return [...list]
  const stays = rowsKindTotals(before.kind) && rowsKindTotals(kind)
  const patch = {
    kind,
    quantity: undefined,
    unit: undefined,
    choices: kind === 'choice' ? [] : undefined,
    default: stays && before.default?.kind === 'formula' ? before.default : undefined,
    total: stays ? before.total : undefined,
  } as unknown as Partial<Omit<V, 'id'>>
  return withoutBrought(rowsVariablePatched(list, id, patch), id)
}

/** `list` with Read-only of `id` set: on takes what choices bring of it, which it would skip (F23). */
export function rowsVariableWithReadOnly<V extends RowsEditVariable>(
  list: readonly V[],
  id: string,
  on: boolean,
): V[] {
  const next = rowsVariablePatched(list, id, {
    readOnly: on ? true : undefined,
  } as Partial<Omit<V, 'id'>>)
  return on ? withoutBrought(next, id) : next
}

/** `list` with a choice of variable `id` changed by `change` (null: it goes). */
function withChoiceChanged<V extends RowsEditVariable>(
  list: readonly V[],
  id: string,
  choiceId: string,
  change: (choice: RowsEditChoice) => RowsEditChoice | null,
): V[] {
  return list.map((variable) =>
    variable.id !== id
      ? variable
      : {
          ...variable,
          choices: (variable.choices ?? []).flatMap((choice) => {
            if (choice.id !== choiceId) return [choice]
            const next = change(choice)
            return next ? [next] : []
          }),
        },
  )
}

/** `list` with a new choice last on variable `id`. */
export function rowsChoiceAdded<V extends RowsEditVariable>(
  list: readonly V[],
  id: string,
  choiceId: string,
): V[] {
  return list.map((variable) =>
    variable.id !== id
      ? variable
      : {
          ...variable,
          choices: [
            ...(variable.choices ?? []),
            { id: choiceId, name: newRowsChoiceName(variable) },
          ],
        },
  )
}

/** `list` with a choice of variable `id` patched (its color, what it brings; a key `undefined` goes). */
export function rowsChoicePatched<V extends RowsEditVariable>(
  list: readonly V[],
  id: string,
  choiceId: string,
  patch: Record<string, unknown>,
): V[] {
  return withChoiceChanged(list, id, choiceId, (choice) => {
    const next: Record<string, unknown> = { ...choice, ...patch }
    for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key]
    return next as unknown as RowsEditChoice
  })
}

/** `list` with variable `id`'s value `from` become `to` (null: it goes) in its default and in brings. */
function withChoiceValueFollowing<V extends RowsEditVariable>(
  list: readonly V[],
  id: string,
  from: string,
  to: string | null,
): V[] {
  const is = (held: unknown) => typeof held === 'string' && fold(held) === fold(from)
  return list.map((variable) => {
    const next = { ...variable }
    if (variable.id === id && variable.default?.kind === 'constant' && is(variable.default.value)) {
      if (to === null) delete next.default
      else next.default = { kind: 'constant', value: to }
    }
    if (variable.choices?.some((choice) => is(choice.brings?.[id])))
      next.choices = variable.choices.map((choice) => {
        if (!is(choice.brings?.[id])) return choice
        const { [id]: _old, ...others } = choice.brings!
        const brings = to === null ? others : { ...others, [id]: to }
        const { brings: _brings, ...rest } = choice
        return Object.keys(brings).length ? { ...rest, brings } : rest
      })
    return next
  })
}

/** `list` with a choice renamed: the variable's default and what brings it follow; rows follow by id. */
export function rowsChoiceRenamed<V extends RowsEditVariable>(
  list: readonly V[],
  id: string,
  choiceId: string,
  name: string,
): V[] {
  const before = list
    .find((variable) => variable.id === id)
    ?.choices?.find((c) => c.id === choiceId)
  if (!before) return [...list]
  const tidy = name.trim()
  return withChoiceValueFollowing(
    withChoiceChanged(list, id, choiceId, (choice) => ({ ...choice, name: tidy })),
    id,
    before.name,
    tidy,
  )
}

/** `list` with a choice gone, and the variable's default and what brings it where they hold it. */
export function rowsChoiceRemoved<V extends RowsEditVariable>(
  list: readonly V[],
  id: string,
  choiceId: string,
): V[] {
  const before = list
    .find((variable) => variable.id === id)
    ?.choices?.find((c) => c.id === choiceId)
  if (!before) return [...list]
  return withChoiceValueFollowing(
    withChoiceChanged(list, id, choiceId, () => null),
    id,
    before.name,
    null,
  )
}

/** `list` with a choice of variable `id` at `toIndex`. */
export function rowsChoiceMoved<V extends RowsEditVariable>(
  list: readonly V[],
  id: string,
  choiceId: string,
  toIndex: number,
): V[] {
  return list.map((variable) => {
    if (variable.id !== id) return variable
    const next = [...(variable.choices ?? [])]
    const from = next.findIndex((choice) => choice.id === choiceId)
    if (from < 0) return variable
    const [moved] = next.splice(from, 1)
    next.splice(Math.max(0, Math.min(next.length, toIndex)), 0, moved)
    return { ...variable, choices: next }
  })
}

const QUANTITY_WORDS: Readonly<Record<string, string>> = {
  length: 'Length',
  area: 'Area',
  volume: 'Volume',
  count: 'Count',
}

/** A number variable's unit as a line of text: a measured quantity's word, or its own unit. */
export const rowsVariableUnitText = (variable: { quantity?: string; unit?: string }): string =>
  (variable.quantity && QUANTITY_WORDS[variable.quantity]) || variable.unit || ''

/**
 * What a typed unit writes: Length, Area, Volume and Count are measured, any other is a label shown
 * after a plain number ("lb"), blank is none.
 */
export function rowsVariableUnitPatch(text: string): { quantity?: string; unit?: string } {
  const tidy = text.trim()
  const quantity = Object.keys(QUANTITY_WORDS).find((key) => key === fold(tidy))
  if (quantity) return { quantity, unit: undefined }
  return { quantity: undefined, unit: tidy || undefined }
}

/** The variables a choice of variable `id` can bring: the field's own but itself (Qty is apart). */
export const rowsBringTargets = <V extends RowsEditVariable>(list: readonly V[], id: string): V[] =>
  list.filter((variable) => variable.id !== id)

/**
 * What a choice brings as text, "Qty ×2 · W 3' · H sides = [W]", Qty first; '' for nothing.
 * `valueText` writes a constant of a variable.
 */
export function rowsBringsText<V extends RowsEditVariable>(
  list: readonly V[],
  brings: Readonly<Record<string, unknown>> | undefined,
  valueText: (variable: V, value: unknown) => string,
): string {
  if (!brings) return ''
  const qty = brings[ROWS_QTY_VARIABLE_ID]
  const words = qty === undefined ? [] : [`${ROWS_QTY_NAME} ×${String(qty)}`]
  for (const variable of list) {
    const held = brings[variable.id]
    if (held === undefined) continue
    words.push(
      isFormula(held)
        ? `${variable.name} = ${held.text}`
        : `${variable.name} ${valueText(variable, held)}`,
    )
  }
  return words.join(' · ')
}

/** The table's last column: a formula, the choices, or a constant default; '' for nothing. */
export function rowsVariableSummary<V extends RowsEditVariable>(
  variable: V,
  valueText: (variable: V, value: unknown) => string,
): string {
  if (variable.default?.kind === 'formula') return `= ${variable.default.text}`
  const constant =
    variable.default?.kind === 'constant' ? valueText(variable, variable.default.value) : ''
  if (variable.kind === 'choice') {
    const names = (variable.choices ?? []).map((choice) => choice.name).join(', ')
    return constant && names ? `${names} (default ${constant})` : names
  }
  return constant
}

/**
 * `text` with what reads Rows field `before` following its edit to `after` (test case 19): its name
 * in `[Field · Variable]`, a variable's there and in a filter, a choice's in a filter's values.
 */
export function withRowsReadsRenamed<V extends RowsEditVariable>(
  text: string,
  before: { name: string; variables?: readonly V[] },
  after: { name: string; variables?: readonly V[] },
): string {
  const variableAfter = (name: string) => {
    const was = rowsVariableNamed<V & { id: string }>(before as RowsNamedField<V>, name)
    return (was && after.variables?.find((entry) => entry.id === was.id)?.name) ?? name.trim()
  }
  let out = text
  const names = scanFormula(text, FIELD_FORMULA_SYNTAX).filter((token) => token.kind === 'name')
  for (const token of names.reverse()) {
    const read = parseTotalRead(token.name ?? '')
    if ('error' in read) continue
    const at = read.measure.indexOf(ROWS_TOTAL_MARK)
    if (at < 0 || fold(read.measure.slice(0, at)) !== fold(before.name)) continue
    const measure = rowsTotalName(after, variableAfter(read.measure.slice(at + 1)))
    const filters = read.filters.map((filter) => {
      const was = rowsVariableNamed<V>(before as RowsNamedField<V>, filter.name)
      const now = was && after.variables?.find((entry) => entry.id === was.id)
      return {
        ...filter,
        name: now?.name ?? filter.name,
        values: filter.values.map((value) => {
          if (value === null) return null
          const choice = was?.choices?.find((entry) => fold(entry.name) === fold(value))
          return now?.choices?.find((entry) => entry.id === choice?.id)?.name ?? value
        }),
      }
    })
    const written = totalReadText({ measure, filters })
    if (
      written !== out.slice(token.from, token.to) &&
      (measure !== read.measure || read.filters.length)
    )
      out = out.slice(0, token.from) + written + out.slice(token.to)
  }
  return out
}

/** Whether formula `text` reads `[Field · Variable]` of `field`, filtered or not. */
export function formulaReadsRowsTotal(
  text: string,
  field: { name: string },
  variable: { name: string },
): boolean {
  return scanFormula(text, FIELD_FORMULA_SYNTAX).some((token) => {
    if (token.kind !== 'name' || !token.name) return false
    const read = parseTotalRead(token.name)
    if ('error' in read) return false
    const at = read.measure.indexOf(ROWS_TOTAL_MARK)
    return (
      at >= 0 &&
      fold(read.measure.slice(0, at)) === fold(field.name) &&
      fold(read.measure.slice(at + 1)) === fold(variable.name)
    )
  })
}

/** Whether formula `text` reads a total of `field` filtered by `variable` (OP42). */
export function formulaFiltersByRowsVariable(
  text: string,
  field: { name: string },
  variable: { name: string },
): boolean {
  return scanFormula(text, FIELD_FORMULA_SYNTAX).some((token) => {
    if (token.kind !== 'name' || !token.name) return false
    const read = parseTotalRead(token.name)
    if ('error' in read) return false
    const at = read.measure.indexOf(ROWS_TOTAL_MARK)
    return (
      at >= 0 &&
      fold(read.measure.slice(0, at)) === fold(field.name) &&
      read.filters.some((filter) => fold(filter.name) === fold(variable.name))
    )
  })
}

/**
 * The words for variable `variable`, Total off, whose total formulas named `readers` still read (test
 * case 18): those formulas show a problem, not 0. Null when none reads it or Total is on.
 */
export function rowsTotalOffNotice(
  field: { name: string },
  variable: { name: string; total?: true },
  readers: readonly string[],
): string | null {
  if (variable.total || !readers.length) return null
  return `${variable.name} has Total off, and ${readers.join(', ')} ${readers.length === 1 ? 'reads' : 'read'} [${rowsTotalName(field, variable.name)}]. ${readers.length === 1 ? 'That formula shows' : 'Those formulas show'} a problem until Total is on again or ${readers.length === 1 ? 'it stops' : 'they stop'} reading it.`
}

/**
 * `rows` as `after`'s variables hold them, following its edit from `before`: a choice renamed follows
 * by id; a value of a variable gone, of another kind or of a choice gone goes. Qty stays. Rows keep
 * their ids (OP39).
 */
export function rowsHeldFollowing<
  V extends RowsEditVariable,
  R extends { id: string; values: Readonly<Record<string, unknown>> },
>(before: readonly V[], after: readonly V[], rows: readonly R[]): R[] {
  return rows.map((row) => {
    const values: Record<string, unknown> = {}
    for (const [id, held] of Object.entries(row.values)) {
      if (id === ROWS_QTY_VARIABLE_ID) {
        values[id] = held
        continue
      }
      const was = before.find((entry) => entry.id === id)
      const now = after.find((entry) => entry.id === id)
      if (!now) continue
      if (now.kind === 'choice') {
        if (typeof held !== 'string') continue
        const choice = was?.choices?.find((entry) => fold(entry.name) === fold(held))
        const kept =
          now.choices?.find((entry) => entry.id === choice?.id) ??
          now.choices?.find((entry) => fold(entry.name) === fold(held))
        if (kept) values[id] = kept.name
      } else if (now.kind === 'boolean') {
        if (typeof held === 'boolean') values[id] = held
      } else if (typeof held === 'number') values[id] = held
    }
    return { ...row, values }
  })
}
