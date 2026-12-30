/**
 * What the markup Inspector works out over the document for its selection, kept while
 * `markupInspectorStatesKey` holds, so a render of the app for anything else asks nothing again.
 * These read the document and, through the measures, the page grids that round a value (arriving as
 * a page is read); no preference, and nothing else outside the document.
 */
import { markupTypeFieldStates } from '../markup-types/fields'
import { pageGridsVersion } from '../measure/page-grids'
import type { PdfDocument } from '../model/document'
import type { PdfEdgeRef } from '../model/edge-tags'
import type { PdfMarkup } from '../model/markup'
import { edgeFieldStates } from './edge-fields'
import { hostFieldState } from './input-fields'
import { measurementFieldStates } from './measurement-fields'

/** The states of `markups` with `selectedEdges` picked; a board's markups have no type. */
export function markupInspectorStates(
  document: PdfDocument,
  markups: readonly PdfMarkup[],
  selectedEdges: readonly PdfEdgeRef[],
  board: boolean,
) {
  return {
    measured: measurementFieldStates(document, markups),
    edges: edgeFieldStates(document, markups, selectedEdges),
    host: hostFieldState(document, markups),
    typed: board ? null : markupTypeFieldStates(document, markups),
  }
}

/** Everything `markupInspectorStates` depends on, as a memo's dependencies. */
export const markupInspectorStatesKey = (
  document: PdfDocument,
  markups: readonly PdfMarkup[],
  selectedEdges: readonly PdfEdgeRef[],
  board: boolean,
): readonly unknown[] => [document, markups, selectedEdges, board, pageGridsVersion()]
