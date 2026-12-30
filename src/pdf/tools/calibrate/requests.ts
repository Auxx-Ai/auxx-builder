/**
 * What the Calibrate and Scale region tools hand to the app (`P3-f`): they commit no markup. Their
 * last step carries a `request` (the two picked points, or a drawn region outline) and ends the
 * tool; the app opens the Calibrate dialog with it.
 *
 * WIRING for `P3-o`: host the tool through `withCalibrationRequests(tool, open)` so the request
 * reaches the dialog without a change to `usePdfToolHost`, e.g.
 * `withCalibrationRequests(PDF_CALIBRATE_TOOL, (request) => setCalibrateDialog(request))`.
 */
import type { Point2 } from '../../../geometry/vec2'
import type { PdfApplyTo } from '../../commands/calibrations'
import type { PdfHostedTool, PdfToolContext, PdfToolEvent, PdfToolStep } from '../common'

/** Two points picked for a two-point calibration, page mm of `pageId`. */
export interface PdfCalibratePointsRequest {
  kind: 'calibrate-points'
  pageId: string
  a: Point2
  b: Point2
  /** Apply to as the bar holds it (S1); absent: this page. */
  applyTo?: PdfApplyTo
  /** The pages Selected pages names (handed on from the Calibrate dialog); absent: the panel's. */
  selectedPageIds?: readonly string[]
}

/** A region outline drawn by Scale region, page mm of `pageId`, with its proposed name. */
export interface PdfScaleRegionRequest {
  kind: 'scale-region'
  pageId: string
  outline: Point2[]
  /** "Region N", unique on the page when drawn. */
  name: string
}

export type PdfCalibrationRequest = PdfCalibratePointsRequest | PdfScaleRegionRequest

/** A step of a calibration tool: a plain tool step that may carry a request for the dialog. */
export interface PdfCalibrationToolStep<S> extends PdfToolStep<S> {
  request?: PdfCalibrationRequest
}

/** A calibration tool: a hosted tool whose steps may carry a request. */
export interface PdfCalibrationTool<S> extends PdfHostedTool<S> {
  reduce(state: S, event: PdfToolEvent, context: PdfToolContext): PdfCalibrationToolStep<S>
}

/**
 * The tool as the host runs it: every step's request goes to `onRequest` (the app opens the
 * Calibrate dialog), the rest is unchanged.
 */
export function withCalibrationRequests<S>(
  tool: PdfCalibrationTool<S>,
  onRequest: (request: PdfCalibrationRequest) => void,
): PdfHostedTool<S> {
  return {
    ...tool,
    reduce: (state, event, context) => {
      const step = tool.reduce(state, event, context)
      if (step.request) onRequest(step.request)
      return step
    },
  }
}
