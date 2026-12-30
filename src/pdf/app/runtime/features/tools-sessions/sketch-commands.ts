/**
 * The sketch and page-arrow commands: Edit sketch on a markup (a count opens item mode instead,
 * CI6), a field's Slope arrow and the arrows through the pages with nothing selected. Bound on the
 * command port; `drawSlopeArrow` is one function for the app's life, as the root's `useCallback`
 * over its `latestEditSketch` ref was.
 */
import type { FeatureInstance } from '../../../../../runtime/feature'
import { PDF_PAGE_VIEW } from '../../../../../config/pdf-policy'
import type { NudgeDirection } from '../../../../../shell/tools/selection-nudge'
import { toast } from '../../../../../ui/components/sonner'
import { withSeamPieces } from '../../../../commands/group-rules'
import type { PdfDrawnSlopeArrow } from '../../../../inspector/field-rows-view'
import { countItemModeRefusal, type PdfCountItemMode } from '../../../../interaction/count-items'
import { pdfSelectionStore } from '../../../../interaction/selection'
import { createPdfEditSketchTool, startPdfSketchSession } from '../../../../measure/sketch'
import type { PdfDocument } from '../../../../model/document'
import type { PdfMarkup } from '../../../../model/markup'
import type { PdfPageViewController } from '../../../../view'
import { isPagedMode } from '../../../../view/page-layout'
import type { PdfPresentation } from '../../../../workspace/contracts'
import type { PdfToolId } from '../../../actions'
import { refuseOr } from '../../../app-helpers'
import { definePdfAppFeature } from '../feature'
import { toolCommandsOf } from './tools-sessions'

export interface EditSketchOptions {
  startFold?: boolean
  startArrow?: string
  openArrow?: string
}

export interface SketchCommandsDeps {
  activeId: string | null
  activePresentationId: string | null
  activePresentation: Pick<PdfPresentation, 'pageMode'> | null | undefined
  activeController: () => Pick<PdfPageViewController, 'scrollBy' | 'stepPage'> | undefined
  /** The active tab's view now (`activeView`). */
  activeView: () => PdfDocument | null | undefined
  tool: PdfToolId
  setTool: (tool: PdfToolId) => void
  setCountItemMode: (mode: PdfCountItemMode | null) => void
  /** A Finish that puts its markup back returns to it once the document holds it (SI4). */
  selectWhenPutBack: { current: { presentationId: string; ids: readonly string[] } | null }
  /** Declared after the hook in the root: a getter. */
  readonly setDrawnSlopeArrow: (arrow: PdfDrawnSlopeArrow | null) => void
}

export interface SketchCommands {
  /**
   * With nothing selected and no tool, the arrows go through the pages (Acrobat, Preview): ← and →
   * step a page (a spread side by side), ↑ and ↓ too in the paged modes and scroll in the
   * continuous ones (⇧: further). A step shows the page reached for a moment.
   */
  arrowPage(direction: NudgeDirection, large: boolean): boolean
  /** Item mode on `markup` (CI6): the count alone selected; picks made before it are kept. */
  openCountItems(markup: PdfMarkup): void
  editSketch(markupId: string, options?: EditSketchOptions): void
  /** A field's row opens Edit sketch on the Slope arrow tool; a click on the arrow on its fields. */
  drawSlopeArrow(markupId: string, fieldId: string, open?: boolean): void
}

declare module '../../core' {
  interface PdfAppCommands extends SketchCommands {}
}

export const sketchCommandsFeature = definePdfAppFeature<
  SketchCommandsDeps,
  SketchCommands & FeatureInstance
>('tools-sessions.sketch', ({ runtime, deps }) => {
  const { startHostedTool } = toolCommandsOf(runtime)
  const arrowPage = (direction: NudgeDirection, large: boolean): boolean => {
    const { activeController, activePresentation } = deps()
    const controller = activeController()
    if (!controller || !activePresentation) return false
    // Screen up is +y: → and ↓ go forward.
    const forward = direction.x > 0 || direction.y < 0
    if (direction.y !== 0 && !isPagedMode(activePresentation.pageMode)) {
      const share = large ? PDF_PAGE_VIEW.arrowScrollLargeShare : PDF_PAGE_VIEW.arrowScrollShare
      controller.scrollBy(forward ? share : -share)
    } else controller.stepPage(forward ? 1 : -1, { flash: true })
    return true
  }
  const openCountItems = (markup: PdfMarkup) => {
    const refusal = countItemModeRefusal(markup)
    if (refuseOr(refusal)) return
    const { activePresentationId, tool, setTool, setCountItemMode } = deps()
    if (!activePresentationId) return
    pdfSelectionStore(activePresentationId).select([markup.id])
    if (tool !== 'select') setTool('select')
    setCountItemMode({ presentationId: activePresentationId, markupId: markup.id })
  }
  const editSketch = (markupId: string, options: EditSketchOptions = {}) => {
    const { activeId, activeView, activePresentationId: presentationId } = deps()
    const document = activeId ? activeView() : undefined
    if (!document) return
    // A count opens item mode, not the chain sketch session (CI6).
    const markup = document.records.markups.find((item) => item.id === markupId)
    if (markup?.kind === 'measure-count') return openCountItems(markup)
    const start = startPdfSketchSession(document, markupId)
    if (start.status === 'refused') return void toast.error(start.message)
    const sketch = createPdfEditSketchTool(markupId, {
      ...options,
      // A linked item is selected whole, though the session edited its piece.
      onSelectionAfter: (ids) => {
        if (!presentationId) return
        // The session is ending, and what it gives back may be the markup it edited.
        const store = pdfSelectionStore(presentationId)
        store.setUnselectable(null)
        const markups = (activeId ? activeView() : undefined)?.records.markups ?? []
        if (ids.some((id) => !markups.some((markup) => markup.id === id)))
          deps().selectWhenPutBack.current = { presentationId, ids }
        else store.select([...withSeamPieces(markups, ids)])
      },
      onArrowDrawn: (id, fieldId) => deps().setDrawnSlopeArrow({ markupId: id, fieldId }),
    })
    startHostedTool(sketch)
  }
  const commands: SketchCommands = {
    arrowPage,
    openCountItems,
    editSketch,
    drawSlopeArrow: (markupId, fieldId, open) =>
      editSketch(markupId, open ? { openArrow: fieldId } : { startArrow: fieldId }),
  }
  runtime.commands.bind(commands)
  return commands
})
