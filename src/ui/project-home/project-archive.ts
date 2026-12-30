/**
 * Project archives from the app: Export project archive… and Import project archive… over
 * `DocumentFileHost` (desktop only: the `.auxx` format 11 with every sheet file, streamed in the
 * main process), each with a result toast. Hidden on the web, where the host has no archives
 * (`projectArchivesAvailable`). Used by project Home, the Sheets grid, the library and (re-exported
 * by `src/pdf/project/mode-ui.tsx`) the PDF app.
 */
import type {
  DocumentFileHost,
  ProjectArchiveExportResult,
  ProjectArchiveImportResult,
} from '../../platform/platform'
import { toast } from '../components/sonner'

type ArchiveHost = Pick<DocumentFileHost, 'exportProjectArchive' | 'importProjectArchive'>

/** Whether the platform writes and reads project archives (the desktop app). */
export const projectArchivesAvailable = (documentFiles: ArchiveHost | null | undefined): boolean =>
  !!documentFiles?.exportProjectArchive && !!documentFiles.importProjectArchive

const sheets = (count: number) => `${count} ${count === 1 ? 'sheet' : 'sheets'}`
const missingText = (count: number) =>
  `${count} sheet ${count === 1 ? 'file was' : 'files were'} missing`

const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback

/** The result line of an export: "Exported the project with 12 sheets." (+ what was missing). */
export function archiveExportText(result: Pick<ProjectArchiveExportResult, 'sheets' | 'missing'>): {
  level: 'success' | 'warning'
  text: string
} {
  const text = `Exported the project with ${sheets(result.sheets)}.`
  return result.missing.length
    ? { level: 'warning', text: `${text} ${missingText(result.missing.length)} and left out.` }
    : { level: 'success', text }
}

/** The result line of an import: "Imported the project with 12 sheets." (+ missing, kept records). */
export function archiveImportText(
  result: Pick<ProjectArchiveImportResult, 'sheets' | 'missing' | 'conflicts'>,
): { level: 'success' | 'warning'; text: string } {
  const parts = [`Imported the project with ${sheets(result.sheets)}.`]
  if (result.missing.length) parts.push(`${missingText(result.missing.length)} from the archive.`)
  if (result.conflicts.length)
    parts.push(`${sheets(result.conflicts.length)} had markups already and kept them.`)
  return { level: parts.length > 1 ? 'warning' : 'success', text: parts.join(' ') }
}

const DOWNLOADING = 'project-archive-downloading'

const show = ({ level, text }: { level: 'success' | 'warning'; text: string }) =>
  level === 'success' ? toast.success(text) : toast.warning(text)

/**
 * Export project archive…: `flush` first (the open project tab's store), then the Save dialog and
 * the streamed write; a toast with what was written. Never rejects.
 */
export async function exportProjectArchive(input: {
  documentFiles: ArchiveHost | null | undefined
  projectId: string
  flush?: () => Promise<unknown>
}): Promise<void> {
  const host = input.documentFiles
  if (!host?.exportProjectArchive) {
    toast.error('Project archives are written by the desktop app.')
    return
  }
  try {
    await input.flush?.()
    const result = await host.exportProjectArchive(input.projectId, {
      onDownloading: (done, total) =>
        toast.loading(`Downloading sheets for the archive, ${done} of ${total}…`, {
          id: DOWNLOADING,
          duration: Number.POSITIVE_INFINITY,
        }),
    })
    toast.dismiss(DOWNLOADING)
    if (result) show(archiveExportText(result))
  } catch (error) {
    toast.dismiss(DOWNLOADING)
    toast.error(messageOf(error, 'The project archive could not be written.'))
  }
}

/**
 * Import project archive…: `path`, else the Open dialog's; a toast with what was read, then
 * `onImported` with the project's id (its own, or a new one for a copy). Never rejects.
 */
export async function importProjectArchive(input: {
  documentFiles: ArchiveHost | null | undefined
  path?: string
  onImported?(projectId: string): void
}): Promise<void> {
  const host = input.documentFiles
  if (!host?.importProjectArchive) {
    toast.error('Project archives are read by the desktop app.')
    return
  }
  const id = 'project-archive-import'
  try {
    toast.loading('Importing the project archive…', { id, duration: Number.POSITIVE_INFINITY })
    const result = await host.importProjectArchive(input.path)
    toast.dismiss(id)
    if (!result) return
    show(archiveImportText(result))
    input.onImported?.(result.id)
  } catch (error) {
    toast.dismiss(id)
    toast.error(messageOf(error, 'The project archive could not be read.'))
  }
}
