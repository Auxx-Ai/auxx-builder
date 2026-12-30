import type { ProjectDocument } from '../../persistence/project-document'
import type { SetDiscipline } from '../../persistence/set-disciplines'
import type { LibraryStore } from '../../platform/platform'
import type { PdfDocument } from '../model/document'
import {
  applyVolumeSplit,
  undoVolumeSplit,
  type VolumeSplitFile,
  volumeSplitLabel,
  volumeSplitRefusal,
  volumeSplitUndoLabel,
} from './apply'
import { volumeHasWork } from './detect'
import { canSplitOnWeb, splitPdfFile, VOLUME_SPLIT_WEB_SIZE_REASON } from './write'

/** The refusal of a volume with work (VS5, `blocked: 'work'`). */
export const VOLUME_SPLIT_WORK_REASON =
  'Split is not available yet for a PDF with markups or takeoff.'
/** The refusal of a volume whose file is not in this browser's storage. */
const VOLUME_SPLIT_MISSING_FILE_REASON =
  'The file of this PDF is not in this browser’s storage, so it cannot be split.'

/** One file to write: a group as the review leaves it. */
export interface VolumeSplitFileSpec {
  /** "Vol 2 – Mechanical": the file is "Vol 2 – Mechanical.pdf". */
  name: string
  discipline: SetDiscipline
  /** Saved as the member's `disciplines` with two or more (`groupDisciplines`). */
  disciplines?: readonly SetDiscipline[]
  /** The volume's pages, by id, in the file's order. */
  pageIds: readonly string[]
}

/** Where a run is. */
export interface VolumeSplitProgress {
  stage: 'writing' | 'importing' | 'saving'
  /** Files done of `total` in this stage. */
  done: number
  total: number
}

/** What a run needs from the app. */
export interface VolumeSplitDeps {
  /** The project's steps (the shared `SetEditor` of the library). */
  editor: {
    read(id: string): Promise<ProjectDocument>
    edit(
      id: string,
      label: string,
      change: (set: ProjectDocument) => ProjectDocument | string,
      options?: { dryRun?: boolean },
    ): Promise<{ ok: true } | { ok: false; reason: string }>
  }
  /** Trash for the files of a cancelled, refused or undone split. */
  library: Pick<LibraryStore, 'trash' | 'documentRevisions'>
  /** The volume's file (the source, `source.assetId`); null when it is missing. */
  fileBytes(document: PdfDocument): Promise<Uint8Array | null>
  /** Copies a written file into the library (`pdfLibraryImporter`'s importer). */
  importPdf(fileName: string, bytes: Uint8Array): Promise<{ documentId: string; reused: boolean }>
  /** The desktop app (`capabilities.userFiles`): no size limit (VS13). */
  desktop: boolean
}

export interface VolumeSplitRequest {
  /** The project holding the volume (its home). */
  setId: string
  volume: PdfDocument
  files: readonly VolumeSplitFileSpec[]
  /** Only checks and returns what would be done: nothing is written. */
  dryRun?: boolean
  signal?: AbortSignal
  onProgress?: (progress: VolumeSplitProgress) => void
}

export type VolumeSplitOutcome =
  | {
      ok: true
      /** "Split Vol 2 into 5 files". */
      label: string
      /** The members as added (with `dryRun`, their document ids are empty). */
      files: VolumeSplitFile[]
      dryRun?: true
    }
  | { ok: false; reason: string; cancelled?: true }

/** The volume's name as labels read it: "Vol 2". */
export const volumeNameOf = (document: Pick<PdfDocument, 'name'>) =>
  document.name.replace(/\.pdf$/i, '').trim() || document.name

/** A group's name as a file name: no path separators or control characters, ".pdf" added. */
export function volumeSplitFileName(name: string): string {
  const clean = name
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are removed.
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.pdf$/i, '')
  return `${clean || 'Untitled'}.pdf`
}

/**
 * Why `volume` cannot be split here before anything is read (the dialog's refusals): too large for
 * the web (VS13); null when it can be tried.
 */
export function volumeSplitSizeRefusal(volume: PdfDocument, desktop: boolean): string | null {
  return !desktop && !canSplitOnWeb(volume.source.byteLength) ? VOLUME_SPLIT_WEB_SIZE_REASON : null
}

/**
 * The files of `specs` against `volume`'s pages: each page id known and in exactly one file,
 * every page in one, no file empty; the refusal otherwise.
 */
export function volumeSplitFiles(
  volume: PdfDocument,
  specs: readonly VolumeSplitFileSpec[],
): { files: VolumeSplitFile[]; labels: string[][] } | string {
  if (specs.length < 2) return 'A split needs two or more files.'
  const pages = new Map(volume.pages.map((page) => [page.id, page]))
  const seen = new Set<string>()
  const files: VolumeSplitFile[] = []
  const labels: string[][] = []
  for (const spec of specs) {
    if (!spec.pageIds.length) return `${spec.name || 'A file'} has no page.`
    const sourceIndexes: number[] = []
    const fileLabels: string[] = []
    for (const id of spec.pageIds) {
      const page = pages.get(id)
      if (!page) return 'A page of the split is not in this PDF.'
      if (seen.has(id)) return 'A page of the split is in two files.'
      seen.add(id)
      sourceIndexes.push(page.sourceIndex)
      fileLabels.push(page.label)
    }
    files.push({
      documentId: '',
      fileName: volumeSplitFileName(spec.name),
      discipline: spec.discipline,
      ...(spec.disciplines?.length ? { disciplines: [...spec.disciplines] } : {}),
      sourceIndexes,
    })
    labels.push(fileLabels)
  }
  if (seen.size !== volume.pages.length) return 'Every page of the PDF must be in one file.'
  return { files, labels }
}

const isAbort = (error: unknown) => error instanceof Error && error.name === 'AbortError'
const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback
const CANCELLED = {
  ok: false as const,
  reason: 'The split was canceled.',
  cancelled: true as const,
}

/** Sends documents `ids` to Trash, quietly (a document gone already is fine). */
export async function trashDocuments(
  library: Pick<LibraryStore, 'trash' | 'documentRevisions'>,
  ids: readonly string[],
): Promise<void> {
  if (!ids.length) return
  const revisions = await library.documentRevisions().catch(() => ({}) as Record<string, string>)
  await Promise.all(
    ids.map(async (id) => {
      const revision = revisions[id]
      if (revision) await library.trash(id, revision).catch(() => {})
    }),
  )
}

/** Splits the volume (see the file comment). */
export async function runVolumeSplit(
  deps: VolumeSplitDeps,
  request: VolumeSplitRequest,
): Promise<VolumeSplitOutcome> {
  const { volume, setId, signal, onProgress } = request
  const planned = volumeSplitFiles(volume, request.files)
  if (typeof planned === 'string') return { ok: false, reason: planned }
  const size = volumeSplitSizeRefusal(volume, deps.desktop)
  if (size) return { ok: false, reason: size }
  let project: ProjectDocument
  try {
    project = await deps.editor.read(setId)
  } catch (error) {
    return { ok: false, reason: messageOf(error, 'The project could not be read.') }
  }
  const refusal = volumeSplitRefusal(project, volume.documentId)
  if (refusal) return { ok: false, reason: refusal }
  if (volumeHasWork(volume, project)) return { ok: false, reason: VOLUME_SPLIT_WORK_REASON }
  const label = volumeSplitLabel(volumeNameOf(volume), planned.files.length)
  if (request.dryRun) return { ok: true, label, files: planned.files, dryRun: true }

  if (signal?.aborted) return CANCELLED
  const bytes = await deps.fileBytes(volume).catch(() => null)
  if (!bytes) return { ok: false, reason: VOLUME_SPLIT_MISSING_FILE_REASON }
  let written: Uint8Array[]
  try {
    const total = planned.files.length
    onProgress?.({ stage: 'writing', done: 0, total })
    written = await splitPdfFile(
      bytes,
      planned.files.map((file, i) => ({
        sourceIndexes: file.sourceIndexes,
        title: file.fileName.replace(/\.pdf$/i, ''),
        labels: planned.labels[i]!,
      })),
      {
        ...(signal && { signal }),
        onProgress: (done) => onProgress?.({ stage: 'writing', done, total }),
      },
    )
  } catch (error) {
    if (isAbort(error)) return CANCELLED
    return { ok: false, reason: messageOf(error, 'The PDF could not be split.') }
  }

  // Imported one at a time; whatever was made goes to Trash again when the run stops.
  const made: string[] = []
  const files: VolumeSplitFile[] = []
  const undoImports = () => trashDocuments(deps.library, made)
  try {
    for (const [i, file] of planned.files.entries()) {
      if (signal?.aborted) {
        await undoImports()
        return CANCELLED
      }
      onProgress?.({ stage: 'importing', done: i, total: planned.files.length })
      const imported = await deps.importPdf(file.fileName, written[i]!)
      if (!imported.reused) made.push(imported.documentId)
      files.push({ ...file, documentId: imported.documentId })
    }
  } catch (error) {
    await undoImports()
    return { ok: false, reason: messageOf(error, 'A file of the split could not be added.') }
  }
  if (signal?.aborted) {
    await undoImports()
    return CANCELLED
  }

  onProgress?.({ stage: 'saving', done: 0, total: 1 })
  const done = await deps.editor.edit(setId, label, (current) =>
    volumeHasWork(volume, current)
      ? VOLUME_SPLIT_WORK_REASON
      : applyVolumeSplit(current, volume.documentId, files),
  )
  if (!done.ok) {
    await undoImports()
    return { ok: false, reason: done.reason }
  }
  return { ok: true, label, files }
}

/**
 * Undoes the split of `volumeId` in project `setId` (the toast's Undo): one project step, then the
 * split files' documents go to Trash. Resolves to the refusal, or null.
 */
export async function undoVolumeSplitRun(
  deps: Pick<VolumeSplitDeps, 'editor' | 'library'>,
  setId: string,
  volumeId: string,
  volumeName: string,
): Promise<string | null> {
  let removed: string[] = []
  const done = await deps.editor.edit(setId, volumeSplitUndoLabel(volumeName), (current) => {
    const undone = undoVolumeSplit(current, volumeId)
    if (typeof undone === 'string') return undone
    removed = undone.removedIds
    return undone.project
  })
  if (!done.ok) return done.reason
  await trashDocuments(deps.library, removed)
  return null
}
