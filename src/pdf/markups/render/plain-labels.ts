/**
 * The label of a plain markup drawn into its batch item: the resolved lines stacked centred at the
 * label's place (`plain-label-place.ts`), in SDF text after the markup's own drawing, at the
 * measurement label height.
 *
 * Plain markups have no `style.font` (only text boxes and callouts carry one,
 * `PDF_FONT_MARKUP_KINDS`); their label has its own font (`labelFont`): its family, size, bold and
 * italic, and its color, else the markup's line color (its fill color for a shape without a line,
 * black without either). Without a label font: Inter at the measurement label height, regular, in
 * the line's color, as before it. A font with a `background` draws a box of that color behind the
 * text, padded a little (`plainLabelBackgroundRing`); without one, no box. A label is never faded
 * by the markup's opacity. A family whose metrics are loading is laid out in Inter until they
 * arrive (`layoutText`).
 *
 * `writePlainLabel` takes the lines already resolved (`resolvePlainMarkupLabel` of
 * `measure/label.ts`); `plainMarkupLabel` resolves and places them for a markup of a document (the
 * drawer, picking, the label grip and the T button read the same box).
 */
import { loadFontMetrics, type TextFamily } from '../../../geometry/text-fonts'
import { layoutText, type TextLayout } from '../../../geometry/text-layout'
import type { Point2 } from '../../../geometry/vec2'
import { MM_PER_POINT } from '../../../units/paper'
import { resolvePlainMarkupLabel } from '../../measure/label'
import { type PdfDocument, pageRotationOf } from '../../model/document'
import { labelFontInForce } from '../../model/label-font'
import type { PdfMarkup } from '../../model/markup'
import { MEASUREMENT_SYSTEM_DEFAULTS } from '../../model/measurement-type'
import { markupTypeById } from '../../model/markup-type'
import { type LabelLeader, labelLeader } from '../label-place'
import { type PlainLabelPlace, plainLabelSpot, plainMarkupLabelPlace } from '../plain-label-place'
import type { BatchItemWriter } from './batch-model'
import type { MeasurementLabelBox } from './measurements'

/** Presentation constants of plain markup labels. None changes saved data. */
export const PLAIN_LABEL = Object.freeze({
  /**
   * The measurement label height (LB21): the measurement types' system default, points; the size
   * of a label without a label font (`DEFAULT_LABEL_FONT`).
   */
  textSizePt: MEASUREMENT_SYSTEM_DEFAULTS.textSizePt,
  /**
   * Gap between a line and the label above it, as a fraction of the text height: a dimension's
   * (`MEASURE_DRAWING.gap`; not read from it, as `measurements.tsx` imports this module).
   */
  gap: 0.4,
  /** The text color with neither a line nor a fill color. */
  fallbackColor: '#000000',
  /**
   * A label background's padding around the text's box, as a fraction of the text height.
   */
  backgroundPadding: 0.25,
})

/** How a plain markup's label text looks. */
export interface PlainLabelLook {
  textHeightMm: number
  color: string
  bold: boolean
  italic: boolean
  /** Absent: Inter. */
  family?: TextFamily
  /** A box drawn behind the text (`labelFont.background`); absent: none. */
  background?: string
}

/** The look of `markup`'s label: its label font, its color else the line's (see above). */
export function plainLabelLook(markup: PdfMarkup): PlainLabelLook {
  const { style } = markup
  const font = labelFontInForce(markup.labelFont)
  return {
    textHeightMm: font.sizePt * MM_PER_POINT,
    color: font.color ?? style.strokeColor ?? style.fillColor ?? PLAIN_LABEL.fallbackColor,
    bold: font.bold,
    italic: font.italic,
    ...(font.family !== 'inter' ? { family: font.family } : {}),
    ...(font.background ? { background: font.background } : {}),
  }
}

/** A plain markup's label laid out: its layout, the point it is written at and its rotation. */
export interface PlacedPlainLabel {
  layout: TextLayout
  at: Point2
  rotationRad: number
}

/**
 * `lines` laid out at `place` with `look`: centred, stacked; on a line (`anchor: 'bottom'`) a gap
 * above the place on the text's up side. Null when no line has text.
 */
export function layoutPlainLabel(
  lines: readonly string[],
  look: PlainLabelLook,
  place: PlainLabelPlace,
): PlacedPlainLabel | null {
  if (!lines.some((line) => line)) return null
  const layout = layoutText({
    text: lines.join('\n'),
    heightMm: look.textHeightMm,
    weight: look.bold ? 'bold' : 'regular',
    italic: look.italic,
    align: 'center',
    anchor: place.anchor,
    ...(look.family ? { family: look.family } : {}),
  })
  // Laid out in Inter while the family loads: the drawer draws it again once it has
  // (`BatchItem.settled`, `onFontMetricsLoaded`).
  if (layout.pendingFamily) loadFontMetrics(layout.pendingFamily).catch(() => {})
  const gap = place.anchor === 'bottom' ? PLAIN_LABEL.gap * look.textHeightMm : 0
  const at = {
    x: place.at.x - Math.sin(place.rotationRad) * gap,
    y: place.at.y + Math.cos(place.rotationRad) * gap,
  }
  return { layout, at, rotationRad: place.rotationRad }
}

/**
 * The page box of a laid-out label (its centre, half sizes and rotation), as a dimension's
 * `measurementLabelBox`: for picking, the label grip and the T button.
 */
export function plainLabelBox(placed: PlacedPlainLabel): MeasurementLabelBox {
  const { box } = placed.layout
  const cx = (box.minX + box.maxX) / 2
  const cy = (box.minY + box.maxY) / 2
  const cos = Math.cos(placed.rotationRad)
  const sin = Math.sin(placed.rotationRad)
  return {
    center: { x: placed.at.x + cx * cos - cy * sin, y: placed.at.y + cx * sin + cy * cos },
    halfWidthMm: (box.maxX - box.minX) / 2,
    halfHeightMm: (box.maxY - box.minY) / 2,
    rotationRad: placed.rotationRad,
  }
}

/**
 * The ring of a label's background (`look.background`): its page box (`plainLabelBox`) grown by
 * `PLAIN_LABEL.backgroundPadding` of the text height on every side, turned with the label.
 */
export function plainLabelBackgroundRing(
  placed: PlacedPlainLabel,
  look: Pick<PlainLabelLook, 'textHeightMm'>,
): Point2[] {
  const box = plainLabelBox(placed)
  const pad = PLAIN_LABEL.backgroundPadding * look.textHeightMm
  const hw = box.halfWidthMm + pad
  const hh = box.halfHeightMm + pad
  const cos = Math.cos(box.rotationRad)
  const sin = Math.sin(box.rotationRad)
  return [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ].map(([x, y]) => ({
    x: box.center.x + x * cos - y * sin,
    y: box.center.y + x * sin + y * cos,
  }))
}

/** Writes `placed` with `look`: its background first when it has one, then its text. */
function writePlacedLabel(out: BatchItemWriter, placed: PlacedPlainLabel, look: PlainLabelLook) {
  if (look.background)
    out.fill([plainLabelBackgroundRing(placed, look)], {
      color: look.background,
      opacity: 1,
    })
  out.text({
    layout: placed.layout,
    at: placed.at,
    rotationRad: placed.rotationRad,
    color: look.color,
  })
}

/** Writes `lines` at `place` with `look` into `out`; nothing for an empty label. */
export function writePlainLabel(
  out: BatchItemWriter,
  lines: readonly string[],
  place: PlainLabelPlace,
  look: PlainLabelLook,
): void {
  const placed = layoutPlainLabel(lines, look, place)
  if (!placed) return
  writePlacedLabel(out, placed, look)
}

/**
 * `markup`'s label as drawn in `document`: laid out at its place (moved by its `labelOffset`).
 * Null for kinds without a label and for an empty label.
 */
export function plainMarkupLabel(
  document: PdfDocument,
  markup: PdfMarkup,
): PlacedPlainLabel | null {
  if (!markup.labelText) return null
  const place = plainLabelSpot(markup, markup.labelOffset, pageRotationOf(document, markup.pageId))
  if (!place) return null
  return layoutPlainLabel(
    resolvePlainMarkupLabel(document, markup).lines,
    plainLabelLook(markup),
    place,
  )
}

/** Writes `markup`'s label as drawn in `document` into `out` (`plainMarkupLabel`); nothing without. */
export function writePlainMarkupLabel(
  out: BatchItemWriter,
  document: PdfDocument,
  markup: PdfMarkup,
): void {
  const placed = plainMarkupLabel(document, markup)
  if (!placed) return
  writePlacedLabel(out, placed, plainLabelLook(markup))
}

/**
 * The leader of `markup`'s moved label (LB5, LB7, LB19): from the label's box to the outline, a dot
 * at its end; none while home, near home, inside its closed shape, or on a type with Leader: Never.
 */
export function plainMarkupLabelLeader(
  document: PdfDocument,
  markup: PdfMarkup,
): LabelLeader | null {
  if (!markup.labelOffset) return null
  const placed = plainMarkupLabel(document, markup)
  const place = plainMarkupLabelPlace(markup)
  if (!placed || !place) return null
  const box = plainLabelBox(placed)
  const type = markupTypeById(document.records, markup.markupTypeId, markup.kind)
  const look = plainLabelLook(markup)
  return labelLeader(place, markup.labelOffset, {
    heightMm: 2 * box.halfHeightMm,
    leader: markup.labelLeader ?? type?.labelLeader ?? 'away',
    box,
    textHeightMm: look.textHeightMm,
  })
}
