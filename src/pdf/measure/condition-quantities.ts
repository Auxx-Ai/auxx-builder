/**
 * The quantity columns of conditions: OST's Quantity 1/2/3 per condition kind, and for a Linear
 * band the band's own (plan area, volume). Kept below `takeoff/` so the labels (`measureValue`'s
 * Label quantity, A19) read the same table as the Conditions panel and the Summary.
 *
 * | Kind        | Quantity 1 | Quantity 2                           | Quantity 3                          |
 * | Linear      | Length     | Wall area (Height set)               | Segment count                       |
 * | Linear band | Length     | Wall area (Height set), else Plan area | Volume (Height set), else Segments |
 * | Area        | Area       | Perimeter                            | Volume                              |
 * | Perimeter   | Length     | Enclosed area                        | Wall area (Height set)              |
 * | Count       | Count      | –                                    | –                                   |
 * | Sized count | Count      | its choice (SC6)                     | its choice (SC6)                    |
 *
 * Which columns a Linear condition has follows its type (Draw as, Thickness, Height); an object
 * that overrides its Height keeps its condition's columns. A Round or Rectangular count shows two
 * of Footprint area, Perimeter, Contact area and Volume, chosen on the condition
 * (`countSlotQuantities`); none of them needs a scale.
 */
import type { PdfCountQuantity, PdfMeasurementType } from '../model/measurement-type'
import {
  conditionKindOf,
  isTakeoffKind,
  type PdfConditionKind,
  type PdfTakeoffQuantityNumber,
} from '../model/takeoff'
import { bandSpecOf } from './chain'
import { conditionHeight, COUNT_QUANTITY_LABELS, countSlotQuantities } from './count-footprint'
import type { PdfMeasureQuantityKind } from './format'
import type { RealQuantities } from './quantities'

/** One quantity column of a condition kind. */
export interface ConditionQuantityDef {
  number: PdfTakeoffQuantityNumber
  /** "Length", "Wall area", … */
  label: string
  /** How its values are written (and their unit). */
  quantity: PdfMeasureQuantityKind
  /** The object's value of this quantity, or undefined. */
  pick: (quantities: RealQuantities) => number | undefined
  /** Whether it needs a scale (counts do not). */
  scaled: boolean
}

const def = (
  number: PdfTakeoffQuantityNumber,
  label: string,
  quantity: PdfMeasureQuantityKind,
  pick: (q: RealQuantities) => number | undefined,
  scaled = true,
): ConditionQuantityDef => ({ number, label, quantity, pick, scaled })

const LENGTH = def(1, 'Length', 'length', (q) => q.lengthMm)
const WALL_AREA = def(2, 'Wall area', 'wall-area', (q) => q.wallAreaMm2)
/** A perimeter's Wall area (schema 57): the length × the Height net of Deduct, as a Linear's. */
const PERIMETER_WALL_AREA = def(3, 'Wall area', 'wall-area', (q) => q.wallAreaMm2)
const SEGMENTS = def(3, 'Segments', 'count', (q) => q.segmentCount, false)

/** The quantity columns of each condition kind (K2; a Linear drawn as a line). */
export const CONDITION_QUANTITIES: Readonly<
  Record<PdfConditionKind, readonly ConditionQuantityDef[]>
> = Object.freeze({
  linear: [LENGTH, WALL_AREA, SEGMENTS],
  area: [
    def(1, 'Area', 'area', (q) => q.areaMm2),
    def(2, 'Perimeter', 'length', (q) => q.perimeterMm),
    def(3, 'Volume', 'volume', (q) => q.volumeMm3),
  ],
  perimeter: [
    def(1, 'Length', 'length', (q) => q.lengthMm),
    def(2, 'Enclosed area', 'area', (q) => q.enclosedAreaMm2),
    PERIMETER_WALL_AREA,
  ],
  count: [def(1, 'Count', 'count', (q) => q.count, false)],
})

/** A Linear band's columns (A18): with a Height, wall area and volume; else plan area and segments. */
const BAND_WITH_HEIGHT: readonly ConditionQuantityDef[] = Object.freeze([
  LENGTH,
  WALL_AREA,
  def(3, 'Volume', 'volume', (q) => q.volumeMm3),
])
const BAND_WITHOUT_HEIGHT: readonly ConditionQuantityDef[] = Object.freeze([
  LENGTH,
  def(2, 'Plan area', 'area', (q) => q.planAreaMm2),
  SEGMENTS,
])

/** The quantity kind and value of each sized count quantity (SC5); real sizes, no scale. */
const COUNT_QUANTITY_DEFS: Readonly<
  Record<PdfCountQuantity, Pick<ConditionQuantityDef, 'quantity' | 'pick'>>
> = Object.freeze({
  'footprint-area': { quantity: 'area', pick: (q: RealQuantities) => q.footprintAreaMm2 },
  perimeter: { quantity: 'length', pick: (q: RealQuantities) => q.footprintPerimeterMm },
  'contact-area': { quantity: 'area', pick: (q: RealQuantities) => q.contactAreaMm2 },
  volume: { quantity: 'volume', pick: (q: RealQuantities) => q.volumeMm3 },
})

/** The column of a sized count quantity in slot `number`. */
export const countQuantityDef = (
  number: PdfTakeoffQuantityNumber,
  quantity: PdfCountQuantity,
): ConditionQuantityDef => {
  const { quantity: kind, pick } = COUNT_QUANTITY_DEFS[quantity]
  return def(number, COUNT_QUANTITY_LABELS[quantity], kind, pick, false)
}

/** What `conditionQuantityDefs` reads of a condition. */
export type ConditionColumnsSource = Pick<PdfMeasurementType, 'kind'> &
  Partial<
    Pick<
      PdfMeasurementType,
      | 'drawAs'
      | 'thicknessMm'
      | 'justification'
      | 'quantities'
      | 'countShape'
      | 'countDiameterMm'
      | 'countWidthMm'
      | 'countLengthMm'
      | 'countQuantities'
    >
  >

/** The quantity columns of the condition `type` (its kind's, a band's for a Linear band). */
export function conditionQuantityDefs(
  type: ConditionColumnsSource,
): readonly ConditionQuantityDef[] {
  if (!isTakeoffKind(type.kind)) return []
  const kind = conditionKindOf(type.kind)
  if (kind === 'count') {
    const slots = countSlotQuantities(type)
    return slots
      ? [
          CONDITION_QUANTITIES.count[0],
          countQuantityDef(2, slots[0]),
          countQuantityDef(3, slots[1]),
        ]
      : CONDITION_QUANTITIES.count
  }
  if (kind !== 'linear' || !bandSpecOf(type)) return CONDITION_QUANTITIES[kind]
  const height = conditionHeight(type)
  return height !== undefined && height > 0 ? BAND_WITH_HEIGHT : BAND_WITHOUT_HEIGHT
}

/** The quantity column `number` of the condition `type`, or undefined. */
export const conditionTypeQuantityDef = (
  type: ConditionColumnsSource,
  number: PdfTakeoffQuantityNumber,
): ConditionQuantityDef | undefined =>
  conditionQuantityDefs(type).find((quantity) => quantity.number === number)
