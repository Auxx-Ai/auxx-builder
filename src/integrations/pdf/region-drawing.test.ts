/**
 * The worker's region bitmaps over a pdf-lib file read by pdf.js in Node: the refusals before any
 * canvas is made. Node has no `OffscreenCanvas`, so the drawing itself is checked in the browser.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { PDFDocument } from 'pdf-lib'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { PDF_PAGE_CLEANUP } from '../../config/pdf-policy'
import { hiddenMaskOf } from './hidden-ops'
import { LINEWORK_OPS } from './linework'
import { PDF_RENDER_REASON } from './reader'
import {
  type PdfRegionBitmaps,
  createPageBudget,
  createPageCleanup,
  createRegionBitmaps,
} from './region-drawing'

let document: PDFDocumentProxy
let destroy: () => Promise<void>
let drawer: PdfRegionBitmaps
const close = vi.fn()

beforeAll(async () => {
  const pdf = await PDFDocument.create()
  pdf.addPage([612, 792])
  const task = getDocument({ data: await pdf.save(), verbosity: 0 })
  destroy = () => task.destroy()
  document = await task.promise
  drawer = createRegionBitmaps(document, close)
})

afterAll(async () => {
  await destroy()
})

describe('createRegionBitmaps', () => {
  it('has the file’s page count and closes with the opener’s close', () => {
    expect(drawer.pageCount).toBe(1)
    drawer.close()
    expect(close).toHaveBeenCalledOnce()
  })

  it('refuses a page the file does not have, a bad scale and an empty region', async () => {
    await expect(drawer.draw({ pageIndex: 1, pxPerMm: 4 })).rejects.toThrow(PDF_RENDER_REASON)
    await expect(drawer.draw({ pageIndex: -1, pxPerMm: 4 })).rejects.toThrow(PDF_RENDER_REASON)
    await expect(drawer.draw({ pageIndex: 0, pxPerMm: 0 })).rejects.toThrow(PDF_RENDER_REASON)
    await expect(drawer.draw({ pageIndex: 0, pxPerMm: Number.NaN })).rejects.toThrow(
      PDF_RENDER_REASON,
    )
    await expect(
      drawer.draw({
        pageIndex: 0,
        pxPerMm: 4,
        regionPx: { x: 100_000, y: 0, width: 512, height: 512 },
      }),
    ).rejects.toThrow(PDF_RENDER_REASON)
  })

  it('rejects with an AbortError for a cancelled request', async () => {
    await expect(
      drawer.draw({ pageIndex: 0, pxPerMm: 4, signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ name: 'AbortError' })
  })
})

/** What the tests read of a `render` call. */
interface RenderParams {
  canvas: { width: number }
  operationsFilter?: (index: number, list: { fnArray: number[]; lastChunk: boolean }) => boolean
}

/** A fake pdf.js document whose pages render until `finish` and record their cleanups. */
function fakeDocument(numPages = 8) {
  const cleanups: number[] = []
  const documentCleanups: boolean[] = []
  const renders: { pageIndex: number; params: RenderParams; finish: () => void }[] = []
  const proxies = Array.from({ length: numPages }, (_, i) => ({
    rotate: 0,
    view: [0, 0, 612, 792],
    userUnit: 1,
    getViewport: () => ({}),
    render: (params: RenderParams) => {
      let finish = () => {}
      const promise = new Promise<void>((resolve) => {
        finish = resolve
      })
      renders.push({ pageIndex: i, params, finish })
      return { promise, cancel: () => {} }
    },
    cleanup: () => {
      cleanups.push(i)
      return true
    },
  }))
  const document = {
    numPages,
    getPage: async (n: number) => proxies[n - 1],
    cleanup: async (keepLoadedFonts?: boolean) => {
      documentCleanups.push(keepLoadedFonts ?? false)
    },
  }
  return { document: document as unknown as PDFDocumentProxy, cleanups, documentCleanups, renders }
}

/** A stand-in for `OffscreenCanvas`, which Node lacks. */
class FakeCanvas {
  constructor(
    public width: number,
    public height: number,
  ) {}
  transferToImageBitmap() {
    return { close() {} } as ImageBitmap
  }
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('page cleanup', () => {
  const { keptPages } = PDF_PAGE_CLEANUP
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  /** Draws `index` from start to end on `pages`. */
  const drawn = (
    pages: ReturnType<typeof createPageCleanup>,
    index: number,
    page: { cleanup(): boolean },
  ) => {
    pages.started(index, page)
    pages.finished(index, page)
  }

  const fakePages = (count: number, cleanups: number[]) =>
    Array.from({ length: count }, (_, i) => ({
      cleanup: () => {
        cleanups.push(i)
        return true
      },
    }))

  it('keeps three pages parsed per opened document', () => {
    expect(keptPages).toBe(3)
    expect(PDF_PAGE_CLEANUP.idleDocumentCleanupMs).toBeGreaterThan(0)
  })

  it('cleans the least recently drawn pages beyond the kept ones, not the recently used', () => {
    const cleanups: number[] = []
    const page = fakePages(8, cleanups)
    const pages = createPageCleanup({ cleanup: async () => {} })
    for (const i of [0, 1, 2]) drawn(pages, i, page[i])
    expect(cleanups).toEqual([])
    // Page 0 is drawn again, so page 1 is now the least recently used.
    drawn(pages, 0, page[0])
    drawn(pages, 3, page[3])
    expect(cleanups).toEqual([1])
    for (const i of [4, 5]) drawn(pages, i, page[i])
    expect(cleanups).toEqual([1, 2, 0])
    // Drawing a kept page again cleans nothing.
    drawn(pages, 4, page[4])
    expect(cleanups).toEqual([1, 2, 0])
    pages.close()
  })

  it('cleans a page that fell out while it was drawn once its drawing ends', () => {
    const cleanups: number[] = []
    const page = fakePages(8, cleanups)
    const pages = createPageCleanup({ cleanup: async () => {} })
    pages.started(0, page[0])
    for (const i of [1, 2, 3]) drawn(pages, i, page[i])
    // Page 0 fell out of the kept pages but is still being drawn: not cleaned yet.
    expect(cleanups).toEqual([])
    pages.finished(0, page[0])
    expect(cleanups).toEqual([0])
    pages.close()
  })

  it('waits for every drawing of a page that fell out before cleaning it', () => {
    const cleanups: number[] = []
    const page = fakePages(8, cleanups)
    const pages = createPageCleanup({ cleanup: async () => {} })
    pages.started(0, page[0])
    pages.started(0, page[0])
    for (const i of [1, 2, 3]) drawn(pages, i, page[i])
    pages.finished(0, page[0])
    expect(cleanups).toEqual([])
    pages.finished(0, page[0])
    expect(cleanups).toEqual([0])
    pages.close()
  })

  it('cleans the whole document, fonts kept, after a while without drawing', () => {
    vi.useFakeTimers()
    const documentCleanups: boolean[] = []
    const pages = createPageCleanup({
      cleanup: async (keepLoadedFonts) => void documentCleanups.push(keepLoadedFonts ?? false),
    })
    const page = fakePages(keptPages + 2, [])
    // Pages beyond the kept ones were drawn, so one was cleaned.
    for (let i = 0; i <= keptPages; i++) drawn(pages, i, page[i])
    pages.started(0, page[0])
    // Not while a drawing runs.
    vi.advanceTimersByTime(PDF_PAGE_CLEANUP.idleDocumentCleanupMs * 2)
    expect(documentCleanups).toEqual([])
    pages.finished(0, page[0])
    vi.advanceTimersByTime(PDF_PAGE_CLEANUP.idleDocumentCleanupMs - 1)
    // A new drawing restarts the wait.
    drawn(pages, 1, page[1])
    vi.advanceTimersByTime(PDF_PAGE_CLEANUP.idleDocumentCleanupMs - 1)
    expect(documentCleanups).toEqual([])
    vi.advanceTimersByTime(1)
    expect(documentCleanups).toEqual([true])
    pages.close()
  })

  it('keeps the document parsed after a pause when only the kept pages were drawn', () => {
    vi.useFakeTimers()
    const documentCleanups: boolean[] = []
    const cleanups: number[] = []
    const pages = createPageCleanup({
      cleanup: async (keepLoadedFonts) => void documentCleanups.push(keepLoadedFonts ?? false),
    })
    const page = fakePages(keptPages + 2, cleanups)
    // Only the kept pages, drawn again and again: nothing to free, the next drawing stays fast.
    for (let round = 0; round < 3; round++)
      for (let i = 0; i < keptPages; i++) drawn(pages, i, page[i])
    vi.advanceTimersByTime(PDF_PAGE_CLEANUP.idleDocumentCleanupMs * 3)
    expect(documentCleanups).toEqual([])
    expect(cleanups).toEqual([])
    // One more page cleans the least recently drawn one, and the pause then cleans the document.
    drawn(pages, keptPages, page[keptPages])
    expect(cleanups).toEqual([0])
    vi.advanceTimersByTime(PDF_PAGE_CLEANUP.idleDocumentCleanupMs)
    expect(documentCleanups).toEqual([true])
    // A page that falls out while it is drawn counts once it is cleaned.
    pages.started(0, page[0])
    for (let i = 1; i <= keptPages; i++) drawn(pages, i, page[i])
    vi.advanceTimersByTime(PDF_PAGE_CLEANUP.idleDocumentCleanupMs * 3)
    expect(cleanups).toEqual([0])
    expect(documentCleanups).toEqual([true])
    pages.finished(0, page[0])
    expect(cleanups).toEqual([0, 0])
    vi.advanceTimersByTime(PDF_PAGE_CLEANUP.idleDocumentCleanupMs)
    expect(documentCleanups).toEqual([true, true])
    // After that, drawing the kept pages again does not clean the document again.
    for (let i = 1; i <= keptPages; i++) drawn(pages, i, page[i])
    vi.advanceTimersByTime(PDF_PAGE_CLEANUP.idleDocumentCleanupMs * 3)
    expect(documentCleanups).toEqual([true, true])
    pages.close()
  })

  it('stops the idle cleanup when closed, and survives a cleanup that throws', () => {
    vi.useFakeTimers()
    const cleanup = vi.fn(async () => {
      throw new Error('startCleanup: Page 1 is currently rendering.')
    })
    const pages = createPageCleanup({ cleanup })
    const page = fakePages(keptPages + 1, [])
    for (let i = 0; i <= keptPages; i++) drawn(pages, i, page[i])
    pages.close()
    vi.advanceTimersByTime(PDF_PAGE_CLEANUP.idleDocumentCleanupMs * 2)
    expect(cleanup).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)

    const throwing = createPageCleanup({
      cleanup: () => {
        throw new Error('rendering')
      },
    })
    for (let i = 0; i <= keptPages; i++) drawn(throwing, i, page[i])
    expect(() => vi.advanceTimersByTime(PDF_PAGE_CLEANUP.idleDocumentCleanupMs)).not.toThrow()
    throwing.close()
  })

  it('one budget keeps the pages last drawn over every document of the thread', () => {
    // Sheet files of a project: one page each. A budget per document kept every one parsed.
    const budget = createPageBudget(keptPages)
    const cleanups: number[] = []
    const page = fakePages(keptPages + 3, cleanups)
    const sheets = page.map(() =>
      createPageCleanup({ cleanup: async () => {} }, PDF_PAGE_CLEANUP, budget),
    )
    for (const [i, sheet] of sheets.entries()) drawn(sheet, 0, page[i])
    expect(budget.size()).toBe(keptPages)
    expect(cleanups).toEqual([0, 1, 2])
    // Drawing an older sheet again keeps it; a sheet being drawn is cleaned once its drawing ends.
    sheets[3].started(0, page[3])
    for (const i of [4, 5, 0]) drawn(sheets[i], 0, page[i])
    expect(cleanups).toEqual([0, 1, 2])
    drawn(sheets[1], 0, page[1])
    expect(cleanups).toEqual([0, 1, 2, 4])
    sheets[3].finished(0, page[3])
    expect(cleanups).toEqual([0, 1, 2, 4, 3])
    // A closed document leaves the budget without a cleanup.
    sheets[1].close()
    expect(budget.size()).toBe(keptPages - 1)
    for (const sheet of sheets) sheet.close()
    expect(budget.size()).toBe(0)
  })

  it('a transient drawing (a picture) keeps no page, nor evicts a kept one', () => {
    const cleanups: number[] = []
    const page = fakePages(keptPages + 2, cleanups)
    const pages = createPageCleanup({ cleanup: async () => {} })
    for (let i = 0; i < keptPages; i++) drawn(pages, i, page[i])
    const picture = keptPages + 1
    pages.started(picture, page[picture], true)
    expect(cleanups).toEqual([])
    pages.finished(picture, page[picture])
    expect(cleanups).toEqual([picture])
    // A picture of a kept page leaves it kept.
    pages.started(0, page[0], true)
    pages.finished(0, page[0])
    expect(cleanups).toEqual([picture])
    pages.close()
  })

  it('region drawings clean pages beyond the kept ones, after their render ends', async () => {
    vi.stubGlobal('OffscreenCanvas', FakeCanvas)
    const { document, cleanups, documentCleanups, renders } = fakeDocument()
    const regions = createRegionBitmaps(document, () => {})
    const request = (pageIndex: number, signal?: AbortSignal) =>
      regions.draw({
        pageIndex,
        pxPerMm: 1,
        regionPx: { x: 0, y: 0, width: 16, height: 16 },
        signal,
      })
    // Page 0 starts and keeps rendering while pages 1 to 3 are drawn.
    const first = request(0)
    await settle()
    for (const i of [1, 2, 3]) {
      const drawing = request(i)
      await settle()
      renders.at(-1)?.finish()
      await drawing
    }
    expect(cleanups).toEqual([])
    renders[0].finish()
    await first
    expect(cleanups).toEqual([0])
    // A cancelled drawing still counts as a use and still cleans.
    const controller = new AbortController()
    const cancelled = request(4, controller.signal)
    await settle()
    controller.abort()
    renders.at(-1)?.finish()
    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })
    expect(cleanups).toEqual([0, 1])
    regions.close()
    expect(documentCleanups).toEqual([])
  })
})

describe('hidden drawing items in the region drawing', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })
  const region = { x: 0, y: 0, width: 16, height: 16 }
  const P = LINEWORK_OPS.constructPath
  /** Runs a drawing's filter over a list arriving, then finishes the drawing. */
  const play = (render: { params: RenderParams; finish: () => void }, fnArray: number[]) => {
    const kept = fnArray.map(
      (_, index) => render.params.operationsFilter?.(index, { fnArray, lastChunk: false }) ?? true,
    )
    render.finish()
    return kept
  }

  it('draws exactly as ever without a mask: no filter is given to pdf.js', async () => {
    vi.stubGlobal('OffscreenCanvas', FakeCanvas)
    const { document, renders } = fakeDocument()
    const regions = createRegionBitmaps(document, () => {}, createPageBudget(4))
    for (const hidden of [undefined, null]) {
      const drawing = regions.draw({ pageIndex: 0, pxPerMm: 1, regionPx: region, hidden })
      await settle()
      expect(renders.at(-1)!.params).not.toHaveProperty('operationsFilter')
      renders.at(-1)!.finish()
      await drawing
    }
    regions.close()
  })

  it('filters with the mask and says it was applied', async () => {
    vi.stubGlobal('OffscreenCanvas', FakeCanvas)
    const { document, renders } = fakeDocument()
    const regions = createRegionBitmaps(document, () => {}, createPageBudget(4))
    const told = vi.fn()
    const drawing = regions.draw({
      pageIndex: 0,
      pxPerMm: 1,
      regionPx: region,
      hidden: hiddenMaskOf([1], 3),
      onHiddenDrawn: told,
    })
    await settle()
    expect(play(renders[0]!, [P, P, P])).toEqual([true, false, true])
    await drawing
    expect(renders).toHaveLength(1)
    expect(told.mock.calls).toEqual([[true]])
    regions.close()
  })

  it('draws again, whole, on a cleared canvas when the list does not match', async () => {
    vi.stubGlobal('OffscreenCanvas', FakeCanvas)
    const { document, renders } = fakeDocument()
    const regions = createRegionBitmaps(document, () => {}, createPageBudget(4))
    const told = vi.fn()
    const drawing = regions.draw({
      pageIndex: 0,
      pxPerMm: 1,
      regionPx: region,
      hidden: hiddenMaskOf([0], 3),
      onHiddenDrawn: told,
    })
    await settle()
    play(renders[0]!, [P, P])
    await settle()
    expect(renders).toHaveLength(2)
    expect(renders[1]!.params).not.toHaveProperty('operationsFilter')
    expect(renders[1]!.params.canvas).toBe(renders[0]!.params.canvas)
    renders[1]!.finish()
    await drawing
    expect(told.mock.calls).toEqual([[false]])
    regions.close()
  })

  it('stops at a cancellation between the two drawings', async () => {
    vi.stubGlobal('OffscreenCanvas', FakeCanvas)
    const { document, renders } = fakeDocument()
    const regions = createRegionBitmaps(document, () => {}, createPageBudget(4))
    const controller = new AbortController()
    const drawing = regions.draw({
      pageIndex: 0,
      pxPerMm: 1,
      regionPx: region,
      hidden: hiddenMaskOf([0], 3),
      signal: controller.signal,
    })
    await settle()
    controller.abort()
    play(renders[0]!, [P, P])
    await expect(drawing).rejects.toMatchObject({ name: 'AbortError' })
    expect(renders).toHaveLength(1)
    regions.close()
  })
})
