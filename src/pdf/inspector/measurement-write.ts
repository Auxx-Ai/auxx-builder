/**
 * The Inspector's write over a selection with measurements, apart from the Inspector's components
 * so the agent tools' Match properties (`selection-bar/resolve.ts`) loads without them.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import { type PdfMarkupPatch, updateMarkupsMutation } from '../commands/markups'
import {
  type PdfMeasurementValuesPatch,
  setMeasurementOverridesMutation,
} from '../commands/measurement-types'
import type { PdfDocument } from '../model/document'

/**
 * One edit over a selection with measurements: the other markups take `patch` as it is; the
 * measurements take its subject and style as own values over their type
 * (`setMeasurementOverridesMutation`) and its status, layer and lock as markups. All in one step.
 */
export function splitMeasurementWrite(
  ids: readonly string[],
  measurementIds: readonly string[],
  patch: PdfMarkupPatch,
): HistoryMutation<PdfDocument> {
  const measured = new Set(measurementIds)
  const others = ids.filter((id) => !measured.has(id))
  const { subject, style, geometry: _geometry, ...markupFields } = patch
  const own: PdfMeasurementValuesPatch = {}
  if (subject !== undefined) own.subject = subject
  if (style) {
    const { font: _font, ...measurementStyle } = style
    if (Object.keys(measurementStyle).length) own.style = measurementStyle
  }
  const hasMarkupFields = Object.values(markupFields).some((value) => value !== undefined)
  return (candidate, base) => {
    if (others.length) updateMarkupsMutation(others, patch)(candidate, base)
    if (!measurementIds.length) return
    if (hasMarkupFields) updateMarkupsMutation(measurementIds, markupFields)(candidate, base)
    if (Object.keys(own).length)
      setMeasurementOverridesMutation(measurementIds, own)(candidate, base)
  }
}
