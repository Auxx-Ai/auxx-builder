/**
 * The `pdf.pdfium-read` job kind (prototype behind `FEATURE_FLAGS.pdfiumReader`): a page's linework
 * or text read by PDFium in a worker of the app's job runner, so the WASM is fetched and run only
 * there, never on the page. The worker keeps one document (by key) and its last pages; a worker
 * without it answers `missing` and gets the bytes. The document is closed in the worker (decision
 * 6) when the drawing index's run ends (`releaseDrawingReads`) or the reader closes; the next read
 * sends the bytes again. The page keeps no copy of the file for it: the bytes are asked of pdf.js
 * (`getData`) when sent.
 *
 * `withPdfiumDrawingReads` puts it under a pdf.js reader: `linework` and `pageText` go to PDFium,
 * everything else (drawing, annotations, forms, layers) stays on pdf.js. Where the job cannot run
 * (no `Worker`, the WASM fails to load), the reader falls back to pdf.js for good.
 */
import { type JobHandler, type JobRunner, jobRunner, registerJobKind } from '../../../jobs'
import { holdDrawingReads, type PdfDrawingReader } from '../drawing-reader'
import type { PageLinework } from '../linework'
import type { PdfPageText } from '../text'
import { type PdfiumImagePixels, renderPdfiumImagePage } from './pdfium-image'
import type { PdfiumModule } from './pdfium-module'
import { openPdfiumReader, type PdfiumDrawingReader } from './pdfium-reader'

export const PDFIUM_READ_JOB = 'pdf.pdfium-read' as const

export type PdfiumReadInput =
  | {
      /** The document's key in this session (`withPdfiumDrawingReads` makes one per reader). */
      documentKey: string
      /** The file, sent when the worker answered `missing`. */
      bytes?: Uint8Array
      pageIndex: number
      read: 'linework' | 'text'
      paths?: boolean
    }
  | {
      documentKey: string
      /** Closes the document in the worker if it is the one open there. */
      read: 'release'
    }
  | {
      /** A one-page PDF drawing one image over its box (`./pdfium-image.ts`), rendered alone. */
      read: 'image'
      bytes: Uint8Array
      width: number
      height: number
    }

export type PdfiumReadOutput =
  | { missing: true }
  | { linework: PageLinework }
  | { text: PdfPageText }
  | { released: boolean }
  | { image: PdfiumImagePixels }

declare module '../../../jobs/types' {
  interface JobKinds {
    'pdf.pdfium-read': { input: PdfiumReadInput; output: PdfiumReadOutput }
  }
}

/**
 * The handler a worker serves: one open document, replaced when another key comes and closed by
 * `release` (the file's copy in the WASM heap freed; the heap goes when the runner ends the idle
 * worker).
 */
export function pdfiumReadHandler(
  load: () => Promise<PdfiumModule>,
): JobHandler<'pdf.pdfium-read'> {
  let open: { key: string; reader: PdfiumDrawingReader } | null = null
  return async (input, { signal }) => {
    if (input.read === 'image')
      return { image: renderPdfiumImagePage(await load(), input.bytes, input.width, input.height) }
    if (input.read === 'release') {
      if (open?.key !== input.documentKey) return { released: false }
      open.reader.close()
      open = null
      return { released: true }
    }
    if (!open || open.key !== input.documentKey) {
      if (!input.bytes) return { missing: true }
      const M = await load()
      open?.reader.close()
      open = null
      open = { key: input.documentKey, reader: openPdfiumReader(M, input.bytes) }
    }
    const { reader } = open
    if (input.read === 'text') return { text: await reader.pageText(input.pageIndex) }
    return {
      linework: await reader.linework(input.pageIndex, signal, input.paths ? { paths: true } : {}),
    }
  }
}

let registered = false

/** Registers `pdf.pdfium-read` with its worker only (no main-thread handler); again is a no-op. */
export function registerPdfiumReadJob(): void {
  if (registered) return
  registered = true
  registerJobKind(PDFIUM_READ_JOB, {
    worker: () =>
      new Worker(new URL('./pdfium-read.worker.ts', import.meta.url), {
        type: 'module',
        name: 'pdf-pdfium-read',
      }),
  })
}

/**
 * A one-page PDF drawing one image (`./pdfium-image.ts`) rendered in the `pdf.pdfium-read` worker
 * at `width` by `height` pixels: the color modes' `rasterizeImage` in the app. `pdf` is handed
 * over to the worker. Rejects where the job cannot run (no `Worker`, the WASM fails to load).
 */
export async function rasterizePdfImage(
  pdf: Uint8Array,
  width: number,
  height: number,
  runner: JobRunner = jobRunner(),
): Promise<PdfiumImagePixels> {
  registerPdfiumReadJob()
  const whole = pdf.byteOffset === 0 && pdf.byteLength === pdf.buffer.byteLength
  const out = await runner.run(
    PDFIUM_READ_JOB,
    { read: 'image', bytes: pdf, width, height },
    whole ? { transfer: [pdf.buffer as ArrayBuffer] } : {},
  )
  if (!('image' in out)) throw new Error('PDFium could not draw the image.')
  return out.image
}

let nextKey = 1

/** A reader whose drawing reads PDFium serves (`withPdfiumDrawingReads`). */
export type PdfiumBackedReader<R> = R & {
  /** Closes the document in the worker now, or once the reads in flight are done. */
  releaseDrawingReads(): void
}

/**
 * `reader` with its page linework and text read by PDFium in the `pdf.pdfium-read` worker, from
 * the file `bytes()` gives (a fresh copy on each call, handed over to the worker: asked for on the
 * first read and again after a release). The first failure that is no cancel switches the reader
 * back to pdf.js and is reported once to `onFallback`. While the worker may hold the document the
 * reader is registered with `holdDrawingReads`; `releaseDrawingReads()` (the reader's or the
 * module's) and `close()` close it there.
 */
export function withPdfiumDrawingReads<R extends PdfDrawingReader & { close?: () => void }>(
  reader: R,
  bytes: () => Promise<Uint8Array>,
  options: { runner?: JobRunner; onFallback?: (error: unknown) => void } = {},
): PdfiumBackedReader<R> {
  registerPdfiumReadJob()
  const documentKey = `pdfium-${Date.now().toString(36)}-${nextKey++}`
  const runnerOf = () => options.runner ?? jobRunner()
  let failed = false
  /** Reads waiting for the worker; a release waits for them. */
  let inFlight = 0
  let releaseWanted = false
  /** Set while the worker may hold the document. */
  let unhold: (() => void) | null = null

  const release = () => {
    if (inFlight > 0) {
      releaseWanted = true
      return
    }
    releaseWanted = false
    if (!unhold) return
    unhold()
    unhold = null
    // Best effort: a worker that ended meanwhile held nothing any more.
    void runnerOf()
      .run(PDFIUM_READ_JOB, { documentKey, read: 'release' })
      .catch(() => {})
  }

  const run = async (
    input: { pageIndex: number; read: 'linework' | 'text'; paths?: boolean },
    signal?: AbortSignal,
  ): Promise<PdfiumReadOutput> => {
    const runner = runnerOf()
    inFlight++
    unhold ??= holdDrawingReads(release)
    try {
      const first = await runner.run(PDFIUM_READ_JOB, { ...input, documentKey }, { signal })
      if (!('missing' in first)) return first
      const file = await bytes()
      const whole = file.byteOffset === 0 && file.byteLength === file.buffer.byteLength
      return await runner.run(
        PDFIUM_READ_JOB,
        { ...input, documentKey, bytes: file },
        { signal, ...(whole ? { transfer: [file.buffer as ArrayBuffer] } : {}) },
      )
    } finally {
      inFlight--
      if (inFlight === 0 && releaseWanted) release()
    }
  }
  const fallBack = (error: unknown) => {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    if (!failed) {
      failed = true
      options.onFallback?.(error)
    }
  }
  const pdfjsLinework = reader.linework.bind(reader)
  const pdfjsText = reader.pageText.bind(reader)
  const pdfjsClose = reader.close?.bind(reader)
  return {
    ...reader,
    async linework(pageIndex, signal, readOptions) {
      // Ordinals name the ops pdf.js draws: PDFium's list has its own (`../hidden-ops.ts`).
      if (!failed && !readOptions?.ordinals)
        try {
          const out = await run(
            { pageIndex, read: 'linework', ...(readOptions?.paths ? { paths: true } : {}) },
            signal,
          )
          if ('linework' in out) return out.linework
        } catch (error) {
          fallBack(error)
        }
      return pdfjsLinework(pageIndex, signal, readOptions)
    },
    async pageText(pageIndex) {
      if (!failed)
        try {
          const out = await run({ pageIndex, read: 'text' })
          if ('text' in out) return out.text
        } catch (error) {
          fallBack(error)
        }
      return pdfjsText(pageIndex)
    },
    releaseDrawingReads: release,
    ...(pdfjsClose
      ? {
          close() {
            release()
            pdfjsClose()
          },
        }
      : {}),
  }
}
