/**
 * Picking on drawn labels: a click on a label selects its markup, wherever the label was moved to.
 * The box is the label as drawn with the view's options (none with values hidden), kept per markup
 * for one document, since hover asks for every label of the pages near the cursor.
 */
import { resolveZoneLabel } from '../measure/label'
import { isMeasurementMarkup } from '../measure/scale'
import { type PdfDocument, pageRotationOf } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import type { MarkupLabelTest } from './geometry/hits'
import type { LabelBox } from './label-place'
import {
  inMeasurementLabelBox,
  type MeasurementDrawOptions,
  measurementLook,
  measurementWholeLabelBox,
} from './render/measurements'
import { plainLabelBox, plainMarkupLabel } from './render/plain-labels'
import { zoneLabelBox } from './render/zones'

/** The box of `markup`'s label as drawn, page mm; null without a drawn label. */
export function drawnLabelBox(
  document: PdfDocument,
  markup: PdfMarkup,
  drawOptions: MeasurementDrawOptions = {},
): LabelBox | null {
  if (isMeasurementMarkup(markup))
    return measurementWholeLabelBox(markup, measurementLook(document, markup, drawOptions))
  if (markup.kind === 'zone')
    return zoneLabelBox(
      markup,
      resolveZoneLabel(document, markup).lines.join('\n'),
      pageRotationOf(document, markup.pageId),
    )
  const placed = plainMarkupLabel(document, markup)
  return placed ? plainLabelBox(placed) : null
}

/** The label test of `document`'s markups as drawn with `drawOptions`. */
export function markupLabelTest(
  document: PdfDocument,
  drawOptions: MeasurementDrawOptions = {},
): MarkupLabelTest {
  const boxes = new WeakMap<PdfMarkup, LabelBox | null>()
  return (markup, cursor, toleranceMm) => {
    let box = boxes.get(markup)
    if (box === undefined) {
      box = drawnLabelBox(document, markup, drawOptions)
      boxes.set(markup, box)
    }
    return !!box && inMeasurementLabelBox(box, cursor, toleranceMm)
  }
}
