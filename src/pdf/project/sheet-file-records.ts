/**
 * The records of a sheet file read outside the project's Sheets tab (README "Boards and links":
 * board clips, Open beside and underlays of an `sf-` document drew no markups or scale). A sheet's
 * records live in the project's sheet storage by register sheet (`SheetRecords`), on the pages of
 * its revisions' sheet files; the project store settles them under the project's setup
 * (`buildProjectView`). So the records of file `sha256` are those of the project store's view of
 * the sheets it is a revision of (`viewOf(refs)`): the open tab's store when the project has one in
 * this page (its unsaved edits too), else a headless store over the storage, read only. Records on
 * other pages (a later revision's, where the file is an earlier one) are left out. An earlier
 * revision's records are its snapshot's when alignment has written one (`revision-records.ts`).
 */
import type { ProjectDocument } from '../../persistence/project-document'
import type { ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import { sheetFileDocumentId } from '../../persistence/sheet-file-ref'
import type { PdfDocument } from '../model/document'
import type { PageRef } from '../store/types'
import { revisionPageRecords, revisionSnapshotContent } from '../revisions/revision-records'
import { readRevisionSnapshot } from '../revisions/snapshot'
import { setupOfView } from '../store/project-setup'
import { headlessProjectStore, openProjectStore } from './auto-links'

/** What a sheet file document takes from its project: its records, statuses and layers. */
export type SheetFileRecords = Pick<PdfDocument, 'records' | 'markupStatuses' | 'layers'>

/** The read-only store's edit of the project: refused, nothing is written. */
const READ_ONLY = async () => ({ ok: false as const, reason: 'Read only.' })

/**
 * The records of sheet file `sha256` (see the file comment) in `project`, or null when no
 * register sheet has a revision in it or no store can be read.
 */
export async function sheetFileRecords(
  project: ProjectDocument,
  sha256: string,
  storage: ProjectSheetStorage | null,
): Promise<SheetFileRecords | null> {
  const refs: PageRef[] = []
  // The superseded revisions in the file (`sheetId`, `pageId`): their snapshot's records (L6).
  const superseded: { sheetId: string; pageId: string }[] = []
  for (const sheet of project.sheets ?? [])
    sheet.revisions.forEach((revision, index) => {
      if (revision.sha256 !== sha256) return
      refs.push({
        sheetId: sheet.id,
        documentId: revision.documentId,
        pageId: revision.pageId,
      })
      if (index < sheet.revisions.length - 1)
        superseded.push({ sheetId: sheet.id, pageId: revision.pageId })
    })
  if (!refs.length) return null
  const store =
    openProjectStore(project.documentId) ??
    (storage ? headlessProjectStore(project, { storage, editProject: READ_ONLY }) : null)
  if (!store) return null
  await store.ready
  await store.load(refs)
  const view = store.viewOf(refs)
  // The file's pages (every page of a spec section's file): `sf-<sha256>-p<n>`.
  const prefix = `${sheetFileDocumentId(sha256)}-`
  const onFile = (pageId: string) => pageId.startsWith(prefix)
  // L6: an earlier revision shows its markups as they were when it was superseded (its snapshot,
  // once alignment has run), else the records still on its pages. (A file that is still a sheet's
  // current revision shows the view's records.)
  const snapshots =
    storage && superseded.length === refs.length
      ? await Promise.all(
          superseded.map(({ sheetId, pageId }) =>
            readRevisionSnapshot(storage, project.documentId, sheetId, pageId).then(
              revisionSnapshotContent,
              () => null,
            ),
          ),
        )
      : []
  const snapshot = snapshots.find((read) => !!read) ?? null
  const own = revisionPageRecords(view, setupOfView(view), snapshot, onFile)
  return {
    records: { ...view.records, ...own },
    markupStatuses: view.markupStatuses,
    layers: view.layers,
  }
}
