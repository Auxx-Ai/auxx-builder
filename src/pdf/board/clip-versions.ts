/**
 * Revisions of a clip's page. A slip sheet replaces a page by a newer version
 * (`model/page-versions.ts`); the clips of the old page keep drawing it (the superseded page stays
 * in the source file at its `sourceIndex`) and are offered the newer one:
 *
 * - **Update**: the clip follows the current page. A clip made from a drawing-index view
 *   (`viewRef`) is found again there by its detail number and title (`viewOfRegionSource`); the
 *   page's views are read from the stored index, which a slip sheet makes stale (the source's
 *   asset changes), so the index is run first when needed. Otherwise the region is kept. A clip
 *   whose outline was edited by hand (`outlineEdited`, DB26) always keeps its region and masks
 *   where they are on the page: its view is not looked for again.
 * - **Keep this version**: `version.declinedPageId` names the current page; the badge comes back
 *   only for a version newer than it.
 * - **Pin** (`version.pinned`): never offered an update, never followed.
 *
 * With the board's `settings.revisions` at `follow` the pane updates clips by itself; at `ask`
 * (the default) it shows the Newer version badge. Pure apart from the injected index reads.
 *
 * **Sheets of a project's register**: a clip made from a revision page of the register carries the
 * sheet's id (`source.sheetId`). Its newer version is the sheet's current revision
 * (`pageRefRevision`), which is usually another file: the states and the clips offered an update
 * name the newer page's document too (`currentDocumentId`), and Update moves the clip's source to
 * that document, its `sheetId` kept. Pin and Keep this version mean the same as for a slip sheet. A
 * clip without a `sheetId`, without a register, or whose sheet the register no longer holds reads
 * the PDF's slip sheets as before.
 */
import type { BoardDocument } from '../../board/document'
import type { BoardCalloutSpot } from '../../board/connectors'
import { boxCenter, regionBounds } from '../../board/geometry'
import type {
  BoardClip,
  BoardClipSource,
  BoardConnector,
  BoardItem,
  BoardPoint,
  BoardSettings,
} from '../../board/model'
import { pageRefOf, pageRefRevision } from '../../persistence/page-ref-resolve'
import type { ProjectSheet } from '../../persistence/project-register'
import type { DrawingView } from '../drawing/views'
import { viewOfRegionSource } from '../links/link-regions'
import type { PdfDocument } from '../model/document'
import { currentPageIdOf, findPdfPage } from '../model/page-versions'
import type { HistoryMutation } from '../../shell/history/document-history'

/** A project's drawing register as the board reads it (absent: no project, or not read yet). */
export type ClipRegister = readonly ProjectSheet[] | undefined

/** The register a clip's PDF belongs to, by the clip's `documentId` (absent: none). */
export type ClipRegisterOf = (documentId: string) => ClipRegister

/** Where a clip's page stands against the PDF's current pages (or its sheet's revisions). */
export type ClipVersionState =
  /** Its page is current (or its PDF is not read yet). */
  | { kind: 'current' }
  /** Its page is not in the PDF any more (the clip draws an error). */
  | { kind: 'gone' }
  /** A newer version exists; the clip stays (pinned, or Keep this version for that page). */
  | ({ kind: 'kept'; pinned: boolean } & NewerPage)
  /** A newer version exists and is offered (badge) or followed (board setting). */
  | ({ kind: 'newer' } & NewerPage)

/** The newer page of a clip: a slip sheet's in the same PDF, or the sheet's current revision. */
export interface NewerPage {
  currentPageId: string
  /** The newer page's PDF: the clip's own for a slip sheet, the revision's for a register sheet. */
  currentDocumentId: string
  /** The newer revision's name as the register has it ("B"), when known. */
  revision?: string
}

/**
 * The version state of `clip` in `document` (null: its PDF not read yet). With `register` and a
 * clip on one of its sheets (`source.sheetId`), the sheet's revisions decide (SH8).
 */
export function clipVersionState(
  clip: BoardClip,
  document: Pick<PdfDocument, 'pages' | 'pageVersions'> | null,
  register?: ClipRegister,
): ClipVersionState {
  const onSheet = register && clip.source.sheetId ? pageRefRevision(clip.source, register) : null
  if (onSheet?.kind === 'current') return { kind: 'current' }
  if (onSheet?.kind === 'older') {
    const newer: NewerPage = {
      currentPageId: onSheet.current.pageId,
      currentDocumentId: onSheet.current.documentId,
      ...(onSheet.current.revision ? { revision: onSheet.current.revision } : {}),
    }
    return keptOrNewer(clip, newer)
  }
  // No sheet, or a sheet the register no longer holds: the PDF's own slip sheets.
  if (!document) return { kind: 'current' }
  const pageId = clip.source.pageId
  if (!findPdfPage(document, pageId)) return { kind: 'gone' }
  const currentPageId = currentPageIdOf(document, pageId)
  if (!currentPageId) return { kind: 'gone' }
  if (currentPageId === pageId) return { kind: 'current' }
  return keptOrNewer(clip, { currentPageId, currentDocumentId: clip.source.documentId })
}

/** Pinned or kept for that page, else offered. */
const keptOrNewer = (clip: BoardClip, newer: NewerPage): ClipVersionState => {
  if (clip.version?.pinned) return { kind: 'kept', pinned: true, ...newer }
  if (clip.version?.declinedPageId === newer.currentPageId)
    return { kind: 'kept', pinned: false, ...newer }
  return { kind: 'newer', ...newer }
}

/** A clip offered a newer version, with the page (and its PDF) it would follow. */
export interface ClipWithNewerVersion {
  clip: BoardClip
  currentPageId: string
  currentDocumentId: string
}

/** The clips of `board` with a newer version offered (the badge; Update all; follow). */
export function clipsWithNewerVersions(
  board: Pick<BoardDocument, 'items'>,
  documentOf: (documentId: string) => PdfDocument | null,
  registerOf?: ClipRegisterOf,
): ClipWithNewerVersion[] {
  const out: ClipWithNewerVersion[] = []
  for (const item of board.items) {
    if (item.kind !== 'clip' || item.locked) continue
    const documentId = item.source.documentId
    const state = clipVersionState(item, documentOf(documentId), registerOf?.(documentId))
    if (state.kind === 'newer')
      out.push({
        clip: item,
        currentPageId: state.currentPageId,
        currentDocumentId: state.currentDocumentId,
      })
  }
  return out
}

/**
 * The register a clip's PDF belongs to, read (`PdfSheetFileSource.registerOfDocument`'s sheets);
 * null outside a project.
 */
export type ClipRegisterRead = (documentId: string) => Promise<ClipRegister | null>

/**
 * `items` with each new clip given the register sheet its page is a revision of
 * (`clipSourceOnSheet`): what a drop, a clip plan, a recipe, a placed reference or Clip to board
 * makes in a project (SH8). Each PDF's register is read once; without `readRegister`, or for a PDF
 * outside a project, the items as they are.
 */
export async function clipsOnSheets<T extends BoardItem>(
  items: readonly T[],
  readRegister?: ClipRegisterRead,
): Promise<T[]> {
  if (!readRegister) return [...items]
  const registers = new Map<string, Promise<ClipRegister | null>>()
  const out: T[] = []
  for (const item of items) {
    if (item.kind !== 'clip' || item.source.sheetId) {
      out.push(item)
      continue
    }
    const id = item.source.documentId
    let read = registers.get(id)
    if (!read) registers.set(id, (read = readRegister(id).catch(() => null)))
    const source = clipSourceOnSheet(item.source, (await read) ?? undefined)
    out.push(source === item.source ? item : { ...item, source })
  }
  return out
}

/**
 * `source` with the register sheet its page is a revision of (`pageRefOf`, SH8): a clip made from a
 * revision page in project mode follows the sheet. Without a register, or for a page that is no
 * revision, the source as it is (the same object).
 */
export function clipSourceOnSheet<
  T extends Pick<BoardClipSource, 'sheetId' | 'documentId' | 'pageId'>,
>(source: T, register: ClipRegister): T {
  if (!register?.length || source.sheetId) return source
  const ref = pageRefOf(source.documentId, source.pageId, register)
  return ref.sheetId ? { ...source, sheetId: ref.sheetId } : source
}

/** Whether a board's clips follow newer versions by themselves (DB12; default ask). */
export const followsNewVersions = (settings: Pick<BoardSettings, 'revisions'>): boolean =>
  settings.revisions === 'follow'

/** A page's views as the stored drawing index has them, with its sheet number; null: not indexed. */
export type StoredViewsOf = (
  document: PdfDocument,
  pageId: string,
) => Promise<{ sheet: string | null; views: readonly DrawingView[] } | null>

/** What finding a clip's view again reads. */
export interface ClipUpdateReads {
  /** The page's stored views (`storedPageViews`). */
  views: StoredViewsOf
  /**
   * Runs the drawing index on the PDF (sheets and views) and resolves when it is done; false when
   * it cannot run (no index, the PDF unreadable). Asked only when the views are not stored.
   */
  index?(documentId: string): Promise<boolean>
}

/** A clip's new source on its current page, and how its region was found. */
export interface ClipUpdate {
  clipId: string
  /** The page the update was worked out from: the update is dropped if the clip moved on. */
  fromPageId: string
  /** That page's PDF (absent: the update's own `source.documentId`, a slip sheet). */
  fromDocumentId?: string
  source: BoardClipSource
  /** `view`: found again by its detail number; `kept`: the region kept. */
  found: 'view' | 'kept'
}

/**
 * The source `clip` takes on `currentPageId` of `document`: its view found again by detail number
 * (the index run first when the page's views are not stored), else its region kept; always kept
 * for an outline edited by hand (DB26). `document` is the newer page's PDF: the clip's own for a
 * slip sheet, the sheet's new revision's for a register sheet (the source moves to it, its
 * `sheetId` kept).
 */
export async function clipUpdateOf(
  clip: BoardClip,
  document: PdfDocument,
  currentPageId: string,
  reads: ClipUpdateReads,
): Promise<ClipUpdate> {
  const kept: ClipUpdate = {
    clipId: clip.id,
    fromPageId: clip.source.pageId,
    fromDocumentId: clip.source.documentId,
    source: {
      ...structuredClone(clip.source),
      documentId: document.documentId,
      pageId: currentPageId,
    },
    found: 'kept',
  }
  const ref = clip.source.viewRef
  // DB26: a hand-edited outline stays on the page; the new content shows through it.
  if (!ref || clip.outlineEdited) return kept
  let stored = await reads.views(document, currentPageId).catch(() => null)
  if (!stored && reads.index && (await reads.index(document.documentId).catch(() => false)))
    stored = await reads.views(document, currentPageId).catch(() => null)
  const view =
    stored && viewOfRegionSource(stored.views, { detail: ref.detail || null, title: ref.title })
  if (!stored || !view) return kept
  const { minX, minY, maxX, maxY } = view.boxMm
  const title = view.title?.trim() || ref.title
  return {
    ...kept,
    source: {
      ...(clip.source.sheetId ? { sheetId: clip.source.sheetId } : {}),
      documentId: document.documentId,
      pageId: currentPageId,
      region: { kind: 'box', box: { x: minX, y: minY, width: maxX - minX, height: maxY - minY } },
      viewRef: {
        detail: view.number?.trim() || ref.detail,
        sheet: stored.sheet || ref.sheet,
        ...(title ? { title } : {}),
      },
    },
    found: 'view',
  }
}

/** The `version` of a clip without `declinedPageId` (absent when nothing is left). */
const withoutDeclined = (clip: BoardClip): BoardClip => {
  if (!clip.version) return clip
  const { declinedPageId: _declined, ...rest } = clip.version
  const next = { ...clip }
  if (Object.keys(rest).length) next.version = rest
  else delete next.version
  return next
}

/** A clip's callouts on its new page (page mm), or null when that page is not read for them. */
export type UpdatedCalloutSpots = (
  clipId: string,
  source: BoardClipSource,
) => readonly BoardCalloutSpot[] | null

/**
 * Update (DB12): each clip of `updates` takes its new source, unless it has moved on since
 * (another page or PDF, pinned, locked or gone). One undo step for any number of clips (Update all).
 * The connectors on an updated clip follow its content (`reanchoredConnector`): anchors in page
 * mm move with the view when it was found at another place, and callout anchors are found again
 * on the new page by `spotsOf` where it can read them.
 */
export const updateClipVersions =
  (updates: readonly ClipUpdate[], spotsOf?: UpdatedCalloutSpots): HistoryMutation<BoardDocument> =>
  (board) => {
    const byId = new Map(updates.map((update) => [update.clipId, update]))
    const moved = new Map<string, ClipAnchorMove>()
    board.items = board.items.map((item) => {
      const update = byId.get(item.id)
      if (
        !update ||
        item.kind !== 'clip' ||
        item.locked ||
        item.version?.pinned ||
        item.source.pageId !== update.fromPageId ||
        item.source.documentId !== (update.fromDocumentId ?? update.source.documentId)
      )
        return item
      const before = boxCenter(regionBounds(item.source.region))
      const after = boxCenter(regionBounds(update.source.region))
      moved.set(item.id, {
        delta: { x: after.x - before.x, y: after.y - before.y },
        spots: spotsOf?.(item.id, update.source) ?? null,
      })
      return withoutDeclined({ ...item, source: structuredClone(update.source) })
    })
    if (!moved.size) return
    board.items = board.items.map((item) =>
      item.kind === 'connector' ? reanchoredConnector(item, moved) : item,
    )
  }

/** How an updated clip's page points move: by the view's shift, callouts found again. */
export interface ClipAnchorMove {
  /** New page mm minus old page mm of the same content (zero when the region was kept). */
  delta: BoardPoint
  /** The clip's callouts on its new page; null when not read (callout anchors then shift). */
  spots: readonly BoardCalloutSpot[] | null
}

const shifted = (p: BoardPoint, delta: BoardPoint): BoardPoint => ({
  x: p.x + delta.x,
  y: p.y + delta.y,
})

/**
 * `connector` with its anchors on the clips of `moved` following their update: a point or edge
 * moves by the view's shift; a callout is found again on the new page (same callout id, else the
 * same reference nearest to where it was) and takes its hotspot's centre; a callout not found
 * there keeps its reference and moves by the shift. A side target needs nothing. The same object
 * when nothing changes.
 */
export function reanchoredConnector(
  connector: BoardConnector,
  moved: ReadonlyMap<string, ClipAnchorMove>,
): BoardConnector {
  let next = connector
  const source = moved.get(connector.from.itemId)
  if (source) {
    const from = connector.from
    if (from.kind === 'edge')
      next = {
        ...next,
        from: {
          ...from,
          start: shifted(from.start, source.delta),
          end: shifted(from.end, source.delta),
        },
      }
    else if (from.kind === 'point')
      next = { ...next, from: { ...from, point: shifted(from.point, source.delta) } }
    else {
      const guess = shifted(from.point, source.delta)
      const reference = from.reference.trim().toLowerCase()
      const spot =
        source.spots?.find((candidate) => from.calloutId && candidate.id === from.calloutId) ??
        source.spots
          ?.filter((candidate) => candidate.reference.trim().toLowerCase() === reference)
          .sort(
            (a, b) =>
              Math.hypot(a.center.x - guess.x, a.center.y - guess.y) -
              Math.hypot(b.center.x - guess.x, b.center.y - guess.y),
          )[0]
      next = {
        ...next,
        from: spot
          ? { ...from, calloutId: spot.id, point: { ...spot.center } }
          : { ...from, point: guess },
      }
    }
  }
  const target = moved.get(connector.to.itemId)
  if (target && connector.to.kind === 'point')
    next = { ...next, to: { ...connector.to, point: shifted(connector.to.point, target.delta) } }
  return next
}

/** Keep this version (DB12): the clips of `ids` stay; the badge returns for a later version only. */
export const keepClipVersions =
  (keep: readonly { clipId: string; currentPageId: string }[]): HistoryMutation<BoardDocument> =>
  (board) => {
    const byId = new Map(keep.map((entry) => [entry.clipId, entry.currentPageId]))
    board.items = board.items.map((item) => {
      const declinedPageId = byId.get(item.id)
      if (item.kind !== 'clip' || !declinedPageId) return item
      return { ...item, version: { ...item.version, declinedPageId } }
    })
  }

/** The clips of `ids` pinned to their page version (never offered an update) or not. */
export const pinClipVersions =
  (ids: readonly string[], pinned: boolean): HistoryMutation<BoardDocument> =>
  (board) => {
    const set = new Set(ids)
    board.items = board.items.map((item) => {
      if (item.kind !== 'clip' || !set.has(item.id)) return item
      if (pinned) return { ...item, version: { ...item.version, pinned: true } }
      if (!item.version?.pinned) return item
      const { pinned: _pinned, ...rest } = item.version
      const next = { ...item }
      if (Object.keys(rest).length) next.version = rest
      else delete next.version
      return next
    })
  }

/** The board's revisions setting (DB12): clips follow newer versions by themselves, or ask. */
export const setBoardRevisions =
  (revisions: BoardSettings['revisions']): HistoryMutation<BoardDocument> =>
  (board) => {
    board.settings = { ...board.settings, revisions }
  }

/**
 * The clips the board follows now by itself (`follow`): those offered a newer version that this
 * session has not followed yet to that page (`followed`, keys `clipId|pageId`), so an Undo of an
 * automatic update is not undone again at once.
 */
export function clipsToFollow(
  board: Pick<BoardDocument, 'items' | 'settings'>,
  documentOf: (documentId: string) => PdfDocument | null,
  followed: ReadonlySet<string>,
  registerOf?: ClipRegisterOf,
): ClipWithNewerVersion[] {
  if (!followsNewVersions(board.settings)) return []
  return clipsWithNewerVersions(board, documentOf, registerOf).filter(
    ({ clip, currentPageId }) => !followed.has(followKey(clip.id, currentPageId)),
  )
}

/** The key of one automatic follow-up in `clipsToFollow`'s `followed`. */
export const followKey = (clipId: string, pageId: string) => `${clipId}|${pageId}`
