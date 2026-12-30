/**
 * The Clip tool (chord `CB`): the Snapshot tool's region drawing (a rectangle, or a polygon with
 * `P`) under its own id and status row; each region drawn goes to a board the person picks
 * (`BoardPickerDialog`) as a live clip, and the tool stays armed for the next one. Escape before
 * the first corner ends it, as Isolate window's pick.
 *
 * `clipIntoBoard` adds a clip to a board whether a tab shows it or not (the board's store is read,
 * edited as one step and saved).
 */
import { boundsOf } from '../../geometry/vec2'
import { clipOutline } from '../../board/geometry'
import type { BoardClipSource } from '../../board/model'
import type { BoardDocument } from '../../board/document'
import { savedPageRef } from '../store/store-index'
import type { PageRef, SheetStore } from '../store/types'
import { outlineDraftButtons } from '../tools/calibrate/scale-region-tool'
import { endButtons, type PdfHostedTool } from '../tools/common'
import {
  PDF_SNAPSHOT_TOOL,
  type PdfSnapshotRegion,
  SNAPSHOT_SHAPE_FIELD,
  snapshotBusy,
  snapshotStatusRow,
  type SnapshotToolState,
  withSnapshotRequests,
} from '../tools/snapshot'
import { type BoardLibrary, openBoardStore } from './board-store'
import { BOARD_DROP_SPACING_MM, addItems, clipOf } from './edits'
import { type ClipRegisterRead, clipsOnSheets } from './clip-versions'

export const PDF_BOARD_CLIP_TOOL_ID = 'pdf-board-clip'
export const PDF_BOARD_CLIP_CHORD = 'CB'

const BOARD_CLIP_TOOL = {
  ...PDF_SNAPSHOT_TOOL,
  id: PDF_BOARD_CLIP_TOOL_ID,
  label: 'Clip to board',
  statusRow: (state: SnapshotToolState) => {
    const row = snapshotStatusRow(state)
    return {
      ...row,
      label: 'Clip to board',
      className: 'pdf-tool-status pdf-board-clip-tool-status',
      title: 'Clip to board',
      keys: PDF_BOARD_CLIP_CHORD,
      prompt: snapshotBusy(state)
        ? state.shape === 'polygon'
          ? 'Click the next corner; click the first corner or press Enter to close.'
          : 'Click or release at the opposite corner.'
        : 'Draw the part of the page to clip; then pick the board. Escape ends.',
      // The red and green buttons name this tool.
      ...endButtons({ tool: 'clip to board', draft: outlineDraftButtons(state, 'clip to board') }),
    }
  },
}

export const PDF_BOARD_CLIP_PLAN_TOOL_ID = 'pdf-board-clip-plan'
/** New board › Element › Draw a region: the region an Element board starts from. */
export const PDF_BOARD_ELEMENT_REGION_TOOL_ID = 'pdf-board-element-region'

/**
 * The tool as the host runs it: every region drawn goes to `onRegion`. `polygon` starts it in its
 * polygon shape, as Clip plan's Draw a polygon (its own id and title; the region goes to the board
 * it was started from).
 */
export function pdfBoardClipTool(
  onRegion: (region: PdfSnapshotRegion) => void,
  options: { polygon?: boolean; element?: boolean } = {},
): PdfHostedTool<SnapshotToolState> {
  const base = options.element
    ? {
        ...BOARD_CLIP_TOOL,
        id: PDF_BOARD_ELEMENT_REGION_TOOL_ID,
        label: 'Element region',
        statusRow: (state: SnapshotToolState) => ({
          ...BOARD_CLIP_TOOL.statusRow(state),
          title: 'Element region',
          label: 'Element region',
          keys: undefined,
          prompt: snapshotBusy(state)
            ? 'Click the next corner; click the first corner or press Enter to close.'
            : 'Draw the region of the element on the plan, corner by corner. Escape ends.',
        }),
      }
    : options.polygon
      ? {
          ...BOARD_CLIP_TOOL,
          id: PDF_BOARD_CLIP_PLAN_TOOL_ID,
          label: 'Clip plan',
          statusRow: (state: SnapshotToolState) => ({
            ...BOARD_CLIP_TOOL.statusRow(state),
            title: 'Clip plan',
            label: 'Clip plan',
            keys: undefined,
            prompt: snapshotBusy(state)
              ? 'Click the next corner; click the first corner or press Enter to close.'
              : 'Draw the outline of the plan to clip, corner by corner. Escape ends.',
          }),
        }
      : BOARD_CLIP_TOOL
  const tool = withSnapshotRequests(base, onRegion)
  return {
    ...tool,
    begin: (context) => {
      const state = tool.begin(context)
      return options.polygon || options.element
        ? tool.reduce(
            state,
            { type: 'typed', input: { field: SNAPSHOT_SHAPE_FIELD, value: 'polygon' } },
            context,
          ).state
        : state
    },
    reduce: (state, event, context) =>
      event.type === 'escape' && !snapshotBusy(state)
        ? { state, done: true }
        : tool.reduce(state, event, context),
  }
}

/**
 * The page a region drawn on page `pageId` of the open view `documentId` is clipped from: the
 * store's reference (`savedPageRef`: a project's sheet names its sheet file `sf-…` and its
 * `sheetId`, never the Sheets tab) and the page's label for the clip's name; null label for a page
 * the view does not show.
 */
export function clipPageOf(
  store: Pick<SheetStore, 'refOf' | 'viewOf'> | null | undefined,
  documentId: string,
  pageId: string,
): { ref: PageRef; label: string | null } {
  const page = store?.viewOf().pages.find((item) => item.id === pageId)
  return { ref: savedPageRef(store, documentId, pageId), label: page?.label ?? null }
}

/**
 * The clip source of a drawn region (a polygon's outline, else its box), page mm, on the page
 * `page` names (`clipPageOf`; its `sheetId` kept when it names a sheet of the register).
 */
export function clipSourceOfRegion(
  page: Pick<PageRef, 'documentId' | 'sheetId'>,
  region: PdfSnapshotRegion,
): BoardClipSource {
  return {
    ...(page.sheetId ? { sheetId: page.sheetId } : {}),
    documentId: page.documentId,
    pageId: region.pageId,
    region:
      region.outline && region.outline.length >= 3
        ? { kind: 'polygon', points: region.outline.map((p) => ({ x: p.x, y: p.y })) }
        : {
            kind: 'box',
            box: { x: region.x, y: region.y, width: region.widthMm, height: region.heightMm },
          },
  }
}

/**
 * Where a new clip of `source` lands on `board` (board mm): right of everything on it, its top
 * level with the board's top; at the origin on an empty board. Page rotations are not known here:
 * the region's own size is used.
 */
export function placeBeside(board: BoardDocument, source: BoardClipSource) {
  const own = boundsOf(clipOutline(source.region, { x: 0, y: 0, rotationDeg: 0, zoom: 1 }))
  const outlines = board.items.flatMap((item) =>
    item.kind === 'clip' ? clipOutline(item.source.region, item.placement) : [],
  )
  if (!outlines.length) return { x: 0, y: 0 }
  const all = boundsOf(outlines)
  return {
    x: all.x + all.width + BOARD_DROP_SPACING_MM + own.width / 2,
    y: all.y + all.height - own.height / 2,
  }
}

/**
 * Adds a clip of `source` named `name` to board `boardId` as one step, saved before it returns.
 * With `readRegister`, a clip of a revision page of the project's register follows its sheet
 * (`clipsOnSheets`).
 */
export async function clipIntoBoard(
  library: BoardLibrary,
  boardId: string,
  source: BoardClipSource,
  name?: string,
  readRegister?: ClipRegisterRead,
): Promise<void> {
  const held = openBoardStore(library, boardId)
  try {
    const store = await held.store
    const [clip] = await clipsOnSheets(
      [
        clipOf({
          source,
          at: placeBeside(store.document, source),
          ...(name ? { name } : {}),
        }),
      ],
      readRegister,
    )
    const result = store.run(addItems([clip]), 'Clip to board')
    if (!result.ok) throw new Error(result.error)
    await store.flush()
    if (store.status.state === 'failed' || store.status.state === 'conflict')
      throw new Error(store.status.message ?? 'The board could not be saved.')
  } finally {
    held.release()
  }
}
