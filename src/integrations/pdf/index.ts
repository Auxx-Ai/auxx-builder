/**
 * The PDF reader: pdfjs-dist (Apache-2.0), loaded on demand with its worker.
 *
 * Reads a PDF the user picked and renders one of its pages onto a canvas, for the underlay import,
 * and serves the PDF app: page info, tiles, bookmarks, layers and text for search (`./reader`). No
 * other module imports `pdfjs-dist`; `pdf-lib`, which writes the sheet PDF, cannot render one. The
 * library, its worker and the files it asks for are fetched on the first `openPdf`, never with the
 * editor:
 *
 * - the library and the worker are the `legacy` build, which runs in the browsers the editor
 *   supports without the newest language features;
 * - the worker is a file of its own (Vite `?url`), started by the library as a module worker;
 * - the image decoders (JBIG2 and JPEG 2000, common in scans) and the two symbol fonts are handed
 *   to the worker by `./binary-data` instead of fetched by it from a folder, because the build
 *   gives every file a hashed name. Text in a font the PDF does not embed is drawn in a system
 *   font, the library's default in a browser.
 *
 * Every renderer here draws the document's form values (`./form-storage`): pages are rendered with
 * `ENABLE_STORAGE`, and `setFormValues` / `setEditingField` on the renderer put the values in its
 * pdf.js document's storage. A renderer in a worker gets them by message from whoever holds the
 * document (the Compare job's input, `src/pdf/jobs/compare.ts`).
 */
import { type PageLinework, readLinework } from './linework'
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist'
import { PdfBinaryData } from './binary-data'
import {
  PDF_ANNOTATION_MODE_ENABLE_STORAGE,
  type PdfFormStorage,
  type PdfFormValueTarget,
  createFormStorage,
} from './form-storage'
import {
  type PdfGrayPage,
  type PdfGrayPagePaint,
  type PdfGrayResolution,
  renderGrayPage,
} from './gray-pages'
import { normalizeRotation, pageSizeMm, type PdfRotation, shownSizeMm } from './page-geometry'
import { type PdfReader, closableReads, createPdfReader } from './reader'
import { type PdfRegionBitmaps, createRegionBitmaps } from './region-drawing'
import { type PdfTextPage, type ReadTextPagesOptions, readTextPages } from './text-pages'
import { perfCounter } from './perf-probes'
import { featureFlag } from '../../config/feature-flags'

export type {
  PdfRawAnnotation,
  PdfRawAnnotationFile,
  PdfRawAnnotationPage,
  PdfRawColumn,
  PdfRawDestinationView,
  PdfRawGroup,
  PdfRawLink,
  PdfRawMeasure,
  PdfRawNumberFormat,
  PdfRawValue,
} from './annotations'
export { perfCounter, readPerfProbes, registerPerfProbe } from './perf-probes'
export type { PageImagePlacement } from './page-images'
export { mergeTextRuns, shxRunsFromPdfJsAnnotations } from './shx-runs'
export type { PdfOcrRunsProvider } from './reader'
export {
  PDF_ANNOTATIONS_WORKER_REASON,
  PDF_FORM_FIELDS_WORKER_REASON,
  readPdfAnnotationsInWorker,
  readPdfFormFieldsInWorker,
} from './annotations-worker'
export {
  PDF_DRAWING_UNAVAILABLE,
  type PdfDrawingFile,
  type PdfDrawingLease,
  type PdfDrawingPool,
  type PdfDrawingPoolOptions,
  type PdfDrawingPoolStats,
  appDrawingPool,
  createDrawingPool,
  drawingWorkerLimit,
  setAppDrawingPool,
} from './drawing-pool'
export type {
  PdfFormBorderStyleName,
  PdfFormField,
  PdfFormFieldActions,
  PdfFormFieldAlign,
  PdfFormFieldKind,
  PdfFormFieldOption,
  PdfFormFields,
  PdfFormFieldValue,
  PdfFormWidget,
  PdfFormWidgetAction,
  PdfObjectRef,
} from './form-fields'
export {
  PDF_ANNOTATION_MODE_ENABLE_STORAGE,
  type PdfFormDrawValue,
  type PdfFormDrawValues,
  type PdfFormValueTarget,
} from './form-storage'
export {
  type PdfGrayPage,
  type PdfGrayPagePaint,
  type PdfGrayResolution,
  rgbaToGray,
} from './gray-pages'
export type { PdfLayer } from './layers'
export type { PdfBookmark } from './outline'
export {
  type PdfBox,
  type PdfPageFrame,
  type PdfPageInfo,
  type PdfPoint,
  type PdfRotation,
  normalizeRotation,
  pageBoxToShownBox,
  pageMmToShownMm,
  pageMmToUserSpace,
  shownMmToPageMm,
  shownSizeMm,
  userSpaceToPageMm,
} from './page-geometry'
export {
  PDF_MAX_CANVAS_PIXELS,
  type PdfPixelRegion,
  type PdfReader,
  type PdfDrawPriority,
  type PdfTileRequest,
  clipRegion,
  pageInfoOf,
  pagePixelSize,
  previewPxPerMm,
} from './reader'
export type { PdfRegionBitmaps } from './region-drawing'
export {
  type PdfHiddenMask,
  hiddenMaskOf,
  hideableOrdinals,
  isHiddenOrdinal,
} from './hidden-ops'
export {
  PAGE_TEXT_ASCENT,
  PAGE_TEXT_DESCENT,
  type PdfPageText,
  isWholeWordAt,
  type PdfSearchHit,
  type PdfTextFontClass,
  type PdfTextRun,
  pageRegexText,
  pageSearchText,
  pdfTextFontClass,
  searchRegex,
  searchText,
} from './text'
export type { PdfTextPage, ReadTextPagesOptions } from './text-pages'

type Pdfjs = typeof import('pdfjs-dist')

/** Refusal of a PDF that asks for a password. */
const PDF_PASSWORD_REASON =
  'This PDF is password-protected. Save a copy without the password and import that.'
/** Refusal of a file that is no readable PDF. */
const PDF_UNREADABLE_REASON = 'This file could not be read as a PDF.'
/** Refusal of a PDF without pages. */
const PDF_EMPTY_REASON = 'This PDF has no pages.'
/** Refusal when the reader itself cannot be loaded (offline, or a blocked worker). */
const PDF_READER_REASON = 'The PDF reader could not be loaded. Check the connection and try again.'
/** Refusal of a page that cannot be drawn. */
const PDF_RENDER_REASON = 'This page of the PDF could not be drawn.'

/** A page as the import reads it: its number from 1 and its size on paper, upright as shown. */
interface PdfPageSize {
  page: number
  widthMm: number
  heightMm: number
}

/**
 * An open PDF. `close` frees the worker's copy of the file; call it when done. `pageSize` and
 * `render` (pages from 1) serve the underlay import; the `PdfReader` members (pages from 0) serve
 * the PDF app.
 */
export interface OpenPdf extends PdfReader {
  pageCount: number
  /** The size of page `page` (from 1) on paper, with its rotation and `UserUnit` applied. */
  pageSize(page: number): Promise<PdfPageSize>
  /**
   * Page `page` drawn on a new canvas of exactly `size` pixels, on white. `size` has the page's
   * shape (the caller derives it from `pageSize`).
   */
  render(page: number, size: { widthPx: number; heightPx: number }): Promise<HTMLCanvasElement>
  close(): void
}

let pdfjsPromise: Promise<Pdfjs> | undefined

/** pdf.js documents open in this thread (`globalThis.__auxxPerfStats`, `./perf-probes`). */
const pdfDocuments = perfCounter('pdfDocuments')

/** The library with its worker configured, loaded once per page. A failed load is tried again. */
function loadPdfjs(): Promise<Pdfjs> {
  pdfjsPromise ??= Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]).then(
    ([pdfjs, worker]) => {
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default
      return pdfjs
    },
    (error: unknown) => {
      pdfjsPromise = undefined
      throw error
    },
  )
  return pdfjsPromise
}

/** What `sharedPdfWorker` needs of pdf.js: its worker class. */
interface PdfWorkerLibrary<W> {
  PDFWorker: new (params: { verbosity?: number }) => W
}

let sharedWorker: { destroyed: boolean } | undefined

/**
 * The one pdf.js worker every document opened here parses in: before it, each `getDocument` started
 * a worker of its own, one per open tab and one per Set thumbnail reader. A document's `close`
 * frees its copy in the worker and leaves the worker running; a worker that was destroyed is
 * started again. Undefined where this thread cannot start a worker (Node tests): pdf.js then sets
 * up its own per document, as before.
 */
export function sharedPdfWorker<W extends { destroyed: boolean }>(
  pdfjs: PdfWorkerLibrary<W>,
  verbosity?: number,
  canStartWorker = typeof Worker === 'function',
): W | undefined {
  if (!canStartWorker) return undefined
  if (!sharedWorker || sharedWorker.destroyed) sharedWorker = new pdfjs.PDFWorker({ verbosity })
  return sharedWorker as W
}

/** Forgets the shared worker (tests). */
export function resetSharedPdfWorker(): void {
  sharedWorker = undefined
}

/** The refusal to show for a failure of the library while opening a file. */
function openRefusal(pdfjs: Pdfjs, error: unknown): Error {
  if (error instanceof pdfjs.PasswordException) return new Error(PDF_PASSWORD_REASON)
  return new Error(PDF_UNREADABLE_REASON)
}

/**
 * Where a PDF's pages are drawn. The default is the page (DOM canvases, `document.fonts`);
 * `workerDrawing()` draws in a Web Worker on `OffscreenCanvas`es.
 */
export interface PdfDrawingEnvironment {
  /** pdf.js `ownerDocument`: what makes its scratch canvases and holds its fonts. */
  ownerDocument?: unknown
  /** pdf.js `FilterFactory`: SVG filters need a DOM, so a worker draws without them. */
  FilterFactory?: unknown
}

/** A canvas pdf.js draws a page on: the page's or, in a worker, an `OffscreenCanvas`. */
export type PdfCanvas = HTMLCanvasElement | OffscreenCanvas

/**
 * An open PDF whose pages are drawn on canvases the caller makes (pages from 1), with the form
 * values set on it.
 */
export interface PdfPageRenderer extends PdfFormValueTarget {
  pageCount: number
  /** The size of page `page` on paper, with its rotation and `UserUnit` applied. */
  pageSize(page: number): Promise<PdfPageSize>
  /** Page `page` drawn on white over the whole of `canvas`, which has the page's shape. */
  renderInto(page: number, canvas: PdfCanvas): Promise<void>
  close(): void
}

/** pdf.js's base filter factory, which applies no filter (transfer functions, HCM). */
class NoFilterFactory {
  addFilter() {
    return 'none'
  }
  addHCMFilter() {
    return 'none'
  }
  addAlphaFilter() {
    return 'none'
  }
  addLuminosityFilter() {
    return 'none'
  }
  addKnockoutFilter() {
    return 'none'
  }
  addHighlightHCMFilter() {
    return 'none'
  }
  addSelectionHCMFilter() {
    return 'none'
  }
  addSelectionFilter() {
    return 'none'
  }
  createSelectionStyle() {
    return null
  }
  destroy() {}
}

/**
 * Drawing inside a Web Worker: scratch canvases are `OffscreenCanvas`es, fonts go to the worker's
 * `FontFaceSet` (`self.fonts`), and no SVG filters (a page with a transfer function draws without
 * it). Null where the worker lacks one of them; the caller draws on the page then.
 */
export function workerDrawing(): PdfDrawingEnvironment | null {
  const scope = globalThis as unknown as { fonts?: unknown; OffscreenCanvas?: unknown }
  if (!scope.fonts || typeof scope.OffscreenCanvas !== 'function') return null
  return {
    ownerDocument: {
      fonts: scope.fonts,
      createElement(name: string) {
        if (name !== 'canvas') throw new Error(`No <${name}> in a worker.`)
        return new OffscreenCanvas(1, 1)
      },
    },
    FilterFactory: NoFilterFactory,
  }
}

/** Opens `bytes` (handed to the library's worker) or throws the refusal to show. */
async function openDocument(
  bytes: Uint8Array,
  environment: PdfDrawingEnvironment = {},
): Promise<{ document: PDFDocumentProxy; close: () => void }> {
  let pdfjs: Pdfjs
  try {
    pdfjs = await loadPdfjs()
  } catch {
    throw new Error(PDF_READER_REASON)
  }
  let task: PDFDocumentLoadingTask | undefined
  let document: PDFDocumentProxy
  try {
    task = pdfjs.getDocument({
      data: bytes,
      // Files for the worker come from the build's hashed assets (`./binary-data`).
      useWorkerFetch: false,
      BinaryDataFactory: PdfBinaryData,
      // A picked file is drawn as a picture: no form scripting.
      enableXfa: false,
      stopAtErrors: false,
      verbosity: pdfjs.VerbosityLevel.ERRORS,
      // One parsing worker for every document; not destroyed with the document.
      worker: sharedPdfWorker(pdfjs, pdfjs.VerbosityLevel.ERRORS),
      ...(environment as Record<string, unknown>),
    })
    document = await task.promise
  } catch (error) {
    void task?.destroy().catch(() => {})
    throw openRefusal(pdfjs, error)
  }
  pdfDocuments.open()
  let closed = false
  const close = () => {
    if (!closed) pdfDocuments.close()
    closed = true
    void task?.destroy().catch(() => {})
  }
  if (document.numPages < 1) {
    close()
    throw new Error(PDF_EMPTY_REASON)
  }
  return { document, close }
}

async function pageSizeOf(document: PDFDocumentProxy, page: number): Promise<PdfPageSize> {
  const proxy = await document.getPage(page)
  // The page box times the page's `UserUnit`, turned by its `/Rotate`. (The viewport's size
  // already includes `UserUnit`; it was applied twice before.)
  const size = pageSizeMm({ view: proxy.view, userUnit: proxy.userUnit || 1 })
  return { page, ...shownSizeMm(size, normalizeRotation(proxy.rotate)) }
}

async function renderPageInto(
  document: PDFDocumentProxy,
  forms: PdfFormStorage,
  page: number,
  canvas: PdfCanvas,
): Promise<void> {
  try {
    const proxy = await document.getPage(page)
    await forms.prepare(page - 1)
    const scale = canvas.width / proxy.getViewport({ scale: 1 }).width
    await proxy.render({
      canvas: canvas as HTMLCanvasElement,
      viewport: proxy.getViewport({ scale }),
      background: '#ffffff',
      annotationMode: PDF_ANNOTATION_MODE_ENABLE_STORAGE,
    }).promise
    proxy.cleanup()
  } catch {
    throw new Error(PDF_RENDER_REASON)
  }
}

/**
 * Opens the PDF in `bytes` for drawing pages on the caller's canvases, on the page or (with
 * `workerDrawing()`) in a Web Worker. Throws as `openPdf`.
 */
export async function openPdfPages(
  bytes: Uint8Array,
  environment?: PdfDrawingEnvironment,
): Promise<PdfPageRenderer> {
  const { document, close } = await openDocument(bytes, environment)
  const forms = createFormStorage(document)
  return {
    pageCount: document.numPages,
    pageSize: (page) => pageSizeOf(document, page),
    renderInto: (page, canvas) => renderPageInto(document, forms, page, canvas),
    setFormValues: (values) => forms.setFormValues(values),
    setEditingField: (name) => forms.setEditingField(name),
    close,
  }
}

/**
 * Opens the PDF in `bytes` (handed to the library's worker) for drawing page regions into
 * `ImageBitmap`s on `OffscreenCanvas`es, inside a drawing worker (`./drawing-pool.ts`) with
 * `workerDrawing()`. Throws as `openPdf`.
 */
export async function openPdfRegions(
  bytes: Uint8Array,
  environment: PdfDrawingEnvironment,
): Promise<PdfRegionBitmaps> {
  const { document, close } = await openDocument(bytes, environment)
  return createRegionBitmaps(document, close)
}

/**
 * Opens the PDF in `bytes` (the buffer is handed to the worker; do not read it afterwards).
 * Throws an `Error` with the refusal to show: a password-protected file, a file that is no
 * readable PDF, a PDF without pages, or the reader failing to load.
 */
export async function openPdf(bytes: Uint8Array): Promise<OpenPdf> {
  const { document, close } = await openDocument(bytes)
  const forms = createFormStorage(document)
  const { reader, closeReads } = closableReads(createPdfReader(document, forms))
  const opened: OpenPdf = {
    ...reader,
    pageCount: document.numPages,
    pageSize: (page) => pageSizeOf(document, page),
    async render(page, size) {
      const canvas = globalThis.document.createElement('canvas')
      canvas.width = size.widthPx
      canvas.height = size.heightPx
      await renderPageInto(document, forms, page, canvas)
      return canvas
    },
    close() {
      closeReads()
      close()
    },
  }
  if (!featureFlag('pdfiumReader')) return opened
  // The PDFium prototype asks pdf.js for a copy of the file when its worker needs one, and keeps
  // none between reads.
  const { withPdfiumDrawingReads } = await import('./pdfium/pdfium-job')
  return withPdfiumDrawingReads(opened, () => document.getData(), {
    onFallback: (error) => console.warn('PDFium reader unavailable; reading with pdf.js.', error),
  })
}

/**
 * The text of `pageIndices` (from 0; every page when absent) of the PDF in `bytes` (handed to the
 * library's worker: pass a copy when the caller still needs them), for the text scan job
 * (`pdf.text-scan`). Opened and closed for this read; on the page or in a Web Worker, where pdf.js
 * parses in that worker's thread (it cannot start its parsing worker there, as in the import
 * worker). Throws as `openPdf`, and with a `RangeError` for a page the file does not have.
 */
export async function readPdfTextPages(
  bytes: Uint8Array,
  pageIndices?: readonly number[],
  options: ReadTextPagesOptions = {},
): Promise<PdfTextPage[]> {
  const { document, close } = await openDocument(bytes)
  try {
    return await readTextPages(document, pageIndices, options)
  } finally {
    close()
  }
}

/** A page's picture stored for the views and thumbnails (`readSheetPages`). */
export interface PdfSheetPreview {
  /** JPEG, drawn on white. */
  blob: Blob
  /** Device pixels, turned by the page's own `/Rotate` (no view rotation). */
  width: number
  height: number
  /** The file's default visibility of its optional content groups, which the picture shows. */
  layers: Record<string, boolean>
  /** The page as the reader reads it (`PdfPageInfo`): unrotated size in mm and its own `/Rotate`. */
  page?: { widthMm: number; heightMm: number; rotation: PdfRotation }
}

/** One page of `readSheetPages`. */
export interface PdfSheetPage {
  pageIndex: number
  /** Null when it could not be read; `lineworkError` says why. */
  linework: PageLinework | null
  lineworkError: string | null
  /** Null when it could not be drawn or none was asked. */
  preview: PdfSheetPreview | null
}

/**
 * The linework and a picture of `pageIndices` of the PDF in `bytes`, opened once
 * (perf/sheet-parse-once), the picture at `previewLongEdgePx` on its longer side (0: none). pdf.js parses
 * each page twice: the drawing's operator list cannot give the linework (its paths become `Path2D`s
 * as they are drawn, and it is kept under another intent than `getOperatorList`'s). For a Web
 * Worker with `workerDrawing()` (intake's `pdf.sheet-index` job); on the page without one. Throws
 * as `openPdf`.
 */
export async function readSheetPages(
  bytes: Uint8Array,
  pageIndices: readonly number[],
  options: { previewLongEdgePx: number; paths?: boolean; signal?: AbortSignal },
): Promise<PdfSheetPage[]> {
  const environment = workerDrawing() ?? {}
  const { document, close } = await openDocument(bytes, environment)
  try {
    const config = await document.getOptionalContentConfig().catch(() => null)
    const layers: Record<string, boolean> = {}
    if (config)
      for (const [id, group] of config as Iterable<[string, { visible: boolean }]>)
        layers[id] = !!group.visible
    const out: PdfSheetPage[] = []
    for (const pageIndex of pageIndices) {
      options.signal?.throwIfAborted()
      const proxy = await document.getPage(pageIndex + 1)
      let preview: PdfSheetPreview | null = null
      // No picture asked for (0): the linework alone.
      if (options.previewLongEdgePx > 0)
        try {
          const unit = proxy.getViewport({ scale: 1 })
          const scale = options.previewLongEdgePx / Math.max(unit.width, unit.height)
          const viewport = proxy.getViewport({ scale })
          const width = Math.max(1, Math.round(viewport.width))
          const height = Math.max(1, Math.round(viewport.height))
          const canvas =
            typeof OffscreenCanvas === 'function'
              ? new OffscreenCanvas(width, height)
              : Object.assign(globalThis.document.createElement('canvas'), { width, height })
          await proxy.render({
            canvas: canvas as unknown as HTMLCanvasElement,
            viewport,
            background: '#ffffff',
          }).promise
          // JPEG: several times faster to write than WebP, and the picture is only ever shown small.
          const kept =
            'convertToBlob' in canvas
              ? await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
              : await new Promise<Blob>((resolve, reject) =>
                  canvas.toBlob(
                    (made) => (made ? resolve(made) : reject(new Error('No picture.'))),
                    'image/jpeg',
                    0.85,
                  ),
                )
          canvas.width = 0
          canvas.height = 0
          const size = pageSizeMm({ view: [...proxy.view], userUnit: proxy.userUnit || 1 })
          preview = {
            blob: kept,
            width,
            height,
            layers,
            page: { ...size, rotation: normalizeRotation(proxy.rotate) },
          }
        } catch (error) {
          if (options.signal?.aborted) throw error
        }
      let linework: PageLinework | null = null
      let lineworkError: string | null = null
      try {
        // The drawing index's passes read the page content only, never annotations; the picture
        // above still draws them.
        linework = await readLinework(proxy, {
          pageIndex,
          annotations: false,
          ...(options.signal ? { signal: options.signal } : {}),
          ...(options.paths ? { paths: true } : {}),
        })
      } catch (error) {
        if (options.signal?.aborted) throw error
        lineworkError = error instanceof Error ? error.message : String(error)
      }
      proxy.cleanup()
      out.push({ pageIndex, linework, lineworkError, preview })
    }
    return out
  } finally {
    close()
  }
}

/**
 * An open PDF whose pages are rendered as grayscale bitmaps for Compare (pages from 0), with the
 * form values set on it.
 */
export interface PdfGrayPages extends PdfFormValueTarget {
  pageCount: number
  /** `paint` draws over the page before it turns gray (`PdfGrayPagePaint`). */
  render(
    pageIndex: number,
    resolution: PdfGrayResolution,
    paint?: PdfGrayPagePaint,
  ): Promise<PdfGrayPage>
  close(): void
}

/**
 * Opens the PDF in `bytes` (handed to the library's worker: pass a copy when the caller still
 * needs them) for grayscale renders of its unrotated pages (`./gray-pages`), on the page or, with
 * `workerDrawing()`, in a Web Worker (job `pdf.compare`). Throws as `openPdf`.
 */
export async function openPdfGrayPages(
  bytes: Uint8Array,
  environment?: PdfDrawingEnvironment,
): Promise<PdfGrayPages> {
  const { document, close } = await openDocument(bytes, environment)
  const forms = createFormStorage(document)
  return {
    pageCount: document.numPages,
    setFormValues: (values) => forms.setFormValues(values),
    setEditingField: (name) => forms.setEditingField(name),
    async render(pageIndex, resolution, paint) {
      try {
        return await renderGrayPage(document, pageIndex, resolution, forms, paint)
      } catch (error) {
        throw error instanceof RangeError ? error : new Error(PDF_RENDER_REASON)
      }
    },
    close,
  }
}
