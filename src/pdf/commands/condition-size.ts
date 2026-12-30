/**
 * A condition per mark and size: the names both the Inspect card and `conditions_from_schedule`
 * give, and how an existing condition is recognized as the same mark at the same size. A size that
 * changes makes a new condition, never an edit of the old one, so a column that steps down the
 * building keeps a color per size.
 */
import { MM_PER_INCH } from '../../units/length'
import type { PdfDocument } from '../model/document'
import { conditionSizes, type PdfMeasurementType } from '../model/measurement-type'
import { isTakeoffKind, type PdfTakeoffKind } from '../model/takeoff'
import { roundDecimals } from '../../units/numbers'

export type ConditionSchedule = 'column' | 'footing'

export const SCHEDULE_CONDITION_NAMES = Object.freeze({
  column: { folder: 'Columns', condition: (mark: string) => `Column ${mark}` },
  footing: { folder: 'Footings', condition: (mark: string) => `Footing ${mark}` },
})

/** Two sizes this close (mm) are one size: rounding of a schedule read, not a change. */
const SAME_SIZE_MM = 1
/** A schedule's inches come out as whole quarters; anything else was written in millimetres. */
const QUARTERS = 4
const QUARTER_TOLERANCE = 0.01
/** Longer sides are written in feet and inches, as a footing's. */
const INCHES_BELOW = 48

const trimmed = (value: number) => String(roundDecimals(value, 2))

function inchSide(inches: number, feet: boolean) {
  if (!feet) return trimmed(inches)
  const whole = Math.floor(inches / 12)
  return `${whole}'-${trimmed(inches - whole * 12)}"`
}

/** A size as a name writes it: `24×24`, `Ø30`, `600×900`, `12'-0"×12'-0"`. */
export function sizeNameText(sides: readonly number[]): string {
  if (!sides.length) return ''
  const inches = sides.map((side) => side / MM_PER_INCH)
  const imperial = inches.every(
    (side) => Math.abs(side * QUARTERS - Math.round(side * QUARTERS)) < QUARTER_TOLERANCE,
  )
  const feet = imperial && inches.some((side) => side >= INCHES_BELOW)
  const written = imperial
    ? inches.map((side) => inchSide(side, feet))
    : sides.map((side) => trimmed(side))
  return `${sides.length === 1 ? 'Ø' : ''}${written.join('×')}`
}

/**
 * The condition of a schedule's mark at a size: a column always carries its size, as one mark has
 * several; a footing's mark is enough until another size of it exists.
 */
export function scheduleConditionName(
  schedule: ConditionSchedule,
  mark: string,
  sides: readonly number[],
  otherSizeExists = false,
): string {
  const base = SCHEDULE_CONDITION_NAMES[schedule].condition(mark)
  const size = sizeNameText(sides)
  return size && (schedule === 'column' || otherSizeExists) ? `${base} ${size}` : base
}

export interface ConditionSizeQuery {
  kind: PdfTakeoffKind
  /** The name without its size ("Column C3"), or the whole name of a condition with no mark. */
  base: string
  /** In the kind's order (`familySizeSides`); empty: any size. */
  sides: readonly number[]
  heightMm?: number
}

const close = (a: number, b: number) => Math.abs(a - b) <= SAME_SIZE_MM

const sameSides = (a: readonly number[], b: readonly number[]) => {
  const [left, right] = [[...a].sort((x, y) => x - y), [...b].sort((x, y) => x - y)]
  return left.length === right.length && left.every((side, i) => close(side, right[i]))
}

const sized = (mm: number | undefined) => (mm ? [mm] : [])

/**
 * A condition's Depth or Height (mm), as `conditionSizes` reads it (the one reader): its constant
 * default of the fixed field, its own over its family's (F5 levels 5 to 7), else what it still
 * saves; a formula default or none is no size.
 */
export function conditionSizeMm(
  document: Pick<PdfDocument, 'records'>,
  type: Pick<PdfMeasurementType, 'id'>,
  key: 'depthMm' | 'heightMm',
): number | undefined {
  const held = document.records.measurementTypes.find((entry) => entry.id === type.id)
  return held ? conditionSizes(held, document.records)[key] : undefined
}

/** The sides of a condition, in the same order `familySizeValues` writes them. */
export function conditionSides(
  document: Pick<PdfDocument, 'records'>,
  type: PdfMeasurementType,
): number[] {
  switch (type.kind) {
    case 'measure-count':
      if (type.countShape === 'round') return type.countDiameterMm ? [type.countDiameterMm] : []
      return type.countWidthMm && type.countLengthMm ? [type.countWidthMm, type.countLengthMm] : []
    case 'measure-polylength':
      return type.thicknessMm ? [type.thicknessMm] : []
    case 'measure-area':
      return sized(conditionSizeMm(document, type, 'depthMm'))
    case 'measure-perimeter':
      return sized(conditionSizeMm(document, type, 'heightMm'))
    default:
      return []
  }
}

const named = (type: PdfMeasurementType, base: string) => {
  const name = type.name.trim().toLowerCase()
  const wanted = base.trim().toLowerCase()
  return name === wanted || name.startsWith(`${wanted} `)
}

function sameSize(
  document: Pick<PdfDocument, 'records'>,
  type: PdfMeasurementType,
  query: ConditionSizeQuery,
) {
  // A linear's second side is its height (`familySizeValues`): only the first is compared here.
  const wanted = query.kind === 'measure-polylength' ? query.sides.slice(0, 1) : query.sides
  if (!sameSides(conditionSides(document, type), wanted)) return false
  const height = conditionSizeMm(document, type, 'heightMm')
  return !query.heightMm || !height || close(height, query.heightMm)
}

/** The conditions of a mark: the one at this size, and those at another. */
export function conditionsOfSize(
  document: Pick<PdfDocument, 'records'>,
  query: ConditionSizeQuery,
): { same: PdfMeasurementType | null; others: PdfMeasurementType[] } {
  const ofMark = document.records.measurementTypes.filter(
    (type) => isTakeoffKind(type.kind) && type.kind === query.kind && named(type, query.base),
  )
  // No size to tell them apart: only a single condition of the mark can be the one meant.
  if (!query.sides.length) return { same: ofMark.length === 1 ? ofMark[0] : null, others: [] }
  return {
    same: ofMark.find((type) => sameSize(document, type, query)) ?? null,
    others: ofMark.filter((type) => !sameSize(document, type, query)),
  }
}
