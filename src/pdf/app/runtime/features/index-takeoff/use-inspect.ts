/**
 * Inspect and Hide similar, at the root's place of `inspectState`: the cards' session, hover, Read
 * them, the actions on an item, Inspect's takeoff, and Hide similar's group with its seed. Every
 * effect keeps its dependency list.
 */
import { useEffect, useRef, useState } from 'react'
import type { PdfPoint } from '../../../../../integrations/pdf'
import type { InspectEvidence, InspectItem } from '../../../../drawing-index/inspect-types'
import { pdfCommandRefusal } from '../../../../inspector'
import {
  HIDE_SIMILAR_CLEAR_FIELD,
  HIDE_SIMILAR_PRESETS_CHANGED_FIELD,
  HIDE_SIMILAR_SEED_FIELD,
  type HideSimilarSeed,
  PDF_HIDE_SIMILAR_TOOL_ID,
  type PdfHideSimilarToolState,
} from '../../../../tools/hide-similar/hide-similar-tool'
import { useHideSimilar } from '../../../../tools/hide-similar/use-hide-similar'
import { inspectionMarkupMutation } from '../../../../tools/inspect/inspect-actions'
import type { InspectAction } from '../../../../tools/inspect/inspect-card'
import { inspectLinework, loadInspection } from '../../../../tools/inspect/inspect-context'
import type { useInspectHold } from '../../../../tools/inspect/inspect-hold'
import { inspectHoverEvidence } from '../../../../tools/inspect/inspect-hover'
import { useInspectSession } from '../../../../tools/inspect/inspect-session'
import {
  type InspectWindow,
  PDF_INSPECT_TOOL_ID,
  type PdfInspectToolState,
} from '../../../../tools/inspect/inspect-tool'
import {
  inspectAreaText,
  inspectDrawnLengthMm,
  inspectLengthText,
} from '../../../../tools/inspect/inspect-units'
import { useInspectTakeoff } from '../../../../tools/inspect/use-inspect-takeoff'
import { pageContentAt } from '../../../../store/types'
import { pageDocumentOf } from '../../../../store/store-index'
import { toast } from '../../../../../ui/components/sonner'
import { markupAuthor, toastError, typed } from '../../../app-helpers'
import type { DrawingIndexService } from '../../../../drawing-index/service'
import { INSPECT_READ_POLL_MS, INSPECT_REREAD_MS, readInspectLevelsOf } from './index-takeoff-model'
import type {
  ActiveStore,
  HiddenDrawing,
  IndexControls,
  IndexData,
  Links,
  PageStore,
  PdfDocument,
  SheetStores,
  StartTool,
  ToolHost,
} from './root-types'

type InspectHold = ReturnType<typeof useInspectHold>
type InspectTakeoffInput = Parameters<typeof useInspectTakeoff>[0]
type InspectUnits = Parameters<typeof inspectLengthText>[1]

export interface InspectInput {
  toolHost: ToolHost
  units: InspectUnits & InspectTakeoffInput['units']
  activePresentationId: string | null
  activeId: string | null
  activeDocument: PdfDocument | null
  activeStore: ActiveStore
  activeView: () => PdfDocument | null | undefined
  inspectHold: InspectHold
  openPageOf: (ref: { documentId: string; pageId: string }) => { documentId: string } | null
  sheetStores: SheetStores
  levelIndexes: IndexData['documents']
  indexData: IndexData
  indexControls: IndexControls
  indexService: DrawingIndexService | null
  links: Links
  onOpenDesign: ((designId: string) => void) | undefined
  openConditionDialog: InspectTakeoffInput['openDialog']
  visualSearch: { findSimilar: InspectTakeoffInput['findSimilar'] }
  refused: (refusal: string | null) => void
  currentPageId: string | null
  pageStore: PageStore
  hiddenDrawing: HiddenDrawing
  startTool: StartTool
}

export function useInspect(input: InspectInput) {
  const { toolHost, units, activePresentationId, activeId, activeDocument, activeStore } = input
  const { inspectHold, sheetStores, levelIndexes, indexData, indexControls, indexService } = input
  const { currentPageId, pageStore, hiddenDrawing } = input
  const inspectState =
    toolHost.toolId === PDF_INSPECT_TOOL_ID ? (toolHost.state as PdfInspectToolState | null) : null
  const inspectLength = (mm: number) => inspectLengthText(mm, units)
  const inspectDrawnLength = (mm: number, gridPaperMm: number, ratio: number) =>
    inspectDrawnLengthMm(mm, gridPaperMm, ratio, units)
  const inspectArea = (mm2: number) => inspectAreaText(mm2, units)
  const inspections = useInspectSession(
    activePresentationId ?? activeId ?? 'none',
    // Through a hold and after it, the cards go only by a new window or a dismissal.
    (inspectHold.held || inspectHold.stays) && !inspectState?.windows.length
      ? null
      : (inspectState?.windows ?? []),
    async (window, refinement) => {
      if (!activeDocument || !activeId) throw new Error('Open a PDF first.')
      return loadInspection(
        window,
        {
          document: activeDocument,
          documentId: pageDocumentOf(activeStore, window.pageId) ?? activeId,
          // Through the store: furniture reads sheets that are not open.
          contentOf: async (pageId) => {
            const content = activeStore
              ? await pageContentAt(activeStore, { documentId: activeId, pageId })
              : null
            if (!content) throw new Error('The PDF file for this page is unavailable.')
            return content
          },
          relatedLinework: async (documentId, pageId) => {
            const open = input.openPageOf({ documentId, pageId })
            if (!open) return null
            const content = await sheetStores.pageContentOf(open.documentId)(pageId)
            return content ? inspectLinework(content.reader, content.sourceIndex) : null
          },
          indexes: levelIndexes,
          project: indexData.set,
          findings: indexData.findings,
          formatLength: inspectLength,
          roundDrawnLength: inspectDrawnLength,
          formatArea: inspectArea,
        },
        refinement,
      )
    },
  )
  const inspectHover =
    inspectState?.hover && activeId
      ? inspectHoverEvidence(
          pageDocumentOf(activeStore, inspectState.hover.pageId) ?? activeId,
          inspectState.hover.pageId,
          inspectState.hover.point,
          levelIndexes.find(
            (index) =>
              index.documentId ===
              (pageDocumentOf(activeStore, inspectState.hover!.pageId) ?? activeId),
          ),
          // The cards on the sheet: a closed one's items are no longer what a click would take.
          inspections.entries.flatMap((entry) =>
            entry.visible && entry.result ? [entry.result] : [],
          ),
        )
      : null
  // The dependency list kept as in pdf-app.tsx.
  useEffect(() => {
    for (const entry of inspections.session.getSnapshot().entries)
      if (entry.visible && !entry.loading) inspections.session.refine(entry.id, {})
  }, [activeDocument?.revisionId, indexData.findings, inspections.session])
  // A card waiting on the shapes pass fills in as its sheets are read, not once per sheet.
  const inspectShapePages = levelIndexes.reduce((n, index) => n + index.shapePages.length, 0)
  // The dependency list kept as in pdf-app.tsx.
  useEffect(() => {
    const timer = setTimeout(() => {
      for (const entry of inspections.session.getSnapshot().entries)
        if (entry.visible && entry.result?.unreadPages?.length)
          inspections.session.refresh(entry.id)
    }, INSPECT_REREAD_MS)
    return () => clearTimeout(timer)
  }, [inspectShapePages, inspections.session])
  const readInspectLevels = (pages: Parameters<typeof readInspectLevelsOf>[0]) =>
    void readInspectLevelsOf(pages, {
      analyze: (id, request) => indexControls.analyze(id, request),
      running: (id) => indexService?.status(id)?.state === 'running',
      wait: () => new Promise((resolve) => setTimeout(resolve, INSPECT_READ_POLL_MS)),
      refused: (reason) => void toast.error(reason),
    })
  const inspectCardShows = inspections.entries.some((entry) => entry.visible)
  const forgetInspectCards = inspectHold.forget
  // The dependency list kept as in pdf-app.tsx.
  useEffect(() => {
    if (inspectHold.stays && !inspectHold.held && !inspectCardShows) forgetInspectCards()
  }, [inspectHold.stays, inspectHold.held, inspectCardShows, forgetInspectCards])
  const appliedInspectOutline = useRef<number | null>(null)
  // The dependency list kept as in pdf-app.tsx.
  useEffect(() => {
    const completed = inspectState?.completed
    if (!completed || appliedInspectOutline.current === completed.serial) return
    appliedInspectOutline.current = completed.serial
    inspections.session.refine(completed.targetId, { outline: completed.outline })
  }, [inspectState?.completed, inspections.session])
  const [inspectAction, setInspectAction] = useState<{
    action: 'issue' | 'correct'
    item: InspectItem
  } | null>(null)
  const openInspectEvidence = (evidence: InspectEvidence) => {
    inspections.session.setEvidence(evidence)
    if (evidence.designId) {
      input.onOpenDesign?.(evidence.designId)
      return
    }
    input.links.jump({
      documentId: evidence.documentId,
      pageId: evidence.pageId,
      view: null,
      region: evidence.boxMm,
    })
  }
  const inspectTakeoff = useInspectTakeoff({
    document: () => (activeId ? (input.activeView() ?? null) : null),
    run: (mutate) => (activeId ? pdfCommandRefusal(sheetStores.run(activeId, mutate)) : null),
    units,
    author: markupAuthor,
    formatLength: inspectLength,
    openDialog: input.openConditionDialog,
    findSimilar: (markups, near) => input.visualSearch.findSimilar(markups, near),
    onError: (message) => toast.error(message),
    onCreated: (name) => toast.success(`Created ${name}.`),
  })
  const runInspectAction = async (action: InspectAction, item: InspectItem) => {
    if (action === 'issue' || action === 'correct') return setInspectAction({ action, item })
    if (action === 'takeoff') return inspectTakeoff.countHere(item)
    const sourceId = activeId
    if (!sourceId) return false
    const author = await markupAuthor()
    const document = sheetStores.viewOf(sourceId)
    if (!document) return false
    try {
      const refusal = pdfCommandRefusal(
        sheetStores.run(sourceId, inspectionMarkupMutation(document, item, action, author, units)),
      )
      input.refused(refusal)
      return !refusal
    } catch (error) {
      toastError(error)
      return false
    }
  }
  // Hide similar: the group `HH` and `HI` act on while the tool runs.
  const hideSimilarState =
    toolHost.toolId === PDF_HIDE_SIMILAR_TOOL_ID
      ? (toolHost.state as PdfHideSimilarToolState | null)
      : null
  const hideSimilar = useHideSimilar({
    state: hideSimilarState,
    presentationId: activePresentationId,
    currentPageId,
    pageStore,
    hiddenDrawing,
    clear: () => toolHost.send(typed(HIDE_SIMILAR_CLEAR_FIELD, true)),
  })
  // The dependency list kept as in pdf-app.tsx.
  useEffect(() => {
    if (toolHost.toolId !== PDF_HIDE_SIMILAR_TOOL_ID) return
    const updatePresets = () => toolHost.send(typed(HIDE_SIMILAR_PRESETS_CHANGED_FIELD, true))
    updatePresets()
    return activePresentationId
      ? pageStore.subscribe(activePresentationId, updatePresets)
      : undefined
  }, [hiddenDrawing.entries, toolHost.toolId, activePresentationId, pageStore])
  const [hideSimilarCardOffset, setHideSimilarCardOffset] = useState<{
    gestureId: string
    offset: PdfPoint
  } | null>(null)
  // Hide similar on an Inspect card: the tool opens on that item.
  const hideSimilarSeed = useRef<HideSimilarSeed | null>(null)
  const hideSimilarRuns = !!hideSimilarState
  // The dependency list kept as in pdf-app.tsx.
  useEffect(() => {
    const seed = hideSimilarSeed.current
    if (!hideSimilarRuns || !seed) return
    hideSimilarSeed.current = null
    toolHost.send(typed(HIDE_SIMILAR_SEED_FIELD, JSON.stringify(seed)))
  }, [hideSimilarRuns])
  const openHideSimilar = (window: InspectWindow, item: InspectItem) => {
    const { evidence } = item
    // A click stays a click; a window opens on the item's own box where it lies on this page.
    const boxMm = window.point || evidence.pageId !== window.pageId ? window.boxMm : evidence.boxMm
    hideSimilarSeed.current = {
      pageId: window.pageId,
      boxMm,
      reachMm: (window.boxMm.maxX - window.boxMm.minX) / 2,
      crossing: !window.point,
      ...(window.point ? { point: window.point } : {}),
    }
    input.startTool(PDF_HIDE_SIMILAR_TOOL_ID)
  }
  return {
    inspectState,
    inspectLength,
    inspectArea,
    inspections,
    inspectHover,
    readInspectLevels,
    inspectAction,
    setInspectAction,
    openInspectEvidence,
    inspectTakeoff,
    runInspectAction,
    hideSimilarState,
    hideSimilar,
    hideSimilarCardOffset,
    setHideSimilarCardOffset,
    openHideSimilar,
  }
}
