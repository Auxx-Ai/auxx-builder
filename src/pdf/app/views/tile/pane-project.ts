/**
 * The page pane's project props: the sheet notice, Stitch, Compare's layer, revision stacks and
 * sheet folds of a project tab.
 */
import type { PdfPaneProps } from '../../pdf-pane'
import type { PdfTileInput, PdfTileView } from './tile-input'

export function paneProjectProps(tile: PdfTileView, input: PdfTileInput) {
  const { presentation, view, documentId, isActive } = tile
  const { sheetStores, activeId, currentPageId, stitchSeam } = input
  return {
    sheetNotice: (() => {
      const store = sheetStores.projectTab(documentId) ? input.activeProjectStore : null
      if (documentId !== activeId || !store || !currentPageId) return null
      const ref = store.refOf(currentPageId)
      return ref ? store.pageNotice(ref) : null
    })(),
    stitch: input.stitchPaneOf(presentation, documentId),
    stitchFrame:
      isActive && stitchSeam.current?.tabId === documentId ? stitchSeam.current.frame : null,
    compareLayer: input.projectCompareLayerOf(documentId),
    revisionStacks: input.revisionStacksOf(documentId),
    sheetFolds: input.sheetFoldsPane(documentId, view.pages),
  } satisfies Partial<PdfPaneProps>
}
