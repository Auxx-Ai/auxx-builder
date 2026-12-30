import type { LinePatternRef } from '../model/pattern-refs'
import type { OverlayDash } from './primitives/overlay-line'

/** One line of a record as its view draws it (`record-style.ts` resolves it). */
export interface ResolvedLine {
  /** CSS hex, resolved against the view's palette, halftone applied. */
  color: string
  /** CSS pixels, as `OverlayLine`'s `width` (it applies the paper scale off screen itself). */
  widthPx: number
  weightMm: number
  /**
   * The line pattern the dashes come from; a site's own `dash` reads the system Dash (or Solid for
   * none).
   */
  patternId: LinePatternRef
  /** As `OverlayLine`'s `dash`; null draws solid. */
  dash: OverlayDash | null
  /** A layer above the built-in values sets a field of this line. */
  overridden: boolean
}
