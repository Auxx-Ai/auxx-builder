/**
 * The selection and the guide lines. Contributed to the PDF action runtime (`./contributions.ts`),
 * moved from `pdf-app.tsx`'s `actionRuntime` literal as it was.
 */
import { toast } from '../../../../../ui/components/sonner'
import {
  copyGuideLinesToPagesMutation,
  flipGuideLinesMutation,
} from '../../../../commands/guide-lines'
import { copyGuideLinesToLevel } from '../../../../edit'
import { PDF_GUIDE_LINE_TOOL_ID } from '../../../../guide-lines/guide-line-tool'
import { guideLinesOf } from '../../../../model/guide-line'
import type { PdfActionRuntimeDeps } from './action-deps'
import { contributeActions, type PdfActionContribution } from './contributions'

export function pdfSelectionActions(deps: PdfActionRuntimeDeps): PdfActionContribution[] {
  const {
    setSelectMultiple,
    activeDocument,
    currentPageNow,
    runCommand,
    editInput,
    refused,
    startTool,
    selectedGuides,
    selectedPagesNow,
    goToPage,
    clipboardViewOf,
    pasteViewsContext,
  } = deps
  return [
    contributeActions('selection', {
      toggleMultiple: () => setSelectMultiple((on) => !on),
      setMultiple: setSelectMultiple,
    }),
    contributeActions('guideLines', {
      tool: () => startTool(PDF_GUIDE_LINE_TOOL_ID),
      flip: () => {
        const lines = selectedGuides
        if (!lines.length || !activeDocument) return
        const page = activeDocument.pages.find((item) => item.id === lines[0].pageId)
        const about = page ? { x: page.widthMm / 2, y: page.heightMm / 2 } : lines[0].point
        refused(
          runCommand(
            flipGuideLinesMutation(
              lines.map((line) => line.id),
              about,
            ),
          ),
        )
      },
      // Copy guide lines to pages… (RG9): the selected guide lines, else the current page's, to
      // the pages selected in the Pages panel, else to every other page (no dialog yet).
      copyToPages: () => {
        if (!activeDocument) return
        const pageId = currentPageNow()
        const lines = selectedGuides.length
          ? selectedGuides
          : guideLinesOf(activeDocument).filter((line) => line.pageId === pageId)
        if (!lines.length) return refused('Select guide lines, or show a page that has some.')
        const chosen = selectedPagesNow()
        const pageIds = (
          chosen.length ? chosen : activeDocument.pages.map((page) => page.id)
        ).filter((id) => id !== lines[0].pageId)
        if (!pageIds.length) return refused('There is no other page to copy to.')
        const refusal = runCommand(
          copyGuideLinesToPagesMutation(
            lines.map((line) => line.id),
            pageIds,
          ),
        )
        refused(refusal)
        if (!refusal) toast(`Guide lines copied to ${pageIds.length} pages.`)
      },
      // Copy guide lines to level above / below: Paste Special's level rows.
      copyToLevel: (which) => {
        const input = editInput()
        if (!input) return
        const pageId = currentPageNow()
        const lines = selectedGuides.length
          ? selectedGuides
          : guideLinesOf(input.document).filter((line) => line.pageId === pageId)
        const outcome = copyGuideLinesToLevel(
          input,
          which,
          lines,
          pasteViewsContext(),
          clipboardViewOf,
        )
        if (outcome.refusal !== null) return refused(outcome.refusal)
        if (outcome.shownPageId !== pageId) goToPage(outcome.shownPageId)
        toast(outcome.message)
      },
    }),
  ]
}
