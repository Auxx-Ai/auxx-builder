/**
 * Preview in Edit form (`FA-k`): with the Form toolbar's Preview switch on, the session's clicks
 * fill the form as outside it. The session (`edit-form-tool.ts`) hands each click's page point to
 * the pane through a port (`PdfFormPreviewPort`); the pane activates the widget there with B2's
 * fill layer (`activateFormWidget`) on the document's fill index, so a checkbox ticks, a text field
 * opens its editor and a button runs its action, and each committed value is the document's value.
 * The app keeps the session's history open while Preview is on, so Cancel undoes the values too.
 */
import type { Point2 } from '../../../geometry/vec2'
import { formWidgetAt } from '../../interaction/form-picking'
import type { PdfPage } from '../../model/document'
import { activateFormWidget, type PdfFormActions } from '../form-layer'

/** A click of Preview on a page (page mm); the pane that shows the session sets it. */
export type PdfFormPreviewClick = (pageId: string, point: Point2) => void

/** Where the session sends Preview clicks: the active pane's handler, or null. */
export interface PdfFormPreviewPort {
  current: PdfFormPreviewClick | null
}

/**
 * Fills at `point` of `pageId` as a click outside the session would: the widget there is activated,
 * a click on no widget drops the focus. Returns whether a widget was hit.
 */
export function previewFormClick(
  actions: PdfFormActions,
  pages: readonly Pick<PdfPage, 'id' | 'sourceIndex'>[],
  pageId: string,
  point: Point2,
): boolean {
  const page = pages.find((entry) => entry.id === pageId)
  const hit =
    page && actions.fields
      ? formWidgetAt(actions.fields.pageWidgets(page.sourceIndex, page.id), point)
      : null
  if (!hit) {
    actions.focus.blur()
    return false
  }
  activateFormWidget(actions, pageId, hit.field, hit.widget)
  return true
}
