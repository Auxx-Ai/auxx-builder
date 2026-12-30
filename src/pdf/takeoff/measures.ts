/**
 * Every measure of a takeoff object (`ES-3`): the object's real quantities by name, whatever the
 * condition's Quantity 1–3 show, the sizes that stay editable after drawing (Thickness, Height,
 * Width: the object's own else its condition's, so a volume follows an edited depth), and on a zone
 * part its zones' number and length properties. Names and units are those of `AgentTakeoffMeasure`
 * (`src/agent/core/quantities.ts`): mm, mm², mm³, a count, or a plain number.
 *
 * The zone multiplier (`multiplier.ts`) applies as the Summary applies it (`multipliedObject`):
 * every quantity measure (`QUANTITY_MEASURES`) is multiplied by its piece's factor, weighted by the
 * pieces' real values of it across zones of different factors, so the Estimator prices what the
 * Summary and `get_takeoff` show. The rule: what sums over objects (counts, lengths, perimeters,
 * areas, volumes, segments) is multiplied; what describes one object (`sizeMeasures`: Thickness,
 * Height, Width) is not.
 *
 * Edge lengths: an area's, perimeter's or Linear's `Edge length`, `Untagged edge length` and one
 * `Edge length · <set>: <value>` per tag (`edgeLengthMeasures`), after the quantity measures, cut
 * by the part's zones and multiplied as they are. They are measures for the Estimator and the
 * formulas, never a condition's Quantity 1/2/3.
 *
 * Holes by value (`holeValueMeasures`): an area's `Hole count · <field>: <value>`, `Hole area · …`,
 * `Hole perimeter · …` and `Untagged hole …`, each a sum of its pieces' holes
 * (`RealQuantities.holes`, each whole in the part holding its center) multiplied as the quantity
 * measures are, Repeat and copies alike: not edge tags' Repeat-only rule.
 */
import { FIXED_INPUT_NAMES } from '../../project-records/fixed-fields'
import { isHoleValueMeasureName } from '../../project-records/hole-measures'
import {
  AGENT_PICK_MEASURES,
  type AgentTakeoffMeasure,
  FIRST_LEVEL_COUNT,
} from '../../agent/core/quantities'
import { COUNT_ITEM_PIECE } from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import {
  conditionNumberOf,
  conditionSizes,
  type PdfSizeSetup,
  type PdfFormulaQuantity,
  type PdfMeasurementQuantities,
  type PdfMeasurementType,
} from '../model/measurement-type'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { resolveMeasurementSettings } from '../measure/chain'
import type { RealQuantities } from '../measure/quantities'
import { countFootprintMeasure } from '../measure/count-footprint'
import { measureValue } from '../measure/scale'
import { multiplierFactor, portionsMultiplier } from './multiplier'
import type { PdfFieldPart } from '../model/field'
import {
  copiesFields,
  copiesOf,
  fieldTargetOf,
  isFirstCopy,
  markupAsCopy,
  partCountFactor,
  portionsCopy,
  type RepeatCopy,
} from './repeat'
import { categoryKey } from './categories'
import { fieldValueMeasures, markupInputs } from './inputs'
import { conditionFormulaFields } from '../measure/condition-formulas'
import { conditionRequiredFields } from '../model/condition-inputs'
import type { PdfField } from '../model/field'
import { COUNT_SIZE_MEASURE_NAMES, countSizeMeasure } from '../measure/count-footprint'
import { DRAWING_MEASURES } from '../measure/drawing-measures'
import { objectInFieldPieces, type ZonedObjectQuantities } from './quantities'
import { edgeLengthMeasures, edgeLengthsAsMeasures, objectsEdgeLengths } from './edge-lengths'
import { holeValueMeasures } from './hole-measures'
import { fieldValue, fieldValuesOfPart, rowsTotalAtPart } from './field-values'
import { isFieldRowsValue } from '../model/field'
import { rowsFieldsOf, rowsTotalFieldId, rowsTotalsOfField } from '../model/rows-field'

type Quantity = AgentTakeoffMeasure['quantity']

/** The quantity measures: name, how it reads, its value (the one list, `DRAWING_MEASURES`). */
const QUANTITY_MEASURES: readonly [string, Quantity, (q: RealQuantities) => number | undefined][] =
  DRAWING_MEASURES.map(({ name, quantity, pick }) => [name, quantity, pick])

const SUMMED: ReadonlySet<string> = new Set(QUANTITY_MEASURES.map(([name]) => name))

/** Whether a measure of this name adds over objects: a quantity or an edge length, no size. */
export const summedMeasure = (name: string): boolean =>
  SUMMED.has(name) ||
  name === FIRST_LEVEL_COUNT ||
  /edge length/i.test(name) ||
  isHoleValueMeasureName(name)

/** The drawn or edge measure called `name` (case aside), or null for any other. */
export function summedMeasureName(name: string): string | null {
  const key = categoryKey(name)
  if (/edge length/i.test(name) || isHoleValueMeasureName(name)) return name.trim()
  if (key === categoryKey(FIRST_LEVEL_COUNT)) return FIRST_LEVEL_COUNT
  return [...SUMMED].find((measure) => categoryKey(measure) === key) ?? null
}

const PICKED: ReadonlySet<string> = new Set(AGENT_PICK_MEASURES)
const measureOf = (name: string, quantity: Quantity, value: number): AgentTakeoffMeasure => ({
  name,
  quantity,
  value,
  ...(PICKED.has(name) ? { pick: true as const } : {}),
})

/** The real quantities a part (or the whole object) stands for; null without a scale. */
function partReals(document: PdfDocument, object: ZonedObjectQuantities): RealQuantities[] | null {
  if (object.portions?.length) {
    const reals = object.portions.map((portion) => portion.real)
    return reals.every((real): real is RealQuantities => !!real) ? reals : null
  }
  const quantities = measureValue(document, object.markup).quantities
  return quantities ? [quantities] : null
}

/**
 * The quantity measures of a part (or the whole object) by name, each multiplied by the zone
 * multipliers its pieces lie in (`portionsMultiplier` and `multiplierFactor`, as `multipliedObject`
 * multiplies the Summary's values); null without a scale.
 */
function partSums(
  document: PdfDocument,
  object: ZonedObjectQuantities,
): Map<string, number> | null {
  const reals = partReals(document, object)
  if (!reals) return null
  const multiplier = portionsMultiplier(document, object.markup, object.portions)
  const sums = new Map<string, number>()
  for (const [name, , pick] of QUANTITY_MEASURES) {
    if (reals.every((real) => pick(real) === undefined)) continue
    let sum = 0
    for (const real of reals) sum += pick(real) ?? 0
    sums.set(name, multiplier ? sum * multiplierFactor(multiplier, pick) : sum)
  }
  return sums
}

/** The hole measures by value of a part (or the whole object); none without holes or a scale. */
function holeMeasuresOf(
  document: PdfDocument,
  object: ZonedObjectQuantities,
): AgentTakeoffMeasure[] {
  if (object.markup.kind !== 'measure-area') return []
  const reals = partReals(document, object)
  if (!reals) return []
  return holeValueMeasures(
    document,
    object.markup,
    reals,
    portionsMultiplier(document, object.markup, object.portions),
  )
}

/**
 * A Linear's Width by the one order, as its condition's formulas read it (`FormulaScope`): a length
 * field of that name, the object's own value before the condition's, the family's and the field's,
 * then the field a band of it draws from in that order (F61, a wall's Thickness), else the band.
 * The field never redraws the band (A20), so `Solid area` and `Plan area` stay at the width drawn
 * while this reads the Volume's; a blank one leaves the band, but for a required one the condition
 * uses (WB77): that size is nobody's yet, so there is no Width, and the bid reads 0 and says it is
 * missing.
 */
function linearWidth(
  type: Pick<PdfMeasurementType, 'drawAs' | 'thicknessMm' | 'fieldDefaults' | 'folderId'> &
    Partial<Pick<PdfMeasurementType, 'drawFrom'>>,
  own: Pick<PdfMeasurementMarkup, 'fields'>,
  setup: PdfSizeSetup | undefined,
): number | undefined {
  const field = (setup?.fields as readonly PdfField[] | undefined)?.find(
    (entry) => entry.kind === 'length' && categoryKey(entry.name) === categoryKey('Width'),
  )
  if (field) {
    const held = own.fields?.[field.id]
    if (typeof held === 'number') return held
    const given = conditionNumberOf(type, field.id, setup)
    if (given !== undefined) return given
  }
  const band = type.drawFrom?.band
  if (band) {
    const held = own.fields?.[band]
    if (typeof held === 'number' && held > 0) return held
    const given = conditionNumberOf(type, band, setup)
    if (given !== undefined && given > 0) return given
  }
  if (
    field?.required &&
    conditionRequiredFields(setup ?? {}, type).some((entry) => entry.id === field.id)
  )
    return undefined
  return type.drawAs === 'band' ? type.thicknessMm : undefined
}

/**
 * The sizes of a condition or of a measurement's settings (Thickness, Height, Width) as measures,
 * and a sized count's one footprint (`Section area`, `Section perimeter`: one column's, whatever
 * the markup's count, where Footprint area and perimeter sum its points). `own`: the object's
 * values, for a Width that is a field; absent, the condition's size. `setup`: the document's
 * records, for the fields and the family.
 */
export function sizeMeasures(
  type: Pick<
    PdfMeasurementType,
    | 'kind'
    | 'drawAs'
    | 'thicknessMm'
    | 'countShape'
    | 'countWidthMm'
    | 'countLengthMm'
    | 'countDiameterMm'
    | 'fieldDefaults'
    | 'folderId'
  >,
  quantities: Pick<PdfMeasurementQuantities, 'depthMm' | 'heightMm'>,
  own: Pick<PdfMeasurementMarkup, 'fields'> = {},
  setup?: PdfSizeSetup,
): AgentTakeoffMeasure[] {
  const width =
    type.kind === 'measure-polylength'
      ? linearWidth(type, own, setup)
      : type.kind === 'measure-count' && type.countShape === 'rectangular'
        ? type.countWidthMm
        : type.kind === 'measure-count' && type.countShape === 'round'
          ? type.countDiameterMm
          : undefined
  const out: AgentTakeoffMeasure[] = []
  const size = (name: string, mm: number | undefined) => {
    if (mm !== undefined && Number.isFinite(mm) && mm > 0)
      out.push({ name, quantity: 'length', value: mm })
  }
  size(FIXED_INPUT_NAMES.depthMm, quantities.depthMm)
  size('Height', quantities.heightMm)
  size('Width', width)
  const footprint = countFootprintMeasure(type)
  if (footprint) {
    out.push({ name: 'Section area', quantity: 'area', value: footprint.areaMm2 })
    size('Section perimeter', footprint.perimeterMm)
    for (const key of [
      'sectionWidth',
      'sectionLength',
      'sectionDiameter',
      'longSide',
      'shortSide',
    ] as const) {
      const value = countSizeMeasure(key, type)
      if (typeof value === 'number') size(COUNT_SIZE_MEASURE_NAMES[key], value)
    }
  }
  return out
}

/**
 * A count on its first level, once (WB45, WB53, as an edge tag is): undefined for an object that is
 * no count. With one level or none it is the count, its Repeat on it, as an edge tag's is. Levels
 * are copies, each at its own Repeat (`partCountFactor`, F18): a row of one level is that copy
 * already; a row of every level takes the first copy's part of the count. The levels are the values
 * of the first copies field the object holds two or more of, read from its field values (F5), and a
 * row's level is the copy its pieces stand for or its `fieldClip`'s.
 */
function firstLevelCount(
  document: PdfDocument,
  object: ZonedObjectQuantities,
  sums: ReadonlyMap<string, number> | null,
): number | undefined {
  const count = sums?.get('Count')
  if (count === undefined || object.markup.kind !== 'measure-count') return undefined
  const portions = object.portions ?? []
  const part = portions.length === 1 ? portions[0].part : undefined
  const levels = copiesFields(document)
    .map((field) => ({ field, names: copiesOf(document, object.markup, field.id, part) }))
    .find((entry) => entry.names.length > 1)
  if (!levels) return count
  const fieldId = levels.field.id
  const firstOf = (name: string) => isFirstCopy(document, object.markup, { [fieldId]: name }, part)
  // A row of one level: the copy its pieces stand for, else its split by the field (F21).
  const clip = object.fieldClip?.find((entry) => entry.fieldId === fieldId)
  const clipped =
    clip?.keys.size === 1
      ? levels.names.find((name) => clip.keys.has(categoryKey(name)))
      : undefined
  const named = portionsCopy(object.portions)?.[fieldId] ?? clipped
  if (named !== undefined) return firstOf(named) ? count : 0
  const first = levels.names.find(firstOf) ?? levels.names[0]
  const every = partCountFactor(document, object.markup, part)
  const once = partCountFactor(document, object.markup, part, { [fieldId]: first })
  return every > 0 ? (count * once) / every : count
}

const firstLevelMeasure = (value: number | undefined): AgentTakeoffMeasure[] =>
  value === undefined ? [] : [{ name: FIRST_LEVEL_COUNT, quantity: 'count', value }]

/**
 * The measures of a takeoff object or one of its zone parts: every quantity it has, multiplied by
 * its zones' multipliers (none without a scale, but a sized count's), its edge lengths by tag, its
 * sizes, and its zones' number and length properties.
 */
export function takeoffMeasures(
  document: PdfDocument,
  object: ZonedObjectQuantities,
): AgentTakeoffMeasure[] {
  const sums = partSums(document, object)
  const out: AgentTakeoffMeasure[] = []
  for (const [name, quantity] of QUANTITY_MEASURES) {
    const value = sums?.get(name)
    if (value !== undefined) out.push(measureOf(name, quantity, value))
  }
  const settings = resolveMeasurementSettings(document, object.markup)
  const measures = [
    ...out,
    ...edgeLengthMeasures(document, object),
    ...holeMeasuresOf(document, object),
    ...sizeMeasures(
      settings.type,
      settings.quantities,
      object.markup as PdfMeasurementMarkup,
      document.records,
    ),
    ...firstLevelMeasure(firstLevelCount(document, object, sums)),
  ]
  return [
    ...measures,
    ...fieldMeasures(document, object, measures),
    ...rowsTotalMeasures(document, object),
  ]
}

/**
 * takeoff-fields.md F3, F13: the object's number and length fields as measures, by the one order
 * (`fieldValuesOfPart`), in a document with a field list; a name a measure in `taken` already has
 * is left out, so nothing a bid read moves while the old sizes and properties last.
 */
function fieldMeasures(
  document: PdfDocument,
  object: ZonedObjectQuantities,
  taken: readonly AgentTakeoffMeasure[],
): AgentTakeoffMeasure[] {
  if (!document.records.fields?.length) return []
  const names = new Set(taken.map((measure) => categoryKey(measure.name)))
  const out: AgentTakeoffMeasure[] = []
  // F6: a part reads its own values, piece by piece (each portion with its part and copy, F11, F7:
  // a level's row reads what its own value brings), as the port's fields do; a markup uncut, the
  // whole object.
  const portions = object.portions ?? []
  const pieces = portions.length && portions.every((portion) => portion.part) ? portions : null
  const read = (part: PdfFieldPart | undefined, copy: RepeatCopy | undefined) => {
    const target = fieldTargetOf(markupAsCopy(object.markup, copy), part)
    return fieldValuesOfPart(document, target.markup, target.part)
  }
  const each = pieces
    ? pieces.map((portion) => ({
        share: portion.share,
        values: read(portion.part, portion.copies),
      }))
    : [{ share: 1, values: read(undefined, portionsCopy(object.portions)) }]
  for (const field of document.records.fields) {
    if (names.has(categoryKey(field.name))) continue
    if (field.kind !== 'number' && field.kind !== 'length') continue
    const numbers = each.flatMap(({ share, values }) => {
      const value = values[field.id]?.value
      return typeof value === 'number' ? [{ share, value }] : []
    })
    if (!numbers.length) continue
    const quantity: Quantity = field.kind === 'length' ? 'length' : (field.quantity ?? 'number')
    // What adds over pieces (a number that measures a length, an area, a volume or a count, such
    // as Volume = [Area] * [Thickness]) is their sum; a size (Height) or a plain number their mean by
    // share, which is the value where the pieces agree.
    const weight = numbers.reduce((sum, entry) => sum + entry.share, 0)
    const value =
      field.kind === 'number' && field.quantity && field.quantity !== 'number'
        ? numbers.reduce((sum, entry) => sum + entry.value, 0)
        : numbers.every((entry) => entry.value === numbers[0].value) || weight <= 0
          ? numbers[0].value
          : numbers.reduce((sum, entry) => sum + entry.value * entry.share, 0) / weight
    out.push({ name: field.name, quantity, value })
  }
  return out
}

/**
 * The measures of several objects of one condition summed: quantities and edge lengths add (each
 * object's multiplied by its zones' multipliers), sizes are the condition's own (`sizeMeasures` of
 * the condition), zone properties are left out.
 */
export function summedTakeoffMeasures(
  document: PdfDocument,
  objects: readonly ZonedObjectQuantities[],
  type: PdfMeasurementType,
): AgentTakeoffMeasure[] {
  const sums = new Map<string, number>()
  let firstLevel: number | undefined
  for (const object of objects) {
    const part = partSums(document, object)
    for (const [name, value] of part ?? []) sums.set(name, (sums.get(name) ?? 0) + value)
    const count = firstLevelCount(document, object, part)
    if (count !== undefined) firstLevel = (firstLevel ?? 0) + count
  }
  return [
    ...QUANTITY_MEASURES.flatMap(([name, quantity]) => {
      const value = sums.get(name)
      return value === undefined ? [] : [measureOf(name, quantity, value)]
    }),
    ...edgesOf(document, objects),
    ...summedHoleMeasures(document, objects),
    ...sizeMeasures(type, conditionSizes(type, document.records), {}, document.records),
    ...firstLevelMeasure(firstLevel),
    ...summedRowsTotals(document, objects),
  ]
}

/** The hole measures by value of several objects added by name, in the order first read. */
function summedHoleMeasures(
  document: PdfDocument,
  objects: readonly ZonedObjectQuantities[],
): AgentTakeoffMeasure[] {
  const sums = new Map<string, AgentTakeoffMeasure>()
  for (const object of objects)
    for (const measure of holeMeasuresOf(document, object)) {
      const held = sums.get(measure.name)
      sums.set(
        measure.name,
        held ? { ...held, value: (held.value ?? 0) + (measure.value ?? 0) } : measure,
      )
    }
  return [...sums.values()]
}

/** `rowsTotalMeasures` of several objects added by name, in the order first read. */
function summedRowsTotals(
  document: PdfDocument,
  objects: readonly ZonedObjectQuantities[],
): AgentTakeoffMeasure[] {
  const sums = new Map<string, AgentTakeoffMeasure>()
  for (const object of objects)
    for (const measure of rowsTotalMeasures(document, object)) {
      const held = sums.get(measure.name)
      sums.set(
        measure.name,
        held ? { ...held, value: (held.value ?? 0) + (measure.value ?? 0) } : measure,
      )
    }
  return [...sums.values()]
}

/** The copies of `part` as named combinations: `named` fixed, every value of the other copies fields. */
function copyCombinations(
  document: PdfDocument,
  markup: PdfMarkup,
  part: PdfFieldPart | undefined,
  named: RepeatCopy | undefined,
): (RepeatCopy | undefined)[] {
  let combos: Record<string, string>[] = [{}]
  for (const field of copiesFields(document)) {
    const held = named?.[field.id]
    const names = held !== undefined ? [held] : copiesOf(document, markup, field.id, part)
    if (names.length)
      combos = combos.flatMap((combo) => names.map((name) => ({ ...combo, [field.id]: name })))
  }
  return combos.map((combo) => (Object.keys(combo).length ? combo : undefined))
}

/**
 * What `read` gives `object` over its pieces and copies, each counted at its Repeat and Levels (OP7):
 * a part's total is its share already (OP11), and a piece with no part takes its share of the whole.
 * Null: nothing read.
 */
function rowsTotalOverPieces(
  document: PdfDocument,
  object: ZonedObjectQuantities,
  read: (markup: PdfMarkup, part: PdfFieldPart | undefined) => number | null,
): number | null {
  const portions = object.portions ?? []
  const pieces = portions.length ? portions : [{ share: 1 } as const]
  let sum: number | null = null
  for (const piece of pieces) {
    const part = 'part' in piece ? piece.part : undefined
    const named = 'copies' in piece ? piece.copies : undefined
    for (const copy of copyCombinations(document, object.markup, part, named)) {
      const target = fieldTargetOf(markupAsCopy(object.markup, copy), part)
      const value = read(target.markup, target.part)
      if (value === null) continue
      sum =
        (sum ?? 0) +
        value * (part ? 1 : piece.share) * partCountFactor(document, object.markup, part, copy)
    }
  }
  return sum
}

const quantityOfDefinition = (field: PdfField): Quantity =>
  field.kind === 'length' ? 'length' : (field.quantity ?? 'number')

/**
 * The totals of `object`'s Rows fields as measures (OP12, "Where it shows": Summary, Totals, Markups
 * List and labels read totals only), by `Field · Variable`. Added up over its pieces and multiplied
 * by Repeat and Levels as a drawn quantity is (OP7). An object holding no rows gives none of them, so
 * an object with no rows reads as it did, and a total reading one reads 0.
 */
export function rowsTotalMeasures(
  document: PdfDocument,
  object: ZonedObjectQuantities,
): AgentTakeoffMeasure[] {
  const out: AgentTakeoffMeasure[] = []
  for (const rows of rowsFieldsOf(document.records.fields)) {
    const held = fieldValue(document, object.markup, rows.id)
    if (held.notUsed || !isFieldRowsValue(held.value) || !held.value.length) continue
    for (const { variableId, name, definition } of rowsTotalsOfField(rows)) {
      const id = rowsTotalFieldId(rows.id, variableId)
      const value = rowsTotalOverPieces(document, object, (markup, part) => {
        const read = fieldValue(document, markup, id, part)
        return typeof read.value === 'number' ? read.value : null
      })
      if (value !== null) out.push(measureOf(name, quantityOfDefinition(definition), value))
    }
  }
  return out
}

/**
 * Fields added up over `objects`: what a takeoff total reads of a field. Every copy of a piece
 * reads its own value (F7, F11) and counts at its own Repeat (`partCountFactor`), so a field under
 * Repeat 9 counts nine times, as on 9 Levels and as drawn measures do. `fieldMeasures` is
 * unchanged: it counts once under Repeat, and the estimate reads it.
 *
 * What adds over pieces (a number that measures a length, an area, a volume or a count) is the piece's
 * own; a size or a plain number is the object's, so a piece takes its share, and a total filtered by a
 * zone and the totals of the other zones add up to the unfiltered one.
 */
export function summedFieldValues(
  document: PdfDocument,
  objects: readonly ZonedObjectQuantities[],
  reads: readonly { key: string; fieldIds: readonly string[]; rowsTotal?: string }[],
): Record<string, number> {
  const sums: Record<string, number> = {}
  const fields = new Map((document.records.fields ?? []).map((field) => [field.id, field]))
  for (const object of objects)
    for (const { key, fieldIds, rowsTotal } of reads) {
      // OP12: a Rows field's total, with its own filters (OP42).
      if (rowsTotal !== undefined) {
        const value = rowsTotalOverPieces(document, object, (markup, part) =>
          rowsTotalAtPart(document, markup, rowsTotal, part),
        )
        if (value !== null) sums[key] = (sums[key] ?? 0) + value
        continue
      }
      const ids = fieldIds.filter((id) => fields.has(id))
      if (!ids.length) continue
      const cut = objectInFieldPieces(document, object, ids)
      const pieces = cut.portions?.length ? cut.portions : [{ share: 1 } as const]
      for (const piece of pieces) {
        const part = 'part' in piece ? piece.part : undefined
        const named = 'copies' in piece ? piece.copies : undefined
        for (const copy of copyCombinations(document, object.markup, part, named)) {
          const target = fieldTargetOf(markupAsCopy(object.markup, copy), part)
          for (const id of ids) {
            const field = fields.get(id)!
            const resolved = fieldValue(document, target.markup, id, target.part)
            if (resolved.notUsed || typeof resolved.value !== 'number') continue
            const adds = field.kind === 'number' && field.quantity && field.quantity !== 'number'
            const weight = adds ? 1 : piece.share
            sums[key] =
              (sums[key] ?? 0) +
              resolved.value * weight * partCountFactor(document, object.markup, part, copy)
            break
          }
        }
      }
    }
  return sums
}

/**
 * What takeoff object `markup` reads of condition `hostId`, the one it belongs to: the condition's
 * sizes and its inputs' defaults, the row's own values being another object's.
 */
export function hostConditionMeasures(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  hostId: string,
): AgentTakeoffMeasure[] {
  const host = document.records.measurementTypes.find((type) => type.id === hostId)
  if (!host) return []
  const sizes = sizeMeasures(host, conditionSizes(host, document.records), {}, document.records)
  // No object's values, a piece of a count's items among them.
  const {
    fields: _own,
    [COUNT_ITEM_PIECE]: _piece,
    ...rest
  } = markup as PdfMarkup & { fields?: unknown; [COUNT_ITEM_PIECE]?: unknown }
  const asHost = { ...rest, typeId: hostId } as PdfMarkup
  return [
    ...sizes,
    ...fieldValueMeasures(
      markupInputs(document, asHost)
        .filter(({ field }) => !field.unlinked)
        .map(({ field, value }) => ({ name: field.name, kind: field.kind, value })),
      sizes.map((size) => size.name),
    ),
  ]
}

/** The edge length measures of `objects` summed; none when no object has taggable edges. */
function edgesOf(
  document: PdfDocument,
  objects: readonly ZonedObjectQuantities[],
): AgentTakeoffMeasure[] {
  const lengths = objectsEdgeLengths(document, objects)
  return lengths ? edgeLengthsAsMeasures(document, lengths) : []
}

const FORMULA_MEASURE: Readonly<Record<PdfFormulaQuantity, Quantity>> = {
  length: 'length',
  area: 'area',
  volume: 'volume',
  count: 'count',
  number: 'number',
}

/**
 * The condition's formulas of a takeoff object or one of its zone parts (WB50), as measures: summed
 * over its pieces and multiplied as a quantity is. Kept out of `takeoffMeasures`, so a variable reads
 * one only through a field of its name.
 */
export function takeoffFormulaMeasures(
  document: PdfDocument,
  object: ZonedObjectQuantities,
): AgentTakeoffMeasure[] {
  const type = resolveMeasurementSettings(document, object.markup).type
  const formulas = conditionFormulaFields(type, document.records)
  if (!formulas.length) return []
  const reals = partReals(document, object)
  if (!reals) return []
  const multiplier = portionsMultiplier(document, object.markup, object.portions)
  return formulas.flatMap((formula) => {
    const pick = (real: RealQuantities) => real.formulas?.[formula.name]
    if (reals.every((real) => pick(real) === undefined)) return []
    const sum = reals.reduce((total, real) => total + (pick(real) ?? 0), 0)
    return [
      {
        name: formula.name,
        quantity: FORMULA_MEASURE[formula.quantity],
        value: multiplier ? sum * multiplierFactor(multiplier, pick) : sum,
      },
    ]
  })
}

/** The formulas of several objects of one condition, summed by name. */
export function summedFormulaMeasures(
  document: PdfDocument,
  objects: readonly ZonedObjectQuantities[],
): AgentTakeoffMeasure[] {
  const sums = new Map<string, AgentTakeoffMeasure>()
  for (const object of objects)
    for (const measure of takeoffFormulaMeasures(document, object)) {
      const held = sums.get(measure.name)
      sums.set(
        measure.name,
        held ? { ...held, value: (held.value ?? 0) + (measure.value ?? 0) } : measure,
      )
    }
  return [...sums.values()]
}
