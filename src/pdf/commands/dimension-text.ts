/**
 * A measurement's own label (replacing pdf-dimension-edit.md DE8 to DE10's Prefix, Suffix and
 * Replace): set or reset the text, and the stale guard's Keep text and Add value on dimensions.
 * Each is one atomic `PdfHistory` step over the measurements `ids`, as the measurement commands.
 * Nothing here moves geometry (DE1).
 *
 * The stale guard (LB4, DE12): a dimension's own label without `[value]` saves the value measured
 * when it was written (`labelReference`); writing another text without the value keeps the
 * reference; Keep text saves the value of now; a label with the value drops it.
 */
import { labelWithValueAdded } from '../../model/annotation-label'
import type { HistoryMutation } from '../../shell/history/document-history'
import { isDimensionMeasurementKind, resolveMeasurementSettings } from '../measure/chain'
import { dimensionMeasured } from '../measure/dimension-text'
import { isMeasurementMarkup, measureValue } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import { LABEL_KEYS, labelHasRef, type PdfLabelReference } from '../model/label-text'
import type { PdfMeasurementMarkup } from '../model/markup'
import {
  type MarkupCommandOptions,
  markupCommandTime,
  markupsById,
  refuse,
  refuseLocked,
} from './markups'

export const LABEL_MEASUREMENTS_ONLY_MESSAGE = 'Only measurements have a label here.'
export const DIMENSION_TEXT_ONLY_MESSAGE = 'Keep text and Add value belong to dimensions.'

function measurementsOf(
  candidate: PdfDocument,
  ids: readonly string[],
  dimensionsOnly = false,
): PdfMeasurementMarkup[] {
  const markups = markupsById(candidate, ids)
  if (!markups.every(isMeasurementMarkup)) refuse(LABEL_MEASUREMENTS_ONLY_MESSAGE)
  if (dimensionsOnly && !markups.every((m) => isDimensionMeasurementKind(m.kind)))
    refuse(DIMENSION_TEXT_ONLY_MESSAGE)
  refuseLocked(markups)
  return markups as PdfMeasurementMarkup[]
}

/** The value a label without the value keeps as its reference now (LB4); none uncalibrated. */
const referenceNow = (document: PdfDocument, markup: PdfMeasurementMarkup): PdfLabelReference => {
  const measured = dimensionMeasured(markup.kind, measureValue(document, markup).quantities)
  return measured === undefined ? {} : { measuredMm: measured }
}

/** Whether the label in force on `markup` shows its value. */
const showsValue = (document: PdfDocument, markup: PdfMeasurementMarkup): boolean =>
  labelHasRef(resolveMeasurementSettings(document, markup).labelText, LABEL_KEYS.value)

/**
 * Writes `text` as `markup`'s own label (in place), or with null follows its type again; on a
 * dimension the stale reference follows (LB4). `document` holds `markup` as it is before.
 */
export function writeMeasurementLabel(
  document: PdfDocument,
  markup: PdfMeasurementMarkup,
  text: string | null,
): void {
  const dimension = isDimensionMeasurementKind(markup.kind)
  const before = dimension && !showsValue(document, markup) ? markup.labelReference : undefined
  if (text === null) delete markup.labelText
  else markup.labelText = text
  if (!dimension || text === null || labelHasRef(text, LABEL_KEYS.value))
    delete markup.labelReference
  // A text without the value keeps the value it was first written at.
  else markup.labelReference = before ?? referenceNow(document, markup)
}

/** Runs `edit` on each measurement of `ids`; `modifiedAt` changes only where the markup did. */
function editMeasurements(
  ids: readonly string[],
  options: MarkupCommandOptions | undefined,
  dimensionsOnly: boolean,
  edit: (candidate: PdfDocument, markup: PdfMeasurementMarkup) => void,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const markups = measurementsOf(candidate, ids, dimensionsOnly)
    const now = markupCommandTime(options)
    for (const markup of markups) {
      const before = JSON.stringify(markup)
      edit(candidate, markup)
      if (JSON.stringify(markup) !== before) markup.modifiedAt = now
    }
  }
}

/** Sets the measurements' own label (LB3, LB14); null follows the type's again. */
export const setMeasurementLabelMutation = (
  ids: readonly string[],
  text: string | null,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> =>
  editMeasurements(ids, options, false, (candidate, markup) =>
    writeMeasurementLabel(candidate, markup, text),
  )

/** Keep text (LB4, DE12): the value measured now becomes the reference of a label without it. */
export function keepDimensionTextMutation(
  ids: readonly string[],
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return editMeasurements(ids, options, true, (candidate, markup) => {
    if (markup.labelReference) markup.labelReference = referenceNow(candidate, markup)
  })
}

/** Add value (LB4): the value after the label's first line; the label then needs no reference. */
export function addDimensionValueMutation(
  ids: readonly string[],
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return editMeasurements(ids, options, true, (candidate, markup) => {
    const text = resolveMeasurementSettings(candidate, markup).labelText
    if (!labelHasRef(text, LABEL_KEYS.value))
      writeMeasurementLabel(candidate, markup, labelWithValueAdded(text))
  })
}

/** The label's Reset to type: no own label; the type's shows again. */
export const resetMeasurementLabelMutation = (
  ids: readonly string[],
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> => setMeasurementLabelMutation(ids, null, options)

/** Whether a measurement has a label of its own (Reset to type is offered). */
export const hasOwnLabel = (markup: PdfMeasurementMarkup): boolean => markup.labelText !== undefined
