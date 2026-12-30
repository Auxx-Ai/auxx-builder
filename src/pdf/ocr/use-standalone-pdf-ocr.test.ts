import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  mergeTextRuns,
  type PageImagePlacement,
  type PdfBox,
  type PdfOcrRunsProvider,
  type PdfReader,
  type PdfTextRun,
} from '../../integrations/pdf'
import {
  MemoryDrawingIndexBackend,
  memoryDrawingIndexStore,
} from '../../persistence/drawing-index-store'
import { configureDrawingIndex } from '../drawing-index/cache'
import type { PdfDocument } from '../model/document'
import { PROJECT_VIEW_SOURCE } from '../store/project-view-source'
import { readOcrEntry, writeOcrEntry } from './ocr-pass'
import type { OcrEngine, OcrTileImage, OcrTilePlan } from './types'
import { createPdfOcrController } from './use-pdf-ocr'
import {
  attachReaderOcrRuns,
  createStandaloneOcrOps,
  pageIndexForId,
} from './use-standalone-pdf-ocr'

function makeRun(
  text: string,
  boxMm: PdfBox,
  extra: Partial<Pick<PdfTextRun, 'source' | 'confidence'>> = {},
): PdfTextRun {
  const h = boxMm.maxY - boxMm.minY
  return {
    text,
    startMm: { x: boxMm.minX, y: boxMm.minY + h * 0.2 },
    endMm: { x: boxMm.maxX, y: boxMm.minY + h * 0.2 },
    upMm: { x: 0, y: h },
    boxMm,
    endsLine: true,
    angleDeg: 0,
    ...extra,
  }
}

function makeFakeReader(options: {
  widthMm: number
  heightMm: number
  nativeRunsByPage?: Record<number, readonly PdfTextRun[]>
  imagesByPage?: Record<number, readonly PageImagePlacement[]>
}): { reader: PdfReader; getProvider: () => PdfOcrRunsProvider | null } {
  let provider: PdfOcrRunsProvider | null = null
  const reader = {
    pageCount: 2,
    async pages() {
      return [
        {
          pageIndex: 0,
          widthMm: options.widthMm,
          heightMm: options.heightMm,
          rotation: 0,
          label: '1',
        },
        {
          pageIndex: 1,
          widthMm: options.widthMm,
          heightMm: options.heightMm,
          rotation: 0,
          label: '2',
        },
      ]
    },
    async page(pageIndex: number) {
      return {
        pageIndex,
        widthMm: options.widthMm,
        heightMm: options.heightMm,
        rotation: 0 as const,
        label: String(pageIndex + 1),
      }
    },
    async pageText(pageIndex: number) {
      const native = options.nativeRunsByPage?.[pageIndex] ?? []
      const ocr = provider ? await provider(pageIndex) : null
      const runs = ocr && ocr.length > 0 ? mergeTextRuns(native, ocr) : [...native]
      return { pageIndex, runs }
    },
    setOcrRuns(next: PdfOcrRunsProvider | null) {
      provider = next
    },
    async pageImages(pageIndex: number) {
      return [...(options.imagesByPage?.[pageIndex] ?? [])]
    },
    async linework(pageIndex: number) {
      return { pageIndex, segments: [], paths: [] }
    },
  } as unknown as PdfReader
  return { reader, getProvider: () => provider }
}

function makeDoc(
  sha256: string,
  widthMm = 150,
  heightMm = 150,
): Pick<PdfDocument, 'source' | 'pages'> {
  return {
    source: {
      assetId: sha256,
      fileName: 'scan.pdf',
      byteLength: 1024,
      pageCount: 2,
    },
    pages: [
      {
        id: 'page-a',
        sourceIndex: 0,
        label: 'A-101',
        widthMm,
        heightMm,
        rotation: 0,
        scaleRegions: [],
      },
      {
        id: 'page-b',
        sourceIndex: 1,
        label: 'A-102',
        widthMm,
        heightMm,
        rotation: 0,
        scaleRegions: [],
      },
    ],
  }
}

const renderFakeTile = async (
  _reader: PdfReader,
  _pageIndex: number,
  _pageHeightMm: number,
  plan: OcrTilePlan,
): Promise<OcrTileImage> => ({
  data: new Uint8ClampedArray(4),
  width: 1,
  height: 1,
  boxMm: plan.boxMm,
  dpi: plan.dpi,
})

describe('use-standalone-pdf-ocr', () => {
  let restoreIndex: (() => void) | null = null

  beforeEach(() => {
    const store = memoryDrawingIndexStore(new MemoryDrawingIndexBackend())
    restoreIndex = configureDrawingIndex(store)
  })

  afterEach(() => {
    restoreIndex?.()
    restoreIndex = null
  })

  it('wires reader.setOcrRuns to serve cached OcrEntry runs and clears on detach', async () => {
    const sha256 = 'sha256-standalone-cached'
    const cachedRun = makeRun(
      'ROOM 101',
      { minX: 20, minY: 30, maxX: 60, maxY: 38 },
      { source: 'ocr', confidence: 0.95 },
    )
    await writeOcrEntry(sha256, 0, {
      mode: 'full',
      modelVersion: 'test-ocr-v1',
      dpi: 300,
      runs: [cachedRun],
      meanConfidence: 0.95,
    })

    const { reader, getProvider } = makeFakeReader({ widthMm: 150, heightMm: 150 })
    const detach = attachReaderOcrRuns(reader, sha256)
    expect(getProvider()).not.toBeNull()

    const withOcr = await reader.pageText(0)
    expect(withOcr.runs.map((r) => r.text)).toEqual(['ROOM 101'])
    expect((await reader.pageText(1)).runs).toEqual([])

    detach()
    expect(getProvider()).toBeNull()
    expect((await reader.pageText(0)).runs).toEqual([])
  })

  it('detects scans, runs OCR into the index and reader.pageText, and clears cleanly', async () => {
    const sha256 = 'sha256-standalone-run'
    const doc = makeDoc(sha256)
    const { reader } = makeFakeReader({
      widthMm: 150,
      heightMm: 150,
      imagesByPage: {
        0: [{ origin: { x: 0, y: 0 }, edgeS: { x: 1, y: 0 }, edgeT: { x: 0, y: 1 }, clip: null }],
      },
    })
    const detach = attachReaderOcrRuns(reader, sha256)
    const onOcrChanged = vi.fn()
    const engine: OcrEngine = {
      modelVersion: 'test-ocr-v1',
      async recognizeTile() {
        return [
          makeRun(
            'FOUNDATION PLAN',
            { minX: 40, minY: 40, maxX: 100, maxY: 48 },
            { source: 'ocr', confidence: 0.92 },
          ),
        ]
      },
    }

    const ops = createStandaloneOcrOps({
      document: doc,
      reader,
      onOcrChanged,
      createEngine: () => engine,
      renderTile: renderFakeTile,
    })
    const controller = createPdfOcrController(ops)
    controller.setPages('page-a', ['page-a', 'page-b'])
    await vi.waitFor(() => {
      expect(controller.getState().need).toMatchObject({ needed: true, reason: 'scan' })
    })
    expect(controller.getState().hasOcr).toBe(false)
    expect((await reader.pageText(0)).runs).toEqual([])

    await controller.runCurrentPage()

    expect(controller.getState().hasOcr).toBe(true)
    expect(onOcrChanged).toHaveBeenCalledTimes(1)
    const stored = await readOcrEntry(sha256, 0)
    expect(stored?.runs.map((r) => r.text)).toEqual(['FOUNDATION PLAN'])
    expect((await reader.pageText(0)).runs.map((r) => r.text)).toEqual(['FOUNDATION PLAN'])

    await controller.clearCurrentPage()
    await vi.waitFor(() => {
      expect(controller.getState().need).toMatchObject({ needed: true, reason: 'scan' })
    })

    expect(onOcrChanged).toHaveBeenCalledTimes(2)
    expect(await readOcrEntry(sha256, 0)).toBeNull()
    expect((await reader.pageText(0)).runs).toEqual([])
    expect(controller.getState().hasOcr).toBe(false)

    detach()
    controller.dispose()
  })

  it('ignores project-view stand-in assets and resolves page indices by page id', async () => {
    const doc = makeDoc(PROJECT_VIEW_SOURCE.assetId)
    expect(pageIndexForId(doc, 'page-b')).toBe(1)
    expect(pageIndexForId(doc, 'missing')).toBeNull()

    const { reader, getProvider } = makeFakeReader({ widthMm: 150, heightMm: 150 })
    const detach = attachReaderOcrRuns(reader, PROJECT_VIEW_SOURCE.assetId)
    expect(getProvider()).toBeNull()
    detach()

    const ops = createStandaloneOcrOps({ document: doc, reader })
    expect(await ops.hasPageOcr('page-a')).toBe(false)
    expect(await ops.checkPageNeed('page-a')).toEqual({ needed: false })
  })
})
