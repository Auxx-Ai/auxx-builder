/**
 * The drawing index as a Set's findings read it ("a finding whose derived entry is gone after a
 * re-run is marked detached and shown for review"): a `FindingIndex`
 * (`src/persistence/set-findings.ts`) over the derived store, giving a page's current entries of
 * one kind (views, tables, tags, callouts, the sheet, and from `DI-3` shapes and spot elevations)
 * with their boxes in PDF points. A page whose entry of that pass is missing or of another pass
 * version gives null: nothing is said about findings on it until it is indexed again. A page no
 * longer in its document gives `'page-gone'`, which attachment reads as orphaned; a document that
 * cannot be read gives null. So does an entry that is not of this document's reading, as the
 * readers check it: the page's sheet entry of another page order of the same file (`sheetContext`),
 * views and tables of another sheet reading (`viewsBasis`, `tablesBasis`). Callouts are the raw
 * candidates resolved when read against the document's sheet numbers, page labels and set's sheets
 * as last read.
 */
import type { PdfBox } from '../../integrations/pdf'
import type { DrawingIndexStore } from '../../persistence/drawing-index-store'
import type { FindingBox, FindingIndex, IndexedEntryBox } from '../../persistence/set-findings'
import type { PdfDocument } from '../model/document'
import { boxOfPoints } from '../drawing/frame'
import type { SheetIndex } from '../drawing/title-block'
import {
  type CalloutsEntry,
  calloutTargets,
  documentTargetKeys,
  knownSetCalloutKeys,
  resolveCallouts,
} from './callout-resolver'
import {
  type IndexPass,
  documentSheetContext,
  PASS_VERSIONS,
  sheetIndexOf,
  tablesBasis,
  viewsBasis,
  sheetEntryId,
  type SheetEntry,
  type ShapesEntry,
  type SpotsEntry,
  type TablesEntry,
  type TagsEntry,
  viewEntryId,
  type ViewsEntry,
} from './passes'
import type { RegionsEntry } from './regions-pass'

const PT_PER_MM = 72 / 25.4

const ptBox = (box: PdfBox | null | undefined): FindingBox | null =>
  box
    ? {
        x: box.minX * PT_PER_MM,
        y: box.minY * PT_PER_MM,
        width: (box.maxX - box.minX) * PT_PER_MM,
        height: (box.maxY - box.minY) * PT_PER_MM,
      }
    : null

/** The pass that holds entries of each id kind. */
const PASS_OF_KIND: Readonly<Record<string, IndexPass>> = {
  sheet: 'sheet',
  view: 'views',
  table: 'tables',
  tag: 'tags',
  callout: 'callouts',
  shape: 'shapes',
  spot: 'spots',
  region: 'regions',
  opening: 'regions',
}

/**
 * A `FindingIndex` over `store`: `document(id)` gives a member PDF (null when it cannot be read);
 * `versions` the current pass versions (default `PASS_VERSIONS`; tests change one).
 */
export function storeFindingIndex(
  store: DrawingIndexStore,
  document: (documentId: string) => Promise<PdfDocument | null>,
  versions: Readonly<Record<IndexPass, number>> = PASS_VERSIONS,
): FindingIndex {
  const documents = new Map<string, Promise<PdfDocument | null>>()
  /** Per document: its sheet context, each page's stored sheet entry, its sheet index when whole. */
  const sheetsRead = new Map<string, Promise<DocumentSheets>>()
  const sheetsOf = (pdf: PdfDocument, assetId: string) => {
    let found = sheetsRead.get(pdf.documentId)
    if (!found) {
      found = readSheets(store, pdf, assetId, versions)
      sheetsRead.set(pdf.documentId, found)
    }
    return found
  }
  const documentOf = (id: string) => {
    let found = documents.get(id)
    if (!found) {
      found = document(id).catch(() => null)
      documents.set(id, found)
    }
    return found
  }
  return {
    async entries(documentId, pageId, kind) {
      const pass = PASS_OF_KIND[kind]
      if (!pass) return null
      const pdf = await documentOf(documentId)
      if (!pdf) return null
      const page = pdf.pages.find((item) => item.id === pageId)
      // The document was read and the page is not in it: removed, or the document replaced.
      if (!page) return 'page-gone'
      const assetId = pdf.source?.assetId
      if (!assetId) return null
      const { sourceIndex } = page
      let entry: Awaited<ReturnType<DrawingIndexStore['get']>>
      try {
        entry = await store.get({ assetId, sourceIndex, pass, passVersion: versions[pass] })
      } catch {
        return null
      }
      if (!entry) return null
      const value = entry.value
      // As the readers: an entry made for another reading of the file is not this document's (two
      // documents of one file in another page order share entries by page of the file).
      const sheets = await sheetsOf(pdf, assetId)
      const own = sheets.entries.get(sourceIndex)
      if (own && own.context !== sheets.context) return null
      if (sheets.index) {
        const sheet = sheets.index.sheets[pdf.pages.indexOf(page)]
        if (pass === 'views' && sheet && (value as ViewsEntry).basis !== viewsBasis(sheet))
          return null
        if (pass === 'tables' && sheet && (value as TablesEntry).basis !== tablesBasis(sheet))
          return null
      }
      const out: IndexedEntryBox[] = []
      switch (pass) {
        case 'sheet': {
          const sheet = (value as SheetEntry).sheet
          out.push({ id: sheetEntryId(sourceIndex), box: ptBox(sheet?.titleBlockMm) })
          break
        }
        case 'views':
          for (const view of (value as ViewsEntry).views ?? [])
            out.push({ id: viewEntryId(sourceIndex, view), box: ptBox(view.boxMm) })
          break
        case 'tables': {
          const tables = value as TablesEntry
          for (const [i, table] of (tables.tables ?? []).entries())
            if (tables.ids?.[i]) out.push({ id: tables.ids[i], box: ptBox(table.boxMm) })
          break
        }
        case 'tags':
          for (const tag of (value as TagsEntry).tags ?? [])
            out.push({ id: tag.id, box: ptBox(tag.boxMm) })
          break
        case 'callouts': {
          const candidates = value as CalloutsEntry
          if (!Array.isArray(candidates.lines)) break
          const targets = calloutTargets(
            documentTargetKeys(
              sheets.index,
              pdf.pages.map((item) => item.label),
              knownSetCalloutKeys(documentId),
            ),
          )
          const sheet = sheets.index?.sheets[pdf.pages.indexOf(page)]
          for (const callout of resolveCallouts(candidates, targets, sheet?.titleBlockMm ?? null))
            out.push({ id: callout.id, box: ptBox(callout.boxMm) })
          break
        }
        case 'shapes':
          for (const shape of (value as ShapesEntry).shapes ?? [])
            out.push({ id: shape.id, box: ptBox(shape.boxMm) })
          break
        case 'spots':
          for (const spot of (value as SpotsEntry).spots ?? [])
            out.push({ id: spot.id, box: ptBox(spot.boxMm) })
          break
        case 'regions': {
          const regions = value as RegionsEntry
          if (kind === 'region')
            for (const region of regions.callouts ?? [])
              out.push({ id: region.id, box: ptBox(region.boxMm) })
          else
            for (const opening of regions.openings ?? [])
              out.push({ id: opening.id, box: ptBox(boxOfPoints(opening.outline)) })
          break
        }
        default:
          return null
      }
      return out
    },
  }
}

interface DocumentSheets {
  context: string
  /** The stored sheet entry of each page of the file the document shows. */
  entries: Map<number, SheetEntry>
  /** The document's sheet index, when every page has its entry of this context; else null. */
  index: SheetIndex | null
}

/** The stored sheet entries of `pdf`'s pages, read in one step (see `DocumentSheets`). */
async function readSheets(
  store: DrawingIndexStore,
  pdf: PdfDocument,
  assetId: string,
  versions: Readonly<Record<IndexPass, number>>,
): Promise<DocumentSheets> {
  const entries = new Map<number, SheetEntry>()
  let values: (SheetEntry | undefined)[]
  try {
    values = await store.values<SheetEntry>(
      pdf.pages.map((page) => ({
        assetId,
        sourceIndex: page.sourceIndex,
        pass: 'sheet',
        passVersion: versions.sheet,
      })),
    )
  } catch {
    values = []
  }
  pdf.pages.forEach((page, i) => {
    if (values[i]) entries.set(page.sourceIndex, values[i])
  })
  const context = documentSheetContext(
    pdf,
    assetId,
    pdf.pages.map((page) => entries.get(page.sourceIndex)),
  )
  const whole = pdf.pages.every((page) => entries.get(page.sourceIndex)?.context === context)
  return {
    context,
    entries,
    index: whole
      ? sheetIndexOf(
          pdf.pages.map((page, i) => ({ id: page.id, number: i + 1 })),
          pdf.pages.map((page) => entries.get(page.sourceIndex)!),
        )
      : null,
  }
}
