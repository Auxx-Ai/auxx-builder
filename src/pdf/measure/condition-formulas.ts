/**
 * A condition's formula fields over one object or zone part: the number and length fields whose
 * default for the condition (its own, its family's, the field's) is a formula, evaluated on
 * `src/formula` from what the drawing measured, the object's own values and the other fields, in
 * mm, mm², mm³ or a count. Volume, Wall area and Contact area are ordinary fields, so a condition
 * with no assembly reads them as it did: the preset text multiplies in the order the fixed code
 * did, which keeps every value to the last bit, and `tests/scenarios/wb-t12-comparison.test.ts`
 * holds that.
 *
 * A condition with no formula field is untouched: its fixed `quantities` compute as they always did
 * (`src/project-records/fixed-fields.ts`, what could not convert).
 */
import { type FormulaNode, evaluateFormula, parseFormula } from '../../formula/formula'
import {
  isFieldRowsValue,
  isHoleField,
  MEASURE_FIELD_NAMES,
  MEASURE_KEYS_OF_KIND,
  type PdfField,
  type PdfMeasureFieldKey,
  type PdfFieldDefault,
  type PdfFieldValue,
  type PdfFieldValues,
  type PdfRowsVariable,
} from '../model/field'
import { rowsTotalNamed, type RowsTotalRef } from '../model/rows-field'
import {
  conditionOrFamilyDefault,
  type PdfConditionFormula,
  type PdfFormulaQuantity,
  type PdfMeasurementType,
  type PdfSizeSetup,
} from '../model/measurement-type'
import { FIELD_FORMULA_SYNTAX } from '../model/condition-formula'
import { setUsedInFolder } from '../model/category'
import { hasTaggableEdges, isEdgeTagField } from '../model/edge-tags'
import { FIRST_LEVEL_COUNT } from '../../agent/core/quantities'
import { fieldValueFrom } from '../model/field-formula-result'
import type { PdfTakeoffFolder } from '../model/takeoff'
import {
  type CountsAsKey,
  FIXED_INPUT_NAMES,
  fixedFieldOfName,
  isOffsetField,
  isPlacementField,
  isPresetFormulaText,
  PLACEMENT_NAMES,
  presetFormulas,
  wasteFormulas,
} from '../../project-records/fixed-fields'
import {
  COUNT_SIZE_MEASURE_NAMES,
  type CountFootprintMeasure,
  countSizeMeasure,
  type CountSizeMeasureKey,
} from './count-footprint'
import { type HoleMeasureKind, holeMeasureRef } from '../../project-records/hole-measures'
import { isTagReadField, tagReadRef, tagReadValue } from '../../project-records/tag-reads'
import { formulaReadKinds } from '../../project-records/formula-read-kinds'
import { workItemFormulaValue } from '../../formula/work-item-units'
import type { FormulaReadKind } from '../../formula/formula-units'
import { DRAWING_MEASURES } from './drawing-measures'
import { holeFieldsIn, holeFormulaValue, holeMeasureOf, holeValueHolds } from './hole-read'
import { type RowsReader, rowsReader } from './rows-read'
import {
  countedTypedVolume,
  isVolumeFieldName,
  type RealHole,
  type RealQuantities,
  solidAreaOf,
  solidAreaSizeName,
} from './quantities'

/** A row's variable reached again while it is worked out (test case 40): it reads nothing. */
class RowsCycle extends Error {}

const parsed = new Map<string, FormulaNode | null>()

/**
 * `text` parsed once, null when it does not parse. A field's formula default is written in the
 * field syntax (F4: text in double quotes, `? :`), as the field resolver parses it
 * (`field-values.ts`), so a choice read as its label (`if([Wall system] = "One-sided", 1, 2)`,
 * `select([Rebar basis], "lb/SF", …)`) gives a value here too (a hosted row's work items are worked
 * out only here).
 */
function astOf(text: string): FormulaNode | null {
  let ast = parsed.get(text)
  if (ast === undefined) {
    const result = parseFormula(text, FIELD_FORMULA_SYNTAX)
    ast = result.ok ? result.ast : null
    parsed.set(text, ast)
  }
  return ast
}

const fold = (name: string) => name.trim().toLowerCase()

/** A count's sizes a formula reads beside the drawing's sums (Section area and perimeter apart). */
const COUNT_SIZE_READS = (
  Object.entries(COUNT_SIZE_MEASURE_NAMES) as [CountSizeMeasureKey, string][]
).filter(([key]) => key !== 'sectionArea' && key !== 'sectionPerimeter')

/** The measures a formula can name, by what the drawing gave `real` (`DRAWING_MEASURES`). */
const MEASURES: readonly (readonly [string, (q: RealQuantities) => number | undefined])[] =
  DRAWING_MEASURES.filter((measure) => measure.formula).map(
    (measure) => [fold(measure.name), measure.pick] as const,
  )

/**
 * The drawing's measure named `name` (any case: `Plan area`, `Hole area`) in `real`; undefined when
 * `name` is no such measure or the drawing gave none. The field resolver reads the measures beyond
 * the built-in ones through it (`field-values.ts`).
 */
export function realMeasureNamed(real: RealQuantities, name: string): number | undefined {
  const key = fold(name)
  for (const [measure, pick] of MEASURES) if (measure === key) return pick(real)
  return undefined
}

/** Whether `name` is one of the drawing's measures `realMeasureNamed` reads. */
export const isRealMeasureName = (name: string): boolean =>
  MEASURES.some(([measure]) => measure === fold(name))

/** The measure keys by folded name (`MEASURE_FIELD_NAMES`). */
const MEASURE_KEY_OF_NAME: ReadonlyMap<string, PdfMeasureFieldKey> = new Map(
  (Object.keys(MEASURE_FIELD_NAMES) as PdfMeasureFieldKey[]).map((key) => [
    fold(MEASURE_FIELD_NAMES[key]),
    key,
  ]),
)

/**
 * Whether `name` is a built-in measure (`MEASURE_FIELD_NAMES`) that a condition of `kind` cannot
 * have (`MEASURE_KEYS_OF_KIND`): `[Length]` on an area, `[Count]` on a Linear. Such a read is 0,
 * not blank, where the drawing gives nothing, so `[Length] * [Net height] + [Wall face]` prices a
 * wall drawn as an area by its face. A measure the kind has but the drawing left blank (a Symbol
 * count's sizes) stays blank, and so does any field, a required one too (WB77). False for a kind
 * that is no takeoff kind. The one rule, which `field-values.ts` asks too.
 */
export function measureOutsideKind(name: string, kind: string | undefined): boolean {
  if (!kind) return false
  const keys = (MEASURE_KEYS_OF_KIND as Readonly<Record<string, readonly PdfMeasureFieldKey[]>>)[
    kind
  ]
  // The port's measures a formula reads too, a count's first level and an edge's tag.
  if (isFirstLevelCountName(name)) return !!keys && kind !== 'measure-count'
  if (isEdgeTagLengthName(name)) return !!keys && !hasTaggableEdges(kind)
  const key = MEASURE_KEY_OF_NAME.get(fold(name))
  return !!key && !!keys && !keys.includes(key)
}

/** Whether `name` is `[First level count]` (WB45, WB53): a count on its first level, once. */
export const isFirstLevelCountName = (name: string): boolean =>
  fold(name) === fold(FIRST_LEVEL_COUNT)

/** `Edge length · <field>: <choice>`, the port's name of an edge length by tag (ET10), by its form. */
const EDGE_TAG_LENGTH = /^edge length · .+: .+$/

/** Whether `name` has the form of the port's edge length by tag (`edgeLengthMeasureName`). */
export const isEdgeTagLengthName = (name: string): boolean =>
  EDGE_TAG_LENGTH.test(name.trim().replace(/\s+/g, ' ').toLowerCase())

/**
 * The tags field on edges and its choice that `[Edge length · <field>: <choice>]` names among
 * `fields` (the port's name, `edgeLengthMeasureName`; the field resolver also reads it as
 * `[<field> · <choice> length]`); undefined for any other name, or a field or choice that is gone.
 */
export function edgeTagLengthRef(
  fields: readonly PdfField[] | undefined,
  name: string,
): { field: PdfField; choice: NonNullable<PdfField['choices']>[number] } | undefined {
  if (!isEdgeTagLengthName(name)) return undefined
  const key = name.trim().replace(/\s+/g, ' ').toLowerCase()
  for (const field of fields ?? []) {
    if (!isEdgeTagField(field)) continue
    for (const choice of field.choices ?? [])
      if (`edge length · ${field.name}: ${choice.name}`.replace(/\s+/g, ' ').toLowerCase() === key)
        return { field, choice }
  }
  return undefined
}

/** Every name a formula can read that is no input, for the editor's field. */
export const FORMULA_MEASURE_NAMES: readonly string[] = [
  ...DRAWING_MEASURES.filter((measure) => measure.formula).map((measure) => measure.name),
  'Width',
  'Section area',
  'Section perimeter',
  'Attached length',
  ...COUNT_SIZE_READS.map(([, name]) => name),
]

/** What the formulas read beside the drawing: the condition, the field list, the object's values. */
export interface FormulaScope {
  type: Pick<PdfMeasurementType, 'kind'> &
    Partial<
      Pick<
        PdfMeasurementType,
        | 'drawFrom'
        | 'fieldDefaults'
        | 'folderId'
        | 'countShape'
        | 'countWidthMm'
        | 'countLengthMm'
        | 'countDiameterMm'
      >
    >
  /** The project's fields and folders (a document's `records`); absent: no field reads. */
  setup?: FormulaSetup
  /** The object's own values by hand (`PdfMeasurementFields.fields`). */
  own?: Readonly<PdfFieldValues>
  /** A varying field's value by id (VF9), for the part read; null: blank until complete (VF29). */
  varying?: Readonly<Record<string, number | null>>
  /** A complete varying field's least and greatest by id (VF12), for the part read. */
  varyingRanges?: Readonly<Record<string, { minMm: number; maxMm: number }>>
  /** What the object counts as (VF3): a Void deducts a Volume typed by hand (VF13). */
  countsAs?: CountsAsKey
  depthMm?: number
  heightMm?: number
  deductMm?: number
  wastePercent?: number
  band?: { thicknessMm: number } | null
  footprint?: CountFootprintMeasure | null
  /**
   * WB45, WB53: the share of this read its first level holds (`firstLevelShare`), for `[First level
   * count]` (`edges` false) and `[Edge length · F: C]` (`edges` true). Absent: 1.
   */
  firstLevelShare?: (edges: boolean) => number
  /**
   * ET10: the length of the object's edges holding choice `choiceId` of tags field `fieldId`, real
   * mm, as drawn (`markupEdgeLengths`). Absent: such a read is blank.
   */
  edgeLengthByTag?: (fieldId: string, choiceId: string) => number | undefined
  /**
   * The drawing's quantities of the whole object, before any formula, one per piece it is drawn in
   * (a Linear's value sets, a count's item groups, a seam-linked item's sheets). What a row reads of
   * the drawing, and what a part's share of the rows is of (OP11, OP36). Absent: this read is whole.
   */
  rowsWhole?: () => readonly RealQuantities[]
  /**
   * What a workbook row holds of a name, as the workbook shows it (its measures with the project's
   * corrections in, a hand row's typed ones), read before any field or the drawing: the row's own
   * read (`rowFormulaMeasures`, `src/pdf/takeoff/row-formulas.ts`). Absent, or undefined: none.
   */
  rowMeasure?: (name: string) => number | undefined
}

/** The records a formula reads fields from. */
export interface FormulaSetup {
  fields?: readonly PdfField[]
  takeoffFolders?: PdfSizeSetup['takeoffFolders']
}

/** A field whose value for a condition is a formula, as a measure. */
export interface ConditionFormulaField {
  id: string
  name: string
  text: string
  quantity: PdfFormulaQuantity
  /**
   * A preset's (Volume, Wall area, Contact area, a with-waste figure; `presetFormulas`): it has a
   * column of its own, so the lists of what a condition adds leave it out.
   */
  preset: boolean
}

/** The ids and names of the preset formulas (`presetFormulas`, `wasteFormulas`). */
const PRESETS = [
  'measure-area',
  'measure-polylength',
  'measure-perimeter',
  'measure-count',
].flatMap((kind) => [...presetFormulas(kind, true), ...wasteFormulas(kind)])
const PRESET_IDS: ReadonlySet<string> = new Set(PRESETS.map((formula) => formula.id))
const PRESET_NAMES: ReadonlySet<string> = new Set(PRESETS.map((formula) => fold(formula.name)))

/** What a condition's formulas read of the lists, and what follows from it alone. */
interface ScopeFields {
  fields: readonly PdfField[]
  defaultOf(fieldId: string): PdfFieldDefault | undefined
  /** The answer of `conditionFormulaFields`, once asked. */
  formulas?: readonly ConditionFormulaField[]
  /** The fields by folded name and by id, once a formula runs (`reader`). */
  index?: { byName: Map<string, PdfField>; byId: Map<string, PdfField> }
}

/** The fields a condition's formulas read and their defaults. */
function readScopeFields(type: FormulaScope['type'], setup: FormulaSetup | undefined): ScopeFields {
  // The first of an id, as `conditionDefaultOf` finds it: every field is asked for, per measurement.
  const byId = new Map<string, PdfField>()
  for (const field of setup?.fields ?? []) if (!byId.has(field.id)) byId.set(field.id, field)
  // Only the folders, as this may outlive the rest of the records it came from.
  const folders = { takeoffFolders: setup?.takeoffFolders ?? [] }
  return {
    fields: [...(setup?.fields ?? [])].sort((a, b) => a.order - b.order),
    defaultOf: (fieldId: string): PdfFieldDefault | undefined =>
      conditionOrFamilyDefault(type, fieldId, folders)?.default ?? byId.get(fieldId)?.default,
  }
}

/**
 * The answers per frozen field list, condition and folder list. Every measure asks, so each edit
 * asked once per object and sorted the list each time, though an edit to an object's value leaves
 * all three the same objects. A new list or condition is the only invalidation; anything not frozen
 * is read afresh.
 */
const scopeFieldsCache = new WeakMap<
  readonly PdfField[],
  WeakMap<object, WeakMap<object, ScopeFields>>
>()
const NO_FOLDERS = Object.freeze([])

function scopeFields(type: FormulaScope['type'], setup: FormulaSetup | undefined): ScopeFields {
  const fields = setup?.fields
  const folders = setup?.takeoffFolders ?? NO_FOLDERS
  if (!fields || !Object.isFrozen(fields) || !Object.isFrozen(type) || !Object.isFrozen(folders))
    return readScopeFields(type, setup)
  let byType = scopeFieldsCache.get(fields)
  if (!byType) scopeFieldsCache.set(fields, (byType = new WeakMap()))
  let byFolders = byType.get(type)
  if (!byFolders) byType.set(type, (byFolders = new WeakMap()))
  let found = byFolders.get(folders)
  if (!found) byFolders.set(folders, (found = readScopeFields(type, setup)))
  return found
}

/**
 * The number and length fields whose default for `type` is a formula (F4, F5 levels 5 to 7: its
 * own, its family's, the field's), in the list's order: Volume, Wall area, a with-waste figure.
 */
export function conditionFormulaFields(
  type: FormulaScope['type'],
  setup: FormulaSetup | undefined,
): readonly ConditionFormulaField[] {
  const scope = scopeFields(type, setup)
  if (scope.formulas) return scope.formulas
  const { fields, defaultOf } = scope
  const out: ConditionFormulaField[] = []
  for (const field of fields) {
    if (field.kind !== 'number' && field.kind !== 'length') continue
    const given = defaultOf(field.id)
    if (given?.kind !== 'formula') continue
    out.push({
      id: field.id,
      name: field.name,
      text: given.text,
      quantity: field.kind === 'length' ? 'length' : (field.quantity ?? 'number'),
      preset: PRESET_IDS.has(field.id) || PRESET_NAMES.has(fold(field.name)),
    })
  }
  scope.formulas = out
  return out
}

/** A field's value as a formula reads it: yes/no as 1 or 0, several values or rows none. */
const readable = (value: PdfFieldValue | undefined): number | string | undefined =>
  typeof value === 'boolean' ? (value ? 1 : 0) : Array.isArray(value) ? undefined : value

/**
 * OP11: the measure of `real` a part's share of the rows goes by: a length on a Linear or perimeter,
 * an area on an area, a count on a count. The one rule, with the resolver's (`rowsShareOf`).
 */
export function rowsShareMeasure(kind: string, real: RealQuantities | null): number | undefined {
  if (!real) return undefined
  switch (kind) {
    case 'measure-area':
      return real.areaMm2 ?? real.enclosedAreaMm2
    case 'measure-count':
      return real.count ?? real.drawnCount
    case 'measure-perimeter':
      return real.perimeterMm ?? real.lengthMm
    default:
      return real.lengthMm ?? real.drawnLengthMm
  }
}

/**
 * The value of a name in `scope` for `real`: a field of the list (the object's own value, else the
 * condition's default, a formula worked out on demand), a measure of the drawing, else the sizes in
 * force. `fieldValue` gives a field's value by id.
 */
function reader(real: RealQuantities, scope: FormulaScope) {
  const fieldsInScope = scopeFields(scope.type, scope.setup)
  const { fields, defaultOf } = fieldsInScope
  fieldsInScope.index ??= {
    byName: new Map(fields.map((field) => [fold(field.name), field])),
    byId: new Map(fields.map((field) => [field.id, field])),
  }
  const { byName, byId } = fieldsInScope.index
  const done = new Map<string, number | string | undefined>()
  const busy = new Set<string>()
  const fieldValue = (fieldId: string): number | string | undefined => {
    if (done.has(fieldId)) return done.get(fieldId)
    let value: number | string | undefined
    const own = scope.own?.[fieldId]
    // VF9: a varying field reads its exact average, whatever the levels hold; VF29: blank until set.
    if (scope.varying && Object.hasOwn(scope.varying, fieldId))
      value = scope.varying[fieldId] ?? undefined
    else if (own !== undefined) {
      value = readable(own)
      if (scope.countsAs && isVolumeFieldName(byId.get(fieldId)?.name ?? ''))
        value = countedTypedVolume(value, scope.countsAs)
    } else {
      const given = defaultOf(fieldId)
      if (given?.kind === 'constant') value = readable(given.value)
      else if (given?.kind === 'formula') {
        // A cycle reads nothing (the field dialog refuses one, `fieldFormulaRefusal`).
        if (busy.has(fieldId)) return undefined
        busy.add(fieldId)
        const field = byId.get(fieldId)
        value = field?.workItem
          ? workItemValue(field, given.text)
          : field && field.kind !== 'number' && field.kind !== 'length'
            ? formulaFieldValue(field, given.text, read)
            : formulaValue(
                { formula: given.text },
                isPresetFormulaText(given.text) ? readPreset : read,
              )
        busy.delete(fieldId)
      }
    }
    done.set(fieldId, value)
    return value
  }
  // U5: a field Used by other families is not this condition's (a footing's Width on a wall).
  const reaches = (field: PdfField) =>
    setUsedInFolder(
      field,
      (scope.setup?.takeoffFolders ?? []) as readonly PdfTakeoffFolder[],
      scope.type.folderId,
    )
  /** The value of a field that reaches: found, none (blank) or stopped by a required blank. */
  const held = (field: PdfField): { value: number | string | undefined } | null => {
    if (!reaches(field)) return null
    const value = fieldValue(field.id)
    if (value !== undefined) return { value }
    // WB77: a required size left blank reads nothing, not the band, so the row has no volume.
    return field.required ? { value: undefined } : null
  }
  const rowsReaders = new Map<string, RowsReader>()
  const rowsBusy: string[] = []
  /** The rows `field` gives this object, by the order (OP33); an empty list is "no rows". */
  const rowsOf = (field: PdfField) => {
    if (!reaches(field)) return []
    const own = scope.own?.[field.id]
    if (own !== undefined) return isFieldRowsValue(own) ? own : []
    const given = defaultOf(field.id)
    return given?.kind === 'constant' && isFieldRowsValue(given.value) ? given.value : []
  }
  const readerOf = (field: PdfField): RowsReader => {
    let held = rowsReaders.get(field.id)
    if (!held) {
      held = rowsReader(field, rowsOf(field), {
        outer: (name) => {
          // A row reads the whole object's drawing: its part takes its share of the total (OP11).
          const value = isRealMeasureName(name) ? wholeMeasure(name) : read(name)
          return value === undefined ? { kind: 'blank' } : { kind: 'value', value }
        },
        enter: (key) => {
          if (rowsBusy.includes(key)) throw new RowsCycle()
          rowsBusy.push(key)
        },
        leave: () => void rowsBusy.pop(),
        cycleError: (error) => (error instanceof RowsCycle ? 'A row reads itself.' : null),
      })
      rowsReaders.set(field.id, held)
    }
    return held
  }
  let wholeList: readonly RealQuantities[] | undefined
  const wholesOf = () => (wholeList ??= scope.rowsWhole?.())
  const wholeMeasure = (name: string): number | undefined => {
    const given = scope.rowMeasure?.(name)
    if (given !== undefined) return given
    const wholes = wholesOf()
    if (!wholes) return realMeasureNamed(real, name)
    let sum: number | undefined
    for (const each of wholes) {
      const value = realMeasureNamed(each, name)
      if (value !== undefined) sum = (sum ?? 0) + value
    }
    return sum
  }
  /** OP11, OP36: this read's share of the object's rows. */
  const rowsShare = (): number => {
    const wholes = wholesOf()
    if (!wholes) return 1
    const of = scope.type.kind
    const whole = wholes.reduce((sum, each) => sum + (rowsShareMeasure(of, each) ?? 0), 0)
    if (!(whole > 0)) return 1
    return (rowsShareMeasure(of, real) ?? 0) / whole
  }
  // takeoff-hole-fields.md, HF7, HF9, HF10: a hole's value and the totals by value.
  let holeBusy = false
  const holesFields = holeFieldsIn(fields)
  const holeValue = (hole: RealHole, field: PdfField): PdfFieldValue | null => {
    const own = hole.fields?.[field.id]
    if (own !== undefined) return own
    const given = defaultOf(field.id)
    if (!given) return null
    if (given.kind === 'constant') return given.value
    // A formula reads the hole, then the object; no total by value (`holeBusy`), and no cycle.
    return holeFormulaValue(field, hole, given.text, read)
  }
  const holeTotal = (
    kind: HoleMeasureKind,
    counts: (hole: RealHole) => boolean,
  ): number | undefined => {
    if (holeBusy || !real.holes) return undefined
    holeBusy = true
    try {
      return real.holes.reduce(
        (sum, hole) => (counts(hole) ? sum + holeMeasureOf(hole, kind) : sum),
        0,
      )
    } finally {
      holeBusy = false
    }
  }
  const holeRead = (name: string): { value: number | undefined } | null => {
    const ref = holeMeasureRef(holesFields, name)
    if (!ref) return null
    if ('untagged' in ref) {
      const reaching = holesFields.filter(reaches)
      return {
        value: holeTotal(ref.kind, (hole) =>
          reaching.every((field) => {
            const value = holeValue(hole, field)
            return value === null || (Array.isArray(value) && !value.length)
          }),
        ),
      }
    }
    const { field, choice } = ref
    // U5: a field that does not reach this family is held by none of its holes.
    return {
      value: reaches(field)
        ? holeTotal(ref.kind, (hole) => holeValueHolds(holeValue(hole, field), choice.name))
        : holeTotal(ref.kind, () => false),
    }
  }
  /** `[Field · Variable | …]` for this read: its total × its share; undefined: blank or a problem. */
  const rowsTotalRead = (total: RowsTotalRef<PdfRowsVariable, PdfField> | { problem: string }) => {
    if ('problem' in total) return undefined
    const { value } = readerOf(total.field).total(total.variableId, total.filters)
    return value === null ? undefined : value * rowsShare()
  }
  const read = (name: string): number | string | undefined => {
    const given = scope.rowMeasure?.(name)
    if (given !== undefined) return given
    const total = rowsTotalNamed<PdfRowsVariable, PdfField>(scope.setup?.fields, name)
    if (total) return rowsTotalRead(total)
    const key = fold(name)
    const field = byName.get(key)
    if (!field) {
      const hole = holeRead(name)
      if (hole) return hole.value
    }
    // HF4: a hole holds a holes field's value, and an object none.
    if (field && isHoleField(field)) return undefined
    // WE28: `[Column work: Sack finish]` is 1 where the object's Column work holds it, else 0.
    if (!field) {
      const tag = tagReadRef(tagFields, name)
      if (tag) return reaches(tag.field) ? tagReadValue(rawValue(tag.field), tag.choice.name) : 0
      // What the port measures for the binding, read as it gives it (`portRead`).
      const port = portRead(name)
      if (port) return port.value
    }
    const found =
      (field && held(field)) ??
      // F61: no field of this name counts here, so it reads the fixed field, whatever that is named.
      fixedHeld(field, name)
    if (found) return found.value
    // TP1, TP6: Offset and Placement always exist: blank is no offset, or At plane. By the field, so a
    // company's own field of the name stays blank as it was.
    if (field ? isOffsetField(field) : key === fold(FIXED_INPUT_NAMES.offset)) return 0
    if (field ? isPlacementField(field) : key === fold(FIXED_INPUT_NAMES.placement))
      return PLACEMENT_NAMES.atPlane
    const range = /^(.+) (min|max)$/.exec(key)
    const ranged = range ? (byName.get(range[1]) ?? fixedFieldOfName(fields, range[1])) : undefined
    if (range && ranged) {
      // VF12: the least and greatest of a varying field; a constant one's are its value.
      const held = scope.varyingRanges?.[ranged.id]
      if (held) return range[2] === 'min' ? held.minMm : held.maxMm
      return read(range[1])
    }
    const size = sizeRead(key)
    // A measure this kind cannot have reads 0; one it has but the drawing left blank stays so.
    return size === undefined && !field && measureOutsideKind(name, scope.type.kind) ? 0 : size
  }
  const sizeRead = (key: string): number | string | undefined => {
    if (key === 'solid area') {
      const sizeName = solidAreaSizeName(scope.type.kind)
      const held = sizeName ? read(sizeName) : undefined
      return solidAreaOf(scope.type.kind, real, held)
    }
    // F61: a Width reads the field a band of it would read (a wall's Thickness), so an object's own
    // value counts here as the assembly counts it, while the band stays the condition's (A20).
    const band = key === 'width' ? scope.type.drawFrom?.band : undefined
    const width = band && byId.has(band) ? held(byId.get(band)!)?.value : undefined
    if (typeof width === 'number' && width > 0) return width
    return sizeInForce(real, scope, key)
  }
  /**
   * `[First level count]` (a count's Count on its first level, WB45, WB53) and `[Edge length · F:
   * C]` (its edges' length by tag on its first level, ET10), as the port's measures of the name
   * give them. Null where the kind cannot have it, so it reads 0 there (`measureOutsideKind`).
   */
  const portRead = (name: string): { value: number | undefined } | null => {
    const kind = scope.type.kind
    if (isFirstLevelCountName(name)) {
      if (kind !== 'measure-count') return null
      const count = realMeasureNamed(real, 'Count')
      return {
        value: count === undefined ? undefined : count * (scope.firstLevelShare?.(false) ?? 1),
      }
    }
    const tag = edgeTagLengthRef(fields, name)
    if (!tag || !hasTaggableEdges(kind)) return null
    const length = scope.edgeLengthByTag?.(tag.field.id, tag.choice.id)
    return {
      value: length === undefined ? undefined : length * (scope.firstLevelShare?.(true) ?? 1),
    }
  }
  // WE28: the choice fields on objects a tag read can name, and a field's value as it is held.
  const tagFields = fields.filter((field) => !isHoleField(field) && isTagReadField(field))
  const rawValue = (field: PdfField): PdfFieldValue | string | number | undefined => {
    const own = scope.own?.[field.id]
    if (own !== undefined) return own
    const given = defaultOf(field.id)
    if (given?.kind === 'constant') return given.value
    return given?.kind === 'formula' ? fieldValue(field.id) : undefined
  }
  // WE29: a work item's formula converts as written, its names read with their units.
  let workItemKinds: ((name: string) => FormulaReadKind) | undefined
  const workItemValue = (field: PdfField, text: string): number | undefined => {
    const ast = astOf(text)
    if (!ast) return undefined
    workItemKinds ??= formulaReadKinds<PdfField>(
      (name) => byName.get(fold(name)),
      (each) => {
        const given = defaultOf(each.id)
        return given?.kind === 'formula' ? given.text : undefined
      },
      { workItem: true, isTagRead: (name) => !!tagReadRef(tagFields, name) },
    )
    const kinds = workItemKinds
    const result = workItemFormulaValue(
      ast,
      (name) => {
        const value = read(name)
        return value === undefined ? undefined : { value, unit: kinds(name) }
      },
      { quantity: field.quantity, unit: field.unit },
    )
    return result.ok && typeof result.value === 'number' && Number.isFinite(result.value)
      ? result.value
      : undefined
  }
  const fixedHeld = (named: PdfField | undefined, name: string) => {
    const fixed = fixedFieldOfName(fields, name)
    return fixed && fixed !== named ? held(fixed) : null
  }
  // F61: a preset's text means the fixed fields; a field that merely has the name comes after.
  const readPreset = (name: string): number | string | undefined => {
    const found = fixedHeld(undefined, name)
    return found ? found.value : read(name)
  }
  return { read, fieldValue, byId }
}

/** What a name reads with no field behind it: a measure of the drawing, else the sizes in force. */
function sizeInForce(real: RealQuantities, scope: FormulaScope, key: string) {
  for (const [measure, pick] of MEASURES) if (measure === key) return pick(real)
  switch (key) {
    case 'depth':
    case 'thickness':
      return scope.depthMm
    case 'height':
      return scope.heightMm
    // Blank reads as none: a Height with no Deduct has its whole height.
    case 'deduct':
      return scope.deductMm ?? 0
    case 'waste':
      return scope.wastePercent ?? 0
    case 'width':
      return scope.band?.thicknessMm
    case 'section area':
      return scope.footprint?.areaMm2
    case 'section perimeter':
      return scope.footprint?.perimeterMm
    case 'attached length':
      return scope.footprint ? (scope.footprint.attachedMm ?? 0) : undefined
    default: {
      const size = COUNT_SIZE_READS.find(([, name]) => fold(name) === key)?.[0]
      return size ? (countSizeMeasure(size, scope.type) ?? undefined) : undefined
    }
  }
}

/**
 * What `name` reads where no field that reaches the object holds it (F61, F8): a size of the drawing
 * (a band's Width, a footprint's Section area) or the sizes in force. Shared with the field resolver.
 */
export function sizeNamed(real: RealQuantities, scope: FormulaScope, name: string) {
  return sizeInForce(real, scope, fold(name))
}

/** The names a formula may read with no field of the name in the list (F61). */
const SIZE_NAMES: ReadonlySet<string> = new Set([
  'depth',
  'thickness',
  'height',
  'deduct',
  'waste',
  'width',
  'section area',
  'section perimeter',
  'attached length',
])

export const isSizeName = (name: string): boolean => SIZE_NAMES.has(fold(name))

/**
 * A choice or yes/no field's formula default as a formula reads it: its label (the starter's `Rebar
 * basis` = `"lb/CY"` on walls) or 1 or 0, as the field resolver gives it (`fieldValueFrom`);
 * undefined where it gives none or a value the field cannot hold.
 */
function formulaFieldValue(
  field: PdfField,
  text: string,
  read: (name: string) => number | string | undefined,
): number | string | undefined {
  const ast = astOf(text)
  if (!ast) return undefined
  const result = evaluateFormula(ast, read)
  if (!result.ok) return undefined
  const { value } = fieldValueFrom(field, result.value)
  return value === null ? undefined : readable(value)
}

/** The value of one formula, or undefined where a name it reads has none. */
export function formulaValue(
  formula: Pick<PdfConditionFormula, 'formula'>,
  read: (name: string) => number | string | undefined,
): number | undefined {
  const ast = astOf(formula.formula)
  if (!ast) return undefined
  const result = evaluateFormula(ast, read)
  return result.ok && typeof result.value === 'number' && Number.isFinite(result.value)
    ? result.value
    : undefined
}

/**
 * `real` with the condition's formula fields in: Volume, Wall area and Contact area by name, every
 * one by name in `real.formulas`; an object's own value of one wins. A condition with none keeps
 * the fixed quantities. `real` is changed; the result is the same object.
 */
export function applyConditionFormulas(real: RealQuantities, scope: FormulaScope): RealQuantities {
  const formulas = conditionFormulaFields(scope.type, scope.setup)
  if (!formulas.length) return real
  // Volume, Wall area and Contact area are the formulas' where the condition has one of the name;
  // otherwise the drawing's fixed quantity stays (a with-waste formula alone leaves them).
  const named = new Set(formulas.map((formula) => fold(formula.name)))
  if (named.has('volume')) delete real.volumeMm3
  if (named.has('wall area')) delete real.wallAreaMm2
  if (named.has('contact area')) delete real.contactAreaMm2
  const { fieldValue } = reader(real, scope)
  const values: Record<string, number> = {}
  for (const formula of formulas) {
    const value = fieldValue(formula.id)
    if (typeof value !== 'number' || !Number.isFinite(value)) continue
    const key = fold(formula.name)
    values[formula.name] = value
    if (!formula.preset) (real.formulaQuantities ??= {})[formula.name] = formula.quantity
    if (key === 'volume') real.volumeMm3 = value
    else if (key === 'wall area') real.wallAreaMm2 = value
    else if (key === 'contact area') real.contactAreaMm2 = value
  }
  if (Object.keys(values).length) real.formulas = values
  return real
}
