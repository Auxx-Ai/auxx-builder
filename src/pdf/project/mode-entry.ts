/**
 * The app's entry points for moving between modes, as plain functions the PDF app, project Home and
 * the menus call (no React):
 *
 * - `runProjectExport`: Export as PDF from the project store (`project-export.ts`), saved as one
 *   file (`FileHost.saveFile`), or one file per sheet into a folder (desktop, `saveFolder`) or a
 *   `.zip` (the web), as Export set saves (`saveExportedSet`).
 * - `runAddToProject`: a library PDF (the PDF app's document) added to a project
 *   (`add-to-project.ts`) with the platform's parts, as intake's runner builds them; the PDF itself
 *   is the project's `source` member (no second copy in the library); the project's estimates
 *   reading a member PDF's rows follow them onto the project (`estimateLinkSource().rekeyProjectRows`,
 *   WE12; WE18: an estimate reads a project only). Its records land
 *   with their summaries (`index-saved-records.ts`), or a read with no Sheets tab finds no sheets.
 *
 * pdf-lib (the export, intake) loads on first use.
 */
import type { PdfFontSource } from '../../integrations/pdf/fonts'
import type { AssetStore } from '../../persistence/asset-store'
import { browserDrawingIndexStore } from '../../persistence/drawing-index-store'
import type { ProjectDocument } from '../../persistence/project-document'
import type { ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import { sharedSetEditor } from '../../persistence/set-editor'
import type { FileHost, LibraryStore } from '../../platform/platform'
import { estimateLinkSource } from '../../shell/estimate-link'
import { configureDrawingIndex, drawingIndexStore } from '../drawing-index/cache'
import type { PdfDocument } from '../model/document'
import type { TemplateClashChoice } from '../template/apply'
import type { AddToProjectInput, AddToProjectResult } from './add-to-project'
import type {
  ProjectExportAlignment,
  ProjectExportInput,
  ProjectExportProgress,
  ProjectExportResult,
  ProjectExportSheets,
} from './project-export'

/** The platform's parts an export needs. */
export interface ProjectExportHost {
  files: Pick<FileHost, 'saveFile' | 'saveFolder'>
  storage: Pick<ProjectSheetStorage, 'getSheetFile'>
  fonts: PdfFontSource
  /** The files stamps and images draw (the asset store). */
  assetBytes?: (assetId: string) => Promise<Uint8Array | null>
}

export interface ProjectExportOptions {
  projectId: string
  project(): ProjectDocument
  sheets?: ProjectExportSheets
  split?: 'one' | 'perSheet'
  alignment?: ProjectExportAlignment
  signal?: AbortSignal
  onProgress?(progress: ProjectExportProgress): void
}

/** What an export run ended with, for its result line. */
export type ProjectExportOutcome =
  | { status: 'saved'; result: ProjectExportResult }
  | { status: 'cancelled' }
  | { status: 'failed'; message: string }

const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError'
const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback

/** Exports the chosen sheets of `store` and saves them (see the file comment). */
export async function runProjectExport(
  host: ProjectExportHost,
  store: ProjectExportInput['store'],
  options: ProjectExportOptions,
): Promise<ProjectExportOutcome> {
  try {
    const { exportProjectPdf } = await import('./project-export')
    const result = await exportProjectPdf({
      store,
      project: options.project,
      sheetFile: async (sha256) => {
        const blob = await host.storage.getSheetFile(options.projectId, sha256)
        return blob ? new Uint8Array(await blob.arrayBuffer()) : null
      },
      fonts: host.fonts,
      ...(host.assetBytes ? { assetBytes: host.assetBytes } : {}),
      ...(options.sheets ? { sheets: options.sheets } : {}),
      ...(options.split ? { split: options.split } : {}),
      ...(options.alignment ? { alignment: options.alignment } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.onProgress ? { onProgress: options.onProgress } : {}),
    })
    const files = result.files.map((file) => ({ name: file.name, bytes: file.bytes }))
    let saved: boolean
    if (options.split === 'perSheet') {
      const { saveExportedSet } = await import('./export-set')
      saved = await saveExportedSet(host.files, options.project().name || 'Project', files)
    } else {
      const [file] = files
      saved = !!file && (await host.files.saveFile(file.bytes, file.name, 'application/pdf'))
    }
    return saved ? { status: 'saved', result } : { status: 'cancelled' }
  } catch (error) {
    if (isAbort(error)) return { status: 'cancelled' }
    return { status: 'failed', message: messageOf(error, 'The project could not be exported.') }
  }
}

/** The platform's parts Add to project needs (intake's runner's). */
export interface AddToProjectHost {
  library: LibraryStore
  assets: AssetStore
  projectSheets: ProjectSheetStorage
  /** The desktop app (`capabilities.userFiles`): no size limit. */
  desktop: boolean
  /** Hands the drawing sheet files to the background index queue (`projectSheetIndexQueue`). */
  enqueueIndex?(projectId: string, sha256s: readonly string[], bytes?: readonly number[]): void
  /** Hands revised drawing sheets to the revision alignment queue (`revisionAlignmentQueue`). */
  alignRevisions?(projectId: string, sha256s: readonly string[]): void
}

export interface AddToProjectOptions {
  projectId: string
  /** The PDF app's document (a library PDF). */
  document: PdfDocument
  choices?: ReadonlyMap<string, TemplateClashChoice>
  signal?: AbortSignal
  onProgress?: AddToProjectInput['onProgress']
}

export type AddToProjectOutcome =
  | { status: 'added'; result: AddToProjectResult }
  | { status: 'cancelled' }
  | { status: 'failed'; message: string }

/** Adds the PDF app's document to project `projectId` (see the file comment). */
export async function runAddToProject(
  host: AddToProjectHost,
  options: AddToProjectOptions,
): Promise<AddToProjectOutcome> {
  try {
    const [{ addToProject }, { scanPdfText }, { indexSavedRecords }, { sourceMemberRefusal }] =
      await Promise.all([
        import('./add-to-project'),
        import('../jobs'),
        import('./index-saved-records'),
        import('../intake/source'),
      ])
    // The index entries intake writes need the derived store (as intake's runner).
    if (!drawingIndexStore()) configureDrawingIndex(browserDrawingIndexStore())
    const editor = sharedSetEditor(host.library)
    const bytesOf = async (assetId: string) => {
      const blob = await host.assets.get(assetId)
      return blob ? new Uint8Array(await blob.arrayBuffer()) : null
    }
    const result = await addToProject(
      {
        intake: {
          storage: host.projectSheets,
          readText: async (bytes, pageIndices, signal) =>
            (await scanPdfText(bytes, pageIndices, signal ? { signal } : {})).pages,
          // The library PDF is the project's source member: no second copy. One the project's
          // register would refuse (a PDF on this device, a workspace project) fails here, before
          // the split and the index.
          importVolume: async () => {
            const { documentId } = options.document
            const refusal = await sourceMemberRefusal(host.library, options.projectId, documentId)
            if (refusal) throw new Error(refusal)
            return { documentId }
          },
          // Imported layers and statuses keep the project's ids for the same names (as intake).
          readProject: (projectId) => editor.read(projectId),
          editProject: (projectId, label, change, step) =>
            editor.edit(projectId, label, change, step),
          // The records land with their summaries, so a read with no Sheets tab sees them whole.
          recordsSaved: (projectId, sheetIds) =>
            indexSavedRecords(
              {
                storage: host.projectSheets,
                readProject: (id) => editor.read(id),
                editProject: (id, label, change) => editor.edit(id, label, change),
              },
              projectId,
              sheetIds,
            ),
          ...(host.enqueueIndex ? { enqueueIndex: host.enqueueIndex } : {}),
          ...(host.alignRevisions ? { alignRevisions: host.alignRevisions } : {}),
          desktop: host.desktop,
        },
        assetBytes: bytesOf,
        // WE12: the estimates reading a member PDF's rows follow them onto the project.
        rekeyEstimateRows: async (rekey) => {
          const link = await estimateLinkSource()?.catch(() => null)
          const done = await link?.rekeyProjectRows?.(rekey).catch(() => null)
          return done?.left.map((entry) => entry.name) ?? []
        },
        estimatesOpen: async (projectId) => {
          const link = await estimateLinkSource()?.catch(() => null)
          return (await link?.estimatesOpen?.(projectId).catch(() => [])) ?? []
        },
      },
      {
        projectId: options.projectId,
        document: options.document,
        ...(options.choices ? { choices: options.choices } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.onProgress ? { onProgress: options.onProgress } : {}),
      },
    )
    return { status: 'added', result }
  } catch (error) {
    if (isAbort(error)) return { status: 'cancelled' }
    return { status: 'failed', message: messageOf(error, 'The PDF could not be added.') }
  }
}
