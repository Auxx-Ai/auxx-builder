/**
 * Levels and the index overlays, at the root's place of `levels`: `usePdfLevels`, the Drawing
 * index's items on the pages, the region review's proposals, the set's edge rules with the Edges
 * overlay (S10), the room review's overlay and the reviews merged over the index
 * (`pageIndexOverlays`). Memo and effect dependency lists are as they were in the root.
 */
import { type RefObject, useEffect, useMemo, useState } from 'react'
import { sheetToSheetLinks } from '../../../../../persistence/set-findings'
import type { SetRegionEdges } from '../../../../../persistence/set-region-edges'
import { toast } from '../../../../../ui/components/sonner'
import { copyReviewOverlayItems } from '../../../../drawing-index/copy-takeoff-review-strip'
import { edgesOverlayItems } from '../../../../drawing-index/edges-overlay'
import { type OverlayItem, overlayItems } from '../../../../drawing-index/panel-model'
import { regionEdgeInputFor } from '../../../../drawing-index/region-edges'
import {
  proposalKey,
  regionProposals,
  thicknessGroups,
} from '../../../../drawing-index/region-review'
import { regionOverlayItems } from '../../../../drawing-index/region-review-strip'
import {
  checkedRoomIds,
  openRoomProposals,
  roomGroups,
  roomOverlayItems,
} from '../../../../drawing-index/room-review'
import { focusedRoomGroups } from '../../../../drawing-index/room-review-panel'
import { joinedIndex, viewDocumentIds } from '../../../../drawing-index/view-index'
import type { RegionPage } from '../../../../drawing/regions'
import { linkViewAt } from '../../../../links/targets'
import { liveOverlayOn } from '../../../../overlay/live-overlay'
import type { useLiveOverlayState } from '../../../../overlay/live-overlay-store'
import { snapClassesRequestOf } from '../../../../snap'
import { fileSheetQuery } from '../../../../store/file-query'
import { pageDocumentOf } from '../../../../store/store-index'
import { pageContentAt } from '../../../../store/types'
import { type FillAreaState, PDF_FILL_AREA_TOOL_ID } from '../../../../tools/fill'
import { inspectLinework } from '../../../../tools/inspect/inspect-context'
import { isPagedMode, rowOfPage, shownStack } from '../../../../view/page-layout'
import { sheetFurnitureNow } from '../../../../view/sheet-furniture'
import { pdfLiveCameras } from '../../../../workspace/camera-store'
import {
  withCopyReviewOverlay,
  withEdgesOverlay,
  withRoomsOverlay,
  withTakeoffReviewOverlay,
} from '../../../derive/index-overlays'
import { usePdfLevels } from '../../../level-wiring'
import { setMeasurementsOf } from '../../../whole-set-reads'
import type {
  ActiveLayout,
  ActivePresentation,
  ActiveStack,
  ActiveStore,
  CopyReview,
  IndexData,
  Links,
  PageStore,
  PdfDocument,
  RegionReview,
  RoomReview,
  TakeoffReview,
  ToolHost,
} from './root-types'

type LevelsInput = Parameters<typeof usePdfLevels>[0]

export interface IndexOverlaysInput {
  indexData: IndexData
  levelsInProject: boolean
  levelIndexes: IndexData['documents']
  activeId: string | null
  activePresentationId: string | null
  pageStore: PageStore
  activePresentation: ActivePresentation
  liveOverlayState: ReturnType<typeof useLiveOverlayState>
  activeStore: ActiveStore
  levelCenter: LevelsInput['centerMm']
  levelAspects: LevelsInput['aspects']
  currentPageNow: () => string | null
  activeLayout: ActiveLayout
  activeStack: ActiveStack
  links: Links
  stitchNarrow: RefObject<ReturnType<NonNullable<LevelsInput['narrowJump']>>>
  showDrawingIndex: boolean
  activeDocument: PdfDocument | null
  activeQuery: ActiveStore extends infer S ? (S extends { query: infer Q } ? Q | null : null) : null
  activePages: PdfDocument['pages'] | undefined
  regionReview: RegionReview
  snapRulesOf: RefObject<((pageId: string) => ReturnType<typeof snapClassesRequestOf>) | undefined>
  currentPageId: string | null
  toolHost: ToolHost
  roomReview: RoomReview
  copyReview: CopyReview
  takeoffReview: TakeoffReview
  /** Declared later in the root (the region review's): read by the effect. */
  readonly regionPageOf: (documentId: string, pageId: string) => Promise<RegionPage | null>
}

export function useIndexOverlays(input: IndexOverlaysInput) {
  const { indexData, levelsInProject, levelIndexes, activeId, activePresentationId } = input
  const { pageStore, activePresentation, liveOverlayState, activeStore, activeLayout } = input
  const { activeStack, links, showDrawingIndex, activeDocument, activeQuery, activePages } = input
  const { regionReview, currentPageId, toolHost, roomReview, copyReview, takeoffReview } = input
  const levels = usePdfLevels({
    data: indexData,
    // Or the index read has the project's documents (a PDF of a project not shown in the Set panel).
    inProject: levelsInProject || (!!indexData.set && levelIndexes.length > 0),
    activeId,
    presentationId: activePresentationId,
    pageStore,
    localViewport:
      !activePresentation?.stitch &&
      !liveOverlayOn(liveOverlayState.state) &&
      !liveOverlayState.wanted,
    pageId: activePresentation?.pageId ?? null,
    // A page is named by its real document (a sheet file on a project's sheets tab).
    pageDocument: (pageId) => pageDocumentOf(activeStore, pageId),
    centerMm: input.levelCenter,
    aspects: input.levelAspects,
    livePlace: () => {
      const pageId = input.currentPageNow()
      if (!activeId || !activePresentation || !pageId || !activeLayout) return null
      const documentId = pageDocumentOf(activeStore, pageId)
      if (!documentId) return null
      const camera = pdfLiveCameras.get(activePresentation.id) ?? activePresentation.camera
      const stack = isPagedMode(activeLayout.arrangement.mode)
        ? shownStack(activeLayout, rowOfPage(activeLayout, pageId)?.slots[0]?.pageId ?? null)
        : activeStack
      const view = stack && linkViewAt(stack, pageId, camera)
      return view ? { documentId, pageId, ...view } : null
    },
    jump: links.jump,
    refused: (message) => toast.error(message),
    narrowJump: () => input.stitchNarrow.current,
  })
  // Sheets linked to sheets: the halves' tags on the overall plan, and the open PDF's measurements
  // projected onto its linked sheets (shown, never counted there).
  const indexSheetLinks = useMemo(
    () => sheetToSheetLinks(indexData.set?.sheetLinks),
    [indexData.set?.sheetLinks],
  )
  // Each markup with its page's own document (a project tab's sheet file). SG-10: the takeoff
  // objects of every sheet (`query.objects`), not the loaded sheets' alone.
  const linkedMeasurementsOf = useMemo(
    () =>
      showDrawingIndex && indexSheetLinks.length && activeDocument
        ? setMeasurementsOf(
            activeDocument,
            activeQuery ?? fileSheetQuery(activeDocument),
            (pageId) => pageDocumentOf(activeStore, pageId) ?? activeDocument.documentId,
          )
        : [],
    [showDrawingIndex, indexSheetLinks, activeDocument, activeStore, activeQuery],
  )
  /** The sheet document an overlay item drawn on a project's sheets tab is of (SR18). */
  const indexItemDocuments = useMemo(() => new WeakMap<OverlayItem, string>(), [])
  const indexOverlays = useMemo(() => {
    const byDocument = new Map<string, ReadonlyMap<string, readonly OverlayItem[]>>()
    if (showDrawingIndex)
      for (const index of indexData.documents)
        byDocument.set(
          index.documentId,
          overlayItems(index, indexData.findings, indexData.documents, {
            links: indexSheetLinks,
            measurements: linkedMeasurementsOf,
          }),
        )
    // A view whose pages are other documents' (a project's sheets tab, SR18): each page's items
    // from its own document (`pageDocumentOf`), each item selecting that document's row.
    if (showDrawingIndex && activeId && activePages) {
      const onView = new Map<string, readonly OverlayItem[]>()
      let elsewhere = false
      for (const page of activePages) {
        const documentId: string = pageDocumentOf(activeStore, page.id) ?? activeId
        if (documentId === activeId) continue
        elsewhere = true
        const items = byDocument.get(documentId)?.get(page.id)
        if (!items) continue
        onView.set(page.id, items)
        for (const item of items) indexItemDocuments.set(item, documentId)
      }
      if (elsewhere) byDocument.set(activeId, onView)
    }
    return byDocument
  }, [
    showDrawingIndex,
    activeId,
    activeStore,
    activePages,
    indexData.documents,
    indexData.findings,
    indexSheetLinks,
    linkedMeasurementsOf,
  ])
  // The documents the view's pages are indexed in (a project tab's sheet files).
  const activeViewDocuments = useMemo(
    () => (activeDocument ? viewDocumentIds(activeStore, activeDocument) : []),
    [activeStore, activeDocument?.documentId, activeDocument?.pages],
  )
  // The review's proposals on its pages of the PDF in view, drawn over the index. SG-6: the indexes
  // of the view's pages by their real documents (a project tab's sheet files), joined for the
  // lookups by page (openings, match lines, a page's sheet).
  const regionIndexes = useMemo(() => {
    if (!regionReview.state.open) return []
    const held = new Set(activeViewDocuments)
    return indexData.documents.filter((index) => held.has(index.documentId))
  }, [regionReview.state.open, indexData.documents, activeViewDocuments])
  const regionIndex = useMemo(
    () =>
      regionIndexes.length && activeId
        ? joinedIndex(activeId, activeDocument?.name ?? '', regionIndexes)
        : null,
    // Kept as in pdf-app.tsx (it leaves out `activeDocument?.name`).
    [regionIndexes, activeId],
  )
  const regionReviewProposals = useMemo(
    () =>
      regionIndexes.flatMap((index) =>
        regionProposals(index, indexData.findings, activeDocument, regionReview.state.pageIds),
      ),
    [regionIndexes, indexData.findings, activeDocument, regionReview.state.pageIds],
  )
  // The set's edge rules (region symbols S8): what the regions pass, Pick region and Fill area read
  // with, and the Edges overlay (S10) of the review's page or Fill area's view.
  const regionEdgeRules: SetRegionEdges | undefined = indexData.set?.regionEdges
  input.snapRulesOf.current = (pageId) =>
    snapClassesRequestOf(
      regionEdgeInputFor(
        regionEdgeRules,
        pageDocumentOf(activeStore, pageId) ?? activeId ?? '',
        pageId,
      ),
      activeDocument && activeStore && activeId
        ? sheetFurnitureNow(activeDocument.pages, async (id) => {
            const content = await pageContentAt(activeStore, { documentId: activeId, pageId: id })
            return content ? inspectLinework(content.reader, content.sourceIndex) : null
          })
        : null,
    )
  const edgeRulesKey = JSON.stringify(regionEdgeRules ?? null)
  const reviewEdgesPageId =
    regionReview.state.open && regionReview.state.showEdges && activeId
      ? (regionReview.state.pick?.pageId ?? currentPageId ?? null)
      : null
  const [reviewEdgeRead, setReviewEdgeRead] = useState<{
    documentId: string
    pageId: string
    read: RegionPage
  } | null>(null)
  useEffect(() => {
    if (!reviewEdgesPageId || !activeId) return
    let live = true
    void input.regionPageOf(activeId, reviewEdgesPageId).then((read) => {
      if (live && read)
        setReviewEdgeRead({
          documentId: activeId,
          pageId: reviewEdgesPageId,
          read,
        })
    })
    return () => {
      live = false
    }
    // Kept as in pdf-app.tsx. The page is read again when the set's edge rules change
    // (`regionPageOf` keys by them).
  }, [reviewEdgesPageId, activeId, edgeRulesKey])
  const fillEdgeState =
    toolHost.toolId === PDF_FILL_AREA_TOOL_ID ? (toolHost.state as FillAreaState | null) : null
  const fillEdgePage = fillEdgeState?.showEdges ? fillEdgeState.page : null
  const fillEdgeMap = fillEdgePage ? fillEdgeState?.map : null
  const edgeOverlay = useMemo(() => {
    const out = new Map<string, OverlayItem[]>()
    if (fillEdgePage) {
      // Fill area: the lines of its window, with the face map's chords and extensions.
      const read = fillEdgePage.read()
      if (read)
        out.set(
          fillEdgePage.pageId,
          edgesOverlayItems(read, {
            window: fillEdgeMap?.window ?? null,
            chords: fillEdgeMap?.chords ?? [],
            extensions: fillEdgeMap?.extensions ?? [],
          }),
        )
      return out
    }
    const shown = reviewEdgeRead
    if (!shown || shown.pageId !== reviewEdgesPageId || shown.documentId !== activeId) return out
    // The review: the page's lines with its proposals' chords and extensions.
    const candidates = regionReviewProposals
      .filter((proposal) => proposal.pageId === shown.pageId && !proposal.rejected)
      .flatMap((proposal) => {
        const candidate =
          proposal.region.candidates[regionReview.state.candidateOf[proposalKey(proposal)] ?? 0]
        return candidate ? [candidate] : []
      })
    out.set(
      shown.pageId,
      edgesOverlayItems(shown.read, {
        chords: candidates.flatMap((candidate) => candidate.chords),
        extensions: candidates.flatMap((candidate) => candidate.extensions ?? []),
      }),
    )
    return out
  }, [
    fillEdgePage,
    fillEdgeMap,
    reviewEdgeRead,
    reviewEdgesPageId,
    activeId,
    regionReviewProposals,
    regionReview.state.candidateOf,
  ])
  // The review of Detect rooms and walls: its open proposals by output.
  const roomOverlay = useMemo(() => {
    if (!roomReview.state.open || roomReview.state.documentId !== activeId) return null
    const open = openRoomProposals(
      roomReview.state.proposals,
      roomReview.state.decisions,
      activeDocument,
    )
    // One output drawn at a time (the panel's shown tab), the others' selected proposals only.
    return roomOverlayItems(
      focusedRoomGroups(
        roomGroups(open, activeDocument, roomReview.state.targets, roomReview.state.outputs),
        roomReview.state.focus,
        roomReview.state.selected,
      ),
      roomReview.state.selected,
      checkedRoomIds(roomReview.state.checked, open),
    )
  }, [roomReview.state, activeId, activeDocument])
  const pageIndexOverlays = useMemo(() => {
    const copyReviewItems = copyReview.state.open ? copyReviewOverlayItems(copyReview.state) : null
    const withReviews = (overlays: typeof indexOverlays) =>
      withTakeoffReviewOverlay(
        withRoomsOverlay(
          withEdgesOverlay(
            withCopyReviewOverlay(overlays, activeId, copyReviewItems),
            activeId,
            edgeOverlay,
          ),
          activeId,
          roomOverlay,
        ),
        activeId,
        takeoffReview.overlay,
      )
    if (!regionIndex || !activeId) return withReviews(indexOverlays)
    const regions = regionOverlayItems(
      regionReviewProposals,
      regionIndex.openings ?? [],
      regionReview.state,
      thicknessGroups(
        regionReviewProposals.filter((proposal) => !proposal.rejected),
        activeDocument,
        regionReview.state.mapping,
      ),
      regionIndex.matchLines ?? [],
    )
    const merged = new Map(indexOverlays.get(activeId) ?? [])
    for (const [pageId, items] of regions)
      merged.set(pageId, [...(merged.get(pageId) ?? []), ...items])
    return withReviews(new Map(indexOverlays).set(activeId, merged))
  }, [
    takeoffReview.overlay,
    roomOverlay,
    edgeOverlay,
    copyReview.state,
    indexOverlays,
    regionIndex,
    regionReviewProposals,
    regionReview.state,
    activeId,
    activeDocument,
  ])
  return {
    levels,
    indexSheetLinks,
    indexItemDocuments,
    activeViewDocuments,
    regionIndexes,
    regionIndex,
    regionReviewProposals,
    regionEdgeRules,
    edgeRulesKey,
    reviewEdgesPageId,
    fillEdgePage,
    pageIndexOverlays,
  }
}
