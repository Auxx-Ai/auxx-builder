/**
 * Field boxes drawn as rectangle drafts in the selection blue (the Edit form session's rubber band
 * and the preview of a field box being moved, copied or resized; `FA-d`, `FA-e`). Never saved.
 */
import { defaultMarkupStyle, type PdfMarkup } from '../../model/markup'
import type { PdfFormBox } from '../../model/owned-form'
import { markupFromDraft, type PdfMarkupDraft } from '../../tools/common'

/** The selection blue of the page's halos (`PAGE_INTERACTION_COLORS`). */
export const FORM_OUTLINE_COLOR = '#4c8de8'

export function formOutlineDraft(pageId: string, box: PdfFormBox, dashed: boolean): PdfMarkupDraft {
  return {
    kind: 'rectangle',
    pageId,
    style: {
      ...defaultMarkupStyle('rectangle'),
      strokeColor: FORM_OUTLINE_COLOR,
      fillColor: null,
      lineWidthMm: 0.3,
      opacity: 1,
      linePattern: dashed ? 'dashed' : 'solid',
    },
    geometry: {
      box: {
        center: { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 },
        widthMm: box.maxX - box.minX,
        heightMm: box.maxY - box.minY,
        rotationDeg: 0,
      },
      cloudy: false,
      arcLengthMm: 5,
    },
  } as PdfMarkupDraft
}

/** A box as a rectangle markup under `id` (previews). */
export const formOutlineMarkup = (
  pageId: string,
  box: PdfFormBox,
  dashed = false,
  id = 'pdf-form-draft',
): PdfMarkup => markupFromDraft(formOutlineDraft(pageId, box, dashed), { id, author: '', now: '' })
