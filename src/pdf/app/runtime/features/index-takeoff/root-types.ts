/**
 * The types of the root's values the index-takeoff hooks take, named after the root's locals. Types
 * only: nothing here runs.
 */
import type { useConfirm } from '../../../../../ui/hooks/use-confirm'
import type { useCopyReview } from '../../../../drawing-index/copy-takeoff-review-strip'
import type { useRegionReview } from '../../../../drawing-index/region-review-strip'
import type { useRoomReview } from '../../../../drawing-index/room-review-panel'
import type { useTakeoffReview } from '../../../../drawing-index/schedule-takeoff-review-strip'
import type { useDrawingIndex } from '../../../../drawing-index/use-drawing-index'
import type { pdfSelectionStore } from '../../../../interaction/selection'
import type { PdfLinkPlace, usePdfLinks } from '../../../../links/use-pdf-links'
import type { PdfDocument } from '../../../../model/document'
import type { PdfMarkup } from '../../../../model/markup'
import type { usePdfToolHost } from '../../../../tools/host'
import type { PdfGoToPlacement } from '../../../../view'
import type { shownStack, stackPages } from '../../../../view/page-layout'
import type { usePdfWorkspace } from '../../../../workspace/use-pdf-workspace'
import type { PdfToolId } from '../../../actions'
import type { usePdfLevels } from '../../../level-wiring'
import type { PdfOneOffRun } from '../../../pdf-app-support/one-off-run'
import type { usePdfAppSet } from '../../../set-wiring'
import type { useHiddenDrawing } from '../../../use-hidden-drawing'
import type { SheetStores } from '../../../use-sheet-stores'

export type { PdfDocument, PdfLinkPlace, PdfMarkup, PdfToolId, SheetStores }
export type ActiveStore = ReturnType<SheetStores['storeFor']>
export type ToolHost = ReturnType<typeof usePdfToolHost<unknown>>
export type PdfWorkspaceHook = ReturnType<typeof usePdfWorkspace>
export type WorkspaceState = PdfWorkspaceHook['state']
export type WorkspaceOperations = PdfWorkspaceHook['operations']
export type PageStore = PdfWorkspaceHook['pageStore']
export type ActivePresentation = NonNullable<WorkspaceState>['presentations'][string] | null
export type ActiveLayout = ReturnType<typeof stackPages> | null
export type ActiveStack = ReturnType<typeof shownStack> | null
export type Links = ReturnType<typeof usePdfLinks>
export type AppSet = ReturnType<typeof usePdfAppSet>
export type HiddenDrawing = ReturnType<typeof useHiddenDrawing>
export type Levels = ReturnType<typeof usePdfLevels>
export type IndexData = ReturnType<typeof useDrawingIndex>[0]
export type IndexControls = ReturnType<typeof useDrawingIndex>[1]
export type RegionReview = ReturnType<typeof useRegionReview>
export type RoomReview = ReturnType<typeof useRoomReview>
export type CopyReview = ReturnType<typeof useCopyReview>
export type TakeoffReview = ReturnType<typeof useTakeoffReview>
export type Selection = ReturnType<typeof pdfSelectionStore> | null
export type Confirm = ReturnType<typeof useConfirm>[0]
export type GoToPage = (
  pageId: string,
  pointMm?: { x: number; y: number },
  placement?: PdfGoToPlacement,
) => void
export type StartTool = (id: PdfToolId, run?: PdfOneOffRun | null) => void
export type StartHostedTool = (tool: { id: string }, run?: Omit<PdfOneOffRun, 'tool'>) => void
/** One atomic command on a document: its store's `run` (`sheetStores.runFor`). */
export type RunFor = SheetStores['runFor']
