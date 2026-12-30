/**
 * The Markups group of the left panel's Layers section (PDF-2 brief, decision 11): one row per
 * markup layer of the document, in order, with its visibility (saved on the document, one
 * undoable edit) and how many markups it holds (the store's usage, on every page).
 */
import type { PdfDocument } from '../model/document'
import type { SheetQuery } from '../store/types'

export interface MarkupLayerRow {
  id: string
  name: string
  visible: boolean
  /** Markups on this layer (on every page). */
  uses: number
}

/** The layers of `setup` (the document or a view) with their uses from `query`. */
export function markupLayerRows(
  setup: Pick<PdfDocument, 'layers'>,
  query: SheetQuery,
): MarkupLayerRow[] {
  return setup.layers.map((layer) => ({
    id: layer.id,
    name: layer.name,
    visible: layer.visible,
    uses: query.usage({ kind: 'layer', id: layer.id }).markupIds.length,
  }))
}
