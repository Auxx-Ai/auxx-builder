/**
 * The Drawing index's tab and row and the review strips' state, at the root's places:
 * `useIndexReviews` where the index tab was, `useTakeoffReviews` where the copy review was.
 */
import { useState } from 'react'
import { toast } from '../../../../../ui/components/sonner'
import { useCopyReview } from '../../../../drawing-index/copy-takeoff-review-strip'
import type { DrawingIndexSelection } from '../../../../drawing-index/drawing-index-panel'
import type { DrawingIndexTab } from '../../../../drawing-index/panel-model'
import { useRegionReview } from '../../../../drawing-index/region-review-strip'
import { useRoomReview } from '../../../../drawing-index/room-review-panel'
import { proposalAt, takeoffIndexStamp } from '../../../../drawing-index/schedule-takeoff-review'
import {
  type TakeoffReviewBack,
  useTakeoffReview,
} from '../../../../drawing-index/schedule-takeoff-review-strip'
import type { GoToPage, IndexData, PageStore, PdfDocument, WorkspaceOperations } from './root-types'

/** The index tab and row shown, and the region and room reviews with Detect rooms' dialog. */
export function useIndexReviews() {
  const [indexTab, setIndexTab] = useState<DrawingIndexTab>('sheets')
  const [indexSelection, setIndexSelection] = useState<DrawingIndexSelection | null>(null)
  // Takeoff › Detect slab regions: its review reads the index while open.
  const regionReview = useRegionReview()
  // Takeoff › Detect rooms and walls…: its dialog, then its review strip.
  const roomReview = useRoomReview()
  const [detectRoomsOpen, setDetectRoomsOpen] = useState(false)
  return {
    indexTab,
    setIndexTab,
    indexSelection,
    setIndexSelection,
    regionReview,
    roomReview,
    detectRoomsOpen,
    setDetectRoomsOpen,
  }
}

export interface TakeoffReviewsInput {
  activeId: string | null
  activeDocument: PdfDocument | null
  activePresentationId: string | null
  pageStore: PageStore
  drawingIndexOpen: boolean
  operations: WorkspaceOperations
  setIndexTab: (tab: DrawingIndexTab) => void
  /** Declared later in the root: read when the review asks. */
  readonly indexData: IndexData
  readonly goToPage: GoToPage
}

/** Copy takeoff's review and Take off from schedules' Review on sheet. */
export function useTakeoffReviews(input: TakeoffReviewsInput) {
  const { activeId, activeDocument, activePresentationId, pageStore, drawingIndexOpen } = input
  const { operations, setIndexTab } = input
  // Copy takeoff: the review of what differs on the target pages.
  const copyReview = useCopyReview()
  // Take off from schedules… › Review on sheet: the proposals as ghosts, with a strip.
  const [reopenScheduleTakeoff, setReopenScheduleTakeoff] = useState<TakeoffReviewBack | null>(null)
  const takeoffReview = useTakeoffReview({
    documentId: activeId,
    document: activeDocument,
    indexStamp: () => takeoffIndexStamp(input.indexData.documents, input.indexData.findings),
    pageStore,
    presentationId: activePresentationId,
    show: (proposal) => input.goToPage(proposal.pageId, proposalAt(proposal), 'centre'),
    onNotice: (message) => void toast.success(message),
    onError: (message) => void toast.error(message),
    onBack: (back) => {
      setIndexTab('elements')
      setReopenScheduleTakeoff(back)
      if (!drawingIndexOpen) operations.openDrawingIndex()
    },
  })
  return { copyReview, reopenScheduleTakeoff, setReopenScheduleTakeoff, takeoffReview }
}
