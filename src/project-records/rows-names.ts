/**
 * What a formula's `[Field · Variable | Filter = value]` names of a Rows field, over any list with
 * the same shape: the PDF side's fields and the cost book's, which may not import each other. Pure:
 * names only.
 */
import { parseTotalRead, type TotalFilter } from './total-read'

/** OP41: how a row's quantity reads: the column, `[Field · Qty]`, and a name no variable may take. */
export const ROWS_QTY_NAME = 'Qty'

/** What stands between a Rows field's name and a variable's (OP12). */
export const ROWS_TOTAL_MARK = '·'

/** What `[Field · Qty]` stands on: a row's Repeat, as `REPEAT_FIELD_ID` (a test holds them equal). */
export const ROWS_QTY_VARIABLE_ID = 'field:repeat'

/** A variable as names read it. */
export interface RowsNamedVariable {
  id: string
  name: string
  kind: string
  total?: true
}

/** A field as names read it. */
export interface RowsNamedField<V extends RowsNamedVariable = RowsNamedVariable> {
  id: string
  name: string
  kind: string
  variables?: readonly V[]
}

const fold = (name: string) => name.trim().toLowerCase()

/** `[Field · Variable]`'s text without brackets, as the formula holds it. */
export const rowsTotalName = (field: Pick<RowsNamedField, 'name'>, variableName: string): string =>
  `${field.name.trim()} ${ROWS_TOTAL_MARK} ${variableName.trim()}`

/** The variable named `name` (trimmed, case aside). */
export function rowsVariableNamed<V extends RowsNamedVariable>(
  field: Pick<RowsNamedField<V>, 'variables'>,
  name: string,
): V | undefined {
  const key = fold(name)
  return (field.variables ?? []).find((variable) => fold(variable.name) === key)
}

/** One filter of a total as it reads (OP42): a choice variable of the field and the names wanted. */
export interface RowsTotalFilter<V extends RowsNamedVariable = RowsNamedVariable> {
  variable: V
  /** Folded; null is `(No value)`. */
  values: readonly (string | null)[]
}

/** What a formula's bracket names. */
export interface RowsTotalRef<
  V extends RowsNamedVariable = RowsNamedVariable,
  F extends RowsNamedField<V> = RowsNamedField<V>,
> {
  field: F
  /** `ROWS_QTY_VARIABLE_ID`: the rows' Qty. */
  variableId: string
  filters: readonly RowsTotalFilter<V>[]
}

/** The Rows field `head` (`Field · Variable`) starts with, the longest name first. */
function rowsFieldOfHead<F extends RowsNamedField<never> | RowsNamedField>(
  fields: readonly F[],
  head: string,
): { field: F; variableName: string } | null {
  const key = fold(head)
  const found = fields
    .filter((field) => {
      if (field.kind !== 'rows') return false
      const name = fold(field.name)
      return key.startsWith(name) && key.slice(name.length).trimStart().startsWith(ROWS_TOTAL_MARK)
    })
    .sort((a, b) => b.name.length - a.name.length)[0]
  if (!found) return null
  const rest = head.trim().slice(found.name.trim().length).trimStart()
  return { field: found, variableName: rest.slice(ROWS_TOTAL_MARK.length).trim() }
}

function filterOf<V extends RowsNamedVariable>(
  field: RowsNamedField<V>,
  filter: TotalFilter,
): RowsTotalFilter<V> | { problem: string } {
  const variable = rowsVariableNamed(field, filter.name)
  if (!variable)
    return {
      problem: `${field.name} has no variable ${filter.name}, and a filter reads only its variables.`,
    }
  if (variable.kind !== 'choice')
    return { problem: `A filter reads a choice, and ${variable.name} holds none.` }
  return {
    variable,
    values: filter.values.map((value) => (value === null ? null : fold(value))),
  }
}

/**
 * What `name`, the text between a formula's brackets, reads of `fields`' Rows fields: a total; a
 * problem (`{ problem }`, a name that names a Rows field and reads nothing of it); or null when it
 * names no Rows field, so it reads as any other name.
 *
 * - A variable reads only with Total on (OP22, test case 18); `Qty` always (OP41).
 * - A filter names a choice variable of the field, whatever else the object holds of the name (OP42).
 */
export function rowsTotalNamed<V extends RowsNamedVariable, F extends RowsNamedField<V>>(
  fields: readonly F[] | undefined,
  name: string,
): RowsTotalRef<V, F> | { problem: string } | null {
  if (!name.includes(ROWS_TOTAL_MARK) || !fields?.some((field) => field.kind === 'rows'))
    return null
  const read = parseTotalRead(name)
  if ('error' in read) {
    const held = rowsFieldOfHead(fields, name.split('|')[0])
    return held ? { problem: read.error } : null
  }
  const head = rowsFieldOfHead(fields, read.measure)
  if (!head) return null
  const { field, variableName } = head
  const filters: RowsTotalFilter<V>[] = []
  for (const filter of read.filters) {
    const held = filterOf<V>(field, filter)
    if ('problem' in held) return held
    filters.push(held)
  }
  if (fold(variableName) === fold(ROWS_QTY_NAME))
    return { field, variableId: ROWS_QTY_VARIABLE_ID, filters }
  const variable = rowsVariableNamed<V>(field, variableName)
  if (!variable) return { problem: `${field.name} has no variable ${variableName}.` }
  if (!variable.total)
    return {
      problem: `${field.name} ${ROWS_TOTAL_MARK} ${variable.name} has Total off, so it reads only inside a row.`,
    }
  if (variable.kind !== 'number' && variable.kind !== 'length')
    return { problem: `A total adds up numbers, and ${variable.name} holds none.` }
  return { field, variableId: variable.id, filters }
}

/**
 * What a row's `names` come to (OP22): the variables they reach through those variables' own formulas
 * (`formulasOf`), and the names no variable holds, which read the object. What cycles follow.
 */
export function rowsNamesReached<V extends RowsNamedVariable>(
  field: Pick<RowsNamedField<V>, 'variables'>,
  names: readonly string[],
  readsOf: (variable: V) => readonly string[],
): { variables: V[]; outer: string[] } {
  const variables: V[] = []
  const outer: string[] = []
  const seen = new Set<string>()
  const visit = (name: string) => {
    const key = fold(name)
    if (seen.has(key)) return
    seen.add(key)
    const local = rowsVariableNamed(field, name)
    if (!local) {
      outer.push(name)
      return
    }
    variables.push(local)
    readsOf(local).forEach(visit)
  }
  names.forEach(visit)
  return { variables, outer }
}

/** The Rows field among `fields` that holds a variable named `name`, for a problem's words. */
export function rowsFieldHolding<F extends RowsNamedField>(
  fields: readonly F[] | undefined,
  name: string,
): F | undefined {
  return fields?.find((field) => field.kind === 'rows' && !!rowsVariableNamed(field, name))
}

/** The words for a name that is a variable of `field`, read outside a row (test case 16). */
export const rowsVariableOutsideMessage = (
  field: Pick<RowsNamedField, 'name'>,
  name: string,
): string =>
  `[${name}] is a variable of ${field.name} and means nothing outside its rows. Outside, read [${rowsTotalName(field, name)}] with Total on.`

/** The words for a Rows field read by its bare name. */
export const rowsBareReadMessage = (field: Pick<RowsNamedField, 'name'>): string =>
  `${field.name} holds rows, so a formula reads its totals: [${rowsTotalName(field, ROWS_QTY_NAME)}].`
