/**
 * A board tab's commands: what the strip, the References panel's toggle and button, the connector
 * bar, the version badges and the canvas ask of the board, each edit one undo step
 * (`BoardStore.run`). Kept out of the pane's markup (`board-pane.tsx`), which lays them out.
 *
 * - The tools armed on the canvas: Select, Connector, Perimeter strip, or a PDF markup tool
 *   (`BOARD_PDF_TOOLS`; exclusive with the other two, run by `useBoardPdfTools`).
 * - The selection's items by kind, and the strip's states (markups shown, pinned).
 * - Revisions (DB12): clips offered a newer version of their page, updated on demand or by
 *   themselves (the board's setting); the clips being updated wait for the drawing index.
 * - References (n) and Arrange references (BA20, BA18: the live list, `use-board-reference-list.ts`),
 *   Align to edge (DB11), Clip plan (DB3).
 * - Export (DB14). Markups are styled in the Inspector (`PdfMarkupInspector`, BA8).
 * - The canvas's edits: moves, placements, deletes, connectors and their bends, strips (DB16).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AlignEdgeSide } from '../../board/align-edge'
import type { BoardCalloutSpot } from '../../board/connectors'
import { newConnector } from '../../board/connectors'
import type {
  BoardClip,
  BoardClipSource,
  BoardConnector,
  BoardMarkupItem,
  BoardStrip,
} from '../../board/model'
import type { usePlatform } from '../../platform/platform-context'
import type { NudgeDirection, NudgeRun } from '../../shell/tools/selection-nudge'
import { toast } from '../../ui/components/sonner'
import { storedPageViews } from '../drawing-index/callout-reading'
import { drawingIndexService } from '../drawing-index/service-lending'
import type { PdfSelectionStore } from '../interaction/selection'
import type { PdfDocument } from '../model/document'
import { findPdfPage } from '../model/page-versions'
import { edgeAlignableClips, edgePlacements, placeClips } from './align-to-edge'
import type { BoardPdfToolId } from './board-pdf-tools'
import { placeBeside } from './board-clip'
import {
  type BoardExportOptions,
  boardExportFileBytes,
  boardExportFileName,
  exportBoard,
} from './board-export'
import { calloutSpotsOf, clipDocumentIds, withReferenceConnectors } from './board-references'
import type { BoardStore } from './board-store'
import {
  type BoardBarCommand,
  type BoardBarEntry,
  resolveBoardSelectionBar,
} from './board-bar-model'
import { nudgeBoardSelection } from './board-nudge'
import { type BoardTool, selectableIds } from './board-view'
import type { BoardCanvasEvents } from './canvas/tools/tool'
import { clipPlanZones, zoneClipRegion } from './clip-plan'
import { clipSourceOf } from './clip-pictures'
import type { ClipVersionBadge } from './clip-version-badges'
import {
  type ClipUpdateReads,
  type ClipWithNewerVersion,
  clipsOnSheets,
  clipsToFollow,
  clipsWithNewerVersions,
  clipUpdateOf,
  clipVersionState,
  followKey,
  followsNewVersions,
  keepClipVersions,
  updateClipVersions,
} from './clip-versions'
import {
  addItems,
  clipOf,
  deletableIds,
  deleteItems,
  editConnectors,
  moveItems,
  placeClip,
  renameItem,
  replaceAnnotations,
  setBoardConnectorStyle,
  setConnectorBends,
  setItemsLocked,
  showClipMarkups,
} from './edits'
import { pinClipVersions } from './clip-versions'
import {
  perimeterStripItems,
  stripEdgeLabels,
  stripLoopAt,
  stripTotalLabel,
} from './perimeter-strip'
import type { BoardSources } from './use-board-sources'
import { withRegisterSources } from './register-sources'
import { holdsZone, readFollowedDocument } from './follow-subject'
import type { PdfDisplayUnits } from '../app/format'

/**
 * What Update reads (DB12): the page's stored views, and the drawing index run on the PDF when
 * they are not stored (a slip sheet changes the source, so its pages are indexed again).
 */
const clipUpdateReads: ClipUpdateReads = {
  views: storedPageViews,
  async index(documentId) {
    const service = drawingIndexService()
    if (!service) return false
    const status = await service.request(documentId, { passes: ['sheet', 'views'] })
    if ('refusal' in status) return false
    await service.idle(documentId)
    return true
  },
}

export interface BoardCommandsInput {
  store: BoardStore
  selection: PdfSelectionStore
  /** The selected ids (`selection`'s, read by the pane). */
  ids: readonly string[]
  sources: BoardSources
  library: ReturnType<typeof usePlatform>['library']
  /** The asset store: the clips' PDF files of a vector PDF export (DB19). */
  assets: ReturnType<typeof usePlatform>['assets']
  files: ReturnType<typeof usePlatform>['files']
  liveDocument(documentId: string): PdfDocument | null
  /**
   * Compare (DB12) of a clip's page against its newer version: in `documentId`, or, for a register
   * sheet whose new revision is another file, against page `newerPageId` of `newerDocumentId`.
   */
  onCompareVersion?(
    documentId: string,
    olderPageId: string,
    newerPageId: string,
    newerDocumentId?: string,
  ): void
  onDrawClipPlan?(boardId: string, documentId: string, pageId: string | null): void
  /** Opens a clip's source page at its region (DB5): the bar's and the menu's Open source. */
  onOpenSource?(clip: BoardClip): void
  /** Edit text of a text box or callout (the bar's and the menu's Edit text). */
  onEditText?(annotation: BoardMarkupItem): void
  /** The board's display units (BA10, the project's): strip labels and export; absent: mm. */
  units?: PdfDisplayUnits
  /** The References panel (BA20): its open state and the selected clip's live list. */
  references: BoardReferencesCommands
}

/** What the commands ask of the References panel (`useBoardReferenceList`, its open state). */
export interface BoardReferencesCommands {
  open: boolean
  setOpen(open: boolean | ((open: boolean) => boolean)): void
  /** The single selected clip's references not placed; null while read or with no single clip. */
  count: number | null
  /** Arrange references (Place all) for clip `clipId`. */
  placeAll(clipId: string): void
}

/**
 * Edit sketch on a clip, in place on the board (built in `DB-9b`): what the board runs when the
 * bar's Edit sketch, the right-click menu's or `ED` asks for it. Registered with
 * `BoardCommands.clipSketch.register`; while nothing is registered the command is not offered.
 */
export interface BoardClipSketchHandler {
  /** Starts the session on clip `clipId` (one selected, unlocked clip); the refusal, if any. */
  start(clipId: string): string | null
}

/** The selection's items by kind. */
export function boardSelectionOf(board: BoardStore['document'], ids: readonly string[]) {
  const clips = board.items.filter(
    (item): item is BoardClip => item.kind === 'clip' && ids.includes(item.id),
  )
  return {
    clips,
    single: clips.length === 1 ? clips[0] : null,
    connectors: board.items.filter(
      (item): item is BoardConnector => item.kind === 'connector' && ids.includes(item.id),
    ),
    strips: board.items.filter(
      (item): item is BoardStrip => item.kind === 'strip' && ids.includes(item.id),
    ),
    /** The selected annotations that are not locked (their style is edited). */
    annotations: board.items.filter(
      (item): item is BoardMarkupItem =>
        item.kind === 'markup' && !item.markup.locked && ids.includes(item.id),
    ),
    markupsShown: clips.length > 0 && clips.every((clip) => clip.showMarkups),
    pinned: clips.length > 0 && clips.every((clip) => clip.version?.pinned),
  }
}

export function useBoardCommands(input: BoardCommandsInput) {
  const { store, selection, ids, sources, library, files, references: referenceList } = input
  const { references, readDocument, rotationOf } = sources
  const board = store.document
  const latest = useRef(input)
  latest.current = input
  const selected = boardSelectionOf(board, ids)

  // Tools: Select, Connector, Perimeter strip, or a PDF tool (exclusive with the other two).
  const [tool, setTool] = useState<BoardTool>('select')
  const [pdfTool, setPdfTool] = useState<BoardPdfToolId | null>(null)
  /** Arms PDF tool `next` (null: Select); the selection is let go, as the PDF app's tools do. */
  const armPdfTool = (next: BoardPdfToolId | null) => {
    setPdfTool(next)
    if (next) {
      setTool('select')
      selection.clear()
    }
  }
  const toggleTool = (next: BoardTool) => {
    setPdfTool(null)
    setTool((current) => (current === next ? 'select' : next))
  }

  // A selection whose items are gone (Undo, another tab) keeps what is left.
  useEffect(() => {
    const present = new Set(board.items.map((item) => item.id))
    selection.dispatch({ type: 'retain', exists: (id) => present.has(id) })
  }, [board, selection])

  // Revisions (DB12).
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set())
  const documentOf = useCallback((id: string) => sources.sources.document(id), [sources.sources])
  // The register each clip's PDF belongs to: a sheet's clip follows its revisions.
  const registerOf = useCallback((id: string) => sources.sources.registerOf(id), [sources.sources])
  const updateClips = useCallback(
    async (entries: readonly ClipWithNewerVersion[], label: string) => {
      if (!entries.length) return
      const updated = entries.map(({ clip }) => clip.id)
      setPending((current) => new Set([...current, ...updated]))
      try {
        const updates = []
        for (const { clip, currentPageId, currentDocumentId } of entries) {
          // The newer page's PDF: the clip's own (a slip sheet), or the sheet's new revision's.
          const document =
            documentOf(currentDocumentId) ??
            (await readDocument(currentDocumentId).catch(() => null))
          if (!document) continue
          updates.push(await clipUpdateOf(clip, document, currentPageId, clipUpdateReads))
        }
        if (!updates.length) return
        // Connectors on the updated clips follow them: callouts found again on the new pages.
        const reading = await references
          .read(updates.map((update) => update.source.documentId))
          .catch(() => null)
        const spotsOf = (clipId: string, source: BoardClipSource) => {
          const clip = entries.find((entry) => entry.clip.id === clipId)?.clip
          if (!clip || !reading || !reading.callouts(source.documentId, source.pageId)) return null
          return calloutSpotsOf({ ...clip, source }, reading)
        }
        const done = latest.current.store.run(updateClipVersions(updates, spotsOf), label)
        const lost = updates.filter(
          (update) =>
            update.found === 'kept' &&
            entries.find(({ clip }) => clip.id === update.clipId)?.clip.source.viewRef,
        ).length
        if (done.ok && lost)
          toast.info(
            lost === 1
              ? 'The view was not found on the new version; the clip keeps its region.'
              : `${lost} views were not found on the new versions; those clips keep their regions.`,
          )
      } finally {
        setPending((current) => new Set([...current].filter((id) => !updated.includes(id))))
      }
    },
    [documentOf, readDocument, references],
  )
  const newer = clipsWithNewerVersions(board, documentOf, registerOf)
  const following = followsNewVersions(board.settings)
  const followed = useRef(new Set<string>())
  // Follow new versions (DB12): clips update by themselves, once per newer page and session, so an
  // Undo of the update stays undone.
  useEffect(() => {
    const due = clipsToFollow(board, documentOf, followed.current, registerOf).filter(
      ({ clip }) => !pending.has(clip.id),
    )
    if (!due.length) return
    for (const { clip, currentPageId } of due)
      followed.current.add(followKey(clip.id, currentPageId))
    void updateClips(due, 'Follow newer versions')
  }, [board, documentOf, registerOf, sources.drawVersion, pending, updateClips])
  const pageRotationOf = (clip: BoardClip) => rotationOf(clip.source.documentId, clip.source.pageId)
  const badges: ClipVersionBadge[] = board.items.flatMap((item): ClipVersionBadge[] => {
    if (item.kind !== 'clip') return []
    if (pending.has(item.id))
      return [{ clip: item, pageRotation: pageRotationOf(item), state: 'pending' }]
    if (following || !newer.some(({ clip }) => clip.id === item.id)) return []
    return [{ clip: item, pageRotation: pageRotationOf(item), state: 'newer' }]
  })
  const versions = {
    newer,
    following,
    pending,
    badges,
    updateAll: () =>
      void updateClips(
        newer.filter(({ clip }) => !pending.has(clip.id)),
        newer.length === 1 ? 'Update clip' : 'Update all clips',
      ),
    update(clip: BoardClip) {
      const entry = newer.find((candidate) => candidate.clip.id === clip.id)
      if (entry) void updateClips([entry], 'Update clip')
    },
    keep(clip: BoardClip) {
      const entry = newer.find((candidate) => candidate.clip.id === clip.id)
      if (entry)
        store.run(
          keepClipVersions([{ clipId: clip.id, currentPageId: entry.currentPageId }]),
          'Keep this version',
        )
    },
    compare(clip: BoardClip) {
      const { documentId, pageId } = clip.source
      const state = clipVersionState(clip, documentOf(documentId), registerOf(documentId))
      if (state.kind !== 'newer' && state.kind !== 'kept') return
      if (state.currentDocumentId === documentId)
        latest.current.onCompareVersion?.(documentId, pageId, state.currentPageId)
      else
        latest.current.onCompareVersion?.(
          documentId,
          pageId,
          state.currentPageId,
          state.currentDocumentId,
        )
    },
  }

  const alignable = edgeAlignableClips(board, ids)
  const alignToEdge = (side: AlignEdgeSide) => {
    const placements = edgePlacements(board, alignable, side, rotationOf)
    if (placements.size) store.run(placeClips(placements), 'Align to edge')
  }

  // Clip plan (DB3): a zone of a PDF with a margin, or a polygon drawn on its page.
  const [clipPlanOpen, setClipPlanOpen] = useState(false)
  const clipPlan = {
    open: clipPlanOpen,
    setOpen: setClipPlanOpen,
    async listPdfs() {
      const [entries, register] = await Promise.all([
        library.listLibrary(),
        // The board's project's register sheets first (their sheet files).
        sources.sources.readRegister(store.document.documentId).catch(() => null),
      ])
      const shown = new Set(clipDocumentIds(store.document.items))
      const pdfs = entries
        .filter((entry) => entry.kind === 'pdf' && !entry.trashed)
        .map((entry) => ({ id: entry.id, name: entry.name }))
        .sort((a, b) => Number(shown.has(b.id)) - Number(shown.has(a.id)))
      return withRegisterSources(register, pdfs)
    },
    async zonesOf(documentId: string) {
      // An earlier revision's sheet file lists the zones of the current revision.
      const read = await readFollowedDocument(
        documentId,
        readDocument,
        sources.sources.readRegister,
        (document) => holdsZone(document),
      )
      return read ? clipPlanZones(read.document) : 'This PDF cannot be read.'
    },
    async place(request: {
      documentId: string
      zone: { zoneId: string; name: string }
      marginMm: number
    }): Promise<string | null> {
      const read = await readFollowedDocument(
        request.documentId,
        readDocument,
        sources.sources.readRegister,
        (document) => holdsZone(document, { zoneId: request.zone.zoneId }),
      )
      if (!read) return 'This PDF cannot be read.'
      const { document } = read
      const zone = document.records.markups.find(
        (markup) => markup.id === request.zone.zoneId && markup.kind === 'zone',
      )
      const page = zone ? findPdfPage(document, zone.pageId) : null
      if (!zone || zone.kind !== 'zone' || !page) return 'The zone is no longer in this PDF.'
      const region = zoneClipRegion(zone, request.marginMm, page)
      if (!region) return 'The zone is not on its page.'
      const source = { documentId: read.documentId, pageId: page.id, region }
      // A zone on a revision page of the project's register: the clip follows the sheet.
      const [clip] = await clipsOnSheets(
        [
          clipOf({
            source,
            name: `${request.zone.name} plan`,
            at: placeBeside(latest.current.store.document, source),
          }),
        ],
        sources.sources.readRegister,
      )
      const items = await withReferenceConnectors(latest.current.store.document, [clip], references)
      const done = latest.current.store.run(addItems(items), 'Clip plan')
      if (!done.ok) return done.error
      selection.select([clip.id])
      setClipPlanOpen(false)
      return null
    },
    drawPolygon(documentId: string, pageId: string | null) {
      setClipPlanOpen(false)
      latest.current.onDrawClipPlan?.(board.documentId, documentId, pageId)
    },
  }

  // Export (DB14).
  const [exporting, setExporting] = useState(false)
  const assetBytes = async (assetId: string) => {
    const blob = await latest.current.assets.get(assetId).catch(() => null)
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null
  }
  const runExport = async (options: BoardExportOptions): Promise<string | null> => {
    try {
      const result = await exportBoard({
        ...(latest.current.units && { units: latest.current.units }),
        board: store.document,
        selection: ids,
        options,
        async source(documentId) {
          const target = await sources.reader.target(null, documentId)
          if ('refusal' in target)
            return target.refusal || 'The PDF of this clip is not in the library.'
          return clipSourceOf(target, latest.current.liveDocument(documentId) ?? target.document)
        },
        // The clips' PDF files for the vector PDF (DB19), from the asset store.
        assetBytes,
        // A clip's page from the file its content names: a sheet file in project mode.
        fileBytes: boardExportFileBytes(assetBytes, (sha256) => sources.sheetFiles.bytes(sha256)),
      })
      const name = boardExportFileName(store.document.name, result.extension)
      const saved = await files.saveFile(result.bytes, name, result.mime)
      setExporting(false)
      if (!saved) return null
      if (result.missing.length)
        toast.warning(
          `Exported without ${result.missing.length === 1 ? 'one clip' : `${result.missing.length} clips`}: ${result.missing[0]}`,
        )
      else
        toast.success(
          result.layout.reduced
            ? `Exported at ${Math.round(result.layout.dpi)} dpi (the picture's size limit).`
            : 'Board exported',
        )
      return null
    } catch (error) {
      return error instanceof Error && error.message
        ? error.message
        : 'The board could not be exported.'
    }
  }

  // The canvas's edits and reads (`BoardView`'s events, the PDF tool and text editing aside).
  const canvas: Omit<BoardCanvasEvents, 'pdfTool' | 'onEditText' | 'onOpenSource'> = {
    onMove: (moved, delta) => store.run(moveItems(moved, delta), 'Move'),
    onPlace: (id, placement, label) => store.run(placeClip(id, placement), label),
    onDelete: (deleted) => store.run(deleteItems(deletableIds(board, deleted)), 'Delete'),
    onToolDone: () => setTool('select'),
    calloutSpots: (clip): readonly BoardCalloutSpot[] => calloutSpotsOf(clip, references.current()),
    onConnect(from, to) {
      const connector = newConnector(from, to)
      if (store.run(addItems([connector]), 'Add connector').ok) selection.select([connector.id])
    },
    onBends: (id, bends, label) => store.run(setConnectorBends(id, bends), label),
    onEditAnnotations: (annotations, label) => store.run(replaceAnnotations(annotations), label),
    onStrip(clipId, points, closed) {
      const current = latest.current.store.document
      const clip = current.items.find(
        (item): item is BoardClip => item.kind === 'clip' && item.id === clipId,
      )
      if (!clip) return
      const items = perimeterStripItems({
        items: current.items,
        clip,
        points,
        closed,
        pageRotationCw: rotationOf(clip.source.documentId, clip.source.pageId),
      })
      if (!items) return
      if (store.run(addItems(items), 'Add perimeter strip').ok) {
        selection.select([items[0].id])
        setTool('select')
      }
    },
    stripLabels(strip) {
      const clip = board.items.find(
        (item): item is BoardClip => item.kind === 'clip' && item.id === strip.clipId,
      )
      const document = clip ? documentOf(clip.source.documentId) : null
      const pageId = clip?.source.pageId ?? ''
      return {
        labels: stripEdgeLabels(strip, document ?? null, pageId, latest.current.units),
        total: stripTotalLabel(strip, document ?? null, pageId),
      }
    },
    stripSnap: sources.stripSnap,
    stripLoopAt: (clip, point) =>
      stripLoopAt(documentOf(clip.source.documentId) ?? null, clip.source.pageId, point),
  }

  // Edit sketch on a clip (DB21): the session `DB-9b` registers; absent, the command is hidden.
  const [sketchHandler, setSketchHandler] = useState<BoardClipSketchHandler | null>(null)
  /** Registers the session's start (stable); the returned function removes it. */
  const registerSketch = useCallback((handler: BoardClipSketchHandler) => {
    setSketchHandler(() => handler)
    return () => setSketchHandler((current) => (current === handler ? null : current))
  }, [])
  const clipSketch = useMemo(
    () => ({ available: sketchHandler !== null, register: registerSketch }),
    [sketchHandler, registerSketch],
  )
  /** Edit sketch on clip `clipId` (`ED`, the bar, the menu): false when it cannot start. */
  const editClipSketch = (clipId: string): boolean => {
    const clip = latest.current.store.document.items.find(
      (item): item is BoardClip => item.kind === 'clip' && item.id === clipId,
    )
    // A locked clip reaches the session's start, which refuses it with its toast.
    if (!clip || !sketchHandler) return false
    const refusal = sketchHandler.start(clipId)
    if (refusal) {
      toast.info(refusal)
      return false
    }
    return true
  }

  // Rename (DB20): the bar's Name field; a request from the menu or `Rename` focuses it.
  const [renameRequest, setRenameRequest] = useState(0)
  const rename = (id: string, name: string) => {
    const item = latest.current.store.document.items.find((candidate) => candidate.id === id)
    if (
      !item ||
      ((item.kind === 'clip' || item.kind === 'strip') && (item.name ?? '') === name.trim())
    )
      return
    store.run(renameItem(id, name), name.trim() ? 'Rename' : 'Clear name')
  }
  const lock = (lockIds: readonly string[], locked: boolean) =>
    store.run(setItemsLocked(lockIds, locked), locked ? 'Lock' : 'Unlock')
  const deleteSelection = () => {
    const current = latest.current.store.document
    const removed = deletableIds(current, selection.get().ids)
    if (removed.length) store.run(deleteItems(removed), 'Delete')
  }
  const selectAll = () => selection.select(selectableIds(latest.current.store.document))

  // The arrow-key nudge (PCL-4's rule): a step from the zoom, Shift larger; a run of presses on one
  // selection is one undo step (`mergeTag`). Locked items stay; nothing movable: not taken.
  const nudgeRun = useRef<NudgeRun | null>(null)
  const nudgeTags = useRef(0)
  const nudge = (direction: NudgeDirection, large: boolean, mmPerPixel: number): boolean => {
    const { run } = nudgeBoardSelection({
      board: latest.current.store.document,
      ids: selection.get().ids,
      direction,
      large,
      mmPerPixel,
      previous: nudgeRun.current,
      now: performance.now(),
      newTag: () => `board-nudge-${++nudgeTags.current}`,
      run: (mutate, label, mergeTag) => store.run(mutate, label, {}, { mergeTag }),
    })
    if (run) nudgeRun.current = run
    return run !== null
  }

  // The selection bar and the right-click menu (DB20): one model, each command one undo step.
  const comparable = new Set(
    board.items.flatMap((item) => {
      if (item.kind !== 'clip') return []
      const documentId = item.source.documentId
      const state = clipVersionState(item, documentOf(documentId), registerOf(documentId))
      return state.kind === 'newer' || state.kind === 'kept' ? [item.id] : []
    }),
  )
  const barModel = resolveBoardSelectionBar(board, ids, {
    sketch: clipSketch.available,
    references: referenceList.count,
    alignable: alignable.length,
    newer: new Set(following ? [] : newer.map(({ clip }) => clip.id)),
    comparable,
    pending,
  })
  const runBar = (command: BoardBarCommand) => {
    const entry: BoardBarEntry | undefined = barModel?.commands.find((item) => item.id === command)
    if (!barModel || !entry || entry.disabledReason) return
    const clips = barModel.items.filter((item): item is BoardClip => item.kind === 'clip')
    const connectorIds = barModel.items
      .filter((item) => item.kind === 'connector')
      .map((item) => item.id)
    const single = barModel.items.length === 1 ? barModel.items[0] : null
    const on = entry.toggle === 'on'
    switch (command) {
      case 'edit-sketch':
        if (single) editClipSketch(single.id)
        return
      case 'show-markups':
        store.run(
          showClipMarkups(
            clips.map((clip) => clip.id),
            !on,
          ),
          on ? 'Hide markups' : 'Show markups',
        )
        return
      case 'pin':
        store.run(
          pinClipVersions(
            clips.map((clip) => clip.id),
            !on,
          ),
          on ? 'Unpin version' : 'Pin version',
        )
        return
      // References (n) shows the list in the board sidebar (BW7), never hides it.
      case 'references':
        referenceList.setOpen(true)
        return
      case 'arrange':
        if (single?.kind === 'clip') referenceList.placeAll(single.id)
        return
      case 'align-edge':
        alignToEdge('outside')
        return
      case 'rename':
        setRenameRequest((count) => count + 1)
        return
      case 'lock':
        lock(
          barModel.items.map((item) => item.id),
          !on,
        )
        return
      case 'open-source':
        if (single?.kind === 'clip') latest.current.onOpenSource?.(single)
        return
      case 'update':
        void updateClips(
          newer.filter(
            ({ clip }) => clips.some((chosen) => chosen.id === clip.id) && !pending.has(clip.id),
          ),
          clips.length === 1 ? 'Update clip' : 'Update clips',
        )
        return
      case 'keep': {
        const kept = newer.filter(({ clip }) => clips.some((chosen) => chosen.id === clip.id))
        if (kept.length)
          store.run(
            keepClipVersions(
              kept.map(({ clip, currentPageId }) => ({ clipId: clip.id, currentPageId })),
            ),
            'Keep this version',
          )
        return
      }
      case 'compare':
        if (single?.kind === 'clip') versions.compare(single)
        return
      case 'reset-bends':
        store.run((draft, base) => {
          for (const id of connectorIds) setConnectorBends(id, [])(draft, base)
        }, 'Reset bends')
        return
      case 'use-board-style':
        store.run(editConnectors(connectorIds, { style: null }), 'Use board style')
        return
      case 'set-board-style': {
        const own = single?.kind === 'connector' ? single.style : undefined
        if (own) store.run(setBoardConnectorStyle(own), 'Set board connector style')
        return
      }
      case 'edit-text':
        if (single?.kind === 'markup') latest.current.onEditText?.(single)
        return
      case 'delete':
        deleteSelection()
        return
    }
  }

  return {
    selected,
    tools: { tool, pdfTool, armPdfTool, toggleTool, setTool },
    versions,
    references: referenceList,
    layout: { alignable, alignToEdge },
    clipPlan,
    clipSketch: { ...clipSketch, edit: editClipSketch },
    bar: { model: barModel, run: runBar, renameRequest },
    items: { rename, lock, deleteSelection, selectAll, nudge },
    exporting: { open: exporting, setOpen: setExporting, run: runExport },
    canvas: { ...canvas, onEditClip: (clipId: string) => void editClipSketch(clipId) },
  }
}

export type BoardCommands = ReturnType<typeof useBoardCommands>
