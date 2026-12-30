/**
 * Adjustable constants of markup geometry and drawing (PDF-2 brief, P2-f). Presentation and
 * picking only: none of them changes saved data. Export (`P2-l`) reads the same values so the
 * exported appearance matches the screen.
 */
import { DEFAULT_TEXT_PADDING_MM } from '../../model/markup'
import { NOTE_ICON_MM } from '../../model/note'

export const MARKUP_GEOMETRY = Object.freeze({
  /** A line end's length is this many line widths, never less than `lineEndMinMm`. */
  lineEndWidths: 6,
  lineEndMinMm: 2.5,
  /** Half-angle of an arrow head, degrees. */
  arrowHalfAngleDeg: 20,
  /** A `slash` end leans this much from the perpendicular, degrees (ISO 32000: 30°). */
  slashLeanDeg: 30,
  /** Flattening of ellipses and cloud arcs for drawing and picking, mm of chord error. */
  curveToleranceMm: 0.05,
  /** At most this many pieces per ellipse or per cloud arc. */
  maxCurvePieces: 96,
  /** A new text box's (or callout's) space between its edge and its text, mm (saved per box). */
  textPaddingMm: DEFAULT_TEXT_PADDING_MM,
  /** The note icon, a square with its top-left corner on the anchor, mm (Acrobat: 20 pt). */
  noteIconMm: NOTE_ICON_MM,
  /** A text markup's note badge, a square centred on its last quad's upper end, mm. */
  noteBadgeMm: 3,
  /** Underline and strikeout: line width as a fraction of the quad's height, at least the pen. */
  textLineFraction: 0.07,
  /** Strikeout sits this fraction of the quad's height above its baseline. */
  strikeoutHeightFraction: 0.45,
  /** Pick tolerance beyond a stroke's half width, CSS px. */
  pickTolerancePx: 5,
  /** Ink simplification while drawing (Ramer–Douglas–Peucker), CSS px. */
  inkSimplifyPx: 0.75,
})

/**
 * Leaders of text boxes and callouts. A new leader's knee sits `kneeLandingMm` straight out from
 * its box side's midpoint: 6 mm (about 17 pt) reads as the short landing Bluebeam draws beside a
 * callout's text at the usual 10 to 12 pt, and keeps the knee's grip some 20 CSS px clear of the
 * side's resize grip at 100 % zoom so both can be taken.
 */
export const PDF_CALLOUT = Object.freeze({
  kneeLandingMm: 6,
})

/** Hover and selection halos (decision 15): pen width + `widenPx`, at these opacities. */
export const MARKUP_HALO = Object.freeze({
  widenPx: 3,
  selectionOpacity: 0.45,
  hoverOpacity: 0.3,
})
