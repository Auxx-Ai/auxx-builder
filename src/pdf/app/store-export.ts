/**
 * File › Export PDF… saved (docs/tasks/project-sheets-limits): what the tab's store wrote
 * (`SheetStore.exportPdf`) saved as one file, or as one file per sheet into a folder (desktop) or a
 * `.zip` (the web) as Export set saves, and told as the dialog's outcome.
 */
import type { FileHost } from '../../platform/platform'
import type { PdfExportOutcome } from '../export/options'
import type { SheetStoreExportOutcome } from '../store/types'

const PDF_MIME = 'application/pdf'

/** Saves `outcome`'s files (see the file comment); not saved: `cancelled`. */
export async function saveStoreExport(
  files: Pick<FileHost, 'saveFile' | 'saveFolder'>,
  outcome: SheetStoreExportOutcome,
  /** The folder's or `.zip`'s name of several files (the tab's name). */
  setName: string,
): Promise<PdfExportOutcome> {
  if (outcome.status !== 'done') return outcome
  const [first] = outcome.files
  if (!first) return { status: 'failed', message: 'Nothing was exported.' }
  const several = outcome.files.length > 1
  let saved: boolean
  if (several) {
    const { saveExportedSet } = await import('../project/export-set')
    saved = await saveExportedSet(files, setName, outcome.files)
  } else saved = await files.saveFile(first.bytes, first.name, PDF_MIME)
  if (!saved) return { status: 'cancelled' }
  return {
    status: 'done',
    bytes: first.bytes,
    fileName: several ? `${outcome.files.length} PDFs` : first.name,
    pages: outcome.pages,
    ...(outcome.notes.length ? { notes: outcome.notes } : {}),
  }
}
