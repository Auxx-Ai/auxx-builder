/**
 * Validation of takeoff fields (schema 75, `field.ts`): the project's list (`records.fields`) and
 * every value and default that names a field. A document with any error is refused as a whole, as
 * every other record.
 *
 * - **The list:** ids of their own (never a built-in's), names unique case-insensitive and never a
 *   measure's or Repeat's, a known kind; a choice field's choices with ids and names of their own,
 *   their Used by, swatch, pattern and what they bring; the settings each kind may save
 *   (`quantity` and `unit` for numbers, `choices`, `several`, `byView` and `splitRows` for
 *   choices), Used by as folder ids, the default of the field's kind.
 * - **Formulas on places** (F24): a zone's value and what a choice brings may be a formula, never of
 *   a field that takes none (`fieldFormulaBlock`). A value left on a read-only field (F23; a sheet
 *   the cascade has not reached, a book update) is ignored by the resolver and refuses nothing here.
 * - **Values** (`fieldValueRefusal`): a number, a length of zero or more (any length on Offset, TP5), yes/no, a choice by its
 *   name (not blank). A field with several values (F11) takes a list of names, each once, by hand
 *   and on an edge; a zone and a default give one value. Against the list, a value by hand, on a
 *   count item or on an edge of a choice field with choices is one of them (by name,
 *   case-insensitive), as a zone's is (`zoneFieldValueErrors`): a picker adds a typed value to the
 *   field before it sets it.
 * - **References** (`fieldReferenceErrors`): values by hand on objects, count item groups and edges,
 *   a zone's `zoneFields`, a condition's and a family's `fieldDefaults` and `fieldZoneOptOut`, a
 *   folder's `hiddenFields` and what the drawing reads (`drawFrom`) name fields of the list (or
 *   Repeat, a built-in, F18); a zone holds at least one value, none of a field the drawing reads
 *   (F8); an object or a zone only fields that apply to objects, an edge only fields that apply to
 *   edges (U3). A Markups List column of a zone (`zone:<id>`) names a field.
 *
 * Shapes on a single markup (a clipboard's, a tool's) are checked with the markup
 * (`isFieldValueRecord`), the rest here against the list.
 */
import {
  fieldAllowsNegative,
  LEVELS_FIELD_ID,
  LEVEL_DEDUCT_NAME,
  LEVEL_HAS_DEDUCT_NAME,
  LEVEL_HEIGHT_NAME,
} from '../../project-records/fixed-fields'
import { choiceLevelErrors } from '../../persistence/project-levels-field'
import { isSetDiscipline } from '../../persistence/set-disciplines'
import {
  isFiniteNumber,
  isNonBlankText,
  isOneOf,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../../model/validation'
import {
  fieldOnObjects,
  holeFieldRefusal,
  fieldFormulaBlock,
  isBuiltInFieldId,
  isFieldFormula,
  PROTECTED_MEASURE_FIELD_NAMES,
  PDF_FIELD_KINDS,
  PDF_FIELD_SEVERAL_MODES,
  PDF_ROWS_VARIABLE_KINDS,
  type PdfField,
  type PdfFieldChoice,
  type PdfFieldWorkItem,
  type PdfRowsVariable,
  REPEAT_FIELD,
  REPEAT_FIELD_ID,
} from './field'
import { rowsVariableNameRefusal } from './rows-field'
import { segmentFieldRefusal } from './linear-segments'
import { fillPatternErrors, isMarkupColor } from './markup-validation'
import { PDF_FORMULA_QUANTITIES } from './measurement-type'
import { PDF_VIEW_TAGS, PDF_VIEW_VALUE_LIMIT, zoneColumnSetIdOf } from './zone'
import { templateLinkErrors } from './zone-validation'

const FIELD_KEYS = keysOf<PdfField>()([
  'id',
  'name',
  'kind',
  'order',
  'quantity',
  'unit',
  'choices',
  'several',
  'appliesTo',
  'drawingReads',
  'readOnly',
  'canVary',
  'splitRows',
  'usedBy',
  'default',
  'required',
  'byView',
  'templateLink',
  'variables',
  'workItem',
])
const WORK_ITEM_KEYS = keysOf<PdfFieldWorkItem>()(['pricedBy', 'splitLinesBy', 'costUnder'])
const PRICED_BY_KEYS = keysOf<NonNullable<PdfFieldWorkItem['pricedBy']>>()([
  'kind',
  'bookId',
  'recordId',
  'name',
])
const COST_UNDER_KEYS = keysOf<NonNullable<PdfFieldWorkItem['costUnder']>>()(['field', 'hosts'])
const VARIABLE_KEYS = keysOf<PdfRowsVariable>()([
  'id',
  'name',
  'kind',
  'quantity',
  'unit',
  'choices',
  'default',
  'readOnly',
  'showInRow',
  'total',
  'templateId',
])
const CHOICE_KEYS = keysOf<PdfFieldChoice>()([
  'id',
  'name',
  'level',
  'color',
  'fillPattern',
  'usedBy',
  'brings',
  'templateId',
])
const APPLIES_TO = ['objects', 'edges', 'both', 'holes'] as const

const nameKey = (name: string) => name.trim().toLowerCase()
const unsupported = (where: string, value: Record<string, unknown>, allowed: readonly string[]) =>
  unsupportedKeys(value, allowed).map((key) => `${where} has an unsupported field "${key}".`)
const lower = (text: string) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`

/**
 * What the old takeoff model saved (categories, inputs, Formulas, edge tags, a zone's sets),
 * refused at schema 75 and after (owner decision 3 of the second batch): only the fields upgrade
 * (`fields-upgrade.ts`) reads them. By holder.
 */
export const OLD_MODEL_KEYS = {
  condition: [
    'categoryDefaults',
    'zoneOptOut',
    'inputFields',
    'formulas',
    'ownInputFields',
    'inputDefaults',
    'ownFormulas',
  ],
  family: ['categoryDefaults', 'inputFields', 'formulas'],
  /** A markup's and a count item group's values by hand. */
  values: ['categories', 'moreCategories', 'inputValues'],
  vertex: ['edgeTags'],
  zone: ['categories', 'values'],
  records: ['zoneSets'],
} as const satisfies Record<string, readonly string[]>

/** The error of `holder` saving any of the old model's `keys` (`OLD_MODEL_KEYS`); empty when not. */
export function oldModelErrors(
  holder: Record<string, unknown>,
  keys: readonly string[],
  where: string,
): string[] {
  const held = keys.filter((key) => holder[key] !== undefined)
  if (!held.length) return []
  return [
    `${where} saves ${held.map((key) => `"${key}"`).join(', ')} of the old takeoff model: ` +
      'its values are fields now (schema 75).',
  ]
}

/** The names no project field may take: the measures' and Repeat's (F3, F18). */
export const BUILT_IN_FIELD_NAME_KEYS: ReadonlySet<string> = new Set(
  [
    ...PROTECTED_MEASURE_FIELD_NAMES,
    REPEAT_FIELD.name,
    // PLV17: read-only values of a copy's level, which no field may stand in for.
    LEVEL_HEIGHT_NAME,
    LEVEL_DEDUCT_NAME,
    LEVEL_HAS_DEDUCT_NAME,
  ].map(nameKey),
)

/**
 * `name` for a field that comes from outside (a template, a paste, the agent, a cost book): one that
 * is a measure's or Repeat's (refused on the list, F3, F18) is numbered as the OST import numbers
 * it, "Area (2)", "Area (3)"…, the first not in `taken` (name keys, `trim().toLowerCase()`). Any
 * other name comes back as it is: each path settles its other clashes its own way.
 */
export function clearOfBuiltInName(name: string, taken: ReadonlySet<string> = new Set()): string {
  const tidy = name.trim()
  if (!BUILT_IN_FIELD_NAME_KEYS.has(nameKey(tidy))) return name
  for (let n = 2; ; n++) {
    const next = `${tidy} (${n})`
    if (!BUILT_IN_FIELD_NAME_KEYS.has(nameKey(next)) && !taken.has(nameKey(next))) return next
  }
}

/** A field's shape as values are checked against it. */
export type CheckedField = Pick<PdfField, 'id' | 'name' | 'kind'> &
  Partial<
    Pick<
      PdfField,
      | 'several'
      | 'appliesTo'
      | 'drawingReads'
      | 'readOnly'
      | 'choices'
      | 'templateLink'
      | 'variables'
    >
  >

/** Folder ids, each once (Used by, U1 and U2; an id may name no folder, as a set's `usedBy`). */
const isIdList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(isSafeId) && new Set(value).size === value.length

/** A list of choice names, at least one, none blank, each once (`categoryKey`). */
const isNameList = (value: unknown): value is string[] => {
  if (!Array.isArray(value) || !value.length) return false
  if (!value.every((name) => isNonBlankText(name))) return false
  return new Set(value.map((name: string) => nameKey(name))).size === value.length
}

/** A value a row can hold (OP20): as a field's, but never rows. */
const isRowValue = (value: unknown): boolean =>
  isFiniteNumber(value) || isNonBlankText(value) || typeof value === 'boolean'

/** A list of rows (OP20), maybe empty ("no rows", OP33): each an id of its own and its values. */
const isRowsList = (value: unknown): boolean => {
  if (!Array.isArray(value) || !value.every(isPlainObject)) return false
  const ids = new Set<unknown>()
  return value.every((row) => {
    if (!isSafeId(row.id) || ids.has(row.id) || unsupportedKeys(row, ['id', 'values']).length)
      return false
    ids.add(row.id)
    return (
      isPlainObject(row.values) &&
      Object.entries(row.values).every(([id, held]) => isSafeId(id) && isRowValue(held))
    )
  })
}

/** Whether `value` has a field value's shape (`PdfFieldValue`), whatever its field. */
export const isFieldValue = (value: unknown): boolean =>
  isFiniteNumber(value) ||
  isNonBlankText(value) ||
  typeof value === 'boolean' ||
  isNameList(value) ||
  isRowsList(value)

/** Whether `value` is values by field id (`PdfFieldValues`), at least one. */
export const isFieldValueRecord = (value: unknown): boolean =>
  isPlainObject(value) &&
  Object.keys(value).length > 0 &&
  Object.entries(value).every(([id, entry]) => isSafeId(id) && isFieldValue(entry))

/** Whether `value` is a formula as a place saves it (`PdfFieldFormula`): kind and text, not blank. */
const isFormulaShape = (value: unknown): boolean =>
  isPlainObject(value) &&
  value.kind === 'formula' &&
  isNonBlankText(value.text) &&
  !unsupportedKeys(value, ['kind', 'text']).length

/** Whether `value` is what a zone gives or a choice brings, by field id, at least one (F24). */
export const isFieldPlaceValueRecord = (value: unknown): boolean =>
  isPlainObject(value) &&
  Object.keys(value).length > 0 &&
  Object.entries(value).every(
    ([id, entry]) => isSafeId(id) && (isFieldValue(entry) || isFormulaShape(entry)),
  )

/**
 * Why `value` cannot be a value of `field`; null when it can. `list`: a value by hand or on an
 * edge, where a field with several values takes the names (F11); a zone's and a default's are one.
 */
export function fieldValueRefusal(
  field: CheckedField,
  value: unknown,
  list = false,
): string | null {
  switch (field.kind) {
    case 'rows':
      return rowsValueRefusal(field, value)
    case 'number':
      return isFiniteNumber(value) ? null : `${field.name} needs a number.`
    case 'length':
      if (fieldAllowsNegative(field))
        return isFiniteNumber(value) ? null : `${field.name} needs a length.`
      return isFiniteNumber(value) && value >= 0
        ? null
        : `${field.name} needs a length of zero or more.`
    case 'boolean':
      return typeof value === 'boolean' ? null : `${field.name} needs yes or no.`
    case 'choice':
      if (isNonBlankText(value)) return null
      if (list && field.several !== undefined && isNameList(value)) return null
      return field.several !== undefined && list
        ? `${field.name} needs its values by name, each once.`
        : `${field.name} needs one of its choices by name.`
  }
}

/**
 * Why `value` cannot be rows of Rows field `field` (OP20): each row an id of its own and values of its
 * variables, or Repeat for its quantity (OP23, OP46); an empty list says "no rows" (OP33).
 */
export function rowsValueRefusal(field: CheckedField, value: unknown): string | null {
  if (!isRowsList(value)) return `${field.name} needs its rows, each with an id of its own.`
  for (const row of value as { values: Record<string, unknown> }[])
    for (const [id, held] of Object.entries(row.values)) {
      if (id === REPEAT_FIELD_ID) {
        if (!isFiniteNumber(held)) return `A row's Qty in ${field.name} needs a number.`
        continue
      }
      const variable = field.variables?.find((entry) => entry.id === id)
      if (!variable) return `A row of ${field.name} has a value of an unknown variable "${id}".`
      const refusal = fieldValueRefusal(variable, held)
      if (refusal) return refusal
      const missing = choiceNamesMissing(variable, held)
      if (missing.length)
        return `A row of ${field.name} gives ${variable.name} "${missing[0].trim()}", which is not one of its choices.`
    }
  return null
}

/** The errors of a Rows field's variables (OP21, OP25, OP41), and what its choices bring. */
function variablesErrors(list: unknown, at: string, fieldName: unknown): string[] {
  if (list === undefined) return []
  if (!Array.isArray(list)) return [`${at} needs its variables as a list.`]
  const errors: string[] = []
  const ids = new Set<string>()
  const seen: PdfRowsVariable[] = []
  list.forEach((variable: unknown, index) => {
    const which = `Variable ${index + 1} of ${lower(at)}`
    if (!isPlainObject(variable)) {
      errors.push(`${which} must be an object.`)
      return
    }
    errors.push(...unsupported(which, variable, VARIABLE_KEYS))
    if (!isSafeId(variable.id) || variable.id === REPEAT_FIELD_ID || ids.has(variable.id))
      errors.push(`${which} needs an id of its own.`)
    else ids.add(variable.id)
    if (!isNonBlankText(variable.name)) errors.push(`${which} needs a name.`)
    else {
      const refusal = rowsVariableNameRefusal(
        { name: String(fieldName), variables: seen },
        variable.name,
      )
      if (refusal) errors.push(`${which}: ${refusal}`)
    }
    if (!isOneOf(PDF_ROWS_VARIABLE_KINDS, variable.kind)) {
      errors.push(`${which} needs a choice, number, length or yes/no kind.`)
      return
    }
    const { kind } = variable
    if (
      variable.quantity !== undefined &&
      (kind !== 'number' || !isOneOf(PDF_FORMULA_QUANTITIES, variable.quantity))
    )
      errors.push(`${which} saves what it measures on a number only.`)
    if (variable.unit !== undefined && (kind !== 'number' || !isNonBlankText(variable.unit)))
      errors.push(`${which} saves a unit on a number only, not blank.`)
    if (variable.choices !== undefined) {
      if (kind !== 'choice') errors.push(`${which} of kind ${kind} saves no choices.`)
      else errors.push(...choiceErrors(variable.choices, which))
    }
    for (const key of ['readOnly', 'showInRow', 'total'] as const)
      if (variable[key] !== undefined && variable[key] !== true)
        errors.push(`${which} saves ${key} as true, or not at all.`)
    if (variable.total !== undefined && kind !== 'number' && kind !== 'length')
      errors.push(`${which} adds up only as a number or a length.`)
    if (variable.templateId !== undefined && !isSafeId(variable.templateId))
      errors.push(`${which} needs a valid template id or none.`)
    if (variable.default !== undefined) {
      const refusal = fieldDefaultRefusal(
        { id: String(variable.id), name: String(variable.name), kind },
        variable.default,
      )
      if (refusal) errors.push(`${which}: ${refusal}`)
    }
    seen.push(variable as unknown as PdfRowsVariable)
  })
  if (errors.length) return errors
  // What a choice brings names a variable of the field or the row's Repeat, with a value that fits.
  const variables = list as PdfRowsVariable[]
  for (const variable of variables)
    for (const choice of variable.choices ?? [])
      for (const [id, value] of Object.entries(choice.brings ?? {})) {
        const where = `The choice "${choice.name}" of "${variable.name}"`
        const target: (CheckedField & Pick<PdfField, 'templateLink'>) | undefined =
          id === REPEAT_FIELD_ID ? REPEAT_FIELD : variables.find((entry) => entry.id === id)
        if (!target) {
          errors.push(`${where} brings a value of an unknown variable "${id}".`)
          continue
        }
        const refusal = isFieldFormula(value)
          ? fieldFormulaBlock(target)
          : fieldValueRefusal(target, value)
        if (refusal) errors.push(`${where}: ${refusal}`)
      }
  return errors
}

/** Why `value` cannot be a default of `field` (F4): a constant of its kind or a formula's text. */
export function fieldDefaultRefusal(field: CheckedField, value: unknown): string | null {
  if (!isPlainObject(value)) return `The default of ${field.name} must be a constant or a formula.`
  // OP20: a Rows field's default is its rows.
  if (value.kind === 'formula' && field.kind === 'rows') return fieldFormulaBlock(field)
  if (value.kind === 'formula')
    return unsupportedKeys(value, ['kind', 'text']).length === 0 && isNonBlankText(value.text)
      ? null
      : `The default of ${field.name} needs its formula's text.`
  if (value.kind === 'constant') {
    if (unsupportedKeys(value, ['kind', 'value']).length)
      return `The default of ${field.name} has an unsupported field.`
    const refusal = fieldValueRefusal(field, value.value)
    return refusal ? `The default of ${field.name}: ${refusal}` : null
  }
  return `The default of ${field.name} must be a constant or a formula.`
}

/** The errors of a choice field's values by view (as a set's `byView`). */
function byViewErrors(byView: unknown, at: string): string[] {
  if (!isPlainObject(byView) || unsupportedKeys(byView, ['tag', 'views']).length)
    return [`${at} needs its values by view as a tag and views.`]
  const errors: string[] = []
  if (!isOneOf(PDF_VIEW_TAGS, byView.tag))
    errors.push(`${at} takes values by a level, aspect or discipline.`)
  const views = byView.views
  if (
    !Array.isArray(views) ||
    views.length > PDF_VIEW_VALUE_LIMIT ||
    !views.every(
      (view) =>
        isPlainObject(view) &&
        !unsupportedKeys(view, ['pageId', 'box', 'name', 'names', 'discipline']).length &&
        isSafeId(view.pageId) &&
        isNonBlankText(view.name) &&
        // PLV7, PLV12: a typical plan's whole list, its name the first, and the sheet's discipline.
        (view.names === undefined ||
          (Array.isArray(view.names) &&
            view.names.length > 0 &&
            view.names[0] === view.name &&
            view.names.every(isNonBlankText))) &&
        (view.discipline === undefined || isSetDiscipline(view.discipline)) &&
        (view.box === undefined ||
          (isPlainObject(view.box) &&
            !unsupportedKeys(view.box, ['minX', 'minY', 'maxX', 'maxY']).length &&
            ['minX', 'minY', 'maxX', 'maxY'].every((key) =>
              isFiniteNumber((view.box as Record<string, unknown>)[key]),
            ) &&
            // A box with an area, as a set's view had.
            (view.box.minX as number) < (view.box.maxX as number) &&
            (view.box.minY as number) < (view.box.maxY as number))),
    )
  )
    errors.push(`${at} needs at most ${PDF_VIEW_VALUE_LIMIT} views, each on a page with a value.`)
  return errors
}

/** The errors of a choice field's choices (F7, U2); `brings` is checked against the list after. */
function choiceErrors(list: unknown, at: string): string[] {
  if (!Array.isArray(list)) return [`${at} needs its choices as a list.`]
  const errors: string[] = []
  const ids = new Set<string>()
  const names = new Set<string>()
  list.forEach((choice: unknown, index) => {
    const which = `Choice ${index + 1} of ${lower(at)}`
    if (!isPlainObject(choice)) {
      errors.push(`${which} must be an object.`)
      return
    }
    errors.push(...unsupported(which, choice, CHOICE_KEYS))
    if (!isSafeId(choice.id) || ids.has(choice.id)) errors.push(`${which} needs an id of its own.`)
    else ids.add(choice.id)
    if (!isNonBlankText(choice.name)) errors.push(`${which} needs a name.`)
    else if (names.has(nameKey(choice.name)))
      errors.push(`${which} repeats the name "${choice.name.trim()}".`)
    else names.add(nameKey(choice.name))
    if (choice.color !== undefined && !isMarkupColor(choice.color))
      errors.push(`${which} needs a #rrggbb color or none.`)
    if (choice.fillPattern !== undefined)
      errors.push(...fillPatternErrors(choice.fillPattern, which))
    if (choice.usedBy !== undefined && !isIdList(choice.usedBy))
      errors.push(`${which} saves Used by as family ids, each once.`)
    if (choice.brings !== undefined && !isFieldPlaceValueRecord(choice.brings))
      errors.push(`${which} needs what it brings as values by field, or nothing.`)
    if (choice.templateId !== undefined && !isSafeId(choice.templateId))
      errors.push(`${which} needs a valid template id or none.`)
    if (choice.level !== undefined) errors.push(...choiceLevelErrors(choice.level, which))
  })
  return errors
}

/**
 * The errors of `records.fields` (F1, F2): each field's shape, ids and names unique, and what each
 * choice brings naming fields of the list (or Repeat) with values that fit them. Empty when valid.
 */
export function fieldListErrors(list: unknown): string[] {
  if (!Array.isArray(list)) return ['A PDF document needs its field list.']
  const errors: string[] = []
  const ids = new Set<string>()
  const names = new Set<string>()
  list.forEach((field: unknown, index) => {
    const at = `Field ${index + 1}`
    if (!isPlainObject(field)) {
      errors.push(`${at} must be an object.`)
      return
    }
    errors.push(...unsupported(at, field, FIELD_KEYS))
    if (!isSafeId(field.id) || isBuiltInFieldId(field.id) || ids.has(field.id))
      errors.push(`${at} needs an id of its own.`)
    else ids.add(field.id)
    if (!isNonBlankText(field.name)) errors.push(`${at} needs a name.`)
    else if (BUILT_IN_FIELD_NAME_KEYS.has(nameKey(field.name)))
      errors.push(`${at} cannot be named "${field.name.trim()}": a measure or Repeat has the name.`)
    else if (names.has(nameKey(field.name)))
      errors.push(`${at} repeats the field name "${field.name.trim()}".`)
    else names.add(nameKey(field.name))
    if (!isFiniteNumber(field.order)) errors.push(`${at} needs its place in the list.`)
    if (!isOneOf(PDF_FIELD_KINDS, field.kind)) {
      errors.push(`${at} needs a choice, number, length or yes/no kind.`)
      return
    }
    const kind = field.kind
    const choice = kind === 'choice'
    if (
      field.quantity !== undefined &&
      (kind !== 'number' || !isOneOf(PDF_FORMULA_QUANTITIES, field.quantity))
    )
      errors.push(`${at} saves what it measures on a number only.`)
    if (field.unit !== undefined && (kind !== 'number' || !isNonBlankText(field.unit)))
      errors.push(`${at} saves a unit on a number only, not blank.`)
    if (field.choices !== undefined) {
      if (!choice) errors.push(`${at} of kind ${kind} saves no choices.`)
      else errors.push(...choiceErrors(field.choices, at))
    }
    if (
      field.several !== undefined &&
      (!choice || !isOneOf(PDF_FIELD_SEVERAL_MODES, field.several))
    )
      errors.push(`${at} takes several values as copies or tags, on a choice only.`)
    if (field.byView !== undefined) {
      if (!choice) errors.push(`${at} of kind ${kind} takes no values by view.`)
      else errors.push(...byViewErrors(field.byView, at))
    }
    if (field.splitRows !== undefined && (!choice || field.splitRows !== true))
      errors.push(`${at} splits rows as true, on a choice only (F21).`)
    if (field.appliesTo !== undefined && !isOneOf(APPLIES_TO, field.appliesTo))
      errors.push(`${at} applies to objects, edges, both or holes.`)
    // takeoff-hole-fields.md, HF2, HF4: a choice or tags field, which only a hole holds.
    if (field.appliesTo === 'holes') {
      const refusal = holeFieldRefusal(field as unknown as PdfField)
      if (refusal) errors.push(`${at}: ${refusal}`)
    }
    if (field.drawingReads !== undefined && field.drawingReads !== true)
      errors.push(`${at} saves "the drawing reads it" as true, or not at all.`)
    if (field.readOnly !== undefined && field.readOnly !== true)
      errors.push(`${at} saves read-only as true, or not at all.`)
    if (field.canVary !== undefined && (field.canVary !== true || kind !== 'length'))
      errors.push(`${at} saves "can vary" as true, on a length field only (VF1).`)
    if (field.required !== undefined && field.required !== true)
      errors.push(`${at} saves required as true, or not at all.`)
    if (kind === 'rows') {
      // OP14, OP32: on objects, whose whole table it is; nothing about it comes from the drawing.
      if (field.appliesTo !== undefined && field.appliesTo !== 'objects')
        errors.push(`${at} holds rows, so it applies to objects only.`)
      if (field.drawingReads !== undefined) errors.push(`${at} holds rows, which no drawing reads.`)
      if (field.required !== undefined) errors.push(`${at} holds rows, so no value is required.`)
      errors.push(...variablesErrors(field.variables, at, field.name))
    } else if (field.variables !== undefined)
      errors.push(`${at} of kind ${kind} saves no variables.`)
    if (field.usedBy !== undefined && !isIdList(field.usedBy))
      errors.push(`${at} saves Used by as family ids, each once.`)
    errors.push(...templateLinkErrors(field.templateLink, at))
    if (field.workItem !== undefined) errors.push(...workItemErrors(field, kind, at))
    if (field.default !== undefined) {
      const refusal = fieldDefaultRefusal(
        {
          id: String(field.id),
          name: String(field.name),
          kind,
          ...(Array.isArray(field.variables)
            ? { variables: field.variables as PdfRowsVariable[] }
            : {}),
        },
        field.default,
      )
      if (refusal) errors.push(`${at}: ${refusal}`)
    }
  })
  if (errors.length) return errors
  // What a choice brings (F7) names fields of the list, with values that fit them.
  const byId = fieldsById(list)
  for (const field of list as PdfField[])
    for (const choice of field.choices ?? [])
      for (const [id, value] of Object.entries(choice.brings ?? {})) {
        const target = byId.get(id)
        const where = `The choice "${choice.name}" of "${field.name}"`
        if (!target) errors.push(`${where} brings a value of an unknown field "${id}".`)
        // HF7: a hole's value comes from the hole and its defaults.
        else if (target.appliesTo === 'holes')
          errors.push(`${where} brings "${target.name}", which applies to holes.`)
        else {
          const refusal = isFieldFormula(value)
            ? fieldFormulaBlock(target)
            : fieldValueRefusal(target, value)
          if (refusal) errors.push(`${where}: ${refusal}`)
        }
      }
  for (const field of list as PdfField[])
    if (field.workItem) errors.push(...workItemReferenceErrors(field, field.workItem, byId))
  return errors
}

/**
 * WE21: the errors of a field's `workItem` on its own: a number field with a formula default (a linked
 * copy whose default was held back may have none), on objects, not read by the drawing; the shapes of
 * Priced by, Split lines by and Cost under. A record Priced by names that is gone is a broken link,
 * never an error.
 */
function workItemErrors(field: Record<string, unknown>, kind: string, at: string): string[] {
  const item = field.workItem
  if (!isPlainObject(item)) return [`${at} saves a work item as an object.`]
  const errors = unsupported(`${at}'s work item`, item, WORK_ITEM_KEYS)
  if (kind !== 'number') errors.push(`${at} is a work item, so it is a number field.`)
  const held = field.default
  if (held === undefined ? field.templateLink === undefined : !isFieldFormula(held))
    errors.push(`${at} is a work item, so its default is a formula.`)
  if (field.drawingReads !== undefined)
    errors.push(`${at} is a work item, so the drawing does not read it.`)
  if (field.appliesTo !== undefined && field.appliesTo !== 'objects')
    errors.push(`${at} is a work item, so it applies to objects only.`)
  const priced = item.pricedBy
  if (
    priced !== undefined &&
    !(
      isPlainObject(priced) &&
      !unsupportedKeys(priced, PRICED_BY_KEYS).length &&
      isOneOf(['item', 'table'] as const, priced.kind) &&
      isSafeId(priced.bookId) &&
      isSafeId(priced.recordId) &&
      isNonBlankText(priced.name)
    )
  )
    errors.push(`${at}'s work item is priced by an item or a table of a book, by id and name.`)
  if (item.splitLinesBy !== undefined && !isIdList(item.splitLinesBy))
    errors.push(`${at}'s work item splits lines by field ids, each once.`)
  const under = item.costUnder
  if (under !== undefined) {
    const hosts = isPlainObject(under) ? under.hosts : undefined
    if (
      !isPlainObject(under) ||
      unsupportedKeys(under, COST_UNDER_KEYS).length ||
      !isSafeId(under.field) ||
      !isPlainObject(hosts) ||
      !Object.entries(hosts).every(
        ([choiceId, host]) => isSafeId(choiceId) && isSafeId(host) && isNonBlankText(host),
      )
    )
      errors.push(`${at}'s work item puts its cost under a choice field, each choice by a tab id.`)
    else if (!Object.keys(hosts).length)
      errors.push(`${at}'s work item names no host: a work item under its tab saves no costUnder.`)
  }
  return errors
}

/** WE22, WE30: what a work item names of the list: choice fields (or Levels), a host's choices. */
function workItemReferenceErrors(
  field: PdfField,
  item: PdfFieldWorkItem,
  byId: ReadonlyMap<string, CheckedField>,
): string[] {
  const errors: string[] = []
  const where = `The work item "${field.name}"`
  for (const fieldId of item.splitLinesBy ?? []) {
    if (fieldId === field.id) errors.push(`${where} splits its lines by itself.`)
    else if (fieldId !== LEVELS_FIELD_ID && byId.get(fieldId)?.kind !== 'choice')
      errors.push(`${where} splits its lines by "${fieldId}", which is no choice field.`)
  }
  if (item.costUnder) {
    const host = byId.get(item.costUnder.field)
    if (host?.kind !== 'choice')
      errors.push(
        `${where} puts its cost under "${item.costUnder.field}", which is no choice field.`,
      )
    else if (host.several)
      errors.push(`${where} puts its cost under "${host.name}", which holds several values.`)
    else
      for (const choiceId of Object.keys(item.costUnder.hosts))
        if (!host.choices?.some((choice) => choice.id === choiceId))
          errors.push(`${where} puts its cost under a choice "${host.name}" does not have.`)
  }
  return errors
}

/** The fields of a raw list by id (each well-shaped one), Repeat included. */
export function fieldsById(list: unknown): Map<string, CheckedField> {
  const out = new Map<string, CheckedField>([[REPEAT_FIELD_ID, REPEAT_FIELD]])
  if (Array.isArray(list))
    for (const field of list as unknown[])
      if (
        isPlainObject(field) &&
        isSafeId(field.id) &&
        isNonBlankText(field.name) &&
        isOneOf(PDF_FIELD_KINDS, field.kind)
      )
        out.set(field.id, field as unknown as CheckedField)
  return out
}

const appliesToObjects = (field: CheckedField) => fieldOnObjects(field)
const appliesToEdges = (field: CheckedField) =>
  field.appliesTo === 'edges' || field.appliesTo === 'both'

/**
 * The errors of values by field (`PdfFieldValues`) against the list: `on` what holds them (an
 * object or count item by hand, an edge, a zone).
 */
export function fieldValuesErrors(
  values: unknown,
  fields: ReadonlyMap<string, CheckedField>,
  on: 'hand' | 'edge' | 'zone' | 'item' | 'hole',
  where: string,
): string[] {
  if (!(on === 'zone' ? isFieldPlaceValueRecord(values) : isFieldValueRecord(values)))
    return [`${where} needs its values as values by field.`]
  const errors: string[] = []
  for (const [id, value] of Object.entries(values as Record<string, unknown>)) {
    const field = fields.get(id)
    if (!field) {
      errors.push(`${where} has a value of an unknown field "${id}".`)
      continue
    }
    // OP14: rows come from an object or a default, never a zone, a count's item or an edge.
    if (field.kind === 'rows' && on !== 'hand') {
      errors.push(`${where} gives ${field.name}, whose rows come from an object or a default.`)
      continue
    }
    if (
      on === 'hole'
        ? field.appliesTo !== 'holes'
        : on === 'edge'
          ? !appliesToEdges(field)
          : !appliesToObjects(field)
    )
      errors.push(
        `${where} has a value of "${field.name}", which does not apply to ${on === 'hole' ? 'holes' : on === 'edge' ? 'edges' : 'objects'}.`,
      )
    if (on === 'zone' && field.drawingReads)
      errors.push(`${where} sets "${field.name}", which the drawing reads (F8).`)
    // F24: a zone's value may be a formula; `zoneFieldValueErrors` says which fields take none.
    if (on === 'zone' && isFieldFormula(value)) continue
    const refusal = fieldValueRefusal(field, value, on !== 'zone')
    if (refusal) errors.push(`${where}: ${refusal}`)
    // Owner decision 4 (takeoff-fields batch 2): a value by hand or on an edge is one of the
    // field's choices, as a zone's is (`zoneFieldValueErrors`, which says it for zones).
    else if (on !== 'zone') {
      const missing = choiceNamesMissing(field, value)
      if (missing.length)
        errors.push(
          `${where} gives ${field.name} ${missing.map((name) => `"${name.trim()}"`).join(', ')}, ` +
            `which ${missing.length === 1 ? 'is not one' : 'are not'} of its choices.`,
        )
    }
  }
  return errors
}

/**
 * The errors of a Linear's segment values against the list: as a value by hand, and only of a field
 * a segment may hold (`segmentFieldRefusal`).
 */
function segmentValuesErrors(
  values: unknown,
  fields: ReadonlyMap<string, CheckedField>,
  where: string,
): string[] {
  const at = `${where}, on a segment,`
  const errors = fieldValuesErrors(values, fields, 'hand', at)
  if (!isPlainObject(values)) return errors
  for (const id of Object.keys(values)) {
    const field = fields.get(id)
    const refusal = field && segmentFieldRefusal(field as unknown as PdfField)
    if (refusal) errors.push(`${at}: ${refusal}`)
  }
  // A measure is on no list, so "unknown field" above already refuses it.
  return errors
}

/** The names of choice value `value` that are not among `field`'s choices (none: it has none). */
function choiceNamesMissing(field: CheckedField, value: unknown): string[] {
  if (field.kind !== 'choice' || !Array.isArray(field.choices) || !field.choices.length) return []
  const known = new Set(
    field.choices.flatMap((choice) =>
      isPlainObject(choice) && typeof choice.name === 'string' ? [nameKey(choice.name)] : [],
    ),
  )
  const names = Array.isArray(value) ? value : [value]
  return names.filter(
    (name): name is string => typeof name === 'string' && !known.has(nameKey(name)),
  )
}

/** The errors of a condition's or a family's `fieldDefaults` and `fieldZoneOptOut` (F4, F9). */
export function fieldDefaultsErrors(
  holder: Record<string, unknown>,
  fields: ReadonlyMap<string, CheckedField>,
  where: string,
): string[] {
  const errors: string[] = []
  const defaults = holder.fieldDefaults
  if (defaults !== undefined) {
    if (!isPlainObject(defaults)) errors.push(`${where} needs its defaults by field.`)
    else
      for (const [id, value] of Object.entries(defaults)) {
        const field = fields.get(id)
        if (!field) errors.push(`${where} has a default of an unknown field "${id}".`)
        else {
          const refusal = fieldDefaultRefusal(field, value)
          if (refusal) errors.push(`${where}: ${refusal}`)
        }
      }
  }
  const optOut = holder.fieldZoneOptOut
  if (optOut !== undefined) {
    if (!isIdList(optOut) || !optOut.length)
      errors.push(`${where} needs its zone opt-out as field ids, each once, or none.`)
    else
      for (const id of optOut)
        if (!fields.has(id))
          errors.push(`${where} opts out of the zones of an unknown field "${id}".`)
  }
  // F19: the fields shown in the bar; an empty list is none.
  const bar = holder.barFields
  if (bar !== undefined) {
    if (!isIdList(bar)) errors.push(`${where} needs its bar fields as field ids, each once.`)
    else
      for (const id of bar)
        if (!fields.has(id)) errors.push(`${where} shows an unknown field "${id}" in the bar.`)
  }
  const drawFrom = holder.drawFrom
  if (isPlainObject(drawFrom))
    for (const id of Object.values(drawFrom))
      if (typeof id === 'string' && !fields.has(id))
        errors.push(`${where} draws from an unknown field "${id}".`)
  return errors
}

/**
 * The errors of everything in `records` that names a field (see the file's comment); empty when
 * valid. Shapes the markup and type validators check are not repeated, but values are checked
 * against their fields here.
 */
export function fieldReferenceErrors(records: unknown): string[] {
  if (!isPlainObject(records)) return []
  const fields = fieldsById(records.fields)
  const errors: string[] = []
  if (Array.isArray(records.takeoffFolders))
    for (const folder of records.takeoffFolders as unknown[]) {
      if (!isPlainObject(folder)) continue
      const name = `The family "${typeof folder.name === 'string' ? folder.name : String(folder.id)}"`
      if (isPlainObject(folder.family))
        errors.push(...fieldDefaultsErrors(folder.family, fields, name))
      const hidden = folder.hiddenFields
      if (hidden !== undefined) {
        if (!isIdList(hidden) || !hidden.length)
          errors.push(`${name} needs its hidden columns as field ids, each once, or none.`)
        else
          for (const id of hidden)
            if (!fields.has(id)) errors.push(`${name} hides an unknown field "${id}".`)
      }
    }
  if (Array.isArray(records.measurementTypes))
    for (const type of records.measurementTypes as unknown[])
      if (isPlainObject(type))
        errors.push(
          ...fieldDefaultsErrors(
            type,
            fields,
            `The condition "${typeof type.name === 'string' ? type.name : String(type.id)}"`,
          ),
        )
  if (Array.isArray(records.markups))
    for (const markup of records.markups as unknown[]) {
      if (!isPlainObject(markup)) continue
      const id = String(markup.id)
      if (markup.kind === 'zone') {
        if (markup.zoneFields !== undefined)
          errors.push(...fieldValuesErrors(markup.zoneFields, fields, 'zone', `The zone "${id}"`))
        continue
      }
      if (markup.fields !== undefined)
        errors.push(...fieldValuesErrors(markup.fields, fields, 'hand', `The markup "${id}"`))
      const geometry = isPlainObject(markup.geometry) ? markup.geometry : {}
      if (Array.isArray(geometry.itemGroups))
        for (const group of geometry.itemGroups as unknown[])
          if (isPlainObject(group) && group.fields !== undefined)
            errors.push(
              ...fieldValuesErrors(
                group.fields,
                fields,
                'item',
                `The markup "${id}", item group "${String(group.id)}",`,
              ),
            )
      // takeoff-hole-fields.md, HF6.
      if (Array.isArray(geometry.holeFields))
        for (const entry of geometry.holeFields as unknown[])
          if (isPlainObject(entry))
            errors.push(...fieldValuesErrors(entry, fields, 'hole', `A hole of the markup "${id}"`))
      const chains = [
        ...(Array.isArray(geometry.points) ? [geometry.points] : []),
        ...(Array.isArray(geometry.loops) ? (geometry.loops as unknown[]) : []),
      ]
      for (const chain of chains)
        if (Array.isArray(chain))
          for (const vertex of chain as unknown[])
            if (isPlainObject(vertex)) {
              if (vertex.fields !== undefined)
                errors.push(
                  ...fieldValuesErrors(
                    vertex.fields,
                    fields,
                    'edge',
                    `An edge of the markup "${id}"`,
                  ),
                )
              if (isPlainObject(vertex.seamHole) && vertex.seamHole.fields !== undefined)
                errors.push(
                  ...fieldValuesErrors(
                    vertex.seamHole.fields,
                    fields,
                    'hole',
                    `A hole of the markup "${id}"`,
                  ),
                )
              if (isPlainObject(vertex.segment) && vertex.segment.fields !== undefined)
                errors.push(
                  ...segmentValuesErrors(vertex.segment.fields, fields, `The markup "${id}"`),
                )
            }
    }
  // A Zone column of the Markups List names a field (the set it named is that field since 75).
  const list = records.markupsList
  if (isPlainObject(list) && Array.isArray(list.columns))
    for (const column of list.columns as unknown[]) {
      const fieldId =
        isPlainObject(column) && typeof column.id === 'string' ? zoneColumnSetIdOf(column.id) : null
      if (fieldId !== null && !fields.has(fieldId))
        errors.push('A Zone column of the Markups List needs a field of the document.')
    }
  return errors
}
