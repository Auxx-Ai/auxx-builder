/**
 * The Drawing index panel's handlers under one identity. Moved from `pdf-app.tsx` as it was.
 */
import { toast } from '../../../../../ui/components/sonner'
import type {
  TakeoffCategoriesInput,
  TakeoffCategoriesPlan,
} from '../../../../commands/view-categories'
import type { DrawingIndexPlace } from '../../../../drawing-index/drawing-index-panel'
import type { ScheduleTakeoffHost } from '../../../../drawing-index/schedule-takeoff-host'
import type {
  TakeoffReviewBack,
  useTakeoffReview,
} from '../../../../drawing-index/schedule-takeoff-review-strip'
import type { SheetStore } from '../../../../store/types'
import { useLatestHandlers } from '../../../pdf-app-support/hooks'
import type { Dispatch, ReactNode, SetStateAction } from 'react'

/** What it reads of the root's render, by the root's names. */
export interface PdfIndexPanelHandlersInput {
  activeStore: SheetStore | null
  currentPageNow: () => string | null
  levelStack: { open(areaId?: string | null): void; dialog: ReactNode }
  setShowDrawingIndex: Dispatch<SetStateAction<boolean>>
  setReopenScheduleTakeoff: Dispatch<SetStateAction<TakeoffReviewBack | null>>
  takeoffReview: ReturnType<typeof useTakeoffReview>
  openScheduleTakeoff: (documentId: string) => Promise<ScheduleTakeoffHost>
  planTakeoffCategoriesFor: (
    documentId: string,
    input: TakeoffCategoriesInput,
  ) => Promise<TakeoffCategoriesPlan>
  applyTakeoffCategories: (
    documentId: string,
    input: TakeoffCategoriesInput,
  ) => Promise<{ message: string; error?: true }>
  showIndexPlace: (place: DrawingIndexPlace) => void
}

export function usePdfIndexPanelHandlers(input: PdfIndexPanelHandlersInput) {
  const {
    activeStore,
    currentPageNow,
    levelStack,
    setShowDrawingIndex,
    setReopenScheduleTakeoff,
    takeoffReview,
    openScheduleTakeoff,
    planTakeoffCategoriesFor,
    applyTakeoffCategories,
    showIndexPlace,
  } = input
  const indexPanelHandlers = useLatestHandlers({
    pageId: () => currentPageNow(),
    refOf: (pageId: string) => activeStore?.refOf(pageId) ?? null,
    onShow: showIndexPlace,
    onToggleOverlay: () => setShowDrawingIndex((shown) => !shown),
    onMessage: (message: string) => void toast.error(message),
    onNotice: (message: string) => void toast.success(message),
    onOpenScheduleTakeoff: openScheduleTakeoff,
    onReviewSchedules: takeoffReview.start,
    onScheduleTakeoffReopened: () => setReopenScheduleTakeoff(null),
    onTakeoffCategories: applyTakeoffCategories,
    onPlanTakeoffCategories: planTakeoffCategoriesFor,
    onOpenLevelStack: () => levelStack.open(),
  })
  return { indexPanelHandlers }
}
