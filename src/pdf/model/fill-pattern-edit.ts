/**
 * Editing a markup's fill pattern: the Pattern row's parts as one patch (pattern, color, spacing,
 * angle), applied to each markup, type or condition on its own so an edit of one part over a Mixed
 * selection keeps every markup's other parts; the row's state over several patterns (one value per
 * part, or Mixed); and the bar field names the parts are emitted under. Record-free: the Inspector,
 * the selection bar, the tool bars, the type dialogs and the agent tools read it.
 */
import { isDraftingFillPattern, type DraftingFillPattern } from '../../model/fill-patterns'
import { defaultPdfFillPattern, PDF_FILL_PATTERN_LIMITS, type PdfFillPattern } from './markup'

/**
 * One edit of the Pattern row: `pattern: null` removes the pattern; a pattern id sets it (a new
 * pattern takes the default spacing and angle, `defaultPdfFillPattern`; an existing one keeps its
 * color, spacing and angle). Color, spacing and angle change an existing (or newly chosen) pattern
 * only. A whole `PdfFillPattern` is a patch that sets every part.
 */
export interface PdfFillPatternPatch {
  pattern?: DraftingFillPattern | null
  /** `#rrggbb`. */
  color?: string
  /** Page mm. */
  spacingMm?: number
  /** Degrees, counterclockwise. */
  angleDeg?: number
}

/** The smallest spacing the Pattern row offers (as the builder's region rows), page mm. */
export const PDF_FILL_PATTERN_MIN_SPACING_MM = 0.5

/**
 * `current` with `patch` applied: undefined for none (a null patch or `pattern: null` removes it;
 * a part edit without a pattern leaves none). A new pattern takes `color` when the patch gives
 * none (the fill's stroke or black). Fresh objects; the inputs are not changed.
 */
export function applyFillPatternPatch(
  current: PdfFillPattern | undefined,
  patch: PdfFillPatternPatch | null | undefined,
  color = '#000000',
): PdfFillPattern | undefined {
  if (patch === undefined) return current && { ...current }
  if (patch === null || patch.pattern === null) return undefined
  const base = current
    ? { ...current }
    : patch.pattern
      ? defaultPdfFillPattern(patch.pattern, color)
      : undefined
  if (!base) return undefined
  if (patch.pattern) base.pattern = patch.pattern
  if (patch.color !== undefined) base.color = patch.color.toLowerCase()
  if (patch.spacingMm !== undefined) base.spacingMm = patch.spacingMm
  if (patch.angleDeg !== undefined) base.angleDeg = patch.angleDeg
  return base
}

/** Whether two fill patterns (or none) are the same. */
export const sameFillPattern = (
  a: PdfFillPattern | null | undefined,
  b: PdfFillPattern | null | undefined,
): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** The refusal of a patch's values (the agent tools' input), or null when they are valid. */
export function fillPatternPatchRefusal(patch: PdfFillPatternPatch | null): string | null {
  if (patch === null) return null
  if (patch.pattern != null && !isDraftingFillPattern(patch.pattern))
    return `Unknown fill pattern "${String(patch.pattern)}".`
  if (patch.color !== undefined && !/^#[0-9a-f]{6}$/i.test(patch.color))
    return 'A fill pattern color is #rrggbb.'
  if (
    patch.spacingMm !== undefined &&
    !(patch.spacingMm > 0 && patch.spacingMm <= PDF_FILL_PATTERN_LIMITS.maxSpacingMm)
  )
    return `A fill pattern spacing is above 0 and at most ${PDF_FILL_PATTERN_LIMITS.maxSpacingMm} mm.`
  if (patch.angleDeg !== undefined && !Number.isFinite(patch.angleDeg))
    return 'A fill pattern angle is a number of degrees.'
  return null
}

/** One part of the Pattern row over several patterns: one value, or Mixed (`PdfFieldState`). */
export interface PdfFillPatternPartState<V> {
  value: V | undefined
  mixed: boolean
}

/**
 * The Pattern row over the patterns of the markups, types or conditions it applies to (undefined:
 * none): the pattern (null: none) and, over those with one, its color, spacing and angle.
 */
export interface PdfFillPatternFieldState {
  pattern: PdfFillPatternPartState<DraftingFillPattern | null>
  color: PdfFillPatternPartState<string>
  spacingMm: PdfFillPatternPartState<number>
  angleDeg: PdfFillPatternPartState<number>
}

function partState<V>(values: readonly V[]): PdfFillPatternPartState<V> {
  if (!values.length) return { value: undefined, mixed: false }
  const [first] = values
  return values.every((value) => Object.is(value, first))
    ? { value: first, mixed: false }
    : { value: undefined, mixed: true }
}

/** The Pattern row's state over `patterns`; null when it applies to none. */
export function fillPatternFieldState(
  patterns: readonly (PdfFillPattern | null | undefined)[],
): PdfFillPatternFieldState | null {
  if (!patterns.length) return null
  const set = patterns.filter((pattern): pattern is PdfFillPattern => !!pattern)
  return {
    pattern: partState(patterns.map((pattern) => pattern?.pattern ?? null)),
    color: partState(set.map((pattern) => pattern.color)),
    spacingMm: partState(set.map((pattern) => pattern.spacingMm)),
    angleDeg: partState(set.map((pattern) => pattern.angleDeg)),
  }
}

/** Whether the row shows its color, spacing and angle: some pattern is set (or Mixed). */
export const fillPatternShowsParts = (state: PdfFillPatternFieldState): boolean =>
  state.pattern.mixed || !!state.pattern.value

/** The Pattern row's parts in the action bars, each emitted under its own field name. */
export const FILL_PATTERN_BAR_FIELDS = Object.freeze({
  /** A pattern id, or `none`. */
  pattern: 'style.fillPattern.pattern',
  /** `#rrggbb`. */
  color: 'style.fillPattern.color',
  /** Page mm. */
  spacingMm: 'style.fillPattern.spacingMm',
  /** Degrees. */
  angleDeg: 'style.fillPattern.angleDeg',
})

/** The value a bar emits for "no pattern". */
export const NO_FILL_PATTERN = 'none'

/**
 * The patch of a bar part's new value: null for a field that is not a part or a value that is not
 * valid (the caller ignores it).
 */
export function fillPatternBarPatch(
  field: string | null,
  value: unknown,
): PdfFillPatternPatch | null {
  switch (field) {
    case FILL_PATTERN_BAR_FIELDS.pattern:
      if (value === NO_FILL_PATTERN) return { pattern: null }
      return isDraftingFillPattern(value) ? { pattern: value } : null
    case FILL_PATTERN_BAR_FIELDS.color: {
      const text = String(value).toLowerCase()
      return /^#[0-9a-f]{6}$/.test(text) ? { color: text } : null
    }
    case FILL_PATTERN_BAR_FIELDS.spacingMm: {
      const mm = Number(value)
      return mm > 0 && mm <= PDF_FILL_PATTERN_LIMITS.maxSpacingMm ? { spacingMm: mm } : null
    }
    case FILL_PATTERN_BAR_FIELDS.angleDeg: {
      const deg = Number(value)
      return typeof value !== 'boolean' && Number.isFinite(deg) ? { angleDeg: deg } : null
    }
    default:
      return null
  }
}
