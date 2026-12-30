/**
 * What a field's formula may read, for the shared `FormulaField`: the fields of the context plus
 * the measures of its drawing kind, never the field itself, and the matching `check`. One helper
 * for the condition dialog, the Fields dialog, the zone's rows and what a choice brings. Pass
 * `FIELD_FORMULA_SYNTAX` to the field and `functions="core"`.
 *
 * A zone's picker lists no measures for setting values (`fieldsInContext`), but its formulas read
 * them, so `target: 'zone'` reads as objects over every family and kind here.
 */
import { isLevelValueName } from '../../project-records/fixed-fields'
import { parseFormula, scanFormula } from '../../formula/formula'
import { lengthPowerOfUnit } from '../../formula/formula-units'
import { rowsVariableHidesMessage } from '../../project-records/rows-variable-edits'
import type { FormulaFieldProblem, FormulaToken } from '../../ui/formula-field/formula-field-model'
import { FIELD_FORMULA_SYNTAX } from '../model/condition-formula'
import type { PdfDocument } from '../model/document'
import {
  DRAWN_AS_FIELD,
  isBuiltInFieldId,
  MEASURE_FIELD_PREFIX,
  type PdfField,
  type PdfFieldContext,
  type PdfRowsVariable,
} from '../model/field'
import { rowsFieldsOf, rowsTotalNamed, rowsTotalsOfField } from '../model/rows-field'
import { fieldNameKey, fieldsInContext, projectFieldsOf } from './field-list'
import {
  fieldFormulaRefusal,
  fieldFormulaUnitCheck,
  isTagReadName,
  rowsReadProblem,
  rowsVariableFormulaRefusal,
} from './field-values'
import { isHoleValueMeasureName } from '../../project-records/hole-measures'
import {
  readsZeroMessage,
  unknownFormulaNameMessage,
} from '../../project-records/formula-read-kinds'
import { TAG_READ_HINT, tagReadEntries, tagReadRef } from '../../project-records/tag-reads'
import { isRealMeasureName, isSizeName, measureOutsideKind } from '../measure/condition-formulas'

export { FIELD_FORMULA_SYNTAX }

const FIELDS_GROUP = 'Fields'
const TAGS_GROUP = 'Tags'
const BUILT_IN_GROUP = 'Built in'

/** The context a formula reads in: measures on; a zone reads what any object may. */
const readContext = (context: PdfFieldContext): PdfFieldContext =>
  context.target === 'zone'
    ? { familyIds: [], kinds: [], target: 'objects', measures: true }
    : { ...context, measures: true }

/** OP12: the totals of the Rows fields among `fields`, grouped under each field's name. */
const totalTokensOf = (fields: readonly PdfField[]): FormulaToken[] =>
  rowsFieldsOf([...fields]).flatMap((rows) =>
    rowsTotalsOfField(rows).map(({ definition }) => ({
      kind: 'field' as const,
      id: definition.id,
      name: definition.name,
      group: rows.name,
      ...(definition.unit ? { unit: definition.unit } : {}),
    })),
  )

const tokenOf = (field: PdfField): FormulaToken => ({
  kind: 'field',
  id: field.id,
  name: field.name,
  group: isBuiltInFieldId(field.id) ? BUILT_IN_GROUP : FIELDS_GROUP,
  ...(field.unit ? { unit: field.unit } : {}),
})

/** HF9: in a hole's formula these two are that hole's, so they are offered there. */
const HOLE_OWN_TOKENS: readonly FormulaToken[] = (['Hole area', 'Hole perimeter'] as const).map(
  (name) => ({
    kind: 'field',
    id: `${MEASURE_FIELD_PREFIX}${name}`,
    name,
    group: BUILT_IN_GROUP,
  }),
)

/** `FormulaField`'s tokens: the context's fields and measures, without `excludeFieldId` (F25). */
export function fieldFormulaTokens(
  document: Pick<PdfDocument, 'records'>,
  context: PdfFieldContext,
  excludeFieldId?: string,
): FormulaToken[] {
  // HF9: a hole's formula reads the object's names and the other holes fields, and no total by value.
  if (context.target === 'holes')
    return [
      ...fieldFormulaTokens(document, { ...context, target: 'objects' }, excludeFieldId).filter(
        (token) => !isHoleValueMeasureName(token.name),
      ),
      ...HOLE_OWN_TOKENS,
      ...fieldsInContext(document, { ...context, measures: false })
        .filter((field) => field.id !== excludeFieldId)
        .map(tokenOf),
    ]
  const fields = fieldsInContext(document, readContext(context))
  const tokens = fields
    // A Rows field is read by its totals, not by its name (OP12).
    .filter((field) => field.id !== excludeFieldId && field.kind !== 'rows')
    .map(tokenOf)
  // Built in first, then the project's: the picker's groups go in the order first met. WE28: a tag of
  // a tags field on objects, 1 or 0, before them all (mockup, cases, screen A).
  const tags =
    context.target === 'edges'
      ? []
      : tagReadEntries(
          fields.filter((field) => field.id !== excludeFieldId && !isBuiltInFieldId(field.id)),
        ).map(
          (entry): FormulaToken => ({
            kind: 'field',
            id: `tag:${entry.fieldId}:${entry.choiceId}`,
            name: entry.name,
            group: TAGS_GROUP,
            unit: TAG_READ_HINT,
          }),
        )
  return [
    ...tags,
    ...tokens.filter((token) => token.group === BUILT_IN_GROUP),
    // F48: what the part is drawn as, per part: `select([Drawn as], "linear", [Length], [Perimeter])`.
    ...(tokens.some((token) => token.name === DRAWN_AS_FIELD.name)
      ? []
      : [tokenOf(DRAWN_AS_FIELD)]),
    ...tokens.filter((token) => token.group === FIELDS_GROUP),
    ...totalTokensOf(fields),
  ]
}

/**
 * The tokens of a formula of variable `variableId` of Rows field `fieldId`, for `FormulaField`: its
 * field's other variables under the field's name, first (OP22), then what the object offers, without
 * what a variable hides (OP44, `rowsVariableHides` says so).
 */
export function rowVariableFormulaTokens(
  document: Pick<PdfDocument, 'records'>,
  context: PdfFieldContext,
  fieldId: string,
  variableId?: string,
): FormulaToken[] {
  const rows = projectFieldsOf(document).find((field) => field.id === fieldId)
  const variables = rows?.variables ?? []
  const local = new Set(variables.map((variable) => fieldNameKey(variable.name)))
  return [
    ...variables
      .filter((variable) => variable.id !== variableId)
      .map(
        (variable): FormulaToken => ({
          kind: 'field',
          id: variable.id,
          name: variable.name,
          group: rows!.name,
          ...(variable.unit ? { unit: variable.unit } : {}),
        }),
      ),
    ...fieldFormulaTokens(document, context).filter(
      (token) => !local.has(fieldNameKey(token.name)),
    ),
  ]
}

/**
 * What a variable's name hides of the object inside its rows, for the editor to say (OP22, OP44): the
 * words, or null when it hides nothing. No syntax reaches what is hidden.
 */
export function rowsVariableHides(
  document: Pick<PdfDocument, 'records'>,
  context: PdfFieldContext,
  name: string,
): string | null {
  const key = fieldNameKey(name)
  const hidden = fieldsInContext(document, readContext(context)).some(
    (field) => field.kind !== 'rows' && fieldNameKey(field.name) === key,
  )
  if (!hidden && !isRealMeasureName(name) && !isSizeName(name) && !isLevelValueName(name))
    return null
  return rowsVariableHidesMessage(name)
}

/**
 * `FormulaField`'s `check` for a formula of variable `variableId` of Rows field `fieldId`
 * (`rowsVariableFormulaRefusal`): a name its rows read first, the rest as `fieldFormulaCheck` has them.
 */
export function rowVariableFormulaCheck(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
  variableId: string,
  options?: { typeId?: string },
): (text: string) => FormulaFieldProblem[] {
  return (text) => {
    if (!text.trim()) return []
    const parsed = parseFormula(text, FIELD_FORMULA_SYNTAX)
    if (!parsed.ok) return [{ message: parsed.error, from: parsed.from, to: parsed.to }]
    const refusal = rowsVariableFormulaRefusal(document, fieldId, variableId, text, options?.typeId)
    return refusal ? [{ message: refusal }] : []
  }
}

const QUANTITY_NAMES: Readonly<Record<number, string>> = {
  1: 'a length',
  2: 'an area',
  3: 'a volume',
}

/** The power of length a held value of `field` is in: mm 1, mm² 2, mm³ 3, a plain number 0. */
function lengthPowerOf(field: PdfField): number | null {
  if (field.kind === 'length') return 1
  if (field.kind !== 'number') return null
  if (field.quantity === 'length') return 1
  if (field.quantity === 'area') return 2
  return field.quantity === 'volume' ? 3 : 0
}

export interface FieldFormulaCheckOptions {
  /** The condition a default is on: its defaults decide the cycles (`fieldFormulaRefusal`). */
  typeId?: string
  /** A zone's or a brought formula, or the project-wide dialog: cycles through every default. */
  everywhere?: boolean
}

/**
 * `FormulaField`'s `check` for `fieldFormulaTokens`: errors for what cannot be saved (a parse error,
 * the field reading itself, a name that is nothing, a field that takes no formula, a cycle or a
 * literal none of its choices, `fieldFormulaRefusal`; quantities of two kinds or a bare number beside
 * a quantity, PO32, PO35, which also marks a saved formula that could not be upgraded), and a warning for a field that exists but the
 * context's family or kind cannot supply (F24, the project-wide Fields dialog) or a measured result
 * the field's unit does not fit (F25): an area in a field whose unit is a volume or a label. A field
 * with no unit takes the formula's.
 */
export function fieldFormulaCheck(
  document: Pick<PdfDocument, 'records'>,
  context: PdfFieldContext,
  excludeFieldId?: string,
  options?: FieldFormulaCheckOptions,
): (text: string) => FormulaFieldProblem[] {
  const offered = new Set(
    fieldsInContext(document, readContext(context)).map((field) => fieldNameKey(field.name)),
  )
  // HF9: a hole's formula reads the object as well.
  if (context.target === 'holes')
    for (const field of fieldsInContext(document, readContext({ ...context, target: 'objects' })))
      offered.add(fieldNameKey(field.name))
  const everyMeasure = fieldsInContext(document, {
    familyIds: [],
    kinds: [],
    target: 'objects',
    measures: true,
  })
  const known = new Set(
    [...projectFieldsOf(document), ...everyMeasure].map((field) => fieldNameKey(field.name)),
  )
  const own = projectFieldsOf(document).find((field) => field.id === excludeFieldId)
  const rowFields = projectFieldsOf(document)
  const offeredFields = fieldsInContext(document, readContext(context))
  // A near miss is matched against what this context offers, and its tag reads.
  const unknownName = (name: string) =>
    unknownFormulaNameMessage(
      name,
      [
        ...offeredFields.filter((field) => field.id !== excludeFieldId).map((field) => field.name),
        ...tagReadEntries(offeredFields).map((entry) => entry.name),
      ],
      'here',
    )
  // The context's kinds that cannot have a measure: it reads 0 there.
  const zeroKinds = (name: string) => context.kinds.filter((kind) => measureOutsideKind(name, kind))
  return (text) => {
    if (!text.trim()) return []
    const problems: FormulaFieldProblem[] = []
    const parsed = parseFormula(text, FIELD_FORMULA_SYNTAX)
    if (!parsed.ok) return [{ message: parsed.error, from: parsed.from, to: parsed.to }]
    for (const token of scanFormula(text, FIELD_FORMULA_SYNTAX)) {
      if (token.kind !== 'name' || token.name === undefined) continue
      const key = fieldNameKey(token.name)
      const at = { from: token.from, to: token.to }
      // OP12: a total, a Rows field by its bare name, a variable by its own (test cases 16 and 18).
      const problem = rowsReadProblem(rowFields, token.name)
      if (problem) {
        problems.push({ message: problem, ...at })
        continue
      }
      const total = rowsTotalNamed<PdfRowsVariable, PdfField>(rowFields, token.name)
      if (total && !('problem' in total)) {
        if (!offered.has(fieldNameKey(total.field.name)))
          problems.push({
            message: `This family or kind has no [${total.field.name}].`,
            level: 'warning',
            ...at,
          })
        continue
      }
      // WE28: a tag read, where no field holds the name; its field may not reach this family.
      if (!known.has(key) && isTagReadName(document, token.name)) {
        const tag = tagReadRef(rowFields, token.name)
        if (tag && !offered.has(fieldNameKey(tag.field.name)))
          problems.push({
            message: `This family or kind has no [${tag.field.name}]: it reads 0 here.`,
            level: 'warning',
            ...at,
          })
        continue
      }
      if (own && key === fieldNameKey(own.name))
        problems.push({ message: `${own.name} reads itself.`, ...at })
      else if (
        !known.has(key) &&
        !isRealMeasureName(token.name) &&
        !isSizeName(token.name) &&
        !isLevelValueName(token.name) &&
        !isHoleValueMeasureName(token.name)
      )
        problems.push({ message: unknownName(token.name), ...at })
      else if (zeroKinds(token.name).length && !rowFields.some((f) => fieldNameKey(f.name) === key))
        problems.push({
          message: readsZeroMessage(token.name.trim(), zeroKinds(token.name)),
          level: 'warning',
          ...at,
        })
      else if (known.has(key) && !offered.has(key))
        problems.push({
          message: `This family or kind has no [${token.name}].`,
          level: 'warning',
          ...at,
        })
    }
    if (problems.some((problem) => problem.level !== 'warning')) return problems
    const units = fieldFormulaUnitCheck(document, text, options?.typeId, excludeFieldId)
    if (excludeFieldId) {
      const refusal = fieldFormulaRefusal(document, excludeFieldId, text, options?.typeId, {
        everywhere: options?.everywhere,
      })
      if (refusal) problems.push({ message: refusal })
    } else if (units && !units.ok) problems.push({ message: units.error })
    // A number with no unit reads as what its formula works out to (PO33): nothing to fit.
    const plain = own?.kind === 'number' && !own.quantity && !own.unit
    // WE29: a work item converts to its unit, and its own check refuses another dimension.
    const fits = own && !plain && !own.workItem ? lengthPowerOf(own) : null
    const gives =
      fits === null || !units || !units.ok || units.unit === 'unknown'
        ? null
        : lengthPowerOfUnit(units.unit)
    if (own && gives !== null && gives !== fits && QUANTITY_NAMES[gives])
      problems.push({
        message: `This gives ${QUANTITY_NAMES[gives]}, which ${own.name}’s unit does not fit: choose its Unit, or divide by 1 ft² for a plain number.`,
        level: 'warning',
      })
    return problems
  }
}
