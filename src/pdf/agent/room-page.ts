/**
 * A page as the face map and the rooms pass read it: one loader for the app's Detect rooms and
 * walls, Fill area's pages and the agent's `detect_rooms` / `take_off_rooms` (in the app, through
 * MCP and headless), so the three read the same page with the same edge rules.
 *
 * - **Text and linework** with paths through the target's reader (`drawingSource`).
 * - **The set's edge rules** (Not an edge on one page's lines, Ignore similar, the annotation layer
 *   names) with the file's layer names (`regionEdgeInputFor`).
 * - **Views, title block and tables** from the drawing index's stored entries; with `read: true`
 *   (the agent's) what is not stored is read now (`viewsOf`, `tablesOf`), else (the app's, which
 *   runs the index's passes first) the page goes without it.
 * - **Gridlines** as the grids pass stored them (none when it has not read the page).
 * - **Scales:** the document's calibration at each view where it has one, else the scale read for
 *   the view or the sheet (Fill area's rule).
 */
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import type { SetRegionEdges } from '../../persistence/set-region-edges'
import { type PageScales } from '../drawing-index/passes'
import { regionEdgeInputFor } from '../drawing-index/region-edges'
import { storedGridLinesOf } from '../drawing-index/regions-pass'
import type { DrawingView } from '../drawing/views'
import { scaleOfText } from '../drawing/title-block'
import type { DetectRoomsJobInput } from '../jobs/detect-rooms'
import { pageScaleOf } from '../measure/regions'
import { scaleAt } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import type { PdfReadTarget } from './document-reader-core'
import {
  drawingSource,
  storedSheetIndex,
  storedTablesOf,
  storedViewsOf,
  tablesOf,
  viewsOf,
} from './drawing-source'

/** The page as the pass reads it (`DetectRoomsJobInput.page`). */
export type RoomPageData = DetectRoomsJobInput['page']

export interface RoomPageOptions {
  /** The edge rules of the document's set; null or absent: none. */
  rules?: SetRegionEdges | null
  /** Read now what the drawing index has not stored (views, tables). Default false. */
  read?: boolean
  /**
   * The document the page's index and edge rules are kept with (`SheetStore.indexDocumentOf`: a
   * project tab's sheet file, whose pages carry the view's page ids); absent: the target's own.
   */
  indexDocument?: PdfDocument | null
}

/**
 * The scales a page's rooms are measured at (real mm per paper mm): the document's calibration at
 * each view where it has one, else the scale read for the view or the sheet (as Fill area's).
 */
export function roomPageScales(
  document: PdfDocument,
  pageId: string,
  views: readonly { boxMm: PdfBox; scale?: { ratio: number | null } | null }[],
  sheetScale: string | null,
): PageScales {
  const centre = (box: PdfBox) => ({ x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 })
  return {
    views: views.map((view) => ({
      boxMm: view.boxMm,
      ratio: scaleAt(document, pageId, centre(view.boxMm))?.ratio ?? view.scale?.ratio ?? null,
    })),
    sheet:
      pageScaleOf(document, pageId)?.ratio ??
      (sheetScale ? (scaleOfText(sheetScale)?.ratio ?? null) : null),
  }
}

/** Reads page `pageId` of `target` as the face map and the rooms pass read it (see the file comment). */
export async function loadRoomPage(
  target: PdfReadTarget,
  pageId: string,
  options: RoomPageOptions = {},
): Promise<RoomPageData | string> {
  const source = drawingSource(target)
  if (!source.pages.some((item) => item.id === pageId)) return `There is no page ${pageId}.`
  const document = target.document
  // The index is read through the page's own document; text and linework through the target.
  const indexDocument = options.indexDocument ?? document
  const indexed =
    indexDocument === document
      ? source
      : drawingSource({ ...target, documentId: indexDocument.documentId, document: indexDocument })
  const page = indexed.pages.find((item) => item.id === pageId)
  if (!page) return `There is no page ${pageId}.`
  let views: DrawingView[] = []
  let sheet: Awaited<ReturnType<typeof viewsOf>>['sheet'] | null = null
  let tables: readonly { boxMm: PdfBox }[] = []
  if (options.read) {
    ;({ views, sheet } = await viewsOf(indexed, page))
    tables = (await tablesOf(indexed, page).catch(() => ({ tables: [] }))).tables
  } else {
    sheet = (await storedSheetIndex(indexed).catch(() => null))?.sheets[page.number - 1] ?? null
    if (sheet) {
      views = (await storedViewsOf(indexed, page, sheet).catch(() => null)) ?? []
      tables = (await storedTablesOf(indexed, page, sheet).catch(() => null)) ?? []
    }
  }
  const [linework, runs, gridLines, layers] = await Promise.all([
    source.linework(pageId, true),
    source.text(pageId),
    storedGridLinesOf(indexDocument, pageId).catch(() => []),
    // The layers of the page's own file (a project tab has no reader of its own).
    target
      .contentOf(pageId)
      .then((content) => content.reader.layers())
      .catch(() => []),
  ])
  const edges = regionEdgeInputFor(
    options.rules,
    indexDocument.documentId,
    pageId,
    Object.fromEntries(layers.map((layer) => [layer.id, layer.name])),
  )
  const sheetTitle = sheet?.title?.text ?? null
  return {
    runs,
    linework,
    titleBlockMm: sheet?.titleBlockMm ?? null,
    // Titles for the rooms pass (which views are floor plans; their kind and plan type are read
    // from the title as the drawing index reads them); the face map reads the boxes only.
    views: views.map((view) => ({
      boxMm: view.boxMm,
      title: view.title,
      // The sheet taken as one view (no view title found): the pass bounds the plan itself.
      ...(view.source === 'sheet' || !view.title || view.title === sheetTitle
        ? { wholeSheet: true }
        : {}),
    })),
    ...(tables.length ? { tables: tables.map((table) => table.boxMm) } : {}),
    scales: roomPageScales(document, pageId, views, sheet?.scale?.text ?? null),
    ...(gridLines.length ? { gridLines } : {}),
    ...(edges.ignore || edges.annotationLayers || edges.layerNames ? { edges } : {}),
  }
}
