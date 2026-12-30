/**
 * What the Inspector reads during Edit sketch: the document with the edited markup as Finish would
 * save it now, the bar's values included. Pure, and from the session's committed chains; the app
 * works it out once per commit (`useEditSketchDraft`), not on every pointer move. The Markups List
 * and Summary go on reading the saved document.
 */
import { useMemo } from 'react'
import { markupWithEditedGeometry } from '../../commands/markups'
import { materializeMeasurement } from '../../commands/measurement-types'
import type { PdfDocument } from '../../model/document'
import type { PdfMarkup } from '../../model/markup'
import { withPreviewedMarkups } from '../../takeoff-3d/preview-store'
import { isMeasurementMarkup } from '../scale'
import {
  editSketchSettledGeometry,
  type EditSketchState,
  type EditSketchValues,
} from './edit-sketch-tool'

export interface EditSketchDraft<D extends Pick<PdfDocument, 'records'> = PdfDocument> {
  /** The edited markup: the Inspector's target while the selection is empty. */
  markupId: string
  /** The document with the draft of that markup. */
  document: D
  /**
   * The sketch is invalid, so Finish would save nothing: the draft keeps the saved geometry, and what
   * the drawing decides reads blank over it (SI5). The bar's values still show.
   */
  invalid: boolean
}

/** `markup` with the bar's values, as Finish writes them (`valueMutations`). */
function withBarValues(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  values: EditSketchValues | undefined,
): PdfMarkup {
  if (values?.kind === 'zone' && markup.kind === 'zone') {
    // The bar holds a zone's choices; its number values stay as they are.
    const numbers = Object.entries(markup.zoneFields ?? {}).filter(
      ([, value]) => typeof value !== 'string',
    )
    return { ...markup, zoneFields: { ...Object.fromEntries(numbers), ...values.categories } }
  }
  if (values?.kind !== 'measurement' || !isMeasurementMarkup(markup)) return markup
  const draft = {
    ...markup,
    typeId: values.typeId,
    ...(markup.fields || Object.keys(values.fields).length ? { fields: values.fields } : {}),
  }
  // The new condition's subject and style in force, as the command writes them.
  if (values.typeId !== markup.typeId) materializeMeasurement(document, draft)
  return draft
}

/**
 * The draft of a running Edit sketch on `document`; null when the session has no existing object or
 * `document` does not hold it (a tab change, before the tool ends).
 */
export function editSketchDraft<D extends Pick<PdfDocument, 'records'>>(
  document: D,
  state: EditSketchState,
): EditSketchDraft<D> | null {
  const markupId = state.sketch?.markupId
  const saved = markupId && document.records.markups.find((markup) => markup.id === markupId)
  if (!markupId || !saved) return null
  const geometry = editSketchSettledGeometry(state)
  const markup = geometry ? markupWithEditedGeometry(saved, { geometry }) : saved
  return {
    markupId,
    document: withPreviewedMarkups(document, [withBarValues(document, markup, state.values)]),
    invalid: !geometry,
  }
}

/**
 * The draft, the same object until the session commits: hover, a running drag and the bar's prompt
 * leave it as it is, so the Inspector's rows stay too.
 */
export function useEditSketchDraft(
  document: PdfDocument | null,
  state: EditSketchState | null,
): EditSketchDraft | null {
  const sketch = state?.sketch
  return useMemo(
    () => (document && state ? editSketchDraft(document, state) : null),
    [
      document,
      state?.values,
      sketch?.markupId,
      sketch?.machine.session,
      sketch?.sides,
      sketch?.surface,
      sketch?.folds,
      sketch?.arrows,
    ],
  )
}
