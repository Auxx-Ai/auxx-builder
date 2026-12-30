/**
 * Index takeoff, at the root's place of `openScheduleTakeoff`: Take off from schedules, the takeoff
 * categories' commands, the index's places and the item a click on the pages selects (room → Review
 * on sheet → copy review → region review → index), Auto-setup with its apply commands and Review…
 * dialogs. The memo's dependency list is as it was.
 */
import { useMemo } from 'react'
import type { sheetToSheetLinks } from '../../../../../persistence/set-findings'
import { serviceIndexRuns } from '../../../../auto-setup/index-runs'
import type { AutoSetupStep } from '../../../../auto-setup/model'
import type { AutoSetupEnvironment, AutoSetupReviewKind } from '../../../../auto-setup/step'
import { useAutoSetup } from '../../../../auto-setup/use-auto-setup'
import { currentCopyReviewItem } from '../../../../drawing-index/copy-takeoff-review-strip'
import type {
  DrawingIndexPlace,
  DrawingIndexSelection,
} from '../../../../drawing-index/drawing-index-panel'
import type { DrawingIndexTab, OverlayItem } from '../../../../drawing-index/panel-model'
import { roomClicked, roomProposalIdOf } from '../../../../drawing-index/room-review'
import type { DrawingIndexService } from '../../../../drawing-index/service'
import { viewIndexes } from '../../../../drawing-index/view-index'
import { readPdfDocument } from '../../../../model/serialization'
import type { Platform } from '../../../../../platform/platform'
import { sharedSetEditor } from '../../../../project/set-editor'
import type { PdfSession } from '../../../../session/pdf-session'
import { viewViewports } from '../../../../store/page-viewports'
import { runViewOf } from '../../../../store/run-loading'
import { createApplySetupChanges } from '../../../app-commands/apply-setup-changes'
import { createTakeoffCategoriesCommands } from '../../../app-commands/takeoff-categories'
import { markupAuthor } from '../../../app-helpers'
import { REGION_REVIEW_ITEM_KINDS, selectedIndexIdOf } from './index-takeoff-model'
import type {
  CopyReview,
  GoToPage,
  IndexData,
  PdfDocument,
  PdfLinkPlace,
  RegionReview,
  RoomReview,
  RunFor,
  SheetStores,
  StartHostedTool,
  TakeoffReview,
  WorkspaceOperations,
} from './root-types'

export interface IndexTakeoffInput {
  indexService: DrawingIndexService | null
  sheetStores: SheetStores
  indexData: IndexData
  indexSheetLinks: ReturnType<typeof sheetToSheetLinks>
  runFor: RunFor
  activeId: string | null
  activeDocument: PdfDocument | null
  /** Declared later in the root: pass it as a getter. */
  readonly goToPage: GoToPage
  showPlace: (place: PdfLinkPlace) => void
  roomReview: RoomReview
  takeoffReview: TakeoffReview
  copyReview: CopyReview
  regionReview: RegionReview
  setIndexTab: (tab: DrawingIndexTab) => void
  setIndexSelection: (selection: DrawingIndexSelection | null) => void
  indexItemDocuments: WeakMap<OverlayItem, string>
  drawingIndexOpen: boolean
  operations: WorkspaceOperations
  indexSelection: DrawingIndexSelection | null
  library: Platform['library']
  session: PdfSession | null
  sheetFiles: { registerOfDocument: NonNullable<AutoSetupEnvironment['register']> }
  detectScales: (pageIds?: readonly string[]) => void
  setBatchLinkOpen: (open: boolean) => void
  startHostedTool: StartHostedTool
  labelRegionTool: { id: string }
}

export function useIndexTakeoff(input: IndexTakeoffInput) {
  const { indexService, sheetStores, indexData, runFor, activeId } = input
  // `goToPage` is declared later in the root: read when called.
  const goToPage: GoToPage = (...args) => input.goToPage(...args)
  const { roomReview, takeoffReview, copyReview, regionReview, indexSelection } = input
  const { library, session, sheetFiles } = input
  // Take off from schedules…: the planners over the tab's one store, loaded when asked for since
  // they bring the beam takeoff's plan with them.
  const openScheduleTakeoff = async (documentId: string) => {
    const service = indexService
    if (!service) throw new Error('Open an indexed PDF first.')
    const target = await service.target(documentId)
    if ('refusal' in target) throw new Error(target.refusal)
    const store = sheetStores.storeFor(documentId)
    if (!store) throw new Error('Open the PDF first.')
    const [
      { createScheduleTakeoffHost, takeoffReadingsOf },
      { drawingSource },
      { targetDocumentIdOf },
    ] = await Promise.all([
      import('../../../../drawing-index/schedule-takeoff-host'),
      import('../../../../agent/drawing-source'),
      import('../../../../agent/target-index'),
    ])
    const { documents: indexes, findings } = indexData
    return createScheduleTakeoffHost({
      view: () => runViewOf(store),
      // The indexes of the view's pages by their own documents (a project tab's sheet files).
      own: () => viewIndexes(indexes, store, runViewOf(store)),
      indexes,
      findings,
      links: input.indexSheetLinks,
      // One source per page: a source keeps every linework it reads for as long as it lives.
      linework: (pageId) => drawingSource(target).linework(pageId, true),
      documentOf: (pageId) => targetDocumentIdOf(target, pageId),
      refOf: (pageId) => store.refOf(pageId),
      ensureLoaded: (refs) => store.ensureLoaded(refs),
      author: markupAuthor,
      run: (mutate) => runFor(documentId)(mutate),
      cache: takeoffReadingsOf(store),
    })
  }
  const { planTakeoffCategoriesFor, applyTakeoffCategories } = createTakeoffCategoriesCommands({
    sheetStores,
    runFor,
  })
  const showIndexPlace = (place: DrawingIndexPlace) => {
    if (place.documentId === activeId)
      goToPage(place.pageId, place.atMm ?? undefined, place.atMm ? 'centre' : undefined)
    else
      input.showPlace({
        documentId: place.documentId,
        pageId: place.pageId,
        view: null,
      })
  }
  const selectIndexItem = (
    documentId: string,
    item: OverlayItem,
    modifiers?: { additive: boolean },
  ) => {
    // A proposal of Detect rooms and walls goes in or out (Shift or ⌘/Ctrl selects it, for Merge).
    if (item.kind === 'room' || item.kind === 'room-line') {
      const id = roomProposalIdOf(item.id)
      roomReview.update((current) =>
        roomClicked(current, id, !!modifiers?.additive, input.activeDocument),
      )
      return
    }
    // A ghost of Review on sheet steps the review to it.
    if (takeoffReview.review?.pick(item.id)) return
    // A difference of the copy review steps the review to it.
    const reviewed = copyReview.state.open
      ? copyReview.state.items.findIndex((entry) => entry.id === item.id)
      : -1
    if (reviewed >= 0) return copyReview.go(reviewed)
    // A region under review selects its row in the review, not the index panel.
    if (REGION_REVIEW_ITEM_KINDS.has(item.kind)) {
      if (item.kind === 'region' && item.id !== 'pick') regionReview.update({ selectedId: item.id })
      return
    }
    input.setIndexTab(item.tab)
    input.setIndexSelection({
      tab: item.tab,
      key:
        item.kind === 'occurrence'
          ? item.id
          : `${input.indexItemDocuments.get(item) ?? documentId}|${item.id}`,
    })
    if (!input.drawingIndexOpen) input.operations.openDrawingIndex()
  }
  const selectedIndexId = selectedIndexIdOf({
    takeoffReviewId: takeoffReview.currentId,
    copyReviewId: currentCopyReviewItem(copyReview.state)?.id,
    roomReview: roomReview.state,
    indexSelection,
  })
  const indexJob = indexData.job
  // Auto-setup from the drawing index: the footer button's suggestions for the PDF in front,
  // recomputed as its index is written; Apply is one undo step.
  const autoSetupEnvironment = useMemo<AutoSetupEnvironment>(
    () => ({
      library,
      document: async (id) => {
        const open = sheetStores.viewOf(id)
        if (open) return open
        try {
          const read = readPdfDocument(await library.readPdf(id))
          return read.status === 'ok' ? read.document : null
        } catch {
          return null
        }
      },
      // Each page's own file through the store, by the view's `sourceIndex`.
      viewports: async (id, pageIds) => {
        const store = sheetStores.storeFor(id)
        return store ? viewViewports(store, store.viewOf(), pageIds) : []
      },
      // The set's other PDFs indexed in the background, so links to them open their views (AS8).
      ...(indexService ? { index: serviceIndexRuns(indexService) } : {}),
      // A sheet file's register: links go to the project's sheets.
      register: (id) => sheetFiles.registerOfDocument(id),
      // The index, the capabilities and a project's sheet files through the store.
      sheets: (id) => sheetStores.storeFor(id),
    }),
    // Kept as in pdf-app.tsx (it lists `session`, which it does not read).
    [library, session, indexService, sheetFiles],
  )
  const autoSetup = useAutoSetup({
    document: input.activeDocument,
    indexing: indexJob?.state === 'running',
    environment: autoSetupEnvironment,
    // The split by discipline's row reads the home project here.
    projects: sharedSetEditor(library),
  })
  const { applyAutoSetup, applyVisualSearchChanges } = createApplySetupChanges({
    autoSetup,
    activeId,
    session,
    sheetStores,
  })
  /** A step's Review… that opens an existing dialog (AS5, AS12). */
  const openAutoSetupDialog = (
    review: Exclude<AutoSetupReviewKind, 'table'>,
    step: AutoSetupStep,
  ) => {
    if (review === 'detect-scales')
      input.detectScales([...new Set(step.rows.flatMap((row) => (row.pageId ? [row.pageId] : [])))])
    else if (review === 'batch-link') input.setBatchLinkOpen(true)
    else input.startHostedTool(input.labelRegionTool)
  }
  return {
    openScheduleTakeoff,
    planTakeoffCategoriesFor,
    applyTakeoffCategories,
    showIndexPlace,
    selectIndexItem,
    selectedIndexId,
    indexJob,
    autoSetupEnvironment,
    autoSetup,
    applyAutoSetup,
    applyVisualSearchChanges,
    openAutoSetupDialog,
  }
}
