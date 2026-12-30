/**
 * Overlay Pages (brief P5-j). `pdf.overlay` (`./overlay-job.ts`) is registered on first use;
 * `createOverlayDocument` runs it and opens the result as a new PDF document of the library, with
 * the inputs' markups when asked.
 *
 * **Project sheets**: the dialog picks a project tab's revisions through the app's resolver
 * (`../compare/document-source.ts`, layout `pages`), and `overlayWriterInputThrough` reads each
 * row's file through it (a sheet file per revision). A new library PDF is never made from project
 * pages: `createOverlayDocument` refuses a row of a project tab (`OVERLAY_PROJECT_REFUSAL`); on a
 * project the dialog's Create is **Export overlay as PDF…** (`exportOverlayFile`): the same writer
 * and job, the bytes handed back to be saved out as a file.
 */
import { type JobRunner, type JobRunOptions, jobRunner, registerJobKind } from '../../jobs'
import type { DocumentSource } from '../compare/document-source'
import { similarityAffine } from '../compare/alignment'
import { pdfCommandRefusal } from '../inspector/run-command'
import type { PdfSession } from '../session/pdf-session'
import { OVERLAY_JOB, overlayJob } from './overlay-job'
import {
  type OverlayRequest,
  overlayMarkupsMutation,
  overlayMarkupsOf,
  overlayPageOf,
  overlayRowAlignment,
  overlayRowsError,
  overlaySourceNames,
  overlayTitle,
  overlayWriterInput,
} from './overlay-model'
import type { OverlayAffine, OverlayWriterInput, OverlayWriterOutput } from './writer'

export { OVERLAY_JOB, overlayJob } from './overlay-job'
export * from './overlay-model'
export {
  IDENTITY_AFFINE,
  OVERLAY_REFUSALS,
  type OverlayAffine,
  type OverlayLayerInput,
  type OverlayWriterInput,
  type OverlayWriterOutput,
  overlayPlacement,
  writeOverlayPdf,
} from './writer'

let registered = false

/** Registers `pdf.overlay` with its worker; again is a no-op. */
export function registerOverlayJob(): void {
  if (registered) return
  registered = true
  registerJobKind(OVERLAY_JOB, {
    worker: () =>
      new Worker(new URL('./overlay.worker.ts', import.meta.url), {
        type: 'module',
        name: 'pdf-overlay',
      }),
    handler: () => overlayJob,
  })
}

export interface RunOverlayOptions extends Omit<JobRunOptions, 'transfer'> {
  /** Default the app's runner (`jobRunner()`). */
  runner?: JobRunner
}

/**
 * The overlay PDF off the main thread. The input's files stay the caller's: copies are
 * transferred to the worker.
 */
export function runOverlayJob(
  input: OverlayWriterInput,
  options: RunOverlayOptions = {},
): Promise<OverlayWriterOutput> {
  registerOverlayJob()
  const { runner = jobRunner(), ...run } = options
  const files = input.files.map((bytes) => new Uint8Array(bytes))
  return runner.run(
    OVERLAY_JOB,
    { ...input, files },
    { ...run, transfer: files.map((bytes) => bytes.buffer) },
  )
}

/** What creating an overlay needs of the session. */
export type OverlaySession = Pick<
  PdfSession,
  'get' | 'fileBytes' | 'openFile' | 'importAnnotations' | 'isImporting' | 'run'
>

export type CreateOverlayResult =
  | {
      status: 'created'
      documentId: string
      /** The overlay is open, but its markups could not be brought along (why). */
      warning?: string
    }
  | { status: 'refused'; message: string }

/** Why an overlay of project pages is not made into a library PDF (SH5). */
export const OVERLAY_PROJECT_REFUSAL =
  'An overlay of project sheets cannot be saved as a new PDF in the library: project sheet files stay in the project.'

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Overlay Pages' Create: writes the overlay of `request.rows` (open documents of `session`) as a
 * new PDF, opens it as a new document of the library named after its sources, and, with
 * `bringMarkups`, copies the inputs' markups onto it (one step of its history, a markup layer per
 * input). Resolves with the new document's id or the refusal (a page that cannot be embedded is
 * named).
 */
export async function createOverlayDocument(
  session: OverlaySession,
  request: OverlayRequest,
  options: RunOverlayOptions & {
    /** Whether a row's document is a view with no file of its own, a project's (refused, SH5). */
    viewOnly?: (documentId: string) => boolean
  } = {},
): Promise<CreateOverlayResult> {
  const { viewOnly, ...run } = options
  if (viewOnly && request.rows.some((row) => viewOnly(row.page.documentId)))
    return { status: 'refused', message: OVERLAY_PROJECT_REFUSAL }
  const documents = request.rows.flatMap((row) => session.get(row.page.documentId)?.document ?? [])
  const rowsError = overlayRowsError(documents, request.rows)
  if (rowsError) return { status: 'refused', message: rowsError }
  const bytes = new Map<string, Uint8Array>()
  for (const document of new Set(documents)) {
    const file = await session.fileBytes(document.documentId)
    if (!file)
      return {
        status: 'refused',
        message: `The file of ${document.name} is missing. Open the PDF file again, then overlay.`,
      }
    bytes.set(document.documentId, file)
  }
  const input = overlayWriterInput(documents, request.rows, (id) => bytes.get(id)!, request.fitOf)
  const written = await runOverlayJob(input, run)
  if (written.status === 'refused') return written

  const opened = await session.openFile(`${input.title}.pdf`, written.bytes)
  if (opened.status !== 'opened') return { status: 'refused', message: opened.message }
  const id = opened.documentId
  if (!request.bringMarkups) return { status: 'created', documentId: id }

  // The import at open would refuse commands while it runs: let it finish first (the overlay has
  // no annotations, so it only marks the document imported).
  await session.importAnnotations(id)
  while (session.isImporting(id)) await wait(50)
  const overlay = session.get(id)?.document
  const pageId = overlay?.pages[0]?.id
  if (!pageId) return { status: 'created', documentId: id }
  const names = overlaySourceNames(
    documents,
    request.rows.map((row) => row.page),
  )
  const sources = request.rows.map((row, index) => {
    const { document } = overlayPageOf(documents, row.page)!
    return {
      document,
      pageId: row.page.pageId,
      name: names[index],
      transform: overlayRowAlignment(documents, request.rows, index, request.fitOf).transform,
    }
  })
  if (sources.some((source) => overlayMarkupsOf(source.document, source.pageId).length)) {
    const refusal = pdfCommandRefusal(session.run(id, overlayMarkupsMutation(sources, pageId)))
    if (refusal)
      return {
        status: 'created',
        documentId: id,
        warning: `The markups could not be brought along: ${refusal}`,
      }
  }
  return { status: 'created', documentId: id }
}

/**
 * The writer's input of `request` with each row's file read through `source` (a project page's
 * sheet file, a session PDF's file): every file once, the rows as layers named after their sources
 * with their alignment (the register's revision alignments for a project's revisions), the page
 * turned as the first row's. Resolves with a refusal when a page is not open or a file cannot be read.
 */
export async function overlayWriterInputThrough(
  source: Pick<DocumentSource, 'document' | 'pageFile'>,
  request: OverlayRequest,
): Promise<OverlayWriterInput | string> {
  const documents = [...new Set(request.rows.map((row) => row.page.documentId))].flatMap(
    (id) => source.document(id, 'pages') ?? [],
  )
  const rowsError = overlayRowsError(documents, request.rows)
  if (rowsError) return rowsError
  const names = overlaySourceNames(
    documents,
    request.rows.map((row) => row.page),
  )
  const files: Uint8Array[] = []
  const fileIndex = new Map<string, number>()
  const layers = []
  for (const [index, row] of request.rows.entries()) {
    const file = await source.pageFile(row.page.documentId, row.page.pageId)
    if (!file) return `The file of ${names[index]} is not stored on this device.`
    let at = fileIndex.get(file.fileKey)
    if (at === undefined) {
      at = files.push(file.bytes) - 1
      fileIndex.set(file.fileKey, at)
    }
    const { transform } = overlayRowAlignment(documents, request.rows, index, request.fitOf)
    layers.push({
      file: at,
      pageIndex: file.pageIndex,
      name: names[index],
      color: row.color,
      transform: similarityAffine(transform) as OverlayAffine,
    })
  }
  const first = overlayPageOf(documents, request.rows[0].page)!
  return {
    files,
    layers,
    title: overlayTitle(names),
    ...(first.page.rotation ? { rotation: first.page.rotation } : {}),
  }
}

export type ExportOverlayResult =
  | { status: 'written'; bytes: Uint8Array; fileName: string }
  | { status: 'refused'; message: string }

/**
 * Export overlay as PDF…: the overlay of `request` (rows read through `source`, a project's sheet
 * files among them) written by the overlay job, as the bytes of a file named after its sources, for
 * the app to save out; nothing is added to the library or the project.
 */
export async function exportOverlayFile(
  source: Pick<DocumentSource, 'document' | 'pageFile'>,
  request: OverlayRequest,
  options: RunOverlayOptions = {},
): Promise<ExportOverlayResult> {
  const input = await overlayWriterInputThrough(source, request)
  if (typeof input === 'string') return { status: 'refused', message: input }
  const written = await runOverlayJob(input, options)
  if (written.status === 'refused') return written
  return { status: 'written', bytes: written.bytes, fileName: `${input.title}.pdf` }
}
