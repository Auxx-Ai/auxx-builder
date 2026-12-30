/**
 * Standalone PDF tab OCR wiring. Connects `usePdfOcr`, `DrawingIndexStore` OCR cache entries, and
 * `reader.setOcrRuns` so Search, Select text, Copy, and Highlights immediately include cached OCR
 * runs.
 */
import { useEffect, useMemo } from 'react'
import type { PdfReader, PdfTextRun } from '../../integrations/pdf'
import type { PdfDocument } from '../model/document'
import { isProjectViewAsset } from '../store/project-view-source'
import {
  createWorkerOcrEngine,
  detectReaderPageOcrNeed,
  renderOcrTileFromReader,
} from './intake-adapter'
import { clearOcrEntry, ocrPage, readOcrEntry } from './ocr-pass'
import type { OcrEngine, OcrNeedResult, OcrTileImage, OcrTilePlan } from './types'
import {
  usePdfOcr,
  type PdfOcrControllerOps,
  type PdfOcrHookResult,
  type PdfOcrRunOptions,
} from './use-pdf-ocr'

const EMPTY_PAGE_IDS: readonly string[] = []

/** Input for `useStandalonePdfOcr`. */
export interface StandalonePdfOcrInput {
  document: PdfDocument | null
  reader: PdfReader | null
  activePageId: string | null
  enabled?: boolean
  onOcrChanged?: () => void
}

/** Input for `createStandaloneOcrOps` (plain TypeScript operations backing `useStandalonePdfOcr`). */
export interface StandaloneOcrOpsInput {
  document: Pick<PdfDocument, 'source' | 'pages'> | null
  reader: PdfReader | null
  onOcrChanged?: () => void
  /** Test seam; defaults to `createWorkerOcrEngine`. */
  createEngine?: () => OcrEngine
  /** Test seam; defaults to `renderOcrTileFromReader`. */
  renderTile?: (
    reader: PdfReader,
    pageIndex: number,
    pageHeightMm: number,
    plan: OcrTilePlan,
    signal?: AbortSignal,
  ) => Promise<OcrTileImage>
}

function abortError(): Error {
  return typeof DOMException !== 'undefined'
    ? new DOMException('OCR aborted', 'AbortError')
    : Object.assign(new Error('OCR aborted'), { name: 'AbortError' })
}

/** Resolves a `PdfPage.id` to its 0-based `sourceIndex` in `document`, or null when absent. */
export function pageIndexForId(
  document: Pick<PdfDocument, 'pages'> | null | undefined,
  pageId: string,
): number | null {
  const page = document?.pages.find((candidate) => candidate.id === pageId)
  return page ? page.sourceIndex : null
}

/**
 * Wires cached `DrawingIndexStore` OCR runs into `reader.setOcrRuns` so `reader.pageText`
 * immediately includes OCR runs. Returns a cleanup function that clears the provider.
 */
export function attachReaderOcrRuns(
  reader: PdfReader | null | undefined,
  sha256: string | null | undefined,
): () => void {
  if (!reader?.setOcrRuns || !sha256 || isProjectViewAsset(sha256)) return () => {}
  reader.setOcrRuns(async (pageIndex) => {
    const entry = await readOcrEntry(sha256, pageIndex)
    return entry?.runs ?? null
  })
  return () => {
    reader.setOcrRuns?.(null)
  }
}

async function readNativeRuns(reader: PdfReader, sourceIndex: number): Promise<PdfTextRun[]> {
  const pageText = await reader.pageText(sourceIndex)
  return pageText.runs.filter((run) => run.source !== 'ocr')
}

/**
 * Builds the `PdfOcrControllerOps` for a standalone PDF document and its open `PdfReader`.
 * Exported separately from the React hook so unit tests can verify detection, OCR runs,
 * cache persistence, and clearing without mounting canvas components.
 */
export function createStandaloneOcrOps(input: StandaloneOcrOpsInput): PdfOcrControllerOps {
  const sha256 = input.document?.source?.assetId ?? null
  const validSha = sha256 && !isProjectViewAsset(sha256) ? sha256 : null
  const createEngine = input.createEngine ?? createWorkerOcrEngine
  const renderTile = input.renderTile ?? renderOcrTileFromReader

  return {
    async hasPageOcr(pageId) {
      if (!validSha) return false
      const sourceIndex = pageIndexForId(input.document, pageId)
      if (sourceIndex === null) return false
      const entry = await readOcrEntry(validSha, sourceIndex)
      return entry !== null
    },

    async checkPageNeed(pageId): Promise<OcrNeedResult> {
      if (!validSha || !input.reader) return { needed: false }
      const sourceIndex = pageIndexForId(input.document, pageId)
      if (sourceIndex === null) return { needed: false }
      const nativeRuns = await readNativeRuns(input.reader, sourceIndex)
      return detectReaderPageOcrNeed(input.reader, sourceIndex, nativeRuns)
    },

    async runOcrPages(pageIds: readonly string[], options: PdfOcrRunOptions): Promise<void> {
      const { document, reader, onOcrChanged } = input
      if (!validSha || !document || !reader || pageIds.length === 0) return

      const targets = pageIds
        .map((id) => document.pages.find((candidate) => candidate.id === id) ?? null)
        .filter((page): page is NonNullable<typeof page> => page !== null)
      if (targets.length === 0) return

      const engine = createEngine()
      try {
        for (let i = 0; i < targets.length; i++) {
          if (options.signal.aborted) throw abortError()
          const page = targets[i]!
          options.onProgress({ done: i, total: targets.length, pageLabel: page.label })
          const nativeRuns = await readNativeRuns(reader, page.sourceIndex)
          if (options.signal.aborted) throw abortError()
          await ocrPage(
            {
              sha256: validSha,
              sourceIndex: page.sourceIndex,
              pages: document.pages.length,
              widthMm: page.widthMm,
              heightMm: page.heightMm,
              nativeRuns,
              renderTile: (plan, tileSignal) =>
                renderTile(
                  reader,
                  page.sourceIndex,
                  page.heightMm,
                  plan,
                  tileSignal ?? options.signal,
                ),
              engine,
            },
            { mode: 'full', signal: options.signal },
          )
          onOcrChanged?.()
          options.onProgress({ done: i + 1, total: targets.length, pageLabel: page.label })
        }
      } finally {
        engine.dispose?.()
      }
    },

    async clearOcrPages(pageIds: readonly string[]): Promise<void> {
      if (!validSha || !input.document) return
      let cleared = false
      for (const pageId of pageIds) {
        const sourceIndex = pageIndexForId(input.document, pageId)
        if (sourceIndex === null) continue
        await clearOcrEntry(validSha, sourceIndex)
        cleared = true
      }
      if (cleared) input.onOcrChanged?.()
    },
  }
}

/**
 * React hook wiring standalone PDF OCR detection, execution, cache clearing, and
 * `reader.setOcrRuns` into the active standalone PDF tab.
 */
export function useStandalonePdfOcr(input: StandalonePdfOcrInput): PdfOcrHookResult {
  const enabled = input.enabled ?? true
  const document = enabled ? input.document : null
  const reader = enabled ? input.reader : null
  const sha256 = document?.source?.assetId ?? null
  const validSha = sha256 && !isProjectViewAsset(sha256) ? sha256 : null

  useEffect(() => attachReaderOcrRuns(reader, validSha), [reader, validSha])

  const allPageIds = useMemo(
    () => (document && validSha ? document.pages.map((page) => page.id) : EMPTY_PAGE_IDS),
    [document, validSha],
  )

  const ops = useMemo(
    () =>
      createStandaloneOcrOps({
        document,
        reader,
        onOcrChanged: input.onOcrChanged,
      }),
    [document, reader, input.onOcrChanged],
  )

  return usePdfOcr({
    ...ops,
    activePageId: document && reader && validSha ? input.activePageId : null,
    allPageIds,
  })
}
