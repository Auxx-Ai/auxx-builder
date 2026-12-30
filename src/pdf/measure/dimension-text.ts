/**
 * A dimension's label beyond what it draws (keeping pdf-dimension-edit.md DE11 and DE12): a label
 * without `[value]` shows a text instead of the value, flagged in the app with the value measured
 * beside it (`EQ (measured 12′-3″)`). Nothing here moves geometry (DE1).
 *
 * The stale guard (DE12): an own label without the value saves the measured value it was written at
 * (`labelReference.measuredMm`, degrees for an Angle); when the geometry or the scale later gives
 * another value, the dimension says so while selected and in the Markups List, with Keep text and
 * Add value.
 */
import type { PdfMeasurementKind } from '../model/measurement'
import { NOT_CALIBRATED } from './format'
import type { RealQuantities } from './quantities'

/** What the app shows of a dimension's text beyond its clean label (DE11, DE12). */
export interface PdfDimensionTextState {
  /** The label has no `[value]`: it shows a text, not the value. */
  replaced: boolean
  /**
   * The label with the measured value beside a text without it (`EQ (measured 12′-3″)`), the
   * Properties' and the Markups List's; the label itself when it shows the value.
   */
  flagged: string
  /**
   * DE12: the value as measured now when it differs from the one the text was written at
   * (`12′-9″`, or `Not calibrated`); null when it does not, or without a reference.
   */
  stale: string | null
}

/**
 * The value a label without the value saves as its reference (DE12): real mm (the length, radius, diameter or arc
 * length), degrees for an Angle; undefined without a value (not calibrated).
 */
export function dimensionMeasured(
  kind: PdfMeasurementKind,
  quantities: Pick<RealQuantities, 'lengthMm' | 'angleRad'> | null,
): number | undefined {
  if (!quantities) return undefined
  if (kind === 'measure-angle')
    return quantities.angleRad === undefined ? undefined : (quantities.angleRad * 180) / Math.PI
  return quantities.lengthMm
}

/** The quantities a saved reference stands for (`dimensionMeasured` turned back). */
export const dimensionReferenceQuantities = (
  kind: PdfMeasurementKind,
  measured: number,
): RealQuantities =>
  (kind === 'measure-angle'
    ? { angleRad: (measured * Math.PI) / 180 }
    : { lengthMm: measured }) as RealQuantities

/**
 * The text state of a dimension whose label is `label` (one line), showing the value or not
 * (`showsValue`), and whose value is `main`; `reference` is its `labelReference` written as `main`
 * would be (null without one, `Not calibrated` when it was written without a value).
 */
export function dimensionTextState(
  showsValue: boolean,
  label: string,
  main: string,
  reference: string | null,
): PdfDimensionTextState {
  if (showsValue) return { replaced: false, flagged: label, stale: null }
  return {
    replaced: true,
    flagged: label ? `${label} (measured ${main})` : `(measured ${main})`,
    stale: reference !== null && reference !== main ? main : null,
  }
}

/** The stale guard's message (DE12): "Measured 12′-9″ since the text was set". */
export const dimensionStaleMessage = (stale: string): string =>
  stale === NOT_CALIBRATED
    ? 'Not calibrated since the text was set'
    : `Measured ${stale} since the text was set`
