/**
 * The records of one revision of a register sheet (docs/tasks/project-sheets-limits; `SG-14` item
 * 6): what an earlier revision shows wherever it is opened, in the Versions view and the revision
 * stack (`revision-stack.ts`) as outside the tab (a board clip pinned to Rev 1, an underlay, an
 * agent read: `sheet-file-records.ts`).
 *
 * - **Superseded with a snapshot** (`readRevisionSnapshot`; written once alignment has run,
 *   `revisions/job.ts`): the sheet's records as they were when the revision was superseded, on that
 *   revision's pages, upgraded (`revisionSnapshotContent`) and settled against the project setup as
 *   a view reads stored records. An unreadable snapshot counts as none, and stays as it is stored.
 * - **Otherwise** (the current revision, or one superseded before alignment ran): the records the
 *   store's view holds on its pages.
 */
import type { SheetRecords } from '../../persistence/project-sheet-storage'
import type { PdfCalibration } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import type { PdfMarkupGroup } from '../model/group'
import type { PdfMarkup } from '../model/markup'
import { readSheetRecords, settleSheetRecords } from '../store/project-content'
import type { ProjectSheetContent, ProjectSheetSetup } from '../store/project-types'

/** The page records of a revision. */
export interface RevisionPageRecords {
  markups: PdfMarkup[]
  groups: PdfMarkupGroup[]
  calibrations: PdfCalibration[]
}

/**
 * A stored snapshot's content, upgraded from the PDF schema it was written in; null when there is
 * none or it cannot be read (written by a newer version, or a step refuses it), which counts as none.
 */
export function revisionSnapshotContent(snapshot: SheetRecords | null): ProjectSheetContent | null {
  if (!snapshot) return null
  const read = readSheetRecords(snapshot)
  return read.ok ? read.content : null
}

/**
 * The records of a revision whose pages `onPage` names (by a record's `pageId`): `snapshot`'s
 * (`revisionSnapshotContent`) settled against `setup` when given (a superseded revision's), else
 * `view`'s (see the file comment).
 */
export function revisionPageRecords(
  view: Pick<PdfDocument, 'records'>,
  setup: ProjectSheetSetup,
  snapshot: ProjectSheetContent | null,
  onPage: (pageId: string) => boolean,
): RevisionPageRecords {
  const source: RevisionPageRecords = snapshot ? settleSheetRecords(setup, snapshot) : view.records
  const on = (record: { pageId: string }) => onPage(record.pageId)
  return {
    markups: source.markups.filter(on),
    groups: source.groups.filter(on),
    calibrations: source.calibrations.filter(on),
  }
}
