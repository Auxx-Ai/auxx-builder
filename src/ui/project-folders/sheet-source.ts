/**
 * A sheet's source file: the PDF in a bound folder that its current revision came from, for the
 * Inspector's Page section on a project sheet (`SheetSourceRow`). Found by the source records'
 * `revisions[].sheetId` and the revision's document id; named by the folder ("Received") and the
 * path inside it (`Received/Addendum 2/A2.1.pdf`). On this computer's binding (or one following the
 * record's hint) it can be shown in its folder; elsewhere, and on the web, only the path is shown
 * (PF13).
 *
 * Pure.
 */
import type { ProjectDocument } from '../../persistence/project-document'
import { isSourceOf, type ProjectSourceFile } from '../../persistence/project-sources'
import type { ProjectFolderStatus } from '../../platform/project-folders'
import { folderKeyOf } from './new-in-folder'

/** Which sheet revision: the register sheet and its revision's document. */
export interface SheetRevisionKey {
  sheetId: string
  documentId: string
}

/** What the Inspector shows of a sheet's source file. */
export interface SheetSourceView {
  record: ProjectSourceFile
  /** "Received/Addendum 2/A2.1.pdf" (the folder's name, when known, then the path inside it). */
  path: string
  /** PF9: the file is no longer in its folder (`removedAt`). */
  removed: boolean
  /** PF9: the path inside the folder it had before it moved, folder name first when known. */
  movedFrom?: string
  /** Bound on this computer and there: what Show in folder reveals. */
  reveal?: { folderId: string; relativePath: string }
}

/**
 * The record `revision` came from in `project`: one naming that sheet and revision; null when
 * none does (the revision was not taken in from a folder).
 */
export function sheetSourceRecord(
  project: Pick<ProjectDocument, 'sourceFiles'>,
  revision: SheetRevisionKey,
): ProjectSourceFile | null {
  return (
    project.sourceFiles?.find((record) =>
      record.revisions?.some(
        (each) => each.sheetId === revision.sheetId && each.documentId === revision.documentId,
      ),
    ) ?? null
  )
}

/**
 * The source file view of `revision` (see the file comment); `statuses` are this computer's bound
 * folders of the project (empty on the web or a computer without the binding).
 */
export function sheetSourceView(
  project: Pick<ProjectDocument, 'sourceFiles' | 'folderHints'>,
  revision: SheetRevisionKey,
  statuses: readonly ProjectFolderStatus[],
): SheetSourceView | null {
  const record = sheetSourceRecord(project, revision)
  if (!record) return null
  const bound = statuses.find((status) => isSourceOf(record, folderKeyOf(status)))
  const folderName =
    bound?.binding.name ??
    project.folderHints?.find((hint) => hint.id === record.folderHintId)?.name
  const named = (relativePath: string) =>
    folderName ? `${folderName}/${relativePath}` : relativePath
  const removed = !!record.removedAt
  return {
    record,
    path: named(record.relativePath),
    removed,
    ...(record.movedFrom ? { movedFrom: named(record.movedFrom) } : {}),
    ...(bound && !removed
      ? { reveal: { folderId: bound.binding.folderId, relativePath: record.relativePath } }
      : {}),
  }
}
