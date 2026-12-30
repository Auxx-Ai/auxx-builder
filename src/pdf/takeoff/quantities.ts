/**
 * The quantities of conditions: OST's Quantity 1/2/3 per condition kind, the quantities of one
 * takeoff object, and the sums behind `conditionTotalsInDocument` (`quantities-scan.ts`), the
 * totals the Conditions panel shows and the Summary sums by group. Values come from `measureValue`
 * (the Markups List's and the labels' one function), so every list agrees by construction.
 *
 * The table per kind (and a Linear band's) is `measure/condition-quantities.ts`.
 *
 * Totals are written in the format of the condition's first calibrated object by creation date
 * (`totalFormat`, the Markups List's mixed-unit rule). An object on an uncalibrated page adds
 * nothing to lengths and areas and is counted in `uncalibrated`; counts still add.
 *
 * `takeoffObjectQuantities` reads the object it is given: a count whose items hold their own values
 * reaches it as its pieces (`quantities-scan.ts`), so nothing here needs to know of them.
 *
 * Repeat: every sum multiplies each object, or each part of it, by its Repeat factor and its Levels
 * copies (`multipliedObject`, `multiplier.ts`, `repeat.ts`). Parts by a field's value (F6, F21)
 * come from `splitObjectByField`: the resolver's `fieldSplit` cuts the object by the zones that set
 * the field, and a copies field (F11) gives one whole copy per value.
 */
import { naturalCollator } from '../../units/collation'
import { isFieldNames } from '../model/field'
import type { PdfMeasureFormat } from '../model/calibration'
import { countItemPieceOf } from '../model/count-geometry'
import type { PdfDocument, PdfDocumentRecords } from '../model/document'
import type { PdfMeasurementMarkup } from '../model/markup'
import { isDefaultMeasurementType, type PdfMeasurementType } from '../model/measurement-type'
import { conditionsOf } from '../model/takeoff-tree'
import type { SheetQuery } from '../store/types'
import {
  isTakeoffKind,
  type PdfConditionKind,
  type PdfTakeoffQuantityNumber,
} from '../model/takeoff'
import {
  CONDITION_QUANTITIES,
  type ConditionColumnsSource,
  type ConditionQuantityDef,
  conditionQuantityDefs,
} from '../measure/condition-quantities'
import { formatMeasureQuantity } from '../measure/format'
import {
  type PaperMeasure,
  type PdfLoopLengths,
  quantityApplies,
  type RealQuantities,
  wasteFactor,
} from '../measure/quantities'
import { measurementTypeOf } from '../measure/chain'
import {
  conditionFormulaFields,
  isEdgeTagLengthName,
  isFirstLevelCountName,
} from '../measure/condition-formulas'
import { measureValue, totalFormat } from '../measure/scale'
import { resolveMeasurementSettings, withLevelColumns } from '../measure/chain'
import { markupAsFieldCopy } from '../model/field-copy'
import { isLevelsField, LEVELS_FIELD_ID } from '../../project-records/fixed-fields'
import { multiplierFactor, type ObjectMultiplier, portionsMultiplier } from './multiplier'
import type { PdfField, PdfFieldPart, PdfFieldResolved } from '../model/field'
import { categoryKey } from '../model/zone'
import { fieldSplit, fieldValue } from './field-values'
import type { RepeatCopy } from './repeat'
import {
  isTakeoffMarkup,
  type PdfZoneCellZone,
  type PdfZoneSplitPart,
  zoneCellSplit,
  zonePartQuantities,
  zoneSplit,
} from './zone-split'

export { CONDITION_QUANTITIES, type ConditionQuantityDef, conditionQuantityDefs }

/** The quantity column `number` of a condition kind, or undefined. */
export const conditionQuantityDef = (
  kind: PdfConditionKind,
  number: PdfTakeoffQuantityNumber,
): ConditionQuantityDef | undefined => CONDITION_QUANTITIES[kind].find((q) => q.number === number)

/** The quantities of one takeoff object: one value per quantity number (undefined: none). */
export interface TakeoffObjectQuantities {
  markup: PdfMeasurementMarkup
  values: Readonly<Partial<Record<PdfTakeoffQuantityNumber, number>>>
  /** Its scale's format; null without one. */
  format: PdfMeasureFormat | null
  /** On a page (or region) without a scale: its lengths and areas add nothing. */
  uncalibrated: boolean
  /** Its Waste % (the condition's or its own): the with-waste totals, `values` stay neat. */
  wastePercent: number
  /**
   * An area's or perimeter's real Outer, Inner and Total loop lengths (A6; the Summary's loop
   * length columns), with slope; absent for other kinds or without a scale.
   */
  loops?: PdfLoopLengths
  /**
   * The Summary's extra quantity columns: a sized count's footprint area, perimeter and contact
   * area, and any object's volume; real neat values. Absent: none.
   */
  extras?: TakeoffExtraQuantities
  /**
   * How its values were multiplied by Repeat and Levels copies (`multipliedObject`, F18, F11);
   * absent: as drawn.
   */
  multiplier?: ObjectMultiplier
}

/** The extra quantities of a takeoff object (Summary columns beside Quantity 1/2/3). */
export type TakeoffExtraQuantities = Partial<
  Pick<RealQuantities, 'footprintAreaMm2' | 'footprintPerimeterMm' | 'contactAreaMm2' | 'volumeMm3'>
> & {
  /** The condition's formulas by name, summed as a quantity is (WB48). */
  formulas?: Record<string, number>
}
export const TAKEOFF_EXTRA_KEYS = [
  'footprintAreaMm2',
  'footprintPerimeterMm',
  'contactAreaMm2',
  'volumeMm3',
] as const satisfies readonly (keyof TakeoffExtraQuantities)[]

/** The extra quantities of real quantities, or nothing when it has none. */
const extrasOf = (q: RealQuantities | null | undefined): { extras?: TakeoffExtraQuantities } => {
  if (!q) return {}
  const extras: TakeoffExtraQuantities = {}
  for (const key of TAKEOFF_EXTRA_KEYS) if (q[key] !== undefined) extras[key] = q[key]
  if (q.formulas) extras.formulas = { ...q.formulas }
  return Object.keys(extras).length ? { extras } : {}
}

const sumExtras = (list: readonly (TakeoffExtraQuantities | undefined)[]) => {
  const out: TakeoffExtraQuantities = {}
  for (const extras of list)
    if (extras)
      for (const key of TAKEOFF_EXTRA_KEYS)
        if (extras[key] !== undefined) out[key] = (out[key] ?? 0) + (extras[key] ?? 0)
  for (const extras of list)
    for (const [name, value] of Object.entries(extras?.formulas ?? {}))
      (out.formulas ??= {})[name] = (out.formulas[name] ?? 0) + value
  return Object.keys(out).length ? { extras: out } : {}
}

const sumLoops = (list: readonly (PdfLoopLengths | undefined)[]) => {
  const present = list.filter((loops): loops is PdfLoopLengths => !!loops)
  if (!present.length) return {}
  return {
    loops: present.reduce((sum, loops) => ({
      outerMm: sum.outerMm + loops.outerMm,
      innerMm: sum.innerMm + loops.innerMm,
      totalMm: sum.totalMm + loops.totalMm,
    })),
  }
}

/** The quantities of a takeoff object (a measurement of a takeoff kind). */
export function takeoffObjectQuantities(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
): TakeoffObjectQuantities | null {
  if (!isTakeoffKind(markup.kind)) return null
  const value = measureValue(document, markup)
  const values: Partial<Record<PdfTakeoffQuantityNumber, number>> = {}
  const q = value.quantities
  if (q)
    for (const quantity of conditionQuantityDefs(withLevelColumns(document, value.settings.type))) {
      if (quantity.scaled && !value.format) continue
      const picked = quantity.pick(q)
      if (picked !== undefined) values[quantity.number] = picked
    }
  return {
    markup,
    values,
    format: value.format,
    uncalibrated: value.scaled && !value.scale,
    wastePercent: quantityApplies('wastePercent', markup.kind)
      ? (value.settings.quantities.wastePercent ?? 0)
      : 0,
    ...(q?.loopLengths && value.format ? { loops: q.loopLengths } : {}),
    ...(value.format ? extrasOf(q) : {}),
  }
}

/** One quantity column's total. */
export interface ConditionQuantityTotal {
  def: ConditionQuantityDef
  /** The sum (mm, mm², mm³, items); null when no object has a value. */
  value: number | null
  /** The sum as written ('' for none). */
  text: string
  /**
   * The sum with each object's waste (a count rounded up once, on the sum); null with `value`.
   * Equal to `value` when no object has waste.
   */
  withWaste: number | null
  /** `withWaste` as written. */
  withWasteText: string
}

/** A condition's totals over some of its objects. */
export interface ConditionTotals {
  typeId: string
  kind: PdfConditionKind
  /** The objects summed. */
  markupIds: readonly string[]
  objectCount: number
  /** Objects on pages without a scale (their lengths and areas add nothing). */
  uncalibrated: number
  /** The format the totals are written in; null without a calibrated object. */
  format: PdfMeasureFormat | null
  /** Quantity 1, 2 and 3 (absent where the kind has none). */
  quantities: Readonly<Partial<Record<PdfTakeoffQuantityNumber, ConditionQuantityTotal>>>
  /** Some object was multiplied by Repeat or Levels copies (F18, F11). */
  multiplied: boolean
  /** The factors other than 1 that multiplied some object, ascending (the "×9" tooltips). */
  repeats: readonly number[]
  /**
   * The objects with a piece in a multiplier zone without a value, by markup id: always empty since
   * Repeat (F18) defaults to 1; kept for the readers that still show it.
   */
  withoutMultiplierValue: readonly string[]
}

/**
 * `object` with its values, loop lengths and extra quantities multiplied by its Repeat factor and
 * Levels copies (F18, F11; `multiplier.ts`), per part: each quantity by its factor, weighted across
 * pieces of different factors. Unchanged when nothing multiplies it. Not for an object already
 * multiplied.
 */
export function multipliedObject<T extends TakeoffObjectQuantities>(
  document: PdfDocument,
  object: T & { portions?: readonly ZonePortion[] },
): T {
  const multiplier = portionsMultiplier(document, object.markup, object.portions)
  if (!multiplier) return object
  const values: Values = {}
  const defs = conditionQuantityDefs(
    withLevelColumns(document, measurementTypeOf(document, object.markup)),
  )
  for (const [key, value] of Object.entries(object.values)) {
    if (value === undefined) continue
    const number = Number(key) as PdfTakeoffQuantityNumber
    const def = defs.find((quantity) => quantity.number === number)
    values[number] = value * multiplierFactor(multiplier, def?.pick)
  }
  const out: T = { ...object, values, multiplier }
  if (object.loops) {
    const loops = object.loops
    const factor = (key: keyof PdfLoopLengths) =>
      multiplierFactor(multiplier, (real) => real.loopLengths?.[key])
    out.loops = {
      outerMm: loops.outerMm * factor('outerMm'),
      innerMm: loops.innerMm * factor('innerMm'),
      totalMm: loops.totalMm * factor('totalMm'),
    }
  }
  if (object.extras) {
    const extras: TakeoffExtraQuantities = {}
    for (const key of TAKEOFF_EXTRA_KEYS) {
      const value = object.extras[key]
      if (value !== undefined)
        extras[key] = value * multiplierFactor(multiplier, (real) => real[key])
    }
    for (const [name, value] of Object.entries(object.extras.formulas ?? {}))
      (extras.formulas ??= {})[name] =
        value * multiplierFactor(multiplier, (real) => real.formulas?.[name])
    out.extras = extras
  }
  return out
}

/**
 * The markups among `objects` with a piece in a zone of a multiplier set that has no value (counted
 * once), once each: none since Repeat (F18), which defaults to 1.
 */
export function withoutMultiplierValue(
  document: PdfDocument,
  objects: readonly (TakeoffObjectQuantities & { portions?: readonly ZonePortion[] })[],
): string[] {
  const ids = new Set<string>()
  for (const object of objects)
    if (
      (object.multiplier ?? portionsMultiplier(document, object.markup, object.portions))
        ?.withoutValue
    )
      ids.add(object.markup.id)
  return [...ids]
}

/**
 * How many drawn objects `objects` are: each once, a count's pieces (`countItemPieces`) being one
 * object however many item groups it holds, as a zone's parts are in one line.
 */
export function drawnObjectCount(objects: readonly Pick<TakeoffObjectQuantities, 'markup'>[]) {
  const counts = new Set<string>()
  let drawn = 0
  for (const { markup } of objects) {
    if (countItemPieceOf(markup)) counts.add(markup.id)
    else drawn++
  }
  return drawn + counts.size
}

/**
 * Sums the quantities of `objects` of one condition kind (the format: `totalFormat`), each
 * multiplied by its Repeat factor and Levels copies (`multipliedObject`, F18, F11).
 */
export function sumTakeoffQuantities(
  document: PdfDocument,
  typeId: string,
  kind: PdfConditionKind,
  drawn: readonly TakeoffObjectQuantities[],
): ConditionTotals {
  const objects = drawn.map((object) => multipliedObject(document, object))
  // Sized counts on pages without a scale write in their own (fallback) format.
  const format =
    totalFormat(
      document,
      objects.map((object) => object.markup),
    ) ??
    objects.find((object) => object.format)?.format ??
    null
  const quantities: Partial<Record<PdfTakeoffQuantityNumber, ConditionQuantityTotal>> = {}
  const type = document.records.measurementTypes.find((candidate) => candidate.id === typeId)
  for (const quantity of type
    ? conditionQuantityDefs(withLevelColumns(document, type))
    : CONDITION_QUANTITIES[kind]) {
    let value: number | null = null
    let wasted: number | null = null
    for (const object of objects) {
      const picked = object.values[quantity.number]
      if (picked === undefined) continue
      value = (value ?? 0) + picked
      wasted = (wasted ?? 0) + picked * wasteFactor(object.wastePercent)
    }
    const count = quantity.quantity === 'count'
    // A count with waste is rounded up once, on the sum (a float error does not round up).
    if (count && wasted !== null) wasted = Math.ceil(wasted - 1e-9)
    const written = (sum: number | null) =>
      sum === null
        ? ''
        : count
          ? String(sum)
          : format
            ? formatMeasureQuantity(sum, quantity.quantity, format)
            : ''
    const text = written(value)
    const withWasteText = written(wasted)
    quantities[quantity.number] = {
      def: quantity,
      value: text ? value : null,
      text,
      withWaste: text ? wasted : null,
      withWasteText: text ? withWasteText : '',
    }
  }
  return {
    typeId,
    kind,
    markupIds: [...new Set(objects.map((object) => object.markup.id))],
    objectCount: drawnObjectCount(objects),
    uncalibrated: drawnObjectCount(objects.filter((object) => object.uncalibrated)),
    format,
    quantities,
    multiplied: objects.some((object) => object.multiplier),
    repeats: [...new Set(objects.flatMap((object) => object.multiplier?.factors ?? []))]
      .filter((factor) => factor !== 1)
      .sort((a, b) => a - b),
    withoutMultiplierValue: withoutMultiplierValue(document, objects),
  }
}

/**
 * The Default conditions no markup on any page of `sheets` uses, except `keepId` (the active one):
 * the Conditions panel and the pricing table leave them out (`idleDefaultConditionIds` over the
 * store's usage).
 */
export function idleDefaultConditions(
  sheets: SheetQuery,
  records: Pick<PdfDocumentRecords, 'measurementTypes'>,
  keepId: string | null = null,
): Set<string> {
  return new Set(
    conditionsOf(records)
      .filter(
        (type) =>
          isDefaultMeasurementType(type) &&
          type.id !== keepId &&
          !sheets.usage({ kind: 'condition', id: type.id }).markupIds.length,
      )
      .map((type) => type.id),
  )
}

/** The quantity numbers a condition shows: its kind's, minus those it hides. */
export function shownConditionQuantities(
  type: ConditionColumnsSource & Pick<PdfMeasurementType, 'hiddenQuantities'>,
  hiddenForPanel: readonly PdfTakeoffQuantityNumber[] = [],
): PdfTakeoffQuantityNumber[] {
  if (!isTakeoffKind(type.kind)) return []
  const hidden = new Set([...(type.hiddenQuantities ?? []), ...hiddenForPanel])
  return conditionQuantityDefs(type)
    .map((quantity) => quantity.number)
    .filter((number) => !hidden.has(number))
}

// ── Zones ──

/**
 * Takeoff quantities inside zones: the Summary's Zone set breakdown and zone filter and the
 * Conditions panel's Zone select sum the parts of objects a zone holds, from `zoneSplit` and
 * `zonePartQuantities`, as `TakeoffObjectQuantities` so every sum stays `sumTakeoffQuantities`.
 *
 * A part object remembers which zones of which set it is (`zone`). Restricting it again by the same
 * set keeps the parts of both; by another set, the object is clipped by both sets at once
 * (`zoneCellSplit`), so each part is the exact piece inside a zone of every set.
 */

/** The zones of one set an object part stands for (`null`: (No zone)). */
export interface ZoneRestriction {
  setId: string
  names: ReadonlySet<string | null>
}

/**
 * A piece of a markup that an object part stands for: its real quantities when computed for the
 * piece (`null` without a scale) and its share of the whole markup. Custom columns are summed over
 * portions.
 */
export interface ZonePortion {
  /** PLV21: `real` is this copy's alone, on its level's Height and Deduct. */
  ownLevel?: true
  real: RealQuantities | null
  share: number
  /** The zone of each set the piece lies in, in the order the sets were applied. */
  zones?: readonly PdfZoneCellZone[]
  /** takeoff-fields.md F6: where the piece lies, as the resolver asks it (`splitObjectByField`). */
  part?: PdfFieldPart
  /** F11: the copy of each copies field the piece stands for (a row per level); absent: every copy. */
  copies?: RepeatCopy
}

/** An object's quantities, maybe only its part inside some zones of a set. */
export interface ZonedObjectQuantities extends TakeoffObjectQuantities {
  zone?: ZoneRestriction
  /**
   * Every set's restriction in the order applied, when there are two or more (`zone` is the first);
   * absent: `zone` alone.
   */
  clip?: readonly ZoneRestriction[]
  /** The pieces of the markup this part is; absent: the whole markup. */
  portions?: readonly ZonePortion[]
  /**
   * takeoff-fields.md F6, F21: the values of each field it was split by (`splitObjectByField`), in
   * the order applied; absent: none.
   */
  fieldClip?: readonly FieldRestriction[]
}

type Values = Partial<Record<PdfTakeoffQuantityNumber, number>>

/** A part's real quantities; null for a markup no zone splits, or without a scale. */
const partReal = (
  document: PdfDocument,
  object: TakeoffObjectQuantities,
  part: Pick<PdfZoneSplitPart, 'paper'>,
): RealQuantities | null =>
  isTakeoffMarkup(object.markup) ? zonePartQuantities(document, object.markup, part) : null

function partValues(
  document: PdfDocument,
  object: TakeoffObjectQuantities,
  real: RealQuantities | null,
): Values {
  const markup = object.markup
  const values: Values = {}
  if (!real) return values
  for (const quantity of conditionQuantityDefs(
    withLevelColumns(document, measurementTypeOf(document, markup)),
  )) {
    if (quantity.scaled && !object.format) continue
    const picked = quantity.pick(real)
    if (picked !== undefined) values[quantity.number] = picked
  }
  return values
}

/** A part's extra quantities, as its other values. */
function partExtras(
  object: TakeoffObjectQuantities,
  real: RealQuantities | null,
): { extras?: TakeoffExtraQuantities } {
  if (!object.extras || !isTakeoffMarkup(object.markup)) return {}
  return extrasOf(real)
}

/** A part's loop lengths (A6), as its other values. */
function partLoops(
  object: TakeoffObjectQuantities,
  real: RealQuantities | null,
): { loops?: PdfLoopLengths } {
  if (!object.loops || !isTakeoffMarkup(object.markup)) return {}
  const loops = real?.loopLengths
  return loops ? { loops } : {}
}

const sumValues = (list: readonly Values[]): Values => {
  const out: Values = {}
  for (const values of list)
    for (const [key, value] of Object.entries(values)) {
      const number = Number(key) as PdfTakeoffQuantityNumber
      if (value !== undefined) out[number] = (out[number] ?? 0) + value
    }
  return out
}

/**
 * The parts of `object` by the zones of `setId`, in name order then (No zone), each as its own
 * object quantities; parts outside the object's restriction are left out. An id of a field of the
 * project's list (a set became the field of its id) splits by the field's value
 * (`splitObjectByField`).
 */
export function splitObjectByZoneSet(
  document: PdfDocument,
  object: ZonedObjectQuantities,
  setId: string,
): { name: string | null; notUsed?: true; object: ZonedObjectQuantities }[] {
  if (projectField(document, setId)) return splitObjectByField(document, object, setId)
  // Restricted by another set: clipped by every set at once.
  if (zoneRestrictionsOf(object).some((restriction) => restriction.setId !== setId))
    return splitObjectByZoneCells(document, object, setId)
  const split = zoneSplit(document, object.markup, setId)
  if (!split) return [{ name: null, object }]
  const restriction = object.zone
  return split.parts
    .filter((part) => !restriction || restriction.names.has(part.name))
    .map((part) => {
      const real = partReal(document, object, part)
      return {
        name: part.name,
        ...(part.notUsed ? { notUsed: true as const } : {}),
        object: {
          ...object,
          values: partValues(document, object, real),
          ...partLoops(object, real),
          ...partExtras(object, real),
          zone: { setId, names: new Set([part.name]) },
          portions: [
            {
              real,
              share: part.share,
              zones: [
                {
                  setId,
                  name: part.name,
                  zoneId: part.zoneId,
                  origin: part.origin,
                  ...(part.notUsed ? { notUsed: true as const } : {}),
                },
              ],
            },
          ],
        },
      }
    })
}

/**
 * The part of `object` inside the zones `names` of `setId`; null when nothing of it is there. An id
 * of a field of the project's list narrows to the field's values of those names (null: "(No
 * value)"; `restrictObjectToFieldValues`).
 */
export function restrictObjectToZones(
  document: PdfDocument,
  object: ZonedObjectQuantities,
  setId: string,
  names: ReadonlySet<string | null>,
): ZonedObjectQuantities | null {
  if (projectField(document, setId)) {
    const keys = new Set([...names].map((name) => (name === null ? '' : categoryKey(name))))
    return restrictObjectToFieldValues(document, object, setId, keys)
  }
  // TK28: a set that does not apply gives no part, not even of (No value).
  const parts = splitObjectByZoneSet(document, object, setId).filter(
    (part) => !part.notUsed && names.has(part.name),
  )
  if (!parts.length) return null
  return {
    ...object,
    values: sumValues(parts.map((part) => part.object.values)),
    ...sumLoops(parts.map((part) => part.object.loops)),
    ...sumExtras(parts.map((part) => part.object.extras)),
    portions: parts.flatMap((part) => part.object.portions ?? []),
    ...withRestriction(object, { setId, names: new Set(parts.map((part) => part.name)) }),
  }
}

// ── Two zone sets together ──

/** Every set restriction of an object part, in the order applied (none: the whole object). */
export const zoneRestrictionsOf = (object: ZonedObjectQuantities): readonly ZoneRestriction[] =>
  object.clip ?? (object.zone ? [object.zone] : [])

/** `zone` and `clip` of `object` restricted to `restriction` too (replacing its set's names). */
function withRestriction(
  object: ZonedObjectQuantities,
  restriction: ZoneRestriction,
): Pick<ZonedObjectQuantities, 'zone' | 'clip'> {
  const before = zoneRestrictionsOf(object)
  const clip = before.some((item) => item.setId === restriction.setId)
    ? before.map((item) => (item.setId === restriction.setId ? restriction : item))
    : [...before, restriction]
  return { zone: clip[0], clip: clip.length > 1 ? clip : undefined }
}

/**
 * The parts of `object`, restricted by one or more other sets, by the zones of `setId`: the object
 * is split into cells by every set at once (`zoneCellSplit`), the cells outside its restrictions
 * are dropped and the rest are grouped by their zone of `setId` (in name order, then (No zone)).
 * Each part's values are the sum of its cells' real quantities, one portion per cell.
 */
function splitObjectByZoneCells(
  document: PdfDocument,
  object: ZonedObjectQuantities,
  setId: string,
): { name: string | null; notUsed?: true; object: ZonedObjectQuantities }[] {
  const restrictions = zoneRestrictionsOf(object)
  const setIds = restrictions.map((restriction) => restriction.setId)
  if (!setIds.includes(setId)) setIds.push(setId)
  const split = zoneCellSplit(document, object.markup, setIds)
  if (!split) return [{ name: null, object }]
  const at = setIds.indexOf(setId)
  const groups = new Map<string | null, typeof split.parts>()
  for (const cell of split.parts) {
    const inside = restrictions.every((restriction) =>
      restriction.names.has(cell.zones[setIds.indexOf(restriction.setId)].name),
    )
    if (!inside) continue
    const name = cell.zones[at].name
    const group = groups.get(name)
    if (group) group.push(cell)
    else groups.set(name, [cell])
  }
  // Name order, then (No zone), as `zoneSplit` orders a set's parts.
  const ordered = [...groups.entries()].sort(([a], [b]) =>
    a === null ? (b === null ? 0 : 1) : b === null ? -1 : naturalCollator.compare(a, b),
  )
  return ordered.map(([name, cells]) => {
    const reals = cells.map((cell) => partReal(document, object, cell))
    return {
      name,
      ...(cells[0]?.zones[at]?.notUsed ? { notUsed: true as const } : {}),
      object: {
        ...object,
        values: sumValues(reals.map((real) => partValues(document, object, real))),
        ...sumLoops(reals.map((real) => partLoops(object, real).loops)),
        ...sumExtras(reals.map((real) => partExtras(object, real).extras)),
        portions: cells.map((cell, index) => ({
          real: reals[index],
          share: cell.share,
          zones: cell.zones,
        })),
        ...withRestriction(object, { setId, names: new Set([name]) }),
      },
    }
  })
}

// ── Parts by a column's value ──

/**
 * The part of `object` made of some of its `portions` (pieces whose rule band differs from the
 * others'): its values the sum of those pieces' real quantities, or `object`'s at their share of it
 * when a piece has none. All of them: `object`.
 */
export function objectOfPortions(
  document: PdfDocument,
  object: ZonedObjectQuantities,
  portions: readonly ZonePortion[],
): ZonedObjectQuantities {
  const all = object.portions ?? []
  if (portions.length === all.length && portions.every((portion, i) => portion === all[i]))
    return object
  if (portions.every((portion) => portion.real)) {
    const reals = portions.map((portion) => portion.real)
    return {
      ...object,
      values: sumValues(reals.map((real) => partValues(document, object, real))),
      loops: sumLoops(reals.map((real) => partLoops(object, real).loops)).loops,
      extras: sumExtras(reals.map((real) => partExtras(object, real).extras)).extras,
      portions,
    }
  }
  const whole = all.reduce((sum, portion) => sum + portion.share, 0)
  const ratio = whole > 0 ? portions.reduce((sum, portion) => sum + portion.share, 0) / whole : 0
  const values: Values = {}
  for (const [key, value] of Object.entries(object.values))
    if (value !== undefined) values[Number(key) as PdfTakeoffQuantityNumber] = value * ratio
  return { ...object, values, loops: undefined, extras: undefined, portions }
}

// ── Parts by a field's value ──

/** The values of one field an object part stands for, by `categoryKey` ('' for "(No value)"). */
export interface FieldRestriction {
  fieldId: string
  keys: ReadonlySet<string>
}

/** The label of a part without a value of the field split by. */
export const NO_FIELD_VALUE_LABEL = '(No value)'

/** A field of the project's list by id; undefined when it is gone. */
const projectField = (document: Pick<PdfDocument, 'records'>, fieldId: string) =>
  document.records.fields?.find((field) => field.id === fieldId)

/** Whether a field's values cut the drawing (zones set it); copies (F11) never do. */
const cutsDrawing = (field: PdfField | undefined) => !field || !isLevelsField(field)

/** A resolved choice value's names, once each: one, several, or none. */
function choiceNames(resolved: PdfFieldResolved | undefined): string[] {
  const value = resolved?.value
  // A number, length or yes/no value (F6: zones give them per part) keys its part by its text.
  const names = isFieldNames(value)
    ? value
    : typeof value === 'string'
      ? [value]
      : typeof value === 'number' || typeof value === 'boolean'
        ? [String(value)]
        : []
  const seen = new Set<string>()
  return names.filter((name) => {
    const key = categoryKey(name)
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** One part of an object by its value of a field (`splitObjectByField`). */
export interface FieldPartOfObject {
  /** The value's `categoryKey`; '' for "(No value)". */
  key: string
  /** The value's name; null for "(No value)". */
  name: string | null
  /** The field does not reach the object (U5): on no line of it, "(No value)" included. */
  notUsed?: true
  object: ZonedObjectQuantities
}

/**
 * What one copy of `object` measures where its Height or Deduct is its level's (PLV21); else `real`,
 * what the object does, so nothing else moves.
 */
function levelCopyPortion(
  document: PdfDocument,
  object: ZonedObjectQuantities,
  copies: Readonly<Record<string, string>>,
  whole: boolean,
  paper: PaperMeasure | null,
  real: RealQuantities | null,
): Pick<ZonePortion, 'real' | 'ownLevel'> {
  if (copies[LEVELS_FIELD_ID] === undefined || !isTakeoffMarkup(object.markup)) return { real }
  const markup = object.markup as PdfMeasurementMarkup
  const asCopy = markupAsFieldCopy(markup, copies) as PdfMeasurementMarkup
  const own = resolveMeasurementSettings(document, markup)
  const read = resolveMeasurementSettings(document, asCopy)
  const sameSizes =
    own.quantities.heightMm === read.quantities.heightMm &&
    own.quantities.deductMm === read.quantities.deductMm
  // A formula reading the first level (`[First level count]`, `[Edge length · F: C]`, WB53) reads
  // it of this copy, so the copy is measured as itself; its sizes stay the object's.
  if (sameSizes && !readsFirstLevel(document, own.type)) return { real }
  const copied = whole
    ? (measureValue(document, asCopy).quantities ?? null)
    : paper
      ? partReal(document, { ...object, markup: asCopy }, { paper })
      : null
  return sameSizes ? { real: copied } : { real: copied, ownLevel: true }
}

/** Whether one of `type`'s formula fields reads what is counted on a first level only (WB53). */
function readsFirstLevel(document: PdfDocument, type: PdfMeasurementType): boolean {
  return conditionFormulaFields(type, document.records).some((formula) =>
    [...formula.text.matchAll(/\[([^\]]+)\]/g)].some(
      ([, name]) => isFirstLevelCountName(name!) || isEdgeTagLengthName(name!),
    ),
  )
}

/** A piece of a markup as the resolver cut it (or the whole markup, uncut). */
interface FieldPiece {
  part?: PdfFieldPart
  share: number
  paper: PaperMeasure | null
  values: Readonly<Record<string, PdfFieldResolved>>
}

/**
 * The parts of `object` by its value of choice field `fieldId`, in the field's choice order, then
 * other names, "(No value)" last. The object is cut by the zones that set the field and every field
 * it was split by already (`fieldSplit`), and the pieces outside its earlier restrictions are left
 * out. A field with several values gives a part per value: a copies field's (F11, Levels) is a
 * whole copy each (counted once there, at its own Repeat); a tags field's repeats the piece under
 * each tag. Not a choice field, or a field that is gone: the object whole.
 */
export function splitObjectByField(
  document: PdfDocument,
  object: ZonedObjectQuantities,
  fieldId: string,
): FieldPartOfObject[] {
  const field = projectField(document, fieldId)
  if (!field || !isTakeoffMarkup(object.markup)) return [{ key: '', name: null, object }]
  const markup = object.markup
  const before = (object.fieldClip ?? []).filter((item) => item.fieldId !== fieldId)
  // An object restricted by the old zone sets (`zone`, `clip`) would be cut again from the whole
  // markup here; since the upgrade (schema 75) a set's id is its field's, split here too.
  const cutBy = [...new Set([...before.map((item) => item.fieldId), fieldId])].filter((id) =>
    cutsDrawing(projectField(document, id)),
  )
  const split: FieldPiece[] = cutBy.length ? fieldSplit(document, markup, cutBy) : []
  const pieces: FieldPiece[] = split.length ? split : [{ share: 1, paper: null, values: {} }]
  const whole = pieces.length === 1 && pieces[0].share >= 1 - 1e-9
  const valueOf = (piece: FieldPiece, id: string): PdfFieldResolved =>
    piece.values[id] ?? fieldValue(document, markup, id, piece.part)
  const groups = new Map<string, { name: string | null; notUsed?: true; portions: ZonePortion[] }>()
  for (const piece of pieces) {
    // The copies the piece stands for so far (one per value an earlier copies split kept), and
    // whether it lies inside every earlier restriction.
    let combos: Record<string, string>[] = [{}]
    const inside = before.every((restriction) => {
      const names = choiceNames(valueOf(piece, restriction.fieldId))
      if (!names.length) return restriction.keys.has('')
      const kept = names.filter((name) => restriction.keys.has(categoryKey(name)))
      if (!kept.length) return false
      if (!cutsDrawing(projectField(document, restriction.fieldId)))
        combos = combos.flatMap((combo) =>
          kept.map((name) => ({ ...combo, [restriction.fieldId]: name })),
        )
      return true
    })
    if (!inside) continue
    const resolved = valueOf(piece, fieldId)
    // Uncut, a part is the whole object: its own real quantities, so its measures read (a count
    // item piece inside one zone is such a part).
    const real = whole
      ? (measureValue(document, markup).quantities ?? null)
      : piece.paper
        ? partReal(document, object, { paper: piece.paper })
        : null
    const add = (key: string, name: string | null, copy?: string) => {
      let group = groups.get(key)
      if (!group) {
        group = { name, portions: [] }
        if (resolved.notUsed) group.notUsed = true
        groups.set(key, group)
      }
      for (const combo of combos) {
        const copies = copy === undefined ? combo : { ...combo, [fieldId]: copy }
        group.portions.push({
          // PLV21: a copy reads its own level's Height and Deduct (`withLevelSizes`).
          ...levelCopyPortion(document, object, copies, whole, piece.paper, real),
          share: piece.share,
          ...(piece.part ? { part: piece.part } : {}),
          ...(Object.keys(copies).length ? { copies } : {}),
        })
      }
    }
    const names = choiceNames(resolved)
    if (!names.length) add('', null)
    else if (field.several)
      for (const name of names)
        add(categoryKey(name), name, isLevelsField(field) ? name : undefined)
    else add(categoryKey(names[0]), names[0])
  }
  const order = new Map((field.choices ?? []).map((choice, at) => [categoryKey(choice.name), at]))
  const rank = (key: string) => (key === '' ? Infinity : (order.get(key) ?? 1e9))
  return [...groups.entries()]
    .sort(
      ([a, one], [b, two]) =>
        rank(a) - rank(b) || naturalCollator.compare(one.name ?? '', two.name ?? ''),
    )
    .map(([key, group]) => ({
      key,
      name: group.name,
      ...(group.notUsed ? { notUsed: true as const } : {}),
      object: fieldPartObject(document, object, group.portions, whole, {
        fieldId,
        keys: new Set([key]),
      }),
    }))
}

/**
 * `object` with its pieces by the zones that set `fieldIds` as `portions` (F6), number fields
 * included, so a reader that labels each piece (a rule column's Summary breakdown) can group them.
 * An object already in pieces, or one no zone cuts, is returned as it is.
 */
export function objectInFieldPieces(
  document: PdfDocument,
  object: ZonedObjectQuantities,
  fieldIds: readonly string[],
): ZonedObjectQuantities {
  if (object.portions?.length || !fieldIds.length || !isTakeoffMarkup(object.markup)) return object
  const pieces = fieldSplit(document, object.markup, fieldIds)
  if (pieces.length < 2) return object
  return {
    ...object,
    portions: pieces.map((piece) => ({
      real: partReal(document, object, { paper: piece.paper }),
      share: piece.share,
      part: piece.part,
    })),
  }
}

/** `object` as the part made of `portions` (pieces of its markup), restricted to `restriction` too. */
function fieldPartObject(
  document: PdfDocument,
  object: ZonedObjectQuantities,
  portions: readonly ZonePortion[],
  whole: boolean,
  restriction: FieldRestriction,
): ZonedObjectQuantities {
  const fieldClip = [
    ...(object.fieldClip ?? []).filter((item) => item.fieldId !== restriction.fieldId),
    restriction,
  ]
  // PLV21: a copy on its own level's sizes has quantities of its own, not the object's.
  const levelSized = portions.some((portion) => portion.ownLevel)
  // Uncut (each portion the whole markup, a copy of it): the object's own values, once per copy.
  if (whole && portions.length === 1 && !levelSized) return { ...object, portions, fieldClip }
  if (whole && !levelSized) {
    const values: Values = {}
    for (const [key, value] of Object.entries(object.values))
      if (value !== undefined)
        values[Number(key) as PdfTakeoffQuantityNumber] = value * portions.length
    return {
      ...object,
      values,
      ...sumLoops(portions.map(() => object.loops)),
      ...sumExtras(portions.map(() => object.extras)),
      portions,
      fieldClip,
    }
  }
  if (portions.some((portion) => !portion.real)) {
    // No real quantities (no scale): the object's values at the pieces' share of it.
    const shares = portions.reduce((sum, portion) => sum + portion.share, 0)
    const own = object.portions?.reduce((sum, portion) => sum + portion.share, 0) ?? 1
    const ratio = own > 0 ? shares / own : 0
    const values: Values = {}
    for (const [key, value] of Object.entries(object.values))
      if (value !== undefined) values[Number(key) as PdfTakeoffQuantityNumber] = value * ratio
    return { ...object, values, loops: undefined, extras: undefined, portions, fieldClip }
  }
  const reals = portions.map((portion) => portion.real)
  return {
    ...object,
    values: sumValues(reals.map((real) => partValues(document, object, real))),
    ...sumLoops(reals.map((real) => partLoops(object, real).loops)),
    ...sumExtras(reals.map((real) => partExtras(object, real).extras)),
    portions,
    fieldClip,
  }
}

/**
 * The part of `object` whose value of field `fieldId` is among `keys` (`categoryKey`s, '' for
 * "(No value)"); null when nothing of it is there or the field does not reach it (U5).
 */
export function restrictObjectToFieldValues(
  document: PdfDocument,
  object: ZonedObjectQuantities,
  fieldId: string,
  keys: ReadonlySet<string>,
): ZonedObjectQuantities | null {
  const parts = splitObjectByField(document, object, fieldId).filter(
    (part) => !part.notUsed && keys.has(part.key),
  )
  if (!parts.length) return null
  if (parts.length === 1) return parts[0].object
  return {
    ...object,
    values: sumValues(parts.map((part) => part.object.values)),
    ...sumLoops(parts.map((part) => part.object.loops)),
    ...sumExtras(parts.map((part) => part.object.extras)),
    portions: parts.flatMap((part) => part.object.portions ?? []),
    fieldClip: [
      ...(object.fieldClip ?? []).filter((item) => item.fieldId !== fieldId),
      { fieldId, keys: new Set(parts.map((part) => part.key)) },
    ],
  }
}

/**
 * The part of `object` holding any of `keys` of field `fieldId` (`restrictObjectToFieldValues`),
 * each piece once: a tags field repeats a piece under each of its tags, which rows want and
 * either-of must not count twice, so one object tagged T1 and T2 reads once in `T1, T2`. Levels
 * stay as they are: each value there is a copy, and counts.
 */
export function restrictObjectToFieldChoices(
  document: PdfDocument,
  object: ZonedObjectQuantities,
  fieldId: string,
  keys: ReadonlySet<string>,
): ZonedObjectQuantities | null {
  if (projectField(document, fieldId)?.several !== 'tags')
    return restrictObjectToFieldValues(document, object, fieldId, keys)
  const parts = splitObjectByField(document, object, fieldId).filter(
    (part) => !part.notUsed && keys.has(part.key),
  )
  if (!parts.length) return null
  if (parts.length === 1) return parts[0].object
  const seen = new Map<unknown, Set<string>>()
  const portions = parts
    .flatMap((part) => part.object.portions ?? [])
    .filter((portion) => {
      const copies = JSON.stringify(portion.copies ?? {})
      const holder = portion.real ?? portion.part ?? seen
      const held = seen.get(holder) ?? new Set<string>()
      seen.set(holder, held)
      if (held.has(copies)) return false
      held.add(copies)
      return true
    })
  const whole = seen.size === 1 && portions.every((portion) => portion.share >= 1 - 1e-9)
  return fieldPartObject(document, object, portions, whole, {
    fieldId,
    keys: new Set(parts.map((part) => part.key)),
  })
}
