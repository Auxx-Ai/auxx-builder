/**
 * The sheet source of the design tools (improvement plan IM-7, `AgentSheetSource` in
 * `src/agent/core/sheets.ts`): a page of any library PDF as `place_underlay` and
 * `render_view { overlay }` need it, read through the background reader (`./document-reader.ts`)
 * without opening the PDF, and where named grid crossings lie on it (`sheetGridCrossings`).
 */
import type {
  AgentDrawingSourceInfo,
  AgentDrawingSourceRef,
  AgentGridPair,
  AgentSheetCrossing,
  AgentSheetSource,
} from '../../agent/core/sheets'
import type { ProjectDocument } from '../../persistence/project-document'
import type { ProjectSheet } from '../../persistence/project-register'
import { registerPlaceOf } from '../project/sheet-links'
import type { PdfDocument } from '../model/document'
import { currentPageIdOf, findPdfPage, isSupersededPage } from '../model/page-versions'
import { normalizeRotation } from '../../integrations/pdf/page-geometry'
import { MM_PER_POINT } from '../../units/paper'
import { gridCrossing } from '../drawing/grids'
import { pageScaleOf } from '../measure/regions'
import {
  PDF_FILE_NOT_AVAILABLE,
  type PdfDocumentReader,
  type PdfReadTarget,
} from './document-reader-core'
import { drawingSource, pageOf, readDrawingPage, viewNamed, viewsOf } from './drawing-source'
import { gridsOf } from './drawing-tools'
import { mmToPt } from './define'
import { pageIn } from './page-of'
import { hasOwnFile } from '../store/project-view-source'
import { targetDocumentIdOf, targetPageFile, targetRefOf } from './target-index'

/** The advice after a crossing that could not be read on the sheet. */
const GIVE_SHEET_POINTS =
  'Give a view (list_views), or each crossing\'s sheet point: { at: ["1", "A"], sheet: { x, y } } in PDF points (read_grids lists the bubbles).'

/**
 * Where the grid crossings `names` lie on page `pageId` of `target` (in drawing `view` of the page
 * when given: a view of `list_views` by id, detail number or title), in PDF points of the
 * unrotated page, or the refusal. Read as `read_grids` reads (IM-6 part B, `src/pdf/drawing/`):
 * the bubbles and lines of the sheet, each pair of names crossed, in either order.
 */
export async function sheetGridCrossings(
  target: PdfReadTarget,
  pageId: string,
  names: readonly AgentGridPair[],
  view?: string,
): Promise<{ crossings: AgentSheetCrossing[] } | { refusal: string }> {
  const source = drawingSource(target)
  const info = await pageOf(source, pageId)
  if (typeof info === 'string') return { refusal: info }
  let area = null
  if (view !== undefined) {
    const found = viewNamed((await viewsOf(source, info)).views, view)
    if (typeof found === 'string') return { refusal: found }
    area = found.boxMm
  }
  const page = await readDrawingPage(source, info, 'segments')
  if (typeof page === 'string') return { refusal: page }
  const read = gridsOf(page, area, null).grids.grids
  const named = (name: string) => {
    const wanted = name.trim().toUpperCase()
    const found = read.filter((grid) => grid.name === wanted)
    if (!found.length)
      return `Gridline ${name} was not read on the sheet (read: ${read.map((grid) => grid.name).join(', ') || 'none'}). ${GIVE_SHEET_POINTS}`
    if (found.length > 1)
      return `Gridline ${name} is read more than once on the sheet (several drawings). ${GIVE_SHEET_POINTS}`
    return found[0]
  }
  const crossings: AgentSheetCrossing[] = []
  for (const at of names) {
    const a = named(at[0])
    if (typeof a === 'string') return { refusal: a }
    const b = named(at[1])
    if (typeof b === 'string') return { refusal: b }
    const point = gridCrossing(a, b)
    if (!point) return { refusal: `Gridlines ${at[0]} and ${at[1]} are parallel on the sheet.` }
    crossings.push({
      at,
      point: { x: mmToPt(point.x), y: mmToPt(point.y) },
      evidence: {
        bubbles: [...a.bubbleCentres, ...b.bubbleCentres].map((c) => ({
          x: mmToPt(c.x),
          y: mmToPt(c.y),
        })),
        confidence: a.confidence === 'high' && b.confidence === 'high' ? 'high' : 'low',
      },
    })
  }
  return { crossings }
}

/** The name of element finding `elementId` of `set` ("column C3"), when it is one. */
function elementName(
  set: ProjectDocument | null,
  elementId: string | undefined,
): string | undefined {
  if (!set || !elementId) return undefined
  const finding = set.findings?.find((entry) => entry.id === elementId)
  if (finding?.kind !== 'element') return undefined
  const kind =
    finding.elementKind === 'other' ? (finding.otherKind ?? 'element') : finding.elementKind
  return finding.mark ? `${kind} ${finding.mark}` : kind
}

/**
 * Where `source` (a model record's `drawingSource`) lies in `document` now: the page and its label,
 * and "revised" when a slip sheet superseded it (`page-versions.ts`) or it is gone.
 */
export function describeDrawingSource(
  document: PdfDocument,
  source: AgentDrawingSourceRef,
  set: ProjectDocument | null = null,
  sheets: readonly ProjectSheet[] | undefined = set?.sheets,
): AgentDrawingSourceInfo {
  const placed = registerPlaceOf(source, sheets)
  if (placed?.revised) {
    const own = findPdfPage(document, source.pageId)
    const element = elementName(set, source.elementId)
    return {
      documentId: document.documentId,
      fileName: document.source.fileName,
      pageId: source.pageId,
      label: own?.label ?? placed.sheet,
      number: own ? document.pages.indexOf(own) + 1 : 0,
      revised: true,
      // The current revision may be another file: its page is named with it.
      currentPageId: placed.current.pageId,
      ...(placed.current.documentId === document.documentId
        ? {}
        : { currentDocumentId: placed.current.documentId }),
      currentLabel: placed.sheet,
      ...(element ? { element } : {}),
    }
  }
  const page = findPdfPage(document, source.pageId)
  const currentId = currentPageIdOf(document, source.pageId)
  const current = currentId ? document.pages.find((entry) => entry.id === currentId) : undefined
  const revised = !page || isSupersededPage(document, source.pageId)
  const element = elementName(set, source.elementId)
  return {
    documentId: document.documentId,
    fileName: document.source.fileName,
    pageId: source.pageId,
    label: page?.label ?? current?.label ?? source.pageId,
    number: current ? document.pages.indexOf(current) + 1 : 0,
    revised,
    ...(revised && current ? { currentPageId: current.id, currentLabel: current.label } : {}),
    ...(element ? { element } : {}),
  }
}

/**
 * `info` with its current revision read (provenance follows the sheet at read time): when the
 * current revision is another file, its page's label (`currentLabel`, the sheet number when it
 * cannot be read) and number.
 */
export async function followedSourceInfo(
  info: AgentDrawingSourceInfo,
  target: (documentId: string) => Promise<PdfReadTarget | { refusal: string }>,
): Promise<AgentDrawingSourceInfo> {
  if (!info.currentDocumentId || !info.currentPageId) return info
  const current = await target(info.currentDocumentId).catch(() => null)
  if (!current || 'refusal' in current) return info
  const page = findPdfPage(current.document, info.currentPageId)
  if (!page) return info
  return {
    ...info,
    currentLabel: page.label || info.currentLabel || page.id,
    number: current.document.pages.indexOf(page) + 1,
  }
}

/**
 * Every crossing of two named grids read on page `pageId` (in drawing `view` when given), in PDF
 * points, each pair once; a name read twice (several drawings on the sheet) is left out and listed.
 */
export async function allSheetGridCrossings(
  target: PdfReadTarget,
  pageId: string,
  view?: string,
): Promise<
  { crossings: AgentSheetCrossing[]; names: string[]; repeated: string[] } | { refusal: string }
> {
  const source = drawingSource(target)
  const info = await pageOf(source, pageId)
  if (typeof info === 'string') return { refusal: info }
  let area = null
  if (view !== undefined) {
    const found = viewNamed((await viewsOf(source, info)).views, view)
    if (typeof found === 'string') return { refusal: found }
    area = found.boxMm
  }
  const page = await readDrawingPage(source, info, 'segments')
  if (typeof page === 'string') return { refusal: page }
  const read = gridsOf(page, area, null).grids.grids
  const counts = new Map<string, number>()
  for (const grid of read) counts.set(grid.name, (counts.get(grid.name) ?? 0) + 1)
  const repeated = [...counts].filter(([, count]) => count > 1).map(([name]) => name)
  const once = read.filter((grid) => counts.get(grid.name) === 1)
  const crossings: AgentSheetCrossing[] = []
  for (let i = 0; i < once.length; i++)
    for (let j = i + 1; j < once.length; j++) {
      const point = gridCrossing(once[i], once[j])
      if (!point) continue
      crossings.push({
        at: [once[i].name, once[j].name],
        point: { x: mmToPt(point.x), y: mmToPt(point.y) },
      })
    }
  return { crossings, names: once.map((grid) => grid.name), repeated }
}

/**
 * The sheet source over `reader`; `bytes` reads a file of the asset store by id, `sets` a set of
 * the library (for the element names of drawing sources), `compareModel` the model compared with a
 * linked sheet (`./model-compare-tools.ts`), when lent.
 */
export function createSheetSource(
  reader: PdfDocumentReader,
  bytes: (assetId: string) => Promise<Uint8Array | null>,
  sets: (setId: string) => Promise<ProjectDocument | null> = async () => null,
  compareModel?: AgentSheetSource['compareModel'],
): AgentSheetSource {
  const targetPage = async (
    host: Parameters<PdfDocumentReader['target']>[0],
    documentId: string,
    page: string | number,
  ) => {
    // A project's id with a sheet of its register reads the sheet's current revision.
    const sheet = (await reader.sheetPage?.(host, documentId, page)) ?? null
    if (sheet && 'refusal' in sheet) return sheet
    const target = await reader.target(host, sheet ? sheet.documentId : documentId)
    if ('refusal' in target) return target
    const found = await pageOf(drawingSource(target), sheet ? sheet.pageId : page)
    if (typeof found === 'string') return { refusal: found }
    return { target, pageId: found.id }
  }
  return {
    ...(compareModel ? { compareModel } : {}),
    async page(host, documentId, page) {
      const found = await targetPage(host, documentId, page)
      if ('refusal' in found) return found
      const { target, pageId } = found
      const { document } = target
      const shown = pageIn(document, pageId)
      // The file page it is drawn from (Seam 2): a sheet's file in a project.
      const content = await target.contentOf(pageId)
      const filePages = await content.reader.pages()
      const scale = pageScaleOf(document, pageId)
      // The page's real document: a Sheets tab's page is its sheet file's, which is what an
      // underlay stores and reads its bytes from; never the tab.
      const realId = targetDocumentIdOf(target, pageId)
      const own = realId === document.documentId
      const real = own ? null : target.store?.indexDocumentOf(targetRefOf(target, pageId))
      return {
        documentId: realId,
        fileName: real?.source.fileName ?? document.source.fileName,
        pageId,
        number: own ? document.pages.indexOf(shown) + 1 : content.sourceIndex + 1,
        label: shown.label,
        filePage: content.sourceIndex + 1,
        widthPt: shown.widthMm / MM_PER_POINT,
        heightPt: shown.heightMm / MM_PER_POINT,
        rotation: normalizeRotation(filePages[content.sourceIndex]?.rotation ?? 0),
        ...(scale ? { scaleRatio: scale.ratio } : {}),
      }
    },
    async fileBytes(host, documentId, pageId) {
      const target = await reader.target(host, documentId)
      if ('refusal' in target) throw new Error(target.refusal)
      // A single PDF draws every page from its one drawn file; a page with no file of its own in
      // the document (a project's sheet) from its own file (`pageFileOf`, the sheet storage).
      pageIn(target.document, pageId)
      const { drawingCopyBytes } = await import('../import/drawing-copy')
      const file =
        (hasOwnFile(target.document)
          ? await drawingCopyBytes({ document: target.document, bytesOf: bytes })
          : null) ??
        (await targetPageFile(target, pageId)
          ?.bytes()
          .catch(() => null))
      if (!file) throw new Error(PDF_FILE_NOT_AVAILABLE)
      return file
    },
    async describeSource(host, source) {
      const target = await reader.target(host, source.documentId)
      if ('refusal' in target) return target
      const set = source.setId ? await sets(source.setId).catch(() => null) : null
      // A page of the register is revised when a newer revision of its sheet is current.
      const sheets = set?.sheets ?? (await reader.registerOf?.(source.documentId))?.sheets
      const info = describeDrawingSource(target.document, source, set, sheets)
      return followedSourceInfo(info, (documentId) => reader.target(host, documentId))
    },
    async gridCrossings(host, request) {
      const found = await targetPage(host, request.documentId, request.page)
      if ('refusal' in found) return found
      return sheetGridCrossings(found.target, found.pageId, request.names, request.view)
    },
  }
}
