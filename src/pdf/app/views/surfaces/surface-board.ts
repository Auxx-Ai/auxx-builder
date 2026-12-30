/**
 * What the dialog groups of `<PdfSurfaces>` read of the PDF app: the runtime and its results board.
 * Every slot read here is published by the root before it builds the layout, so a group reads this
 * render's values (as props would have given them).
 */
import type { PdfDocument } from '../../../model/document'
import type { PdfCalibrateDialogRequest } from '../../../measure/ui'
import { usePdfAppRuntime } from '../../runtime/react/use-pdf-app'
import { type PdfAppResultsBoard, pdfResultsOf } from '../../runtime/results'
import type {} from '../../runtime/features/project-revisions/results'
import type {} from '../../runtime/features/selection-editing/results'
import type {} from '../../runtime/features/tabs-documents/results'
import type {} from '../../runtime/features/tools-sessions/results'
import type {} from '../../runtime/features/views-navigation/results'

/** The board, and the active tab the groups share: its ids, document, store, the sheet stores, units. */
export function useSurfaceBoard() {
  const runtime = usePdfAppRuntime()
  const board: PdfAppResultsBoard = pdfResultsOf(runtime)
  const { activeId, activePresentationId } = board.read('activeTab')
  const { activeDocument, activeStore } = board.read('activeTabStatus')
  const { sheetStores, readers, sheetQueryOf } = board.read('sheetStoresCore')
  const { frame } = board.read('framePreferences')
  return {
    runtime,
    board,
    activeId,
    activePresentationId,
    activeDocument,
    activeStore,
    sheetStores,
    readers,
    sheetQueryOf,
    units: frame.units,
    /** The active tab's command runner (the root's `runCommand`). */
    runCommand: sheetStores.runFor(activeId),
  }
}

/** The page Calibrate's request is on (its scale suggestions); a recalibration's from its region. */
export function calibrateRequestPageIdOf(
  request: PdfCalibrateDialogRequest | null,
  document: Pick<PdfDocument, 'records'> | null | undefined,
): string | null {
  if (request && 'pageId' in request) return request.pageId
  if (request?.kind === 'recalibrate')
    return (
      document?.records.calibrations.find((c) => c.id === request.calibrationId)?.pageId ?? null
    )
  return null
}
