/**
 * Clips made by dropping: a page from the Pages section or a view from the Drawing index dropped on
 * a board's canvas. The board's canvas registers itself here (`registerBoardDropTarget`); a drag
 * source asks `dropOnBoard` with the release point.
 *
 * - The Pages section's list drag (`useListDrag`, `onDropOutside`) drops whole pages: the clip is
 *   the page without its title block (the drawing index's title block box, when the page is
 *   indexed).
 * - A Drawing index sheet or view row (`boardSourceOfIndexRow`) is dragged through the drag session (`useDragSource`) as
 *   `BOARD_CLIP_PAYLOAD`, its ids `boardClipPayloadId`s; the canvas is a drop row of that type.
 */
import type { BoardBox, BoardViewRef } from '../../board/model'
import type { SheetRow, ViewRow } from '../drawing-index/panel-model'
import { type ProjectSheet, registerIndex } from '../../persistence/project-register'

/** The drag session's payload type of clip sources (`DragPayload.type`). */
export const BOARD_CLIP_PAYLOAD = 'pdf-board-clip-sources'

/** What a dropped source becomes a clip of: a whole page (`box` absent) or a box of it. */
export interface BoardDropSource {
  /** The register sheet the page is a revision of, when the source knows it. */
  sheetId?: string
  documentId: string
  pageId: string
  /** Page mm; absent: the page without its title block. */
  box?: BoardBox
  viewRef?: BoardViewRef
  name?: string
  /**
   * A row of a board's References panel: the drop places that reference (its view, its callout's
   * connector), on the board `boardId` only.
   */
  referenceRow?: string
  boardId?: string
}

/** A source as a drag session id (the session carries ids only). */
export const boardClipPayloadId = (source: BoardDropSource): string => JSON.stringify(source)

/** The source of a drag session id; null for anything else. */
export function boardDropSourceOf(id: string): BoardDropSource | null {
  try {
    const value = JSON.parse(id) as Partial<BoardDropSource>
    return typeof value?.documentId === 'string' && typeof value.pageId === 'string'
      ? (value as BoardDropSource)
      : null
  } catch {
    return null
  }
}

/** A board canvas taking drops: `drop` places the sources at the client point. */
export interface BoardDropTarget {
  element: HTMLElement
  drop(sources: readonly BoardDropSource[], client: { x: number; y: number }): void
}

const targets = new Set<BoardDropTarget>()

/** Registers a board canvas; returns the unregister. */
export function registerBoardDropTarget(target: BoardDropTarget): () => void {
  targets.add(target)
  return () => targets.delete(target)
}

/**
 * Drops `sources` on the board canvas under the client point of `doc` (the document the drag ran
 * in), if any; whether one took them.
 */
export function dropOnBoard(
  sources: readonly BoardDropSource[],
  client: { x: number; y: number },
  doc: Document,
): boolean {
  if (!sources.length) return false
  const under = doc.elementFromPoint(client.x, client.y)
  for (const target of targets)
    if (under && target.element.contains(under)) {
      target.drop(sources, client)
      return true
    }
  return false
}

/**
 * What a sheet or view row of the Sheets table gives a board (DB3): a view its box, detail number,
 * title and sheet (`viewRef`, DB12); a sheet its whole page (the board leaves the title block out).
 * With the project's `register`, the register sheet the page is a revision of (`sheetId`: the clip
 * follows the sheet to its newer revisions). Null for a row without a page.
 */
export function boardSourceOfIndexRow(
  rows: ReadonlyMap<string, SheetRow | ViewRow>,
  id: string,
  register?: readonly ProjectSheet[],
): BoardDropSource | null {
  const row = rows.get(id)
  if (!row?.pageId) return null
  const sheetId = register?.length
    ? registerIndex(register).ofPage(row.documentId, row.pageId)?.sheet.id
    : undefined
  if (!('view' in row))
    return {
      ...(sheetId ? { sheetId } : {}),
      documentId: row.documentId,
      pageId: row.pageId,
      name: [row.sheet.sheetNumber, row.sheet.title].filter(Boolean).join(' ') || undefined,
    }
  const sheet = [...rows.values()].find(
    (candidate): candidate is SheetRow =>
      'sheet' in candidate && candidate.views.some((view) => view.key === row.key),
  )
  const box = row.view.boxMm
  const sheetNumber = sheet?.sheet.sheetNumber ?? ''
  return {
    ...(sheetId ? { sheetId } : {}),
    documentId: row.documentId,
    pageId: row.pageId,
    box: { x: box.minX, y: box.minY, width: box.maxX - box.minX, height: box.maxY - box.minY },
    viewRef: {
      detail: row.view.number ?? '',
      sheet: sheetNumber,
      ...(row.view.title ? { title: row.view.title } : {}),
    },
    name:
      [
        row.view.number && sheetNumber ? `${row.view.number}/${sheetNumber}` : row.view.number,
        row.view.title,
      ]
        .filter(Boolean)
        .join(' ') || undefined,
  }
}
