/**
 * The project edit of a volume split and its inverse. Pure: no library, no files.
 *
 * - **Split** (`applyVolumeSplit`): the new files' members take the volume's place in the project's
 *   order and its folder (and its own phase), in group order, each with the discipline of its group
 *   (never guessed again), `disciplines` only when its pages name two or more, and
 *   `splitFrom: { documentId: <volume>, sourceIndexes }`. The volume's member stays where it was
 *   with `role: 'source'`: kept in the project, left out of every visible list.
 * - **Undo** (`undoVolumeSplit`): the members split from the volume leave the project (the caller
 *   sends their documents to Trash) and the volume is a member again.
 */
import {
  type ProjectDocument,
  type ProjectMember,
  projectMemberKind,
  reviseProjectDocument,
} from '../../persistence/project-document'
import { type SetDiscipline, sheetNumberDiscipline } from '../../persistence/set-disciplines'

/** One new file of the split, as the project lists it. */
export interface VolumeSplitFile {
  /** The new PDF document (imported from the written file). */
  documentId: string
  /** The member's file name: "Vol 2 – Mechanical.pdf". */
  fileName: string
  /** The group's discipline (`VolumeSplitGroup.discipline`, or the review's choice). */
  discipline: SetDiscipline
  /** The disciplines of the file's sheets (`groupDisciplines`); saved only with two or more. */
  disciplines?: readonly SetDiscipline[]
  /** The volume's pages in this file, 0-based source indexes, in the file's order. */
  sourceIndexes: readonly number[]
}

/** "Split Vol 2 into 5 files": the project step's label, and the toast's. */
export const volumeSplitLabel = (volumeName: string, files: number) =>
  `Split ${volumeName} into ${files} ${files === 1 ? 'file' : 'files'}`

/** "Undo split of Vol 2". */
export const volumeSplitUndoLabel = (volumeName: string) => `Undo split of ${volumeName}`

/**
 * The disciplines of a group's sheets for its member's `disciplines`: the group's own first, then
 * the others of its sheet numbers (a stray A-501 in Electrical) by count; empty unless two or more
 * (the member then saves none).
 */
export function groupDisciplines(
  discipline: SetDiscipline,
  sheetNumbers: readonly (string | null | undefined)[],
): SetDiscipline[] {
  const counts = new Map<SetDiscipline, number>()
  for (const sheet of sheetNumbers) {
    const found = sheet ? sheetNumberDiscipline(sheet) : null
    if (found && found !== discipline) counts.set(found, (counts.get(found) ?? 0) + 1)
  }
  if (!counts.size) return []
  return [discipline, ...[...counts].sort((a, b) => b[1] - a[1]).map(([each]) => each)]
}

/** Why the volume of `volumeId` cannot be split in `project`, or null. */
export function volumeSplitRefusal(project: ProjectDocument, volumeId: string): string | null {
  const member = project.members.find((item) => item.documentId === volumeId)
  if (!member) return 'This PDF is not in the project.'
  if (projectMemberKind(member) !== 'pdf') return 'Only a PDF can be split.'
  if (member.role === 'source') return 'This PDF is already split.'
  if (member.role === 'reference')
    return 'This PDF belongs to another project. Split it in its own project.'
  return null
}

/**
 * `project` with `volumeId` split into `files` (see the file comment), or the refusal: the volume
 * is not a PDF member of its own, is already split, or a file is the volume or already a member.
 */
export function applyVolumeSplit(
  project: ProjectDocument,
  volumeId: string,
  files: readonly VolumeSplitFile[],
): ProjectDocument | string {
  const refusal = volumeSplitRefusal(project, volumeId)
  if (refusal) return refusal
  if (!files.length) return 'A split needs at least one file.'
  const present = new Set(project.members.map((member) => member.documentId))
  const ids = new Set<string>()
  for (const file of files) {
    if (file.documentId === volumeId || file.documentId === project.documentId)
      return 'A file of the split is the PDF itself.'
    if (present.has(file.documentId) || ids.has(file.documentId))
      return 'A file of the split is already in the project.'
    if (!file.sourceIndexes.length) return 'A file of the split has no page.'
    ids.add(file.documentId)
  }
  const at = project.members.findIndex((member) => member.documentId === volumeId)
  const volume = project.members[at]!
  const members: ProjectMember[] = files.map((file) => {
    const disciplines = file.disciplines?.length
      ? [...new Set([file.discipline, ...file.disciplines])]
      : []
    return {
      documentId: file.documentId,
      fileName: file.fileName,
      discipline: file.discipline,
      ...(disciplines.length > 1 && { disciplines }),
      ...(volume.phase && { phase: volume.phase }),
      ...(volume.folderId !== undefined && { folderId: volume.folderId }),
      splitFrom: { documentId: volumeId, sourceIndexes: [...file.sourceIndexes] },
    }
  })
  return reviseProjectDocument(project, (draft) => {
    draft.members[at] = { ...draft.members[at]!, role: 'source' }
    draft.members.splice(at, 0, ...members)
  })
}

/** The members split from `volumeId` (in project order). */
export const splitMembersOf = (project: ProjectDocument, volumeId: string): ProjectMember[] =>
  project.members.filter((member) => member.splitFrom?.documentId === volumeId)

/**
 * `project` with the split of `volumeId` undone (see the file comment) and the documents of the
 * members it took out (for Trash); the refusal when the volume is not a split source here.
 */
export function undoVolumeSplit(
  project: ProjectDocument,
  volumeId: string,
): { project: ProjectDocument; removedIds: string[] } | string {
  const volume = project.members.find((member) => member.documentId === volumeId)
  if (!volume || volume.role !== 'source') return 'This PDF is not split in the project.'
  const removedIds = splitMembersOf(project, volumeId).map((member) => member.documentId)
  const removed = new Set(removedIds)
  const next = reviseProjectDocument(project, (draft) => {
    draft.members = draft.members.filter((member) => !removed.has(member.documentId))
    const restored = draft.members.find((member) => member.documentId === volumeId)!
    delete restored.role
  })
  return { project: next, removedIds }
}

/** Page numbers as ranges: "4–61", "1–3, 90" (sorted, each once). */
export function pageRangesText(numbers: readonly number[]): string {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b)
  const ranges: string[] = []
  for (let i = 0; i < sorted.length; ) {
    let j = i
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++
    ranges.push(i === j ? String(sorted[i]) : `${sorted[i]}–${sorted[j]}`)
    i = j + 1
  }
  return ranges.join(', ')
}

/**
 * A split member's source as its Info reads it: "Vol 2 (pages 4–61)", the pages being the
 * volume's page numbers from 1 (its source indexes), in ranges.
 */
export function splitFromText(sourceName: string, sourceIndexes: readonly number[]): string {
  const word = sourceIndexes.length === 1 ? 'page' : 'pages'
  return `${sourceName} (${word} ${pageRangesText(sourceIndexes.map((index) => index + 1))})`
}
