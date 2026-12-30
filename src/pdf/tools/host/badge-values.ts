/**
 * What a PDF tool's badge shows and reads: a tool gives its lengths in paper mm; on a calibrated
 * page the badge shows and reads them as real lengths in the units and precision of the calibration
 * under the badge's `scalePoint` (else `at`), and a typed value goes back to the tool in paper mm.
 * Without a calibration (or for a `paper` length) the badge shows paper mm in the frame's units,
 * its tooltip saying "(paper)". Angles pass through; a factor passes through with its own text,
 * since the shared badge reads a value without one as a length.
 */
import { formatScaleFactor } from '../../../editor/actions/tools/scale-machine'
import type { CanvasMeasurement } from '../../../editor/measurement-types'
import { PAPER_LENGTH_HINT, pdfLengthScaleAt } from '../../measure/length-scale'
import type { PdfDocument } from '../../model/document'
import type { PdfToolMeasurement } from '../common'

export interface PdfBadgeValue {
  /** The shared badge's value and text (`CanvasMeasurement` fields). */
  shown: Pick<CanvasMeasurement, 'value' | 'displayText' | 'displayUnits' | 'hint'>
  /** A value typed in the badge (shown mm for a length) as the tool reads it (paper mm). */
  toTool(value: number): number
}

const same = (value: number) => value

/** The badge of one tool measurement on page `pageId`. */
export function pdfBadgeValue(
  measurement: PdfToolMeasurement,
  document: PdfDocument,
  pageId: string,
): PdfBadgeValue {
  if (measurement.kind === 'factor')
    return {
      shown: { value: measurement.value, displayText: formatScaleFactor(measurement.value) },
      toTool: same,
    }
  if (measurement.kind !== 'length') return { shown: { value: measurement.value }, toTool: same }
  const paper = { shown: { value: measurement.value, hint: PAPER_LENGTH_HINT }, toTool: same }
  if (measurement.paper) return paper
  // The frame's paper units are the context's; only a calibrated scale is read here.
  const scale = pdfLengthScaleAt(document, pageId, measurement.scalePoint ?? measurement.at, 'mm')
  if (!scale.calibration) return paper
  return {
    shown: {
      value: scale.shown(measurement.value),
      displayText: scale.format(measurement.value),
      displayUnits: scale.preferences.displayUnits,
    },
    toTool: scale.paper,
  }
}
