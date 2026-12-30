/**
 * The drawing index run in Node over a PDF's bytes: the app's own job (`indexDocument`) through a
 * read target over pdf.js's legacy build, into a memory store, then read back as the panel reads it
 * (`readDocumentIndex`) with the schedules, elements and checks the panel shows. Used by the
 * micro-fixture tests (`tests/fixtures/pdf/drawing-index-adversarial.ts`) and the golden-set
 * runner. Test support only: nothing in the app imports it.
 *
 * Timings are wall-clock in Node: the job time of each pass (each pass run on its own, after the
 * sheet pass, in pass order), the time until the page in view had its cheap passes, and
 * `readDocumentIndex` cold (a fresh store reader) and warm (read again).
 */
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { featureFlag } from '../../../config/feature-flags'
import type { PdfDrawingEngine } from '../../../integrations/pdf/drawing-reader'
import { readLinework } from '../../../integrations/pdf/linework'
import type { PdfiumDrawingReader } from '../../../integrations/pdf/pdfium/pdfium-reader'
import {
  type PdfTextItemLike,
  type PdfTextStylesLike,
  textRunsFromItems,
} from '../../../integrations/pdf/text'
import type { PdfReader } from '../../../integrations/pdf/reader'
import {
  MemoryDrawingIndexBackend,
  memoryDrawingIndexStore,
} from '../../../persistence/drawing-index-store'
import type { SetFinding } from '../../../persistence/set-findings'
import type { PdfReadTarget } from '../../agent/document-reader-core'
import { forgetSheetIndexes } from '../../agent/drawing-source'
import { drawnPageContent } from '../../agent/page-content'
import { createPdfDocument } from '../../model/factory'
import type { PdfDocument } from '../../model/document'
import { indexDocument } from '../analysis'
import { configureDrawingIndex } from '../cache'
import {
  type DrawingElement,
  drawingElements,
  type IndexCheck,
  indexChecks,
  type IndexSchedule,
  indexSchedules,
} from '../elements'
import { type DocumentIndex, readDocumentIndex } from '../index-view'
import { ALL_PASSES, hashText, INDEX_PASSES, type IndexPass } from '../passes'

const MM_PER_POINT = 25.4 / 72

let workerSet = false
/**
 * Points pdf.js at its worker file. Where pdf.js runs its worker in this thread
 * (`globalThis.pdfjsWorker` set, as in a Worker isolate) there is no file and `import.meta.url` may
 * be undefined: nothing to set.
 */
function setWorker() {
  if (workerSet || (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker) return
  GlobalWorkerOptions.workerSrc = new URL(
    '../../../../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs',
    import.meta.url,
  ).href
  workerSet = true
}

/** A PDF opened with pdf.js in Node, as a read target of the drawing readers. */
export interface NodePdf {
  pdf: PDFDocumentProxy
  document: PdfDocument
  target: PdfReadTarget
  /** The engine reading text and linework. */
  engine: PdfDrawingEngine
  /** PDFium's reader when `engine` is `pdfium` (its timings), else null. */
  pdfium: PdfiumDrawingReader | null
  close(): Promise<void>
}

export interface OpenNodePdfOptions {
  /**
   * The engine reading each page's text and linework; default PDFium when
   * `FEATURE_FLAGS.pdfiumReader` is on (`AUXX_FLAGS=pdfiumReader`), else pdf.js. pdf.js opens the
   * document either way (page sizes, rotations).
   */
  engine?: PdfDrawingEngine
}

/** Opens `bytes` (never written anywhere) as a document of every page in file order. */
export async function openNodePdf(
  bytes: Uint8Array,
  name = 'set.pdf',
  options: OpenNodePdfOptions = {},
): Promise<NodePdf> {
  setWorker()
  const engine = options.engine ?? (featureFlag('pdfiumReader') ? 'pdfium' : 'pdfjs')
  // PDFium copies the bytes into its memory before pdf.js takes them.
  const pdfium = engine === 'pdfium' ? await openPdfiumInNode(bytes) : null
  const pdf = await getDocument({ data: bytes, verbosity: 0 }).promise
  const pages = []
  for (let i = 0; i < pdf.numPages; i++) {
    const page = await pdf.getPage(i + 1)
    const [x0, y0, x1, y1] = page.view
    const unit = page.userUnit || 1
    pages.push({
      sourceIndex: i,
      widthMm: (x1 - x0) * unit * MM_PER_POINT,
      heightMm: (y1 - y0) * unit * MM_PER_POINT,
      rotation: page.rotate,
    })
  }
  // The asset id is the file's identity in the store; one memory store per run, so any id does.
  const document = createPdfDocument({
    assetId: [0, 1, 2, 3].map((i) => hashText(`${i}|${name}`)).join(''),
    fileName: name,
    byteLength: bytes.byteLength,
    pageCount: pdf.numPages,
    pages,
    documentId: `golden:${name}`,
  })
  document.pages.forEach((page, i) => {
    page.id = `p${i + 1}`
  })
  const pageOf = (pageId: string) => {
    const page = document.pages.find((item) => item.id === pageId)
    if (!page) throw new Error(`no page ${pageId}`)
    return page.sourceIndex
  }
  const reader = (pdfium ?? {
    pageCount: pdf.numPages,
    async pageText(pageIndex: number) {
      const proxy = await pdf.getPage(pageIndex + 1)
      const content = await proxy.getTextContent()
      return {
        pageIndex,
        runs: textRunsFromItems(
          content.items as PdfTextItemLike[],
          { view: [...proxy.view], userUnit: proxy.userUnit || 1 },
          content.styles as PdfTextStylesLike | undefined,
        ),
      }
    },
    async linework(
      pageIndex: number,
      signal?: AbortSignal,
      options?: { paths?: boolean; annotations?: boolean },
    ) {
      const proxy = await pdf.getPage(pageIndex + 1)
      return readLinework(proxy, {
        pageIndex,
        signal,
        ...(options?.paths ? { paths: true } : {}),
        ...(options?.annotations === false ? { annotations: false } : {}),
      })
    },
    releasePage(pageIndex: number) {
      void pdf.getPage(pageIndex + 1).then(
        (proxy) => proxy.cleanup(),
        () => {},
      )
    },
  }) as unknown as PdfReader
  const target: PdfReadTarget = {
    documentId: document.documentId,
    source: 'library',
    document,
    activePageId: null,
    pageText: (pageId) => reader.pageText(pageOf(pageId)),
    renderPage: () => Promise.reject(new Error('no rendering in Node')),
    contentOf: (pageId) => drawnPageContent(document, pageId, async () => reader),
    fileReader: async () => reader,
  }
  return {
    pdf,
    document,
    target,
    engine,
    pdfium,
    close: async () => {
      pdfium?.close()
      await pdf.loadingTask.destroy()
    },
  }
}

/** PDFium's reader over `bytes`, loaded on first use (the module stays out of pdf.js-only runs). */
async function openPdfiumInNode(bytes: Uint8Array): Promise<PdfiumDrawingReader> {
  const [{ loadPdfiumInNode }, { openPdfiumReader }] = await Promise.all([
    import('../../../integrations/pdf/pdfium/pdfium-node'),
    import('../../../integrations/pdf/pdfium/pdfium-reader'),
  ])
  return openPdfiumReader(await loadPdfiumInNode(), bytes)
}

export interface NodeIndexTimings {
  /** Job time of each pass in ms (`sheet`: the whole document's title blocks). */
  passMs: Partial<Record<IndexPass, number>>
  /** From the start of a cheap run with `firstPageId` until that page was done, ms. */
  firstPageMs: number | null
  /** `readDocumentIndex` of a fresh reader, and the same again, ms. */
  readColdMs: number
  readWarmMs: number
  totalMs: number
}

export interface NodeIndexResult {
  index: DocumentIndex
  schedules: IndexSchedule[]
  elements: DrawingElement[]
  checks: IndexCheck[]
  failed: { pageId: string; message: string }[]
  timings: NodeIndexTimings
}

export interface NodeIndexOptions {
  /** Passes beside the sheet pass; default every pass, the expensive ones too. */
  passes?: readonly IndexPass[]
  /** Measure the page in view first: a separate cheap run with this page first. */
  firstPageId?: string
  /** The set's findings (none by default). */
  findings?: readonly SetFinding[]
  /** The store to index into (a new memory store by default), kept for the caller's tools. */
  store?: ReturnType<typeof memoryDrawingIndexStore>
}

/** Indexes `pdf` with the app's job into a memory store and reads it back (see the file comment). */
export async function indexInNode(
  pdf: NodePdf,
  options: NodeIndexOptions = {},
): Promise<NodeIndexResult> {
  const started = performance.now()
  const passes = options.passes ?? ALL_PASSES.filter((pass) => pass !== 'sheet')
  const failed: NodeIndexResult['failed'] = []
  const passMs: NodeIndexTimings['passMs'] = {}
  let firstPageMs: number | null = null
  const signal = new AbortController().signal

  // The page in view: a cold store, one cheap run with that page first; stop timing at page 1.
  if (options.firstPageId) {
    const backend = new MemoryDrawingIndexBackend()
    const release = configureDrawingIndex(memoryDrawingIndexStore(backend))
    forgetSheetIndexes()
    try {
      const t0 = performance.now()
      await indexDocument(
        pdf.target,
        { firstPageId: options.firstPageId, pageIds: [options.firstPageId] },
        {
          signal,
          progress: (done) => {
            if (done === 1 && firstPageMs === null) firstPageMs = performance.now() - t0
          },
        },
      )
    } finally {
      release()
    }
  }

  const store = options.store ?? memoryDrawingIndexStore(new MemoryDrawingIndexBackend())
  const release = configureDrawingIndex(store)
  forgetSheetIndexes()
  try {
    const t0 = performance.now()
    // The sheet pass alone (every run starts with it; with no page ids nothing else runs).
    await indexDocument(pdf.target, { pageIds: [], passes: [] }, { signal })
    passMs.sheet = performance.now() - t0
    const order = [...INDEX_PASSES, ...ALL_PASSES.filter((p) => !INDEX_PASSES.includes(p as never))]
    for (const pass of order) {
      if (pass === 'sheet' || !passes.includes(pass)) continue
      const t = performance.now()
      const result = await indexDocument(pdf.target, { passes: [pass] }, { signal })
      passMs[pass] = performance.now() - t
      for (const failure of result.failed)
        failed.push({ ...failure, message: `${pass}: ${failure.message}` })
    }
    forgetSheetIndexes()
    const r0 = performance.now()
    const index = await readDocumentIndex(pdf.document, store)
    const readColdMs = performance.now() - r0
    const r1 = performance.now()
    await readDocumentIndex(pdf.document, store)
    const readWarmMs = performance.now() - r1
    const findings = options.findings ?? []
    const schedules = indexSchedules([index], findings)
    const elements = drawingElements([index], findings, schedules)
    const checks = indexChecks([index], findings, schedules, elements)
    return {
      index,
      schedules,
      elements,
      checks,
      failed,
      timings: {
        passMs,
        firstPageMs,
        readColdMs,
        readWarmMs,
        totalMs: performance.now() - started,
      },
    }
  } finally {
    release()
  }
}
