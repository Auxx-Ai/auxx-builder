import { describe, expect, it, vi } from 'vitest'
import { deferred, flushMicrotasks } from '../../test-support/async'
import type { OcrNeedResult } from './types'
import {
  createPdfOcrController,
  hasVisibleOcrControl,
  ocrBannerText,
  type PdfOcrControllerOps,
} from './use-pdf-ocr'

function makeOps(overrides: Partial<PdfOcrControllerOps> = {}): PdfOcrControllerOps {
  return {
    checkPageNeed: vi.fn(async () => ({ needed: false }) as OcrNeedResult),
    hasPageOcr: vi.fn(async () => false),
    runOcrPages: vi.fn(async () => {}),
    clearOcrPages: vi.fn(async () => {}),
    ...overrides,
  }
}

describe('ocrBannerText', () => {
  it('returns distinct OCR banner labels for scan and shx and empty when not needed', () => {
    const scanText = ocrBannerText({ needed: true, reason: 'scan' })
    const shxText = ocrBannerText({ needed: true, reason: 'shx' })
    expect(scanText).toMatch(/scan/i)
    expect(scanText).toMatch(/OCR/)
    expect(shxText).toMatch(/CAD|SHX|stroked/i)
    expect(shxText).toMatch(/OCR/)
    expect(scanText).not.toBe(shxText)
    expect(ocrBannerText({ needed: false })).toBe('')
  })
})

describe('createPdfOcrController', () => {
  it('detects scan and shx pages and ignores stale checks after switching pages', async () => {
    const page1Need = deferred<OcrNeedResult>()
    const page2Need = deferred<OcrNeedResult>()
    const ops = makeOps({
      checkPageNeed: vi.fn((pageId: string) =>
        pageId === 'p1' ? page1Need.promise : page2Need.promise,
      ),
    })
    const controller = createPdfOcrController(ops)

    controller.setPages('p1', ['p1', 'p2'])
    controller.setPages('p2', ['p1', 'p2'])

    // Page 2 finishes first with shx; page 1 resolves late with scan and must be ignored.
    page2Need.resolve({ needed: true, reason: 'shx', shxRowCount: 40 })
    await flushMicrotasks(4)
    expect(controller.getState().need).toEqual({ needed: true, reason: 'shx', shxRowCount: 40 })
    expect(hasVisibleOcrControl(controller.getState(), true)).toBe(true)

    page1Need.resolve({ needed: true, reason: 'scan', imageAreaShare: 0.9 })
    await flushMicrotasks(4)
    expect(controller.getState().need).toEqual({ needed: true, reason: 'shx', shxRowCount: 40 })

    // Re-passing the same activePageId with a fresh array instance does not re-check.
    controller.setPages('p2', ['p1', 'p2'])
    expect(ops.checkPageNeed).toHaveBeenCalledTimes(2)
  })

  it('tracks progress while running and marks hasOcr on completion', async () => {
    const runGate = deferred<void>()
    let reportProgress: ((p: { done: number; total: number; pageLabel?: string }) => void) | null =
      null
    const ops = makeOps({
      checkPageNeed: vi.fn(async () => ({ needed: true, reason: 'scan' as const })),
      runOcrPages: vi.fn(async (_ids, { onProgress }) => {
        reportProgress = onProgress
        await runGate.promise
      }),
    })
    const controller = createPdfOcrController(ops)
    controller.setPages('p1', ['p1', 'p2'])
    await flushMicrotasks(4)

    expect(controller.getState().need).toEqual({ needed: true, reason: 'scan' })
    expect(controller.getState().hasOcr).toBe(false)

    const runningPromise = controller.runCurrentPage()
    expect(controller.getState().running).toEqual({ done: 0, total: 1 })

    reportProgress!({ done: 1, total: 1, pageLabel: 'S-101' })
    expect(controller.getState().running).toEqual({ done: 1, total: 1, pageLabel: 'S-101' })

    runGate.resolve()
    await runningPromise

    expect(controller.getState().running).toBeNull()
    expect(controller.getState().hasOcr).toBe(true)
    expect(controller.getState().error).toBeNull()
  })

  it('prioritizes the active page in runAllPages and supports cancel without setting an error', async () => {
    const runGate = deferred<void>()
    let capturedIds: readonly string[] = []
    let capturedSignal: AbortSignal | null = null
    const ops = makeOps({
      runOcrPages: vi.fn(async (ids, { signal }) => {
        capturedIds = ids
        capturedSignal = signal
        await runGate.promise
      }),
    })
    const controller = createPdfOcrController(ops)
    controller.setPages('p2', ['p1', 'p2', 'p3'])
    await flushMicrotasks(4)

    const runPromise = controller.runAllPages()
    expect(capturedIds).toEqual(['p2', 'p1', 'p3'])
    expect(controller.getState().running).toEqual({ done: 0, total: 3 })

    controller.cancel()
    expect(capturedSignal!.aborted).toBe(true)
    expect(controller.getState().running).toBeNull()
    expect(controller.getState().error).toBeNull()

    runGate.reject(new DOMException('Aborted', 'AbortError'))
    await runPromise

    expect(controller.getState().running).toBeNull()
    expect(controller.getState().error).toBeNull()
    expect(controller.getState().hasOcr).toBe(false)
  })

  it('records errors on failure and clears them on retry', async () => {
    let attempt = 0
    const ops = makeOps({
      checkPageNeed: vi.fn(async () => ({ needed: true, reason: 'shx' as const })),
      runOcrPages: vi.fn(async () => {
        attempt++
        if (attempt === 1) throw new Error('Model download failed')
      }),
    })
    const controller = createPdfOcrController(ops)
    controller.setPages('p1', ['p1'])
    await flushMicrotasks(4)

    await controller.runCurrentPage()
    expect(controller.getState().error).toBe('Model download failed')
    expect(controller.getState().hasOcr).toBe(false)

    await controller.retry()
    expect(controller.getState().error).toBeNull()
    expect(controller.getState().hasOcr).toBe(true)
  })

  it('clears OCR on the active page and re-checks page need', async () => {
    let cached = true
    const ops = makeOps({
      hasPageOcr: vi.fn(async () => cached),
      checkPageNeed: vi.fn(async () => ({ needed: true, reason: 'scan' as const })),
      clearOcrPages: vi.fn(async () => {
        cached = false
      }),
    })
    const controller = createPdfOcrController(ops)
    controller.setPages('p1', ['p1'])
    await flushMicrotasks(4)
    expect(controller.getState().hasOcr).toBe(true)

    await controller.clearCurrentPage()
    await flushMicrotasks(4)

    expect(ops.clearOcrPages).toHaveBeenCalledWith(['p1'])
    expect(controller.getState().hasOcr).toBe(false)
    expect(controller.getState().need).toEqual({ needed: true, reason: 'scan' })
  })

  it('dismisses the banner for the session and hides the control', async () => {
    const ops = makeOps({
      checkPageNeed: vi.fn(async () => ({ needed: true, reason: 'scan' as const })),
    })
    const controller = createPdfOcrController(ops)
    controller.setPages('p1', ['p1', 'p2'])
    await flushMicrotasks(4)
    expect(hasVisibleOcrControl(controller.getState(), true)).toBe(true)

    controller.dismiss()
    expect(controller.getState().dismissed).toBe(true)
    expect(hasVisibleOcrControl(controller.getState(), true)).toBe(false)

    // Dismissal stays active across page navigation in the same session.
    controller.setPages('p2', ['p1', 'p2'])
    await flushMicrotasks(4)
    expect(controller.getState().dismissed).toBe(true)
    expect(hasVisibleOcrControl(controller.getState(), true)).toBe(false)
  })
})
