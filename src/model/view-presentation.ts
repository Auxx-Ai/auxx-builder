/**
 * Saved per-view presentation choices; the scene re-exports these and never owns them. View
 * templates: four visual styles, three detail levels, and a view's detail may also be Auto
 * (resolved by the view scale in `scene/display-policy.ts`).
 */
export const VISUAL_STYLES = ['HiddenLine', 'Colors', 'Shaded', 'Realistic'] as const
export type VisualStyle = (typeof VISUAL_STYLES)[number]
/** The style names the UI shows. */
export const VISUAL_STYLE_LABELS: Readonly<Record<VisualStyle, string>> = {
  HiddenLine: 'Hidden line',
  Colors: 'Colors',
  Shaded: 'Shaded',
  Realistic: 'Realistic',
}
/** The levels drawing code draws at, and the tags of family elements (VT25). */
export const DETAIL_LEVELS = ['Coarse', 'Medium', 'Fine'] as const
export type DetailLevel = (typeof DETAIL_LEVELS)[number]
/** A view's saved detail: a level, or Auto by the view's scale (VT24). */
export const VIEW_DETAILS = [...DETAIL_LEVELS, 'Auto'] as const
export type ViewDetail = (typeof VIEW_DETAILS)[number]

/**
 * Auto detail bands by scale denominator d (VT24), shared with pen steps: d ≥ `coarseFrom`
 * (1/8″, 1:100 and smaller) draws Coarse; `fineBelow` ≤ d < `coarseFrom` (3/16″, 1/4″, 1:50)
 * Medium; d < `fineBelow` (3/8″, 1/2″, 1:20 and larger) Fine. Tuned in review.
 */
export const AUTO_DETAIL_BANDS = { coarseFrom: 96, fineBelow: 40 } as const

/** The VT24 band of a scale denominator; without a valid scale, the medium band. */
export function scaleBand(scale: number | undefined): 'small' | 'medium' | 'large' {
  if (scale === undefined || !Number.isFinite(scale) || scale <= 0) return 'medium'
  if (scale >= AUTO_DETAIL_BANDS.coarseFrom) return 'small'
  return scale < AUTO_DETAIL_BANDS.fineBelow ? 'large' : 'medium'
}

const BAND_DETAIL = {
  small: 'Coarse',
  medium: 'Medium',
  large: 'Fine',
} as const

/** The detail Auto draws at `scale` (VT24); without a scale, the medium band (Medium). */
export const autoDetail = (scale: number | undefined): DetailLevel => BAND_DETAIL[scaleBand(scale)]
