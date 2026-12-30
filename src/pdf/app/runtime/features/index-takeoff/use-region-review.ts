/**
 * Takeoff › Detect slab regions, at the root's place of `regionPageIds`: the index takeoff feature
 * on the PDF app runtime (the one-review rule and `regionPageOf`), the regions pass on this page or
 * the selected pages, Accept (one undo step of the PDF) and Reject (one of the set), and the
 * face-map loader (`facePageData`) made from this render's values.
 */
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import type { SetRegionEdges } from '../../../../../persistence/set-region-edges'
import { toast } from '../../../../../ui/components/sonner'
import { logRegionCorrections } from '../../../../drawing-index/region-pick'
import { proposalsOfKeys, rejectRegions } from '../../../../drawing-index/region-review'
import { reviewTakeoff } from '../../../../drawing-index/region-review-strip'
import type { DrawingIndexService } from '../../../../drawing-index/service'
import { pageDocumentOf } from '../../../../store/store-index'
import { markupAuthor } from '../../../app-helpers'
import { markupCenter } from '../../../pdf-app-support/markups-list-tile'
import type { PdfAppRuntime } from '../../core'
import { facePageDataWith, indexTakeoffFeature } from './index-takeoff'
import type {
  ActiveStore,
  Confirm,
  GoToPage,
  IndexControls,
  IndexData,
  PdfDocument,
  RegionReview,
  RoomReview,
  RunFor,
  Selection,
  SheetStores,
} from './root-types'
import type { useIndexOverlays } from './use-index-overlays'

type Overlays = ReturnType<typeof useIndexOverlays>

export interface RegionReviewInput {
  runtime: PdfAppRuntime
  regionReview: RegionReview
  roomReview: RoomReview
  activeId: string | null
  activeStore: ActiveStore
  activeView: () => PdfDocument | null | undefined
  selectedPagesNow: () => string[]
  currentPageNow: () => string | null
  indexControls: IndexControls
  indexService: DrawingIndexService | null
  indexData: IndexData
  sheetStores: SheetStores
  runFor: RunFor
  selection: Selection
  /** Declared later in the root: pass it as a getter. */
  readonly goToPage: GoToPage
  confirm: Confirm
  regionEdgeRules: SetRegionEdges | undefined
  regionReviewProposals: Overlays['regionReviewProposals']
  regionIndex: Overlays['regionIndex']
}

export function useRegionReviewCommands(input: RegionReviewInput) {
  const { regionReview, roomReview, activeId, activeStore, activeView, indexControls } = input
  const { indexService, indexData, sheetStores, runFor, selection, confirm } = input
  // `goToPage` is declared later in the root: read when called.
  const goToPage: GoToPage = (...args) => input.goToPage(...args)
  const { regionEdgeRules, regionReviewProposals, regionIndex } = input
  const indexTakeoff = useRuntimeFeature(input.runtime, indexTakeoffFeature, {
    sheetStores,
    indexService,
    indexDocuments: indexData.documents,
    regionEdgeRules,
    reviews: { region: regionReview, room: roomReview },
  })
  // Takeoff › Detect slab regions: the regions pass on this page or the selected pages, then the
  // review strip; accepting is one undo step of the PDF, a rejection one of the set.
  const regionPageIds = () => {
    const selected = input.selectedPagesNow()
    const pageId = input.currentPageNow()
    return selected.length > 1 ? selected : pageId ? [pageId] : []
  }
  const detectRegions = (pageIds = regionReview.state.pageIds) => {
    if (!activeId || !pageIds.length) return void toast.error('Open a PDF first.')
    if (!regionReview.state.open || pageIds !== regionReview.state.pageIds)
      regionReview.start(pageIds)
    // One review strip at a time at the top of the pages.
    indexTakeoff.showReview('region')
    void indexControls
      .analyze(activeId, {
        pageIds,
        passes: ['regions'],
        firstPageId: pageIds[0],
      })
      .then((refusal) => {
        if (refusal) regionReview.update({ message: refusal })
      })
  }
  const acceptRegions = async (ids: readonly string[], adjust = false) => {
    const document = activeId ? activeView() : null
    if (!document || !activeId) return 'Open the PDF first.'
    const author = await markupAuthor()
    // Planned on the document as it is now: nothing awaits between the plan and the edit.
    const current = activeView()
    if (!current) return 'The PDF was closed.'
    const plan = reviewTakeoff(
      current,
      regionReviewProposals,
      ids,
      regionReview.state,
      regionIndex?.openings ?? [],
      author,
    )
    if (!plan.mutate)
      return plan.report.skipped[0]?.reason ?? (plan.report.unchanged ? null : 'Nothing to accept.')
    const refusal = runFor(activeId)(plan.mutate)
    if (refusal) return refusal
    if (adjust)
      logRegionCorrections(
        proposalsOfKeys(regionReviewProposals, ids).map((proposal) => ({
          at: new Date().toISOString(),
          // The page's own document (a project tab's sheet file), as the index has it.
          documentId: proposal.documentId,
          pageId: proposal.pageId,
          kind: 'adjust' as const,
          text: proposal.text,
          detail: proposal.level,
        })),
      )
    if (adjust && plan.markupIds[0]) {
      selection?.select([plan.markupIds[0]])
      const markup = sheetStores
        .viewOf(activeId)
        ?.records.markups.find((item) => item.id === plan.markupIds[0])
      if (markup) goToPage(markup.pageId, markupCenter(markup), 'centre')
    }
    if (plan.report.holesLeftOut.length)
      toast.info(
        `${plan.report.holesLeftOut.length} opening${plan.report.holesLeftOut.length === 1 ? '' : 's'} left out of the Areas: they cross an outline or each other.`,
      )
    return null
  }
  const rejectRegionProposals = async (ids: readonly string[]) => {
    if (!activeId) return 'Open the PDF first.'
    // R9: by page and entry (`proposalKey`), so a twin floor's row acts on its own page only.
    const rejected = proposalsOfKeys(regionReviewProposals, ids)
    const regions = rejected.map((proposal) => proposal.region)
    // Each rejection names its page's own document (a project tab's sheet file).
    const change = (findings: Parameters<typeof rejectRegions>[0]) =>
      rejectRegions(findings, regions, (pageId) => pageDocumentOf(activeStore, pageId) ?? activeId)
    let outcome = await indexControls.edit('Reject slab regions', change)
    if (!outcome.ok && 'needsSet' in outcome) {
      const answer = await confirm({
        title: 'Make a project',
        description: `Rejections are kept in a project, so they are not proposed again. Make “${outcome.needsSet}” holding this PDF?`,
        confirmText: 'Make project',
      })
      if (answer !== true) return null
      const refusal = await indexControls.makeSet()
      if (refusal) return refusal
      outcome = await indexControls.edit('Reject slab regions', change)
    }
    if (outcome.ok)
      logRegionCorrections(
        rejected.map((proposal) => ({
          at: new Date().toISOString(),
          documentId: proposal.documentId,
          pageId: proposal.pageId,
          kind: 'reject' as const,
          text: proposal.text,
          detail: proposal.level,
        })),
      )
    return outcome.ok
      ? null
      : 'reason' in outcome
        ? outcome.reason
        : 'The project could not be changed.'
  }
  // Fill area and Detect rooms and walls read each page through this render's index and edge rules.
  const facePageData = facePageDataWith({ indexService, sheetStores, regionEdgeRules })
  return {
    showReview: indexTakeoff.showReview,
    regionPageIds,
    detectRegions,
    acceptRegions,
    rejectRegionProposals,
    regionPageOf: indexTakeoff.regionPageOf,
    facePageData,
  }
}
