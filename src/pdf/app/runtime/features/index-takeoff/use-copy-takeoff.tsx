/**
 * Copy takeoff and its review strips, at the root's place of `copyTakeoffTo`: Copy takeoff to
 * pages, the review after takeoff pasted on two levels or more, and the copy review's and Review on
 * sheet's strips.
 */
import { toast } from '../../../../../ui/components/sonner'
import { readMarkupClipboard } from '../../../../clipboard/clipboard'
import type { PasteViewReport } from '../../../../clipboard/paste-views'
import { CopyReviewStrip } from '../../../../drawing-index/copy-takeoff-review-strip'
import type { CopyTakeoffDialogRequest } from '../../../../drawing-index/copy-takeoff-dialog'
import type { CopyTakeoffRequest } from '../../../../drawing-index/copy-takeoff-source'
import { TakeoffReviewStrip } from '../../../../drawing-index/schedule-takeoff-review-strip'
import type { DrawingIndexService } from '../../../../drawing-index/service'
import { joinedIndex, viewIndexes } from '../../../../drawing-index/view-index'
import type { PastedPlacement } from '../../../../edit'
import { pageDocumentOf } from '../../../../store/store-index'
import type {
  CopyReview,
  GoToPage,
  IndexData,
  Levels,
  PdfDocument,
  RunFor,
  Selection,
  SheetStores,
  TakeoffReview,
} from './root-types'
import type { useIndexOverlays } from './use-index-overlays'

export interface CopyTakeoffInput {
  activeId: string | null
  activeDocument: PdfDocument | null
  sheetStores: SheetStores
  indexService: DrawingIndexService | null
  indexData: IndexData
  indexSheetLinks: ReturnType<typeof useIndexOverlays>['indexSheetLinks']
  levels: Levels
  runFor: RunFor
  copyReview: CopyReview
  takeoffReview: TakeoffReview
  selection: Selection
  /** Declared later in the root: pass it as a getter. */
  readonly goToPage: GoToPage
  setCopyTakeoffRequest: (request: CopyTakeoffDialogRequest | null) => void
}

export function useCopyTakeoff(input: CopyTakeoffInput) {
  const { activeId, activeDocument, sheetStores, indexService, indexData, indexSheetLinks } = input
  const { levels, runFor, copyReview, takeoffReview, selection } = input
  // `goToPage` is declared later in the root: read when called.
  const goToPage: GoToPage = (...args) => input.goToPage(...args)
  const { setCopyTakeoffRequest } = input
  // Copy takeoff to pages: the copy of `copy_takeoff` on the open PDF, one undo step, then the
  // review of what differs on the targets.
  const copyTakeoffTo = (pageIds?: readonly string[], sourcePageId?: string) => {
    const others = (pageIds ?? []).filter((pageId) => pageId !== sourcePageId)
    setCopyTakeoffRequest({
      ...(sourcePageId ? { sourcePageId } : {}),
      target: others.length ? { kind: 'selected' } : { kind: 'picked', pageIds: [] },
      ...(others.length ? { selectedPageIds: others } : {}),
    })
  }
  /** The page reads of Copy takeoff and its review over the open PDF (`copyTakeoffSheets`). */
  const copyTakeoffSheetsOf = async (documentId: string, document: PdfDocument) => {
    const { copyTakeoffSheets } = await import('../../../../agent/copy-takeoff-tools')
    const target = indexService ? await indexService.target(documentId) : null
    // The view's pages' indexes (a project tab's sheet files) under the view's id, so each page's
    // plan view is found; saved sheet links name each page's own document.
    const pageIndexes = viewIndexes(indexData.documents, sheetStores.storeFor(documentId), document)
    return target && !('refusal' in target)
      ? copyTakeoffSheets(target, [joinedIndex(documentId, document.name, pageIndexes)])
      : { crossings: async () => null, drawing: async () => null }
  }
  const runCopyTakeoff = async (request: CopyTakeoffRequest): Promise<string | null> => {
    const documentId = activeId
    if (!documentId) return 'Open a PDF first.'
    const document = sheetStores.viewOf(documentId)
    if (!document) return 'Open the PDF first.'
    const [sheets, copy] = await Promise.all([
      copyTakeoffSheetsOf(documentId, document),
      import('../../../../drawing-index/copy-takeoff'),
    ])
    const store = sheetStores.storeFor(documentId)
    // PL10: the views' fits and the level targets through the project's level list.
    const read = await copy.readCopyTakeoff(
      document,
      request,
      sheets,
      indexSheetLinks,
      (pageId) => pageDocumentOf(store, pageId) ?? documentId,
      levels.nav,
    )
    if (typeof read === 'string') return read
    // Planned on the document as it is now: nothing awaits between the plan and the edit.
    const current = sheetStores.viewOf(documentId)
    if (!current) return 'The PDF was closed.'
    const plan = copy.planCopyTakeoff(current, read)
    if (typeof plan === 'string') return plan
    if (plan.mutate) {
      const refusal = runFor(documentId)(plan.mutate)
      if (refusal) return refusal
    }
    const message = copy.copyTakeoffMessage(plan)
    const notes = [...new Set(plan.pages.flatMap((page) => (page.note ? [page.note] : [])))]
    if (plan.review.length) {
      copyReview.start(plan.review, message)
      const first = plan.review[0]
      goToPage(first.pageId, first.atMm, 'centre')
    } else copyReview.close()
    toast.success(message, notes.length ? { description: notes.join(' ') } : undefined)
    return null
  }
  // PL9: Review after takeoff pasted on two levels or more: Copy takeoff's strip over the copies.
  const reviewPastedToLevels = async (
    views: readonly PasteViewReport[],
    pasted: readonly PastedPlacement[],
  ) => {
    const documentId = activeId
    const document = documentId ? sheetStores.viewOf(documentId) : null
    const clipboard = readMarkupClipboard()
    if (!documentId || !document || !clipboard) return
    const copy = await import('../../../../drawing-index/copy-takeoff')
    const store = sheetStores.storeFor(documentId)
    const input = copy.pastedTakeoffReviewInput(
      document,
      clipboard,
      views,
      {
        nav: levels.nav,
        pageDocument: (pageId) => pageDocumentOf(store, pageId),
      },
      pasted,
    )
    if (!input) return void toast('The pasted takeoff is no longer there to review.')
    const review = await copy.reviewPastedTakeoff(
      document,
      input,
      await copyTakeoffSheetsOf(documentId, document),
    )
    if (!review.items.length) return void toast(review.message)
    copyReview.start(review.items, review.message)
    goToPage(review.items[0].pageId, review.items[0].atMm, 'centre')
  }
  const copyReviewStrip = () => {
    if (!copyReview.state.open || !activeId) return null
    const labels = new Map((activeDocument?.pages ?? []).map((page) => [page.id, page.label]))
    return (
      <CopyReviewStrip
        state={copyReview.state}
        pageLabel={(pageId) => labels.get(pageId) ?? pageId}
        onGo={(index) => {
          copyReview.go(index)
          const items = copyReview.state.items
          const item = items[(index + items.length) % items.length]
          if (item) goToPage(item.pageId, item.atMm, 'centre')
        }}
        onSelect={(item) => {
          selection?.select(item.markupIds)
          goToPage(item.pageId, item.atMm, 'centre')
        }}
        onClose={copyReview.close}
      />
    )
  }
  const takeoffReviewStrip = () => {
    if (!takeoffReview.review || !takeoffReview.state) return null
    const labels = new Map((activeDocument?.pages ?? []).map((page) => [page.id, page.label]))
    return (
      <TakeoffReviewStrip
        review={takeoffReview.review}
        state={takeoffReview.state}
        pageLabel={(pageId) => labels.get(pageId) ?? pageId}
        onBack={takeoffReview.back}
      />
    )
  }

  return {
    copyTakeoffTo,
    runCopyTakeoff,
    reviewPastedToLevels,
    copyReviewStrip,
    takeoffReviewStrip,
  }
}
