/**
 * The callouts of register sheets as Batch Link reads them on a project's sheets. A project tab's
 * view (`project-view.ts`) is a document of the register's current revisions over a stand-in
 * source, so no index entry is keyed by it: each sheet is read through its own file instead, as the
 * Drawing index's project source does (`projectSheetDocument`: a sheet file's entries by its
 * SHA-256, without opening it), its callouts resolved against the register (`registerCalloutKeys`,
 * the sheet's own file left out), and the readings joined under the view's page ids, which are the
 * revisions' page ids. With the project's sheet store a sheet file's document is the store's
 * (`indexDocumentOf`), the same object its other index reads use. A revision that is a member PDF's
 * page is read through that PDF when a reader of documents is given (`calloutReading` of the PDF,
 * that page kept).
 *
 * One reading for the view, so Batch Link's review (`linksStepReview`) runs on the view as on any
 * PDF: the view holds the sheets' links (earlier runs' and those drawn by hand), and its rows' page
 * ids are the view's.
 */
import { currentRevision, type ProjectSheet } from '../../persistence/project-register'
import { sheetFileOfPage } from '../../persistence/sheet-file-ref'
import type { DrawingView } from '../drawing/views'
import { type CalloutReading, calloutReading } from '../drawing-index/callout-reading'
import type { IndexedCallout } from '../drawing-index/passes'
import { projectSheetDocument } from '../drawing-index/project-source'
import { registerCalloutKeys } from '../drawing-index/register-callouts'
import type { PdfDocument } from '../model/document'
import type { SheetStore } from '../store/types'

export interface SheetsCalloutReadingDeps {
  /** A PDF of the library (a member whose page is a revision); absent: such sheets are not read. */
  document?(documentId: string): Promise<PdfDocument | null>
  /** The project's sheet store: a sheet file is read through its `indexDocumentOf`. */
  store?: Pick<SheetStore, 'indexDocumentOf'>
}

/** The reading of the view's pages (by page id) and the sheet of each page read. */
export interface SheetsCalloutReading {
  reading: CalloutReading
  /** The page id (current revision) of each sheet read, by sheet id. */
  pages: ReadonlyMap<string, string>
}

/**
 * The drawing sheets of `sheets` (all, or those of `sheetIds`) read at their current revisions
 * (see the file comment). A sheet whose callouts are not indexed yet is absent from `callouts`.
 */
export async function sheetsCalloutReading(
  sheets: readonly ProjectSheet[],
  sheetIds: ReadonlySet<string> | null,
  deps: SheetsCalloutReadingDeps = {},
): Promise<SheetsCalloutReading> {
  const sheetNumbers = new Map<string, string>()
  const callouts = new Map<string, readonly IndexedCallout[]>()
  const views = new Map<string, readonly DrawingView[]>()
  const targetViews = new Map<string, readonly DrawingView[]>()
  const pages = new Map<string, string>()
  const members = new Map<string, Promise<CalloutReading | null>>()
  const memberReading = (documentId: string) => {
    let held = members.get(documentId)
    if (!held) {
      held = (async () => {
        const document = await deps.document?.(documentId).catch(() => null)
        return document
          ? calloutReading(document, registerCalloutKeys(sheets, { leaveOut: documentId }))
          : null
      })()
      members.set(documentId, held)
    }
    return held
  }
  for (const sheet of sheets) {
    if (sheet.kind === 'spec' || !sheet.revisions.length) continue
    if (sheetIds && !sheetIds.has(sheet.id)) continue
    const revision = currentRevision(sheet)
    const file = sheetFileOfPage(revision.documentId, revision.pageId)
    let reading: CalloutReading | null
    if (file) {
      const document =
        deps.store?.indexDocumentOf({
          sheetId: sheet.id,
          documentId: revision.documentId,
          pageId: revision.pageId,
        }) ??
        projectSheetDocument({
          sha256: file.sha256,
          number: sheet.number.trim(),
          title: sheet.title?.trim() || null,
          sourceIndex: file.sourceIndex,
        })
      reading = await calloutReading(
        document,
        registerCalloutKeys(sheets, { leaveOut: document.documentId }),
      )
    } else reading = await memberReading(revision.documentId)
    if (!reading) continue
    const pageId = revision.pageId
    pages.set(sheet.id, pageId)
    const number = reading.sheetNumbers.get(pageId)
    if (number) sheetNumbers.set(pageId, number)
    const list = reading.callouts.get(pageId)
    if (list) callouts.set(pageId, list)
    const own = reading.views.get(pageId)
    if (own) views.set(pageId, own)
    for (const [key, found] of reading.targetViews ?? []) targetViews.set(key, found)
  }
  return {
    reading: { sheetNumbers, callouts, views, targetViews, sheets },
    pages,
  }
}
