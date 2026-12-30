/**
 * The design's pen table: Revit's Line Weights. 16 model pens with one width per view scale, 16
 * annotation pens and 16 perspective pens, paper mm. Weights save a pen number (`LineStyle.pen`,
 * LW2) and draw at the width this module looks up for the line's role and the view's scale; a plain
 * `weightMm` is a custom width drawn as saved.
 *
 * A design without `penTable` uses `SEED_PEN_TABLE` (`penTableOf`), which reproduces the eight
 * named pens and the one-pen step of the former VT10/VT24 bands at every listed scale (LW7).
 */
import { PEN_TABLE } from '../config/drafting'

export const PEN_COUNT = 16
/** A pen number, an integer 1 to 16. */
export type PenNumber = number
/** 16 widths in paper mm, pen 1 first. */
export type PenWidths = readonly number[]
export interface PenScaleRow {
  /** The scale denominator (1:N). */
  scale: number
  widthsMm: PenWidths
}
export interface PenTable {
  /** Model pens by scale, sorted by `scale`, at least one row. */
  model: PenScaleRow[]
  /** Annotation pens: the same width at every scale. */
  annotation: PenWidths
  /** Walk (perspective views). */
  perspective: PenWidths
}
/**
 * Which table a line takes (LW3): model categories, detail lines and detail components `model`
 * (the row of the view's scale); dimensions, text, tags, datums and view marks `annotation`; Walk
 * `perspective`.
 */
export type PenRole = 'model' | 'annotation' | 'perspective'

/** The largest width a table entry or a custom width may have (LWQ9). */
export const MAX_PEN_WIDTH_MM = 25

/** Pens 1 to 8: the eight named pens; 9 to 16 continue the √2 series. */
export const SEED_PEN_WIDTHS: PenWidths = Object.freeze([
  ...PEN_TABLE.map((pen) => pen.mm),
  2,
  2.8,
  4,
  5.6,
  8,
  11,
  16,
  22,
])

/**
 * The seed widths one pen along: pens 1 to 8 step within the eight named pens and clamp at their
 * ends (Extra fine never steps down, Extra wide never up, as VT10 drew), 9 to 16 within theirs.
 */
const stepped = (step: -1 | 1): PenWidths =>
  Object.freeze(
    SEED_PEN_WIDTHS.map((_, i) => {
      const [low, high] =
        i < PEN_TABLE.length ? [0, PEN_TABLE.length - 1] : [PEN_TABLE.length, PEN_COUNT - 1]
      return SEED_PEN_WIDTHS[Math.min(high, Math.max(low, i + step))]
    }),
  )

/**
 * The table of a design that sets none: model rows 1:24 (one pen up), 1:48 (as set) and 1:96 (one
 * pen down), the former VT24 bands under LW4's nearest-row rule (LW7, LWQ6).
 */
export const SEED_PEN_TABLE: PenTable = Object.freeze({
  model: Object.freeze([
    Object.freeze({ scale: 24, widthsMm: stepped(1) }),
    Object.freeze({ scale: 48, widthsMm: SEED_PEN_WIDTHS }),
    Object.freeze({ scale: 96, widthsMm: stepped(-1) }),
  ]) as unknown as PenScaleRow[],
  annotation: SEED_PEN_WIDTHS,
  perspective: SEED_PEN_WIDTHS,
})

/** The design's pen table, or the seed when it sets none. */
export const penTableOf = (document: { penTable?: PenTable } | null | undefined): PenTable =>
  document?.penTable ?? SEED_PEN_TABLE

export const isPenNumber = (value: unknown): value is PenNumber =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= PEN_COUNT

/**
 * The model row a view of scale 1:`scale` uses (LW4): the nearest by ratio, a tie taking the
 * coarser (larger denominator). No scale (a 3D view without one) takes the row nearest 1:100.
 */
export function modelRowFor(table: PenTable, scale: number | undefined): PenScaleRow {
  const target = scale !== undefined && Number.isFinite(scale) && scale > 0 ? scale : 100
  let best = table.model[0]
  let bestDistance = Infinity
  for (const row of table.model) {
    const distance = Math.abs(Math.log(row.scale / target))
    if (
      distance < bestDistance - 1e-12 ||
      (Math.abs(distance - bestDistance) <= 1e-12 && row.scale > best.scale)
    ) {
      best = row
      bestDistance = distance
    }
  }
  return best
}

/** The widths of one role at a scale. */
export function penWidthsFor(table: PenTable, role: PenRole, scale?: number): PenWidths {
  if (role === 'annotation') return table.annotation
  if (role === 'perspective') return table.perspective
  return modelRowFor(table, scale).widthsMm
}

/** The paper width of `pen` for `role` at 1:`scale`. */
export const penWidthMm = (
  table: PenTable,
  pen: PenNumber,
  role: PenRole,
  scale?: number,
): number => penWidthsFor(table, role, scale)[Math.min(PEN_COUNT, Math.max(1, Math.round(pen))) - 1]

/**
 * The pen of the seed's own widths nearest `weightMm` by ratio (a tie the heavier). Code literals
 * in mm (a site's built-in pen) read as this pen, so they follow the design's table (LW5).
 */
export function nearestSeedPen(weightMm: number): PenNumber {
  if (!(weightMm > 0) || !Number.isFinite(weightMm)) return weightMm === Infinity ? PEN_COUNT : 1
  let best = 1
  let bestDistance = Infinity
  SEED_PEN_WIDTHS.forEach((mm, i) => {
    const distance = Math.abs(Math.log(weightMm / mm))
    if (distance <= bestDistance + 1e-12) {
      best = i + 1
      bestDistance = Math.min(bestDistance, distance)
    }
  })
  return best
}

/** The named pen (1 to 8) equal to `weightMm`, for the upgrade (LW7); undefined for any other width. */
export function namedPenOf(weightMm: number): PenNumber | undefined {
  const index = PEN_TABLE.findIndex((pen) => Math.abs(pen.mm - weightMm) <= 1e-6)
  return index < 0 ? undefined : index + 1
}

/** What a view needs to turn pens into widths: the design's table and the view's scale. */
export interface PenLookup {
  table: PenTable
  /** The view's scale denominator; absent in views without one (see `modelRowFor`). */
  scale?: number
  /** Walk: model lines take the perspective pens. */
  perspective?: boolean
}

const penLookupCache = new WeakMap<PenTable, Map<string, PenLookup>>()

export const penLookup = (
  document: { penTable?: PenTable } | null | undefined,
  scale?: number,
  perspective?: boolean,
): PenLookup => {
  const table = penTableOf(document)
  let byView = penLookupCache.get(table)
  if (!byView) {
    byView = new Map()
    penLookupCache.set(table, byView)
  }
  const key = `${scale ?? ''}|${perspective ? 1 : 0}`
  let cached = byView.get(key)
  if (!cached) {
    cached = Object.freeze({
      table,
      ...(scale !== undefined ? { scale } : {}),
      ...(perspective ? { perspective: true } : {}),
    })
    byView.set(key, cached)
  }
  return cached
}

/** The seed table at 1:48: the widths as named, for callers with no view (previews, lists). */
export const NEUTRAL_PEN_LOOKUP: PenLookup = penLookup(undefined, 48)

const roleIn = (lookup: PenLookup, role: PenRole): PenRole =>
  role === 'model' && lookup.perspective ? 'perspective' : role

/** The width of a pen in a view. */
export const lookupPenMm = (lookup: PenLookup, pen: PenNumber, role: PenRole): number =>
  penWidthMm(lookup.table, pen, roleIn(lookup, role), lookup.scale)

/**
 * The width a line draws in a view (LW2, LW3): its pen's, else its custom `weightMm` as saved, else
 * `fallbackMm` read as the nearest seed pen (a built-in or a site's code width).
 */
export function lineWeightMm(
  line: { pen?: PenNumber; weightMm?: number } | undefined,
  lookup: PenLookup,
  role: PenRole,
  fallbackMm: number,
): number {
  if (line?.pen !== undefined) return lookupPenMm(lookup, line.pen, role)
  if (line?.weightMm !== undefined) return line.weightMm
  return lookupPenMm(lookup, nearestSeedPen(fallbackMm), role)
}

/** A code width in mm (a built-in, a site's pen) as the pen nearest it, drawn in this view. */
export const codePenMm = (lookup: PenLookup, weightMm: number, role: PenRole): number =>
  lookupPenMm(lookup, nearestSeedPen(weightMm), role)

const widthsErrors = (value: unknown, label: string): string[] =>
  Array.isArray(value) &&
  value.length === PEN_COUNT &&
  value.every((w) => typeof w === 'number' && Number.isFinite(w) && w > 0 && w <= MAX_PEN_WIDTH_MM)
    ? []
    : [`Invalid ${label} pen widths`]

/** Strict validation of a saved pen table. */
export function penTableErrors(value: unknown): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return ['Invalid pen table']
  const table = value as Record<string, unknown>
  const errors: string[] = []
  for (const key of Object.keys(table))
    if (key !== 'model' && key !== 'annotation' && key !== 'perspective')
      errors.push(`Unsupported pen table field ${key}`)
  const model = table.model
  if (!Array.isArray(model) || model.length === 0) errors.push('Invalid model pen rows')
  else {
    let last = 0
    for (const row of model) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        errors.push('Invalid model pen row')
        continue
      }
      const { scale, widthsMm, ...rest } = row as Record<string, unknown>
      if (Object.keys(rest).length) errors.push('Unsupported model pen row field')
      if (typeof scale !== 'number' || !Number.isFinite(scale) || scale <= 0 || scale <= last)
        errors.push('Invalid or unsorted model pen row scale')
      else last = scale
      errors.push(...widthsErrors(widthsMm, `1:${String(scale)}`))
    }
  }
  errors.push(...widthsErrors(table.annotation, 'annotation'))
  errors.push(...widthsErrors(table.perspective, 'perspective'))
  return errors
}
