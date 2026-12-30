/**
 * A page region drawn on an `OffscreenCanvas` and handed back as an `ImageBitmap`, for the drawing
 * workers (`./drawing-pool.ts`). The same steps as the reader's `renderTile` (`./reader.ts`): the
 * page at `pxPerMm`, turned by its own `/Rotate` plus the view's, the region clipped to the page,
 * on white, with the layer visibility and the hidden mask (`./hidden-ops.ts`) of the request and
 * `ENABLE_STORAGE`.
 *
 * A worker's document has no form values (pages whose widgets have values are drawn on the main
 * thread, `drawsOnMainThread` of the pool), so `ENABLE_STORAGE` draws the file's own appearances
 * as the reader does for a field without a value. pdf.js applies transfer functions, soft masks
 * and knockout groups without SVG filters here (its canvas fallbacks; `workerDrawing()`).
 *
 * pdf.js keeps what it parsed and decoded of every drawn page until the page is cleaned
 * (`PDF_PAGE_CLEANUP`), so only the `keptPages` most recently drawn pages of this thread, over all
 * its documents, stay parsed; the others are cleaned once no drawing of theirs runs, and the whole
 * document is cleaned after `idleDocumentCleanupMs` without drawing when pages beyond the kept ones
 * were drawn since its last cleanup.
 */
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { PDF_PAGE_CLEANUP } from '../../config/pdf-policy'
import { MM_PER_POINT } from '../../units/paper'
import { PDF_ANNOTATION_MODE_ENABLE_STORAGE } from './form-storage'
import { type HiddenOpFilter, drawWithHidden } from './hidden-ops'
import { layerVisibilityKey } from './layers'
import { normalizeRotation, pageSizeMm } from './page-geometry'
import {
  PDF_MAX_CANVAS_PIXELS,
  PDF_RENDER_REASON,
  type PdfTileRequest,
  clipRegion,
  pagePixelSize,
  previewPxPerMm,
} from './reader'

/** An open PDF that draws page regions as bitmaps (pages from 0). */
export interface PdfRegionBitmaps {
  pageCount: number
  /**
   * The region of the request drawn into a bitmap of its size. Rejects with an `AbortError` when
   * the request's signal aborts, else with `PDF_RENDER_REASON`.
   */
  draw(request: PdfTileRequest): Promise<ImageBitmap>
  close(): void
}

type OptionalContentConfig = Awaited<ReturnType<PDFDocumentProxy['getOptionalContentConfig']>>

/** How many optional content configurations are kept, one per visibility combination (as the reader). */
const LAYER_CONFIG_CACHE = 8

/** The error a cancelled drawing rejects with. */
const abortError = () => new DOMException('The PDF drawing was canceled.', 'AbortError')

/** What of a page `createPageCleanup` cleans. */
type CleanablePage = Pick<PDFPageProxy, 'cleanup'>

/** What of a document `createPageCleanup` cleans. */
type CleanableDocument = Pick<PDFDocumentProxy, 'cleanup'>

/** One kept page in a `PageBudget`: `evict` is called when it falls out. */
export interface PageBudgetEntry {
  evict(): void
}

/**
 * The pages kept parsed over every document of one thread (a drawing worker): least recently used
 * first, at most `keptPages`. A project's sheet files are one page each, so a budget per document
 * kept every open sheet's page parsed (its operator list, often 100 MB and more for a CAD sheet)
 * until the file closed; one budget over the worker's files keeps only the pages last drawn there.
 */
export interface PageBudget {
  /** Marks `entry` the most recently used, then evicts the least recently used beyond the limit. */
  use(entry: PageBudgetEntry): void
  /** Forgets `entry` without evicting it. */
  remove(entry: PageBudgetEntry): void
  /** Entries kept now (tests, telemetry). */
  size(): number
}

export function createPageBudget(keptPages: number): PageBudget {
  const kept = new Set<PageBudgetEntry>()
  return {
    use(entry) {
      kept.delete(entry)
      kept.add(entry)
      for (const oldest of kept) {
        if (kept.size <= keptPages) break
        kept.delete(oldest)
        oldest.evict()
      }
    },
    remove(entry) {
      kept.delete(entry)
    },
    size: () => kept.size,
  }
}

/**
 * Keeps the most recently drawn pages of `document` parsed and cleans the rest
 * (`PDF_PAGE_CLEANUP`): the `keptPages` of its own, or those `budget` keeps over every document of
 * the thread (a drawing worker's). Call `started` when a page's drawing starts and `finished` when
 * it ends, however it ends; both mark the page used. A page that falls out of the kept pages while
 * one of its drawings runs is cleaned when its last drawing ends (pdf.js defers a cleanup during a
 * drawing but forgets it when another drawing of the page starts). After `idleDocumentCleanupMs`
 * with no drawing running the whole document is cleaned, loaded fonts kept, but only when a page
 * was cleaned since the last document cleanup: until then pdf.js holds only the kept pages and what
 * they use, which is kept on purpose, and cleaning it made the next drawing parse its page again
 * (zooming a dense sheet to 400 % after a pause took 655 ms instead of 450 ms). `close` stops that
 * and forgets the pages.
 */
export function createPageCleanup(
  document: CleanableDocument,
  policy: { keptPages: number; idleDocumentCleanupMs: number } = PDF_PAGE_CLEANUP,
  budget: PageBudget = createPageBudget(policy.keptPages),
) {
  /** The kept pages by index, each an entry of `budget`. */
  const kept = new Map<number, PageBudgetEntry & { page: CleanablePage }>()
  /** Pages that fell out of `kept` while being drawn, cleaned when their drawings end. */
  const dropped = new Set<number>()
  /** Drawings running per page index. */
  const running = new Map<number, number>()
  let drawing = 0
  /** Whether a page was cleaned since the document was opened or last cleaned. */
  let pagesCleaned = false
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  let closed = false

  const clean = (page: CleanablePage) => {
    pagesCleaned = true
    try {
      page.cleanup()
    } catch {
      // A failed cleanup only keeps memory.
    }
  }

  /** Marks page `index` used (kept, the most recent in the budget), which may evict others. */
  const use = (index: number, page: CleanablePage) => {
    dropped.delete(index)
    let entry = kept.get(index)
    if (entry) entry.page = page
    else {
      const made: PageBudgetEntry & { page: CleanablePage } = {
        page,
        evict() {
          if (kept.get(index) !== made) return
          kept.delete(index)
          if (running.has(index)) dropped.add(index)
          else clean(made.page)
        },
      }
      entry = made
      kept.set(index, entry)
    }
    budget.use(entry)
  }

  const forgetAll = () => {
    for (const entry of kept.values()) budget.remove(entry)
    kept.clear()
  }

  const stopIdleTimer = () => {
    if (idleTimer !== undefined) clearTimeout(idleTimer)
    idleTimer = undefined
  }

  const cleanIdleDocument = () => {
    idleTimer = undefined
    // Nothing beyond the kept pages was parsed since the last time: keep them.
    if (closed || drawing > 0 || !pagesCleaned) return
    // pdf.js cleans every page with it, so none stays parsed.
    forgetAll()
    pagesCleaned = false
    try {
      // Rejects (or throws) when a page is being drawn after all; that page is cleaned in turn.
      void document.cleanup(true).catch(() => {})
    } catch {
      // As above.
    }
  }

  return {
    /**
     * A drawing of page `index` (from 0) starts; a `transient` one (a picture) does not keep the
     * page: it is cleaned when its drawings end unless it is kept for others.
     */
    started(index: number, page: CleanablePage, transient = false) {
      if (closed) return
      stopIdleTimer()
      drawing++
      running.set(index, (running.get(index) ?? 0) + 1)
      if (transient) {
        if (!kept.has(index)) dropped.add(index)
      } else use(index, page)
    },
    /** A drawing of page `index` that `started` ended: drawn, failed or cancelled. */
    finished(index: number, page: CleanablePage) {
      if (closed) return
      drawing--
      const left = (running.get(index) ?? 1) - 1
      if (left > 0) running.set(index, left)
      else running.delete(index)
      if (kept.has(index)) use(index, page)
      else if (left === 0 && dropped.delete(index)) clean(page)
      if (drawing === 0) idleTimer = setTimeout(cleanIdleDocument, policy.idleDocumentCleanupMs)
    },
    /** Stops the idle cleanup and forgets the pages (the document is being destroyed). */
    close() {
      closed = true
      stopIdleTimer()
      forgetAll()
      dropped.clear()
      running.clear()
    },
  }
}

/**
 * The pages this thread keeps parsed over all its region documents (`createRegionBitmaps`): one
 * budget per drawing worker (each worker has its own module), `PDF_PAGE_CLEANUP.keptPages`.
 */
let threadBudget: PageBudget | null = null
const threadPageBudget = () => {
  threadBudget ??= createPageBudget(PDF_PAGE_CLEANUP.keptPages)
  return threadBudget
}

/** The region bitmaps of `document` (opened with `workerDrawing()`); `close` ends it. */
export function createRegionBitmaps(
  document: PDFDocumentProxy,
  close: () => void,
  budget: PageBudget = threadPageBudget(),
): PdfRegionBitmaps {
  const pages = createPageCleanup(document, PDF_PAGE_CLEANUP, budget)
  const layerConfigs = new Map<string, Promise<OptionalContentConfig>>()

  /** The configuration for a visibility override, or `undefined` for the file's default. */
  const layerConfig = (visibility: Readonly<Record<string, boolean>> | undefined) => {
    const key = layerVisibilityKey(visibility)
    if (!key || !visibility) return undefined
    let config = layerConfigs.get(key)
    if (!config) {
      config = document.getOptionalContentConfig().then((c) => {
        for (const [id, visible] of Object.entries(visibility)) {
          if (c.getGroup(id)) c.setVisibility(id, visible)
        }
        return c
      })
      layerConfigs.set(key, config)
      if (layerConfigs.size > LAYER_CONFIG_CACHE) {
        layerConfigs.delete(layerConfigs.keys().next().value as string)
      }
    }
    return config
  }

  const draw = async (request: PdfTileRequest): Promise<ImageBitmap> => {
    const { signal } = request
    if (signal?.aborted) throw abortError()
    const { pageIndex } = request
    if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= document.numPages)
      throw new Error(PDF_RENDER_REASON)
    let proxy: PDFPageProxy
    try {
      proxy = await document.getPage(pageIndex + 1)
    } catch {
      throw new Error(PDF_RENDER_REASON)
    }
    if (signal?.aborted) throw abortError()
    const rotation = normalizeRotation(
      normalizeRotation(proxy.rotate) + (request.viewRotation ?? 0),
    )
    const size = pageSizeMm({ view: [...proxy.view], userUnit: proxy.userUnit || 1 })
    const pxPerMm = request.longEdgePx ? previewPxPerMm(size, request.longEdgePx) : request.pxPerMm
    if (!(pxPerMm > 0) || !Number.isFinite(pxPerMm)) throw new Error(PDF_RENDER_REASON)
    const region = clipRegion(request.regionPx, pagePixelSize(size, rotation, pxPerMm))
    if (!region || region.width * region.height > PDF_MAX_CANVAS_PIXELS)
      throw new Error(PDF_RENDER_REASON)
    const canvas = new OffscreenCanvas(region.width, region.height)
    // The viewport's scale is per PDF point; pdf.js applies the page's `UserUnit` itself.
    const viewport = proxy.getViewport({
      scale: pxPerMm * MM_PER_POINT,
      rotation,
      offsetX: -region.x,
      offsetY: -region.y,
    })
    let task: ReturnType<PDFPageProxy['render']> | undefined
    const onAbort = () => task?.cancel()
    const render = (operationsFilter?: HiddenOpFilter['keep']) => {
      task = proxy.render({
        canvas: canvas as unknown as HTMLCanvasElement,
        viewport,
        background: '#ffffff',
        annotationMode: PDF_ANNOTATION_MODE_ENABLE_STORAGE,
        optionalContentConfigPromise: layerConfig(request.layerVisibility),
        ...(operationsFilter ? { operationsFilter } : {}),
      })
      return task.promise
    }
    pages.started(pageIndex, proxy, request.transient)
    try {
      signal?.addEventListener('abort', onAbort, { once: true })
      await drawWithHidden(request, render, () => {
        canvas.width = region.width
      })
      if (signal?.aborted) throw abortError()
      return canvas.transferToImageBitmap()
    } catch {
      if (signal?.aborted) throw abortError()
      throw new Error(PDF_RENDER_REASON)
    } finally {
      signal?.removeEventListener('abort', onAbort)
      canvas.width = 0
      canvas.height = 0
      pages.finished(pageIndex, proxy)
    }
  }

  return {
    pageCount: document.numPages,
    draw,
    close() {
      pages.close()
      close()
    },
  }
}
