/**
 * Paper-unit annotation sizing: one place that turns a paper size into what the scene draws. Text,
 * dimension ticks, symbols, tags and pattern spacing draw at their true scaled size (paper mm × the
 * view's scale) at every zoom, so they keep their size relative to the model; line weights are pens
 * that stay constant on screen. Pure arithmetic: the scene passes the view's scale and the current
 * model mm per CSS pixel (`1 / camera.zoom` in every orthographic view). Sheets and title-block or
 * symbol content use the same functions with scale 1.
 */
import { PEN_TABLE } from '../config/drafting'
import { ANNOTATION_SIZING } from '../config/editor-policy'
import { annotationSizeMm, type AnnotationSizingMode } from '../units/paper'

/** Paper-to-model sizing (`units/paper.ts`). */
export {
  annotationSizeMm,
  type AnnotationSizingMode,
  penScreenPx,
} from '../units/paper'

/** What the sizing of one view needs: its scale, the zoom and the output. */
export interface AnnotationSizingContext {
  /** Model mm per paper mm (the view's `scale`; 1 on sheets). */
  scale: number
  /** Model mm per CSS pixel at the current zoom (pattern tinting); 0 (or less) never tints. */
  mmPerPixel: number
  mode?: AnnotationSizingMode
}

export type DrawnPatternSpacing =
  | { modelMm: number; tint?: never }
  | { tint: true; modelMm?: never }

/**
 * Drawn spacing of a drafting pattern `paperMm` apart on paper: the true scaled spacing in model
 * mm, or a flat tint when its lines would be closer than `minPatternPx` CSS pixels on screen.
 * `print` never tints.
 */
export function patternSpacingDrawn(
  paperMm: number,
  scale: number,
  mmPerPixel: number,
  mode: AnnotationSizingMode = 'screen',
): DrawnPatternSpacing {
  const modelMm = annotationSizeMm(paperMm, scale)
  if (mode !== 'print' && mmPerPixel > 0 && modelMm / mmPerPixel < ANNOTATION_SIZING.minPatternPx)
    return { tint: true }
  return { modelMm }
}

/** The listed pen closest to `mm` (ties take the thinner pen). */
export function nearestPen(mm: number): (typeof PEN_TABLE)[number] {
  return PEN_TABLE.reduce((best, pen) =>
    Math.abs(pen.mm - mm) < Math.abs(best.mm - mm) ? pen : best,
  )
}

/** Inspector label of a pen width in a paper format (`src/units/paper.ts`). */
export { penLabel } from '../units/paper'
