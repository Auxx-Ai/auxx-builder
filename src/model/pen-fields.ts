/**
 * Saved weight fields beside `LineStyle`: every saved weight in paper mm has a pen sibling
 * (`weightMm` → `pen`, `penMm` → `pen`, `lineWeightMm` → `linePen`), one unit as in `LineStyle`: a
 * value saves a pen number or a custom width, never both.
 *
 * Code that reads no pen table takes `penFieldMm` (a pen's seed width, as `mergeLineStyles` does);
 * draw sites look the pen up in the view's table (`model/pen-table.ts`).
 */
import { SKETCH_STYLE_LIMITS } from '../config/editor-policy'
import type { PenRole as DraftingPenRole } from '../config/drafting'
import { penMm } from '../units/paper'
import {
  isPenNumber,
  MAX_PEN_WIDTH_MM,
  namedPenOf,
  SEED_PEN_WIDTHS,
  type PenNumber,
} from './pen-table'
import { isFiniteNumber } from './validation'

/** Whether `value` is a valid custom width: finite, above 0, at most the limit (LWQ9). */
export const isCustomWidthMm = (value: unknown): value is number =>
  isFiniteNumber(value) && value > 0 && value <= SKETCH_STYLE_LIMITS.maxLineWeightMm

/** The seed table's width of `pen` (the stand-in for code that reads no table). */
export const seedPenWidthMm = (pen: PenNumber): number =>
  SEED_PEN_WIDTHS[Math.min(SEED_PEN_WIDTHS.length, Math.max(1, Math.round(pen))) - 1]

/**
 * The width in mm of a saved pen-or-width pair for code that reads no table: the pen's seed width,
 * else the custom width, else `fallbackMm`.
 */
export function penFieldMm(
  pen: PenNumber | undefined,
  mm: number | undefined,
  fallbackMm: number,
): number
export function penFieldMm(
  pen: PenNumber | undefined,
  mm: number | undefined,
  fallbackMm?: number,
): number | undefined
export function penFieldMm(
  pen: PenNumber | undefined,
  mm: number | undefined,
  fallbackMm?: number,
): number | undefined {
  if (pen !== undefined && isPenNumber(pen)) return seedPenWidthMm(pen)
  return mm ?? fallbackMm
}

/**
 * The problem of a pen-or-width pair saved on `record` under `penKey` and `mmKey`: `pen` a pen
 * number that is not one, `width` a custom width out of range, `both` both saved, `missing` neither
 * when `required`; undefined when valid.
 */
export function penFieldError(
  record: Record<string, unknown>,
  penKey: string,
  mmKey: string,
  required = false,
): 'pen' | 'width' | 'both' | 'missing' | undefined {
  const pen = record[penKey]
  const mm = record[mmKey]
  if (pen !== undefined && mm !== undefined) return 'both'
  if (pen !== undefined) return isPenNumber(pen) ? undefined : 'pen'
  if (mm !== undefined) return isCustomWidthMm(mm) ? undefined : 'width'
  return required ? 'missing' : undefined
}

/**
 * `record` with a new value of its pen-or-width pair: a pen number (`{ pen }`) clears the width, a
 * width (`{ mm }`) clears the pen, undefined clears both. A copy; `record` is not changed.
 */
export function withPenField<T extends object>(
  record: T,
  penKey: string,
  mmKey: string,
  value: { pen: PenNumber } | { mm: number } | undefined,
): T {
  const next = { ...record } as Record<string, unknown>
  delete next[penKey]
  delete next[mmKey]
  if (value && 'pen' in value) next[penKey] = value.pen
  else if (value && 'mm' in value) next[mmKey] = value.mm
  return next as T
}

/**
 * `patch` (a change where `clear` removes a saved value) with its pen-or-width pair kept one unit:
 * a patch setting the width clears the pen, one setting the pen clears the width. A copy when it
 * adds a key; `patch` itself otherwise.
 */
export function penPairPatch<T extends object>(
  patch: T,
  penKey: string,
  mmKey: string,
  clear: null | undefined = undefined,
): T {
  const record = patch as Record<string, unknown>
  const sets = (key: string) => record[key] !== undefined && record[key] !== null
  if (sets(mmKey) && !Object.hasOwn(record, penKey)) return { ...patch, [penKey]: clear }
  if (sets(penKey) && !Object.hasOwn(record, mmKey)) return { ...patch, [mmKey]: clear }
  return patch
}

/**
 * A built-in weight as saved: the width a drafting role draws with as its named pen (`{ pen }`), so
 * new designs save pens as upgraded ones do; a width that is no named pen as a custom width under
 * `key`.
 */
export function rolePenWeight<K extends string>(
  role: DraftingPenRole,
  key: K,
): { pen: PenNumber } | { [P in K]: number } {
  const mm = penMm(role)
  const pen = namedPenOf(mm)
  return pen !== undefined ? { pen } : ({ [key]: mm } as { [P in K]: number })
}

/**
 * Writes a pen or a custom width into `line`, one unit: the one given clears the other; neither
 * leaves `line` as it is. Throws a user-facing error for an invalid value.
 */
export function setPenOrWidth(
  line: { pen?: PenNumber; weightMm?: number },
  pen: PenNumber | undefined,
  weightMm: number | undefined,
): void {
  if (weightMm !== undefined) {
    if (!(weightMm > 0) || weightMm > MAX_PEN_WIDTH_MM) throw new Error('Choose a line weight.')
    line.weightMm = weightMm
    if (pen === undefined) delete line.pen
  }
  if (pen !== undefined) {
    if (!isPenNumber(pen)) throw new Error('Choose a pen.')
    line.pen = pen
    if (weightMm === undefined) delete line.weightMm
  }
}

/** The width a saved line draws with by default: its pen's seed width, else its custom width. */
export const lineStyleMm = (
  line: { pen?: PenNumber; weightMm?: number } | undefined,
): number | undefined => (line ? penFieldMm(line.pen, line.weightMm) : undefined)
