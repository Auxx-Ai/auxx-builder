/**
 * A document of sheet pages over one file (docs/tasks/project-sheets-limits): what Export as PDF
 * from a project (`project/project-export.ts`) writes, and what the project store's
 * `pageDocumentOf` gives Snapshot. Pages are the view's, placed at their index in the file and
 * without links to earlier versions (no earlier version is in the document); the records are the
 * setup's with the given sheets' markups, groups and calibrations. No pdf-lib.
 */
import { guideStateOutsideProject } from '../../guides/project-state'
import { PDF_SCHEMA_VERSION, type PdfDocument, type PdfPage } from '../model/document'
import type { PdfCalibration } from '../model/calibration'
import type { PdfMarkupGroup } from '../model/group'
import { withoutImported } from '../model/imported'
import type { PdfMarkup } from '../model/markup'
import { validatePdfDocument } from '../model/validation'
import type { ProjectSheetSetup } from './project-types'
import { withoutSessionRulers } from './project-session-guides'

/** One sheet's records, as a sheet document takes them. */
export interface SheetRecordSet {
  markups: PdfMarkup[]
  groups: PdfMarkupGroup[]
  calibrations: PdfCalibration[]
}

/** A view page as a sheet document's page: at `sourceIndex`, with no earlier-version links. */
export function sheetDocumentPage(viewPage: PdfPage, sourceIndex: number): PdfPage {
  // The ruler settings of a project view's page are session aids, never written out.
  const { previousVersionId: _p, supersededBy: _s, ...entry } = withoutSessionRulers(viewPage)
  return { ...entry, sourceIndex }
}

/** A PDF document of `pages` over a source, with the setup and records (validated; throws). */
export function sheetDocument(input: {
  documentId: string
  name: string
  revisionId: string
  source: PdfDocument['source']
  pages: PdfPage[]
  setup: ProjectSheetSetup
  records: SheetRecordSet
}): PdfDocument {
  const { setup } = input
  // The file is not a project: its guide state lists no guides (`guideStateOutsideProject`).
  const { guides: projectGuides, ...setupRecords } = setup.records
  const guides = guideStateOutsideProject(projectGuides)
  const document: PdfDocument = {
    documentId: input.documentId,
    name: input.name,
    kind: 'pdf',
    pdfSchemaVersion: PDF_SCHEMA_VERSION,
    revisionId: input.revisionId,
    parentRevisionId: null,
    source: input.source,
    pages: input.pages,
    records: {
      ...setupRecords,
      ...(guides && { guides }),
      // An imported annotation reference names an object of the file the records were imported
      // from (a received volume, a library PDF), not of the sheet file.
      markups: input.records.markups.map(withoutImported),
      groups: input.records.groups,
      calibrations: input.records.calibrations,
    },
    markupStatuses: setup.markupStatuses,
    layers: setup.layers,
    ...(setup.colorPalettes ? { colorPalettes: setup.colorPalettes } : {}),
  }
  const errors = validatePdfDocument(document)
  if (errors.length) throw new Error(`The export could not be written: ${errors.join(' ')}`)
  return document
}
