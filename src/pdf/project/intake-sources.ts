/**
 * The source record intake writes for a PDF taken in from a bound folder: in the register's step
 * (`runIntake`, step 6), so the record lands with the register or not at all, and a resume after
 * the register finds it there. A file all of whose sheets were in the register already
 * (`unchanged`) is still recorded: it was taken in.
 */
import { reviseProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import { putSourceFile } from '../../persistence/project-sources'
import type { IntakeSheetResult } from './intake-register'

/** The bound folder file a volume is, with its SHA-256. */
export interface IntakeSource {
  folderId: string
  folderHintId?: string
  relativePath: string
  size: number
  mtimeMs: number
  sha256: string
}

/**
 * `project` with the source record of `origin`: its revisions are `results` (each once), its issue
 * `issueId` when the project has it (the register named it), else the issue of its first revision
 * (a volume whose sheets were all there already), else none.
 */
export function recordIntakeSource(
  project: ProjectDocument,
  origin: IntakeSource,
  results: readonly IntakeSheetResult[],
  issueId: string,
  options: { now?: Date; newId?: () => string } = {},
): ProjectDocument {
  const revisions: { sheetId: string; documentId: string }[] = []
  for (const result of results)
    if (
      !revisions.some(
        (each) => each.sheetId === result.sheetId && each.documentId === result.documentId,
      )
    )
      revisions.push({ sheetId: result.sheetId, documentId: result.documentId })
  const named = project.issues?.some((issue) => issue.id === issueId)
    ? issueId
    : revisionIssue(project, revisions[0])
  return reviseProjectDocument(
    project,
    (draft) =>
      void putSourceFile(
        draft,
        {
          folder: {
            folderId: origin.folderId,
            ...(origin.folderHintId ? { hintId: origin.folderHintId } : {}),
          },
          relativePath: origin.relativePath,
          size: origin.size,
          mtimeMs: origin.mtimeMs,
          sha256: origin.sha256,
          ...(named ? { issueId: named } : {}),
          revisions,
        },
        options,
      ),
    options.now,
  )
}

/** The issue of the register revision `ref` names, if any. */
function revisionIssue(
  project: ProjectDocument,
  ref: { sheetId: string; documentId: string } | undefined,
): string | undefined {
  if (!ref) return undefined
  const sheet = project.sheets?.find((each) => each.id === ref.sheetId)
  return sheet?.revisions.find((revision) => revision.documentId === ref.documentId)?.issueId
}
