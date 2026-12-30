/**
 * Drops on a board's canvas: pages from the Pages section and views from the Drawing index become
 * clips where they land (with the connectors from the callouts that name a placed view), and
 * references dragged from this board's References panel are placed there with their callout's
 * connector. Each drop is one undo step and selects what it placed.
 */
import { useCallback, useEffect, useRef } from 'react'
import type { BoardItem, BoardPoint } from '../../board/model'
import { useDropRows } from '../../ui/drag/drag-session'
import { drawingIndexStore } from '../drawing-index/cache'
import { DocumentIndexReader } from '../drawing-index/index-view'
import type { PdfSelectionStore } from '../interaction/selection'
import type { PdfCamera } from '../workspace/contracts'
import { screenToBoard } from './board-camera'
import {
  BOARD_CLIP_PAYLOAD,
  type BoardDropSource,
  boardDropSourceOf,
  registerBoardDropTarget,
} from './board-drop'
import { clipDocumentIds, referenceConnectors, withReferenceConnectors } from './board-references'
import type { BoardStore } from './board-store'
import { clipDraftsOf, type TitleBlockOf } from './clip-drafts'
import type { ClipSourceResolver } from './clip-sources'
import { clipsOnSheets } from './clip-versions'
import { addItems, clipOf, rowOfDrafts } from './edits'
import type { BoardReference } from './references-read'
import {
  placeReferences,
  type ReferencePlacement,
  referenceClipSize,
  referencePlacementOf,
} from './references-place'
import type { BoardSources } from './use-board-sources'

/** The title block box of a page from the drawing index (page mm), or null. */
const titleBlockOf: TitleBlockOf = async (document, pageId) => {
  const store = drawingIndexStore()
  if (!store) return null
  const index = await new DocumentIndexReader(store).read(document)
  const box = index.sheets?.find((sheet) => sheet.pageId === pageId)?.titleBlockMm
  return box
    ? { x: box.minX, y: box.minY, width: box.maxX - box.minX, height: box.maxY - box.minY }
    : null
}

/**
 * References placed (DB7, BA18): their clips, the connectors from their callouts and the automatic
 * connectors the new clips make (DB9), one undo step. `select: false` keeps the selection (Place
 * and Place all, so the panel keeps showing the clip's list).
 */
export async function placeFromReferences(
  store: BoardStore,
  selection: PdfSelectionStore,
  sources: Pick<BoardSources, 'references'> & {
    sources?: Pick<ClipSourceResolver, 'readRegister'>
  },
  given: readonly ReferencePlacement[],
  label: string,
  options: { select?: boolean } = {},
): Promise<void> {
  if (!given.length) return
  // A reference found on a revision page by number follows its sheet too.
  const onSheets = await clipsOnSheets(
    given.map((placement) => placement.clip),
    sources.sources?.readRegister,
  )
  const placements = given.map((placement, i) => ({ ...placement, clip: onSheets[i] }))
  const board = store.document
  const clips = placements.map((placement) => placement.clip)
  const items: BoardItem[] = [
    ...board.items,
    ...clips,
    ...placements.flatMap((placement) => (placement.connector ? [placement.connector] : [])),
  ]
  const reading = await sources.references.read(clipDocumentIds(items)).catch(() => null)
  const extra = reading
    ? referenceConnectors(
        items,
        clips.map((clip) => clip.id),
        reading,
      )
    : []
  const done = store.run(placeReferences(placements, extra), label)
  if (done.ok && options.select !== false) selection.select(clips.map((clip) => clip.id))
}

export interface BoardDropInput {
  store: BoardStore
  selection: PdfSelectionStore
  sources: BoardSources
  camera: PdfCamera
  /** The canvas's host element (`BoardView`'s `canvasRef`). */
  canvasRef: { readonly current: HTMLDivElement | null }
  /** A row of the References panel dragged here, with the clip its callout is on. */
  referenceOf?(rowId: string): { reference: BoardReference; parentClipId: string | null } | null
}

/**
 * Registers the canvas as a drop target; returns the props of the drop row around it and `dropAt`,
 * which places sources as a drop at a client point (the board sidebar's Add to board, BW8).
 */
export function useBoardDrop(input: BoardDropInput) {
  const latest = useRef(input)
  latest.current = input
  const drop = useCallback(async (all: readonly BoardDropSource[], client: BoardPoint) => {
    const { store, selection, sources, camera, canvasRef } = latest.current
    const element = canvasRef.current
    if (!element || !all.length) return
    const box = element.getBoundingClientRect()
    const at = screenToBoard(
      camera,
      { width: box.width, height: box.height },
      { x: client.x - box.left, y: client.y - box.top },
    )
    // References of this board's panel (BA18); a row of another board's panel is not taken.
    const board = store.document
    const entries = all.flatMap((source) => {
      if (source.boardId && source.boardId !== board.documentId) return []
      const found = source.referenceRow ? latest.current.referenceOf?.(source.referenceRow) : null
      return found?.reference.target ? [found] : []
    })
    if (entries.length) {
      const rows = rowOfDrafts(
        entries.map((entry) => ({ entry, at })),
        entries.map(
          ({ reference }) =>
            referenceClipSize(
              reference,
              sources.rotationOf(reference.target!.documentId, reference.target!.pageId),
            ).width,
        ),
      )
      await placeFromReferences(
        store,
        selection,
        sources,
        rows.flatMap(
          (row) =>
            referencePlacementOf(board, row.entry.reference, row.entry.parentClipId, row.at) ?? [],
        ),
        entries.length === 1 ? 'Place reference' : `Place ${entries.length} references`,
      )
    }
    const drops = all.filter((source) => !source.referenceRow)
    if (!drops.length) return
    const drafts = await clipDraftsOf(drops, at, sources.readDocument, titleBlockOf)
    if (!drafts.length) return
    // A page that is a revision of the project's register: the clip follows the sheet.
    const clips = await clipsOnSheets(
      drafts.map((draft) => clipOf(draft)),
      sources.sources.readRegister,
    )
    // A placed view connects to the callouts that name it, in one step with its clip (DB9).
    const items = await withReferenceConnectors(store.document, clips, sources.references)
    const done = store.run(
      addItems(items),
      clips.length === 1 ? 'Add clip' : `Add ${clips.length} clips`,
    )
    if (done.ok) selection.select(clips.map((clip) => clip.id))
  }, [])
  useEffect(() => {
    const element = input.canvasRef.current
    if (!element) return
    return registerBoardDropTarget({
      element,
      drop: (drops, client) => void drop(drops, client),
    })
  }, [drop, input.canvasRef])
  const { dropRowProps } = useDropRows({
    type: BOARD_CLIP_PAYLOAD,
    accepts: () => null,
    onDrop: (_id, payload, at) =>
      void drop(
        payload.ids.flatMap((id) => boardDropSourceOf(id) ?? []),
        at,
      ),
  })
  return {
    dropRowProps,
    dropAt: (sources: readonly BoardDropSource[], client: BoardPoint) => void drop(sources, client),
  }
}
