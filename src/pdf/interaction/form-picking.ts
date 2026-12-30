/**
 * Picking form fields over a page view's stack (`FORM-e`): the topmost widget under a point, after
 * the markup pick (markups are drawn above the page and win where they overlap a field). Widgets
 * come from the source's field index (`field-cache.ts`) by the page's `sourceIndex`, in the page's
 * `/Annots` order, so the last one holding the point is the one drawn on top. Hidden widgets (not
 * drawn) are never picked.
 *
 * Large forms (tax forms with a thousand fields): a page with more than `GRID_FROM` widgets gets a
 * grid of `GRID_CELL_MM` cells, built once per widget list, so a pick tests only the widgets of one
 * cell.
 */
import type { PdfBox, PdfFormField, PdfFormWidget, PdfPoint } from '../../integrations/pdf'
import type { PageStack } from '../view/page-layout'
import { pagePointAt } from './picking'

/** One widget of a page with its field (`PdfPageFormWidget` of the field cache). */
export interface PickableFormWidget {
  field: PdfFormField
  widget: PdfFormWidget
}

/**
 * What a view picks fields from: a page's widgets in `/Annots` order (`PdfFormFieldIndex`), by its
 * source page and its id (an owned form's widgets are per document page, form authoring FA20).
 */
export interface PickableFormFields {
  pageWidgets(sourceIndex: number, pageId?: string): readonly PickableFormWidget[]
}

/** A picked widget on a page of the stack. */
export interface PdfFormPick extends PickableFormWidget {
  pageId: string
  /** The point picked, page mm. */
  point: PdfPoint
}

/** Pages with more widgets than this are picked through a grid. */
export const GRID_FROM = 32
/** The grid's cell size, page mm. */
export const GRID_CELL_MM = 20

interface WidgetGrid {
  cells: Map<string, number[]>
}

const grids = new WeakMap<readonly PickableFormWidget[], WidgetGrid>()

const cellKey = (x: number, y: number) => `${x}:${y}`

function gridOf(widgets: readonly PickableFormWidget[]): WidgetGrid {
  const cached = grids.get(widgets)
  if (cached) return cached
  const cells = new Map<string, number[]>()
  widgets.forEach(({ widget }, index) => {
    if (widget.hidden) return
    const box = widget.rectMm
    for (let x = Math.floor(box.minX / GRID_CELL_MM); x <= Math.floor(box.maxX / GRID_CELL_MM); x++)
      for (
        let y = Math.floor(box.minY / GRID_CELL_MM);
        y <= Math.floor(box.maxY / GRID_CELL_MM);
        y++
      ) {
        const key = cellKey(x, y)
        const list = cells.get(key)
        if (list) list.push(index)
        else cells.set(key, [index])
      }
  })
  const grid = { cells }
  grids.set(widgets, grid)
  return grid
}

const holds = (box: PdfBox, point: PdfPoint) =>
  point.x >= box.minX && point.x <= box.maxX && point.y >= box.minY && point.y <= box.maxY

/** The topmost drawn widget of `widgets` (in `/Annots` order) holding `point` (page mm), or null. */
export function formWidgetAt(
  widgets: readonly PickableFormWidget[],
  point: PdfPoint,
): PickableFormWidget | null {
  if (widgets.length > GRID_FROM) {
    const indexes = gridOf(widgets).cells.get(
      cellKey(Math.floor(point.x / GRID_CELL_MM), Math.floor(point.y / GRID_CELL_MM)),
    )
    if (!indexes) return null
    for (let i = indexes.length - 1; i >= 0; i--) {
      const entry = widgets[indexes[i]]
      if (holds(entry.widget.rectMm, point)) return entry
    }
    return null
  }
  for (let i = widgets.length - 1; i >= 0; i--) {
    const entry = widgets[i]
    if (!entry.widget.hidden && holds(entry.widget.rectMm, point)) return entry
  }
  return null
}

/** The widget under `point` (stack mm) on the page there, or null off the pages or fields. */
export function formFieldAt(
  stack: PageStack,
  fields: PickableFormFields | null | undefined,
  point: PdfPoint,
): PdfFormPick | null {
  if (!fields) return null
  const at = pagePointAt(stack, point)
  const slot = at ? stack.byId.get(at.pageId) : undefined
  if (!at || !slot) return null
  const hit = formWidgetAt(fields.pageWidgets(slot.sourceIndex, slot.pageId), at.point)
  return hit ? { ...hit, pageId: at.pageId, point: at.point } : null
}
