/**
 * App wiring adapter connecting the local PaddleOCR worker job (`./ocr-job.ts`), scan/SHX
 * detector (`./detect.ts`), and `PdfReader` tile renderer to Project Sheets intake and its
 * background index queue (`../intake/intake-ocr.ts`).
 */
import { type PdfReader, type PdfTextRun, openPdf } from '../../integrations/pdf'
import { detectOcrNeed } from './detect'
import { runOcrJob } from './ocr-job'
import { ocrPage, ocrTitleBlockStrips } from './ocr-pass'
import { OCR_POLICY, type OcrEngine, type OcrTileImage, type OcrTilePlan } from './types'
import type { IntakeOcrDeps } from '../intake/intake-ocr'

const MM_PER_INCH = 25.4

async function readPageSize(reader: PdfReader, pageIndex: number) {
  const info = reader.page ? await reader.page(pageIndex) : (await reader.pages())[pageIndex]
  if (!info) throw new RangeError(`No page ${pageIndex} in this PDF.`)
  return info
}

/** Renders one planned OCR tile from `reader` into an RGBA `OcrTileImage` buffer. */
export async function renderOcrTileFromReader(
  reader: PdfReader,
  pageIndex: number,
  pageHeightMm: number,
  plan: OcrTilePlan,
  signal?: AbortSignal,
): Promise<OcrTileImage> {
  const pxPerMm = plan.dpi / MM_PER_INCH
  // Page mm origin is bottom-left (Y up); pixel region origin is top-left (Y down).
  const x = Math.max(0, Math.floor(plan.boxMm.minX * pxPerMm))
  const y = Math.max(0, Math.floor((pageHeightMm - plan.boxMm.maxY) * pxPerMm))
  const canvas = await reader.renderTile({
    pageIndex,
    pxPerMm,
    regionPx: { x, y, width: plan.widthPx, height: plan.heightPx },
    transient: true,
    ...(signal ? { signal } : {}),
  })
  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('2D canvas context unavailable for OCR tile rendering.')
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height)
    return {
      data: image.data,
      width: image.width,
      height: image.height,
      boxMm: plan.boxMm,
      dpi: plan.dpi,
    }
  } finally {
    canvas.width = 0
    canvas.height = 0
  }
}

/** An `OcrEngine` backed by the `pdf.ocr` worker job (`runOcrJob`). */
export function createWorkerOcrEngine(): OcrEngine {
  return {
    modelVersion: OCR_POLICY.modelVersion,
    async recognizeTile(tile, signal) {
      const result = await runOcrJob([tile], signal ? { signal } : {})
      return result.runs
    },
  }
}

/**
 * Default `IntakeOcrDeps` for Project Sheets intake and its background index queue:
 * detects scans and stroked-SHX drawings, runs fast title-block strip OCR at intake, and runs
 * full-page OCR in the background queue through the `pdf.ocr` worker.
 */
export function createDefaultIntakeOcrDeps(): IntakeOcrDeps {
  const engine = createWorkerOcrEngine()
  return {
    async detectPageNeed(bytes, pageIndex, runs, signal) {
      const reader = await openPdf(bytes)
      try {
        const info = await readPageSize(reader, pageIndex)
        const [images, linework] = await Promise.all([
          reader.pageImages?.(pageIndex, signal).catch(() => []) ?? Promise.resolve([]),
          reader.linework?.(pageIndex, signal, { paths: true }).catch(() => null) ??
            Promise.resolve(null),
        ])
        return detectOcrNeed({
          widthMm: info.widthMm,
          heightMm: info.heightMm,
          runs,
          images,
          linework,
        })
      } finally {
        reader.close?.()
      }
    },
    async ocrTitleBlock(bytes, pageIndex, nativeRuns, signal) {
      const reader = await openPdf(bytes)
      try {
        const info = await readPageSize(reader, pageIndex)
        const { mergedRuns } = await ocrTitleBlockStrips(
          {
            sourceIndex: pageIndex,
            widthMm: info.widthMm,
            heightMm: info.heightMm,
            nativeRuns,
            renderTile: (plan, tileSignal) =>
              renderOcrTileFromReader(reader, pageIndex, info.heightMm, plan, tileSignal ?? signal),
            engine,
          },
          signal ? { signal } : {},
        )
        return mergedRuns
      } finally {
        reader.close?.()
      }
    },
    async ocrFullPage(bytes, sha256, sourceIndex, nativeRuns, signal) {
      const reader = await openPdf(bytes)
      try {
        const info = await readPageSize(reader, sourceIndex)
        return await ocrPage(
          {
            sha256,
            sourceIndex,
            widthMm: info.widthMm,
            heightMm: info.heightMm,
            nativeRuns,
            renderTile: (plan, tileSignal) =>
              renderOcrTileFromReader(
                reader,
                sourceIndex,
                info.heightMm,
                plan,
                tileSignal ?? signal,
              ),
            engine,
          },
          { mode: 'full', ...(signal ? { signal } : {}) },
        )
      } finally {
        reader.close?.()
      }
    },
  }
}

/** Convenience helper to detect whether a page of an open `PdfReader` needs OCR. */
export async function detectReaderPageOcrNeed(
  reader: PdfReader,
  pageIndex: number,
  runs: readonly PdfTextRun[],
  signal?: AbortSignal,
) {
  const info = await readPageSize(reader, pageIndex)
  const [images, linework] = await Promise.all([
    reader.pageImages?.(pageIndex, signal).catch(() => []) ?? Promise.resolve([]),
    reader.linework?.(pageIndex, signal, { paths: true }).catch(() => null) ??
      Promise.resolve(null),
  ])
  return detectOcrNeed({
    widthMm: info.widthMm,
    heightMm: info.heightMm,
    runs,
    images,
    linework,
  })
}
