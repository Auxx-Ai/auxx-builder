/**
 * A Rows field's names on the PDF side: its variables, the ids of its totals as measures, what its
 * formulas read of the object. Pure, read by both formula engines (`measure/rows-read.ts`), the
 * commands and the pickers. Nothing here knows what a table's rows mean. What a formula's bracket
 * names is `src/project-records/rows-names.ts`.
 */
import { formulaDependencies, parseFormula } from '../../formula/formula'
import {
  ROWS_QTY_NAME,
  ROWS_QTY_VARIABLE_ID,
  rowsNamesReached,
  rowsTotalName,
} from '../../project-records/rows-names'
import { FIELD_FORMULA_SYNTAX } from './condition-formula'
import {
  isFieldFormula,
  MEASURE_FIELD_PREFIX,
  type PdfField,
  type PdfFieldChoice,
  type PdfFieldRow,
  type PdfFieldValue,
  type PdfFieldValues,
  type PdfRowsVariable,
  REPEAT_FIELD_ID,
} from './field'

export {
  ROWS_QTY_NAME,
  ROWS_QTY_VARIABLE_ID,
  ROWS_TOTAL_MARK,
  rowsBareReadMessage,
  rowsFieldHolding,
  rowsTotalName,
  rowsTotalNamed,
  rowsVariableNamed,
  rowsVariableOutsideMessage,
} from '../../project-records/rows-names'

export { rowsVariableNameRefusal } from '../../project-records/rows-variable-edits'

/** What a filter of a total reads, on this side's variables. */
export type { RowsTotalFilter, RowsTotalRef } from '../../project-records/rows-names'

const fold = (name: string) => name.trim().toLowerCase()

/** Whether `field` is a Rows field. */
export const isRowsField = (field: Pick<PdfField, 'kind'>): boolean => field.kind === 'rows'

/** The variables of a Rows field; none for any other. */
export const rowsVariablesOf = (field: Pick<PdfField, 'variables'>): readonly PdfRowsVariable[] =>
  field.variables ?? []

/** The Rows fields of a list, in their order. */
export const rowsFieldsOf = (fields: readonly PdfField[] | undefined): PdfField[] =>
  (fields ?? []).filter(isRowsField).sort((a, b) => a.order - b.order)

/** The prefix of a total's id, a measure's (read-only, never set; `isMeasureFieldId`). */
const ROWS_TOTAL_PREFIX = `${MEASURE_FIELD_PREFIX}rows-total:`

/**
 * The measure `[Field · Variable]` of Rows field `fieldId`: `ROWS_QTY_VARIABLE_ID` for its Qty. Read
 * by `fieldValue` as any measure is, with origin `drawing`.
 */
export const rowsTotalFieldId = (fieldId: string, variableId: string): string =>
  `${ROWS_TOTAL_PREFIX}${fieldId}:${variableId}`

/**
 * The Rows field and variable of a `rowsTotalFieldId`; null for any other id. Field ids are the
 * document's (no colon), so the variable is what follows the first colon, as an edge length's choice.
 */
export function rowsTotalOfFieldId(id: string): { fieldId: string; variableId: string } | null {
  if (!id.startsWith(ROWS_TOTAL_PREFIX)) return null
  const rest = id.slice(ROWS_TOTAL_PREFIX.length)
  const at = rest.indexOf(':')
  return at < 0 ? null : { fieldId: rest.slice(0, at), variableId: rest.slice(at + 1) }
}

/** The definition of a total, as a measure's: read-only, of its variable's kind and quantity. */
export function rowsTotalDefinition(field: PdfField, variableId: string): PdfField | undefined {
  const id = rowsTotalFieldId(field.id, variableId)
  if (variableId === ROWS_QTY_VARIABLE_ID)
    return {
      id,
      name: rowsTotalName(field, ROWS_QTY_NAME),
      kind: 'number',
      quantity: 'count',
      order: -1,
    }
  const variable = rowsVariablesOf(field).find((entry) => entry.id === variableId)
  if (!variable || (variable.kind !== 'number' && variable.kind !== 'length')) return undefined
  return {
    id,
    name: rowsTotalName(field, variable.name),
    kind: variable.kind,
    ...(variable.quantity ? { quantity: variable.quantity } : {}),
    ...(variable.unit ? { unit: variable.unit } : {}),
    // A plain number reads as what its formula works out to (PO33), as a field's does.
    ...(variable.default?.kind === 'formula' ? { default: variable.default } : {}),
    order: -1,
  }
}

/** `[Field · Variable]` of every total a Rows field gives, Qty first (OP41). */
export function rowsTotalsOfField(
  field: PdfField,
): readonly { variableId: string; name: string; definition: PdfField }[] {
  const qty = rowsTotalDefinition(field, ROWS_QTY_VARIABLE_ID)!
  return [
    { variableId: ROWS_QTY_VARIABLE_ID, name: qty.name, definition: qty },
    ...rowsVariablesOf(field).flatMap((variable) => {
      const definition = variable.total ? rowsTotalDefinition(field, variable.id) : undefined
      return definition ? [{ variableId: variable.id, name: definition.name, definition }] : []
    }),
  ]
}

/** The names formula `text` reads; none when it does not parse. */
function namesOfText(text: string): string[] {
  const parsed = parseFormula(text, FIELD_FORMULA_SYNTAX)
  return parsed.ok ? formulaDependencies(parsed.ast) : []
}

/** The formulas a row can run for `variable`: its default's and what its field's choices bring it. */
function formulasOfVariable(field: PdfField, variable: PdfRowsVariable): string[] {
  const out: string[] = variable.default?.kind === 'formula' ? [variable.default.text] : []
  for (const other of rowsVariablesOf(field))
    for (const choice of other.choices ?? []) {
      const brought = choice.brings?.[variable.id]
      if (isFieldFormula(brought)) out.push(brought.text)
    }
  return out
}

/**
 * What a row's `names` come to: the variables they reach through the variables' own formulas, and the
 * names no variable holds, which read the object (OP22). What cycles and a split by zones follow.
 */
export function rowsNamesRead(
  field: PdfField,
  names: readonly string[],
): { variables: PdfRowsVariable[]; outer: string[] } {
  return rowsNamesReached<PdfRowsVariable>(field, names, (variable) =>
    formulasOfVariable(field, variable).flatMap(namesOfText),
  )
}

/** The names of the object total `variableId` reads, through every variable it reaches. */
export function rowsTotalOuterNames(field: PdfField, variableId: string): string[] {
  const variable = rowsVariablesOf(field).find((entry) => entry.id === variableId)
  return variable ? rowsNamesRead(field, [variable.name]).outer : []
}

/** The choice of `variable` named `name`. */
export const rowsChoiceNamed = (
  variable: Pick<PdfRowsVariable, 'choices'>,
  name: string,
): PdfFieldChoice | undefined =>
  variable.choices?.find((choice) => fold(choice.name) === fold(name))

/**
 * `rows` as `variables` hold them: a row stays, keeping its id; each value that no longer fits its
 * variable goes, and a choice takes the variable's spelling. Repeat (a row's Qty) stays. The same list
 * when nothing changes.
 */
export function fittedFieldRows(
  variables: readonly PdfRowsVariable[],
  rows: readonly PdfFieldRow[],
): PdfFieldRow[] {
  const fitted = (variable: PdfRowsVariable, held: PdfFieldValue): PdfFieldValue | undefined => {
    switch (variable.kind) {
      case 'number':
      case 'length':
        return typeof held === 'number' && Number.isFinite(held) ? held : undefined
      case 'boolean':
        return typeof held === 'boolean' ? held : undefined
      case 'choice':
        return typeof held === 'string' ? rowsChoiceNamed(variable, held)?.name : undefined
    }
  }
  return rows.map((row) => {
    const values: PdfFieldValues = {}
    for (const [id, held] of Object.entries(row.values)) {
      if (id === REPEAT_FIELD_ID) {
        if (typeof held === 'number') values[id] = held
        continue
      }
      const variable = variables.find((entry) => entry.id === id)
      const kept = variable && fitted(variable, held)
      if (kept !== undefined) values[id] = kept
    }
    return { id: row.id, values }
  })
}

/** Rows as new rows: their values kept, each a new id (a paste, OP29). */
export const copiedFieldRows = (rows: readonly PdfFieldRow[], newId: () => string): PdfFieldRow[] =>
  rows.map((row) => ({ id: newId(), values: structuredClone(row.values) }))
