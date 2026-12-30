/**
 * Detail board tools, the layer under every tool: the deps, holding a board's store after an edit,
 * which board a call is for, reading it and editing it as one undo step (`editBoard`), reading its
 * PDFs, and the formatters of the answers. The tools and their units: `./index.ts`.
 */
import { agentOk, agentRefusal } from '../../../agent/core/define'
import { inAgentCallScope } from '../../../agent/core/registry'
import type { AgentHostBase, AgentResult } from '../../../agent/core/types'
import type { BoardDocument } from '../../../board/document'
import { boundsOf } from '../../../geometry/vec2'
import { clipOutline } from '../../../board/geometry'
import {
  type BoardBox,
  type BoardClip,
  type BoardItem,
  type BoardLoop,
  type BoardMask,
  type BoardRegion,
  type BoardSourceAnchor,
  type BoardTargetAnchor,
} from '../../../board/model'
import type { DrawingIndexStore } from '../../../persistence/drawing-index-store'
import type { LibraryEntry } from '../../../persistence/library-entry'
import type { SetEditOutcome } from '../../../persistence/set-editor'
import type { ProjectDocument } from '../../../persistence/project-document'
import type { DocumentFileHost, FileHost } from '../../../platform/platform'
import { type AgentPdfTabs, agentPdfTabs } from '../../../shell/agent-pdf-tabs'
import type { HistoryMutation } from '../../../shell/history/document-history'
import { appBatchLinkIndex, type BatchLinkIndex } from '../../batch-link/index-source'
import { type BoardExportInput, type BoardExportResult } from '../../board/board-export'
import {
  type BoardLibrary,
  type BoardStore,
  boardStoreErrors,
  openBoardStore,
} from '../../board/board-store'
import { BoardReferenceCache } from '../../board/board-references'
import { indexTitleBlocks, ReferenceReader } from '../../board/references-run'
import { drawingIndexStore } from '../../drawing-index/cache'
import { drawingIndexService } from '../../drawing-index/service-lending'
import type { DrawingView } from '../../drawing/views'
import type { PdfDocument } from '../../model/document'
import { findPdfPage } from '../../model/page-versions'
import { mmToPt } from '../define'
import type { ProjectSheet } from '../../../persistence/project-register'
import type { PdfSheetFileSource } from '../../project/sheet-file-source'
import type { PdfDocumentReader, PdfReadTarget } from '../document-reader-core'
import { drawingSource, viewsOf } from '../drawing-source'

/** The adjustable limits of the board tools. */
export const BOARD_AGENT = Object.freeze({
  /** How long an agent's edit keeps the board's store (and its Undo) after the last edit. */
  holdMs: 5 * 60_000,
  /** References placed or items arranged in one call. */
  maxPerCall: 100,
})

/** The library as the board tools read and write it. */
export interface BoardToolLibrary extends BoardLibrary {
  listLibrary(): Promise<LibraryEntry[]>
  saveBoard(document: unknown, baseRevisionId: string | null): Promise<BoardDocument>
  readProject(id: string): Promise<ProjectDocument>
  /** The sets holding a document (an Element board reads the elements of its PDF's set). */
  projectsContaining(documentId: string): Promise<LibraryEntry[]>
}

/** A page of a PDF the tools clip: its views and the sheet number read on it. */
export interface BoardPageViews {
  views: readonly DrawingView[]
  sheetNumber: string | null
}

export interface BoardToolDeps {
  library: BoardToolLibrary
  reader: PdfDocumentReader
  /** Adds a new board to a set (one undo step on the set, `SetEditor.edit`). */
  editor: {
    edit(
      id: string,
      label: string,
      change: (set: ProjectDocument) => ProjectDocument | string,
      options?: { dryRun?: boolean },
    ): Promise<SetEditOutcome>
  }
  /** The PDF app's tabs while it is shown (default the registered ones). */
  tabs?: () => AgentPdfTabs | null
  /** The drawing index's callouts and indexing (default the app's, `appBatchLinkIndex`). */
  index?: () => Pick<BatchLinkIndex, 'available' | 'read' | 'index'>
  /** The drawing index's derived store (default the page's, `drawingIndexStore`). */
  indexStore?: () => DrawingIndexStore | null
  /** Waits for the drawing index to finish with a PDF (default the service's `idle`). */
  idle?: (documentId: string) => Promise<void>
  /** The title block boxes of `document`'s indexed pages, page mm (default the index's store). */
  titleBlocks?: (document: PdfDocument) => Promise<ReadonlyMap<string, BoardBox>>
  /** A page's views (default read from the drawing, `viewsOf`). */
  pageViews?: (target: PdfReadTarget, pageId: string) => Promise<BoardPageViews>
  /** A stored file's bytes by asset id: the clips' PDF files of a vector PDF export (DB19). */
  assetBytes?: (assetId: string) => Promise<Uint8Array | null>
  /**
   * Project-owned sheet files: a vector PDF export embeds a clip of a sheet's revision from its
   * sheet file, and a clip made of a revision page takes the sheet's id (`registerOfDocument`;
   * `createSheetFileSource`). The `reader` reads `sf-` documents when it was made with the same
   * source (`sheetFiles`).
   */
  sheetFiles?: Pick<PdfSheetFileSource, 'bytes'> &
    Partial<Pick<PdfSheetFileSource, 'registerOfDocument'>>
  /** Draws the export (default `exportBoard`, a DOM canvas). */
  exporter?: (input: BoardExportInput) => Promise<BoardExportResult>
  /** Where an export is saved: a download (web) or beside the board's file (desktop). */
  files?: Pick<FileHost, 'saveFile'>
  documentFiles?: Pick<DocumentFileHost, 'writeBeside'>
}

// ── Holding a board's store ──────────────────────────────────────────────────────────────────

const holds = new Map<string, { release: () => void; timer: ReturnType<typeof setTimeout> }>()

/** Keeps board `id`'s store (`held`) for `BOARD_AGENT.holdMs`, renewed by each edit. */
export function keep(id: string, held: { release: () => void }) {
  const before = holds.get(id)
  if (before) {
    clearTimeout(before.timer)
    held.release()
  }
  const kept = before?.release ?? held.release
  const timer = setTimeout(() => {
    holds.delete(id)
    kept()
  }, BOARD_AGENT.holdMs)
  holds.set(id, { release: kept, timer })
}

/** Lets go of every board the agent holds (tests; the stores save what is pending). */
export function releaseBoardAgentHolds(): void {
  for (const [id, hold] of holds) {
    clearTimeout(hold.timer)
    hold.release()
    holds.delete(id)
  }
}

// ── Which board ──────────────────────────────────────────────────────────────────────────────
const NO_BOARD =
  'No board is named or shown. Name it with boardId (list_boards lists them), or make one with create_board.'

export const tabsOf = (deps: BoardToolDeps) => (deps.tabs ?? agentPdfTabs)()

export async function boardIdFor(
  deps: BoardToolDeps,
  host: AgentHostBase | null,
  boardId: string | undefined,
): Promise<string | { refusal: string }> {
  const id = boardId ?? tabsOf(deps)?.activeBoard?.() ?? null
  if (!id) return { refusal: NO_BOARD }
  const entry = (await deps.library.listLibrary()).find((item) => item.id === id)
  if (!entry) return { refusal: `There is no board "${id}" in the library (list_boards).` }
  if (entry.kind !== 'board') return { refusal: `"${entry.name}" is a ${entry.kind}, not a board.` }
  if (entry.trashed) return { refusal: `"${entry.name}" is in Trash.` }
  if (!inAgentCallScope(entry.cloud?.documentId, entry.id, host))
    return {
      refusal:
        'Through a cloud connection, the tools reach only the document the call is for; this board is outside it.',
    }
  return id
}

/** Board `id` as it is now: the open store's, else the library's. */
export async function readBoard(deps: BoardToolDeps, id: string): Promise<BoardDocument> {
  const held = openBoardStore(deps.library, id)
  try {
    return (await held.store).document
  } finally {
    held.release()
  }
}

/** What a board tool answers. */
export type Answer = Promise<AgentResult<Record<string, unknown>>>

export type Planned =
  | { refusal: string }
  | { mutation: HistoryMutation<BoardDocument>; out: Record<string, unknown> }

/**
 * Runs one edit of board `boardId` as one undo step labelled `label`: `plan` reads the board as it
 * is and returns the mutation and what to answer. `dryRun` checks it on a copy. Otherwise the board
 * is opened behind the active tab (the PDF app shown), the edit committed and saved.
 */
export async function editBoard(
  deps: BoardToolDeps,
  host: AgentHostBase | null,
  boardId: string | undefined,
  label: string,
  dryRun: boolean | undefined,
  plan: (board: BoardDocument, store: BoardStore) => Promise<Planned> | Planned,
): Answer {
  const id = await boardIdFor(deps, host, boardId)
  if (typeof id !== 'string') return agentRefusal(id.refusal)
  const held = openBoardStore(deps.library, id)
  let kept = false
  try {
    const store = await held.store
    const planned = await plan(store.document, store)
    if ('refusal' in planned) return agentRefusal(planned.refusal)
    if (dryRun) {
      const candidate = structuredClone(store.document)
      planned.mutation(candidate, store.document)
      const errors = boardStoreErrors(candidate)
      if (errors.length) return agentRefusal(errors[0])
      return agentOk({ dryRun: true, boardId: id, ...planned.out })
    }
    const tabs = tabsOf(deps)
    if (tabs?.openBoardBehind && !tabs.hasBoard?.(id)) tabs.openBoardBehind(id)
    const result = store.run(planned.mutation, label)
    if (!result.ok) return agentRefusal(result.error)
    await store.flush()
    keep(id, held)
    kept = true
    if (store.status.state === 'failed' || store.status.state === 'conflict')
      return agentRefusal(store.status.message ?? 'The board could not be saved.')
    return agentOk({
      boardId: id,
      ...planned.out,
      undo: `Undo in the board's tab, or undo with scope board, undoes "${label}".`,
    })
  } catch (error) {
    return agentRefusal(error instanceof Error ? error.message : 'The board cannot be read.')
  } finally {
    if (!kept) held.release()
  }
}

// ── Reading PDFs ─────────────────────────────────────────────────────────────────────────────

export const pdfOf = async (deps: BoardToolDeps, id: string) => {
  const target = await deps.reader.target(null, id)
  return 'refusal' in target ? null : target.document
}

export const defaultTitleBlocks = (document: PdfDocument) =>
  indexTitleBlocks(document, drawingIndexStore())

export const defaultPageViews = async (target: PdfReadTarget, pageId: string) => {
  const source = drawingSource(target)
  const page = source.pages.find((item) => item.id === pageId)!
  const { views, sheet } = await viewsOf(source, page)
  return { views, sheetNumber: sheet.sheetNumber?.text ?? null }
}

/** A reader of references for one call (BA21): PDFs read, indexed when not current, waited for. */
export const referenceReaderOf = (deps: BoardToolDeps) =>
  new ReferenceReader({
    readDocument: (id) => pdfOf(deps, id),
    index: (deps.index ?? appBatchLinkIndex)(),
    idle: deps.idle ?? (async (id) => void (await drawingIndexService()?.idle(id))),
    titleBlocks: deps.titleBlocks ?? defaultTitleBlocks,
  })

export const referencesOf = (deps: BoardToolDeps) =>
  new BoardReferenceCache(
    (id) => pdfOf(deps, id),
    deps.index ?? appBatchLinkIndex,
    () => {},
  )

// ── Outputs ──────────────────────────────────────────────────────────────────────────────────

export const round = (value: number) => Math.round(value * 100) / 100
export const mmPoint = (p: { x: number; y: number }) => ({ x: round(p.x), y: round(p.y) })
export const ptOf = (p: { x: number; y: number }) => ({ x: mmToPt(p.x), y: mmToPt(p.y) })

export const regionOut = (region: BoardRegion) =>
  region.kind === 'box'
    ? {
        box: {
          x: mmToPt(region.box.x),
          y: mmToPt(region.box.y),
          width: mmToPt(region.box.width),
          height: mmToPt(region.box.height),
        },
      }
    : region.kind === 'polygon'
      ? { polygon: region.points.map(ptOf) }
      : { loops: loopsOut(region.loops) }

/** Loops in PDF points, a vertex's `bulge` kept (DB22: arcs as the PDF sketch saves them). */
export const loopsOut = (loops: readonly BoardLoop[]) =>
  loops.map((loop) =>
    loop.map((v) => ({ ...ptOf(v), ...(v.bulge !== undefined && { bulge: v.bulge }) })),
  )

/** A clip's masks (DB23) in PDF points, with their outline style. */
export const masksOut = (masks: readonly BoardMask[] | undefined) =>
  (masks ?? []).map((mask) => ({
    id: mask.id,
    loops: loopsOut(mask.loops),
    outline: mask.outline ?? null,
  }))

export const boxOut = (box: BoardBox) => ({
  x: round(box.x),
  y: round(box.y),
  width: round(box.width),
  height: round(box.height),
})

export const anchorOut = (anchor: BoardSourceAnchor | BoardTargetAnchor) => {
  if (anchor.kind === 'side') return { itemId: anchor.itemId, kind: 'side' }
  if (anchor.kind === 'edge')
    return { itemId: anchor.itemId, kind: 'edge', start: ptOf(anchor.start), end: ptOf(anchor.end) }
  if (anchor.kind === 'callout')
    return {
      itemId: anchor.itemId,
      kind: 'callout',
      reference: anchor.reference,
      ...(anchor.calloutId && { calloutId: anchor.calloutId }),
      point: ptOf(anchor.point),
    }
  return { itemId: anchor.itemId, kind: 'point', point: ptOf(anchor.point) }
}

export const counts = (board: BoardDocument) => {
  const of = (kind: BoardItem['kind']) => board.items.filter((item) => item.kind === kind).length
  return {
    clips: of('clip'),
    connectors: of('connector'),
    markups: of('markup'),
    strips: of('strip'),
    frames: of('frame'),
  }
}

/** The clip's outline on the board, board mm, with its page's rotation. */
export const clipBounds = (clip: BoardClip, rotation: number) =>
  boundsOf(clipOutline(clip.source.region, clip.placement, rotation))

export const pageRotation = (deps: BoardToolDeps) => {
  const documents = new Map<string, PdfDocument | null>()
  return {
    async load(ids: Iterable<string>) {
      for (const id of ids)
        if (!documents.has(id)) documents.set(id, await pdfOf(deps, id).catch(() => null))
    },
    of(documentId: string, pageId: string) {
      const document = documents.get(documentId)
      return document ? (findPdfPage(document, pageId)?.rotation ?? 0) : 0
    },
  }
}

/** The register a clip's PDF belongs to (`sheetFiles.registerOfDocument`), or none. */
export function registerReadOf(
  deps: Pick<BoardToolDeps, 'sheetFiles'>,
): ((documentId: string) => Promise<readonly ProjectSheet[] | null>) | undefined {
  const read = deps.sheetFiles?.registerOfDocument
  if (!read) return undefined
  return async (documentId) => (await read(documentId))?.sheets ?? null
}
