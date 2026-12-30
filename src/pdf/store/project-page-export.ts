/**
 * The project store's page documents and Export (docs/tasks/project-sheets-limits):
 * `SheetStore.pageDocumentOf` and `SheetStore.exportPdf` over a project's sheets.
 *
 * - **A page's document** is the page as the view shows it (`viewOf([ref])`, its sheet loaded
 *   first) over its own sheet file: the page at its place in the file (the view renumbers
 *   `sourceIndex` over a stand-in source), the file's SHA-256 as asset id, the setup and the
 *   records on the page (`sheetDocument`). Snapshot cuts from it, its markups flattened in.
 * - **Export** is Export as PDF from the project (`exportProjectPdf`, the request's writer) of the
 *   view's pages asked for (their sheets at their current revision), with the request's mode,
 *   statuses, layers and options; records on earlier revisions follow the register's alignments.
 */
import type { PageRef } from '../../persistence/page-ref'
import type { ProjectDocument } from '../../persistence/project-document'
import { projectExportNotes } from '../project/project-export-notes'
import { projectExportAlignment } from '../revisions/export-alignment'
import { setupOfView } from './project-setup'
import type { ProjectSheetStore } from './project-store'
import { sheetDocument, sheetDocumentPage } from './sheet-page-document'
import {
  PAGE_DOCUMENT_TEXT,
  type PageDocument,
  type SheetStoreExportOutcome,
  type SheetStoreExportRequest,
} from './types'

type PageDocumentStore = Pick<ProjectSheetStore, 'resolve' | 'pageFileOf' | 'load' | 'viewOf'>

/** `SheetStore.pageDocumentOf` of a project store (see the file comment). */
export async function projectPageDocument(
  store: PageDocumentStore,
  ref: PageRef,
  pageCount?: (sha256: string) => number | null,
): Promise<PageDocument | { refusal: string }> {
  const resolved = store.resolve(ref)
  const file = store.pageFileOf(ref)
  if (!resolved || !file) return { refusal: PAGE_DOCUMENT_TEXT.page }
  await store.load([resolved.ref])
  const view = store.viewOf([resolved.ref])
  const viewPage = view.pages.find((page) => page.id === resolved.pageId)
  if (!viewPage) return { refusal: PAGE_DOCUMENT_TEXT.page }
  const bytes = await file.bytes()
  if (!bytes) return { refusal: PAGE_DOCUMENT_TEXT.file }
  const on = <T extends { pageId: string }>(list: readonly T[]) =>
    list.filter((record) => record.pageId === viewPage.id)
  try {
    const document = sheetDocument({
      documentId: resolved.documentId,
      name: view.name,
      revisionId: view.revisionId,
      source: {
        assetId: file.assetId,
        fileName: `${file.assetId}.pdf`,
        byteLength: bytes.byteLength,
        pageCount: Math.max(file.sourceIndex + 1, pageCount?.(file.assetId) ?? 0),
      },
      pages: [sheetDocumentPage(viewPage, file.sourceIndex)],
      setup: setupOfView(view),
      records: {
        markups: on(view.records.markups),
        groups: on(view.records.groups),
        calibrations: on(view.records.calibrations),
      },
    })
    return { document, bytes }
  } catch (error) {
    return { refusal: error instanceof Error ? error.message : String(error) }
  }
}

export interface ProjectStoreExportDeps {
  store: Pick<ProjectSheetStore, 'ready' | 'load' | 'viewOf' | 'scroll' | 'unreadable' | 'refOf'>
  project(): ProjectDocument
  /** A sheet file's bytes by SHA-256 (the project's storage); null when missing. */
  sheetFile(sha256: string): Promise<Uint8Array | null>
}

const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError'

/** `SheetStore.exportPdf` of a project store (see the file comment). Never rejects. */
export async function projectStoreExport(
  deps: ProjectStoreExportDeps,
  request: SheetStoreExportRequest,
): Promise<SheetStoreExportOutcome> {
  const {
    split,
    pageIds,
    fileName: _fileName,
    fonts,
    assetBytes,
    now,
    signal,
    onProgress,
    linkFilesBeside: _beside,
    writers,
    ...options
  } = request
  const refs = pageIds?.flatMap((pageId) => {
    const ref = deps.store.refOf(pageId)
    return ref ? [ref] : []
  })
  if (pageIds && !refs?.length)
    return { status: 'failed', message: 'No sheet is chosen for export.' }
  try {
    const result = await writers.project({
      store: deps.store,
      project: deps.project,
      sheetFile: deps.sheetFile,
      fonts,
      options,
      alignment: projectExportAlignment(deps.project()),
      ...(assetBytes ? { assetBytes } : {}),
      ...(now ? { now } : {}),
      ...(signal ? { signal } : {}),
      ...(refs ? { sheets: { refs } } : {}),
      ...(split ? { split } : {}),
      ...(onProgress
        ? {
            onProgress: (progress) => {
              if (progress.stage === 'writing') onProgress(progress.done, progress.total)
            },
          }
        : {}),
    })
    return {
      status: 'done',
      files: result.files.map((file) => ({ name: file.name, bytes: file.bytes })),
      pages: result.files.reduce((sum, file) => sum + file.sheetIds.length, 0),
      notes: projectExportNotes(result).lines,
    }
  } catch (error) {
    if (isAbort(error)) return { status: 'cancelled' }
    return {
      status: 'failed',
      message:
        error instanceof Error && error.message
          ? error.message
          : 'The project could not be exported.',
    }
  }
}
