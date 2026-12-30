/**
 * The reader over an open pdf.js document: page info, tile rendering, bookmarks, layers and text.
 * `./index` opens the file and builds this; tests build it over a document opened in Node.
 * Rendering needs a DOM canvas.
 *
 * Pages are drawn with the document's form values (`./form-storage`): `setFormValues` and
 * `setEditingField` put them in the pdf.js storage, and every tile is rendered with
 * `ENABLE_STORAGE`; a field without a value draws the file's own appearance.
 *
 * **Page lifetime:** pdf.js keeps a page's operator list and decoded images on the main thread
 * until `PDFPageProxy.cleanup()`. The reader keeps the `PDF_PAGE_CLEANUP.keptPages` pages it last
 * drew as tiles parsed and frees the others: a page that leaves that list, and a page only read
 * (a preview, its text, its linework) that is not on it, is cleaned up once nothing of the reader
 * draws or reads it any more (a cleanup asked during a drawing is asked again when it ends).
 */
import { PdfReaderClosedError } from './drawing-reader'
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { PDF_PAGE_CLEANUP } from '../../config/pdf-policy'
import { span } from '../../telemetry'
import { MM_PER_POINT } from '../../units/paper'
import {
  type PdfLayer,
  type PdfLayerOrderEntry,
  type PdfLayerGroup,
  layerList,
  layerVisibilityKey,
} from './layers'
import {
  PDF_ANNOTATION_MODE_ENABLE_STORAGE,
  type PdfFormStorage,
  type PdfFormValueTarget,
  createFormStorage,
} from './form-storage'
import { type HiddenOpFilter, type PdfHiddenMask, drawWithHidden } from './hidden-ops'
import { type PageLinework, readLinework } from './linework'
import { type PdfBookmark, type PdfOutlineNode, destinationTarget, flattenOutline } from './outline'
import { type PageImagePlacement, readPageImages } from './page-images'
import {
  type PdfPageFrame,
  type PdfPageInfo,
  type PdfRotation,
  normalizeRotation,
  pageLabel,
  pageSizeMm,
  shownSizeMm,
  userSpaceToPageMm,
} from './page-geometry'
import {
  type PdfPageText,
  type PdfTextItemLike,
  type PdfTextRun,
  type PdfTextStylesLike,
  textRunsFromItems,
} from './text'
import { mergeTextRuns, shxRunsFromPdfJsAnnotations } from './shx-runs'

/** Refusal of a page that cannot be drawn. */
export const PDF_RENDER_REASON = 'This page of the PDF could not be drawn.'

/**
 * The largest canvas drawn, in pixels (WebKit's canvas area limit, the smallest of the supported
 * browsers). A larger request is refused; tiles are far smaller.
 */
export const PDF_MAX_CANVAS_PIXELS = 16_777_216

/** A region in device pixels of the page drawn whole at a scale and rotation, origin top-left. */
export interface PdfPixelRegion {
  x: number
  y: number
  width: number
  height: number
}

/** A request to draw a page, or a region of it, at a scale. */
export interface PdfTileRequest {
  /** The page, from 0. */
  pageIndex: number
  /** Device pixels per millimetre of paper. */
  pxPerMm: number
  /**
   * A picture of the whole page: when set, `pxPerMm` is taken so that the page's longer side is
   * this many pixels (`previewPxPerMm`), for a caller that does not know the page's size (the
   * Sheets grid's pictures, drawn in the drawing workers).
   */
  longEdgePx?: number
  /**
   * A one-off picture (a thumbnail, the Sheets grid's picture): its page is not kept parsed for it
   * and is cleaned once its drawings end, unless it is kept for other drawings anyway.
   */
  transient?: boolean
  /** The view's rotation, added to the page's own `/Rotate` (default 0). */
  viewRotation?: PdfRotation
  /** The part of the page to draw; the whole page when absent. Clipped to the page. */
  regionPx?: PdfPixelRegion
  /** Optional content groups shown or hidden by id; groups not named keep the file's default. */
  layerVisibility?: Readonly<Record<string, boolean>>
  /**
   * The page's drawing items hidden from this drawing (`./hidden-ops.ts`); absent or null draws the
   * page as ever. Made from the page's own linework read with `ordinals: true`.
   */
  hidden?: PdfHiddenMask | null
  /**
   * Told after a drawing with `hidden` whether the mask was applied. False when the list drawn did
   * not match the mask's linework: the page was drawn whole, and the caller says so. Not posted to
   * a worker: the answer comes back with the bitmap (`PdfDrawJob`).
   */
  onHiddenDrawn?: (applied: boolean) => void
  /**
   * What is painted under the page: a CSS color (default white, as for every page tile), or null
   * for none, so what the page does not paint stays transparent (a snapshot or a PDF custom stamp
   * drawn over other markups). Drawing on the main thread only.
   */
  background?: string | null
  /** Aborting cancels the drawing; the promise rejects with an `AbortError`. */
  signal?: AbortSignal
  /**
   * How soon the drawing pool (`./drawing-pool.ts`) starts it among the waiting drawings of every
   * file: what is in view, then what is near it, then prefetch (default `visible`). Drawing on the
   * main thread ignores it.
   */
  priority?: PdfDrawPriority
}

/** The classes of the drawing pool's queue, most urgent first. */
export type PdfDrawPriority = 'visible' | 'near' | 'prefetch'

/** Provider of cached OCR runs for a page, merged into `pageText` after native and SHX runs. */
export type PdfOcrRunsProvider = (
  pageIndex: number,
) => Promise<readonly PdfTextRun[] | null | undefined> | readonly PdfTextRun[] | null | undefined

/**
 * The extensions of the reader the PDF app uses (pages from 0). The form values it draws are set
 * with `setFormValues` and `setEditingField` (`PdfFormValueTarget`); the caller invalidates the
 * images it keeps of the pages they change.
 */
export interface PdfReader extends PdfFormValueTarget {
  pageCount: number
  /** Every page with its size, rotation and label (read once, then kept). */
  pages(): Promise<readonly PdfPageInfo[]>
  /**
   * One page's size, rotation and label, without reading the others first (the first drawing of a
   * page waits for that page only). Readers built by `createPdfReader` have it; for others,
   * `pageInfoOf` falls back to `pages()`.
   */
  page?(pageIndex: number): Promise<PdfPageInfo>
  /** The page drawn into a new canvas of the region's size, on white. */
  renderTile(request: PdfTileRequest): Promise<HTMLCanvasElement>
  /** The same as an `ImageBitmap` (for a texture); the canvas is released. */
  renderTileBitmap(request: PdfTileRequest): Promise<ImageBitmap>
  /** The whole page small, its longer side `longEdgePx` pixels, shown before the tiles. */
  renderPreview(
    request: Omit<PdfTileRequest, 'pxPerMm' | 'regionPx'> & { longEdgePx: number },
  ): Promise<HTMLCanvasElement>
  /** The bookmarks, flattened in reading order. */
  bookmarks(): Promise<PdfBookmark[]>
  /** The optional content groups with their default visibility. */
  layers(): Promise<PdfLayer[]>
  /** The page's text runs in page millimetres, for search. */
  pageText(pageIndex: number): Promise<PdfPageText>
  /**
   * Sets or clears a provider of cached OCR runs merged into `pageText` after native and SHX runs.
   * Readers built by `createPdfReader` have it.
   */
  setOcrRuns?(provider: PdfOcrRunsProvider | null): void
  /**
   * The page's vector drawing in page millimetres, for snapping (`./linework`); every optional
   * content group read, tagged per segment. Rejects with an `AbortError` when `signal` aborts.
   * With `paths`, each painted path's segments and style are kept too (reading drawings as data).
   * `annotations: false` reads the page content without the annotations' appearances (the
   * drawing analysis, `ReadLineworkOptions.annotations`); by default they are read.
   * `ordinals` adds the paths, the painted text and the ordinals a hidden mask is made of
   * (`ReadLineworkOptions.ordinals`), from pdf.js whatever else reads the drawing.
   */
  linework(
    pageIndex: number,
    signal?: AbortSignal,
    options?: { paths?: boolean; annotations?: boolean; ordinals?: boolean },
  ): Promise<PageLinework>
  /**
   * The page's annotations as pdf.js lists them (`page.getAnnotations()`, plain data from its
   * worker) with the page's frame, for readers of annotation data that is not imported as markups
   * (AutoCAD's SHX text boxes). Readers built by `createPdfReader` have it.
   */
  pageAnnotations?(pageIndex: number): Promise<{ annotations: unknown[]; frame: PdfPageFrame }>
  /**
   * Where the page paints its images (`./page-images`), for leaving photographs out of a page's
   * tone. Rejects with an `AbortError` when `signal` aborts. Readers built by `createPdfReader`
   * have it; without it a page has no photographs to leave out.
   */
  pageImages?(pageIndex: number, signal?: AbortSignal): Promise<readonly PageImagePlacement[]>
  /**
   * Frees the library's caches for a page no longer shown (once it is no longer drawn or read);
   * it leaves the pages kept parsed.
   */
  releasePage(pageIndex: number): void
}

/** The reads `closableReads` guards. */
type GuardedReads = Pick<PdfReader, 'pageText' | 'linework' | 'pageAnnotations' | 'pageImages'>

/**
 * `reader` with its page reads ended by `closeReads`. pdf.js settles nothing in flight when its
 * loading task is destroyed: a `getPage` or a text read then waits for ever, and a run reading
 * through it never ends. Each read rejects with a `PdfReaderClosedError` instead, and any read
 * after it at once.
 */
export function closableReads<Reader extends GuardedReads>(
  reader: Reader,
): { reader: Reader; closeReads(): void } {
  const inFlight = new Set<(error: Error) => void>()
  let closed = false
  const guarded =
    <A extends unknown[], R>(read: (...args: A) => Promise<R>) =>
    (...args: A) =>
      new Promise<R>((resolve, reject) => {
        if (closed) return reject(new PdfReaderClosedError())
        inFlight.add(reject)
        read(...args)
          .then(resolve, reject)
          .finally(() => inFlight.delete(reject))
      })
  return {
    reader: {
      ...reader,
      pageText: guarded(reader.pageText),
      linework: guarded(reader.linework),
      ...(reader.pageAnnotations ? { pageAnnotations: guarded(reader.pageAnnotations) } : {}),
      ...(reader.pageImages ? { pageImages: guarded(reader.pageImages) } : {}),
    },
    closeReads() {
      closed = true
      for (const reject of inFlight) reject(new PdfReaderClosedError())
      inFlight.clear()
    },
  }
}

/** The error a cancelled drawing rejects with. */
function abortError(): Error {
  return new DOMException('The PDF drawing was canceled.', 'AbortError')
}

/** The size in whole device pixels of the page drawn at `pxPerMm` turned by `rotation`. */
export function pagePixelSize(
  page: Pick<PdfPageInfo, 'widthMm' | 'heightMm'>,
  rotation: PdfRotation,
  pxPerMm: number,
): { width: number; height: number } {
  const shown = shownSizeMm(page, rotation)
  return { width: Math.ceil(shown.widthMm * pxPerMm), height: Math.ceil(shown.heightMm * pxPerMm) }
}

/** `region` clipped to the page's pixel size, in whole pixels; `null` when nothing is left. */
export function clipRegion(
  region: PdfPixelRegion | undefined,
  size: { width: number; height: number },
): PdfPixelRegion | null {
  const r = region ?? { x: 0, y: 0, width: size.width, height: size.height }
  const x0 = Math.max(0, Math.floor(r.x))
  const y0 = Math.max(0, Math.floor(r.y))
  const x1 = Math.min(size.width, Math.ceil(r.x + r.width))
  const y1 = Math.min(size.height, Math.ceil(r.y + r.height))
  if (!(x1 > x0 && y1 > y0)) return null
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

/** Pixels per millimetre that draw the page with its longer shown side `longEdgePx` pixels. */
export function previewPxPerMm(
  page: Pick<PdfPageInfo, 'widthMm' | 'heightMm'>,
  longEdgePx: number,
): number {
  const longest = Math.max(page.widthMm, page.heightMm)
  return longest > 0 ? longEdgePx / longest : 0
}

/**
 * Page `pageIndex`'s info from `reader`: its own `page` where it has one, else the whole list
 * (`pages`). Undefined for a page the file does not have.
 */
export async function pageInfoOf(
  reader: Pick<PdfReader, 'pages' | 'page'>,
  pageIndex: number,
): Promise<PdfPageInfo | undefined> {
  if (reader.page) return reader.page(pageIndex).catch(() => undefined)
  return (await reader.pages())[pageIndex]
}

/**
 * Pages `pages()` asks pdf.js for at once: each is a round trip to its worker, so a set of 140
 * sheets read one after another kept the first tile waiting for all of them.
 */
export const PDF_PAGE_INFO_BATCH = 8

type OptionalContentConfig = Awaited<ReturnType<PDFDocumentProxy['getOptionalContentConfig']>>

/** How many optional content configurations are kept, one per visibility combination. */
const LAYER_CONFIG_CACHE = 8

/** Options of `createPdfReader`. */
export interface PdfReaderOptions {
  /** Pages drawn as tiles kept parsed (default `PDF_PAGE_CLEANUP.keptPages`). */
  keptPages?: number
  /** Optional provider of cached OCR runs merged into `pageText` after native and SHX runs. */
  ocrRuns?: PdfOcrRunsProvider
}

/**
 * The reader over `document`; `forms` is the form storage its drawings use (`openPdf` shares one
 * with its own `render`).
 */
export function createPdfReader(
  document: PDFDocumentProxy,
  forms: PdfFormStorage = createFormStorage(document),
  options: PdfReaderOptions = {},
): PdfReader {
  let pagesPromise: Promise<readonly PdfPageInfo[]> | undefined
  const layerConfigs = new Map<string, Promise<OptionalContentConfig>>()
  let ocrRunsProvider: PdfOcrRunsProvider | null = options.ocrRuns ?? null

  const getPage = (pageIndex: number): Promise<PDFPageProxy> => {
    if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= document.numPages) {
      return Promise.reject(new RangeError(`No page ${pageIndex} in this PDF.`))
    }
    return document.getPage(pageIndex + 1)
  }

  // Page lifetime (see the module comment).
  const keptPages = Math.max(0, Math.floor(options.keptPages ?? PDF_PAGE_CLEANUP.keptPages))
  /** The pages last drawn as tiles, least recently drawn first. */
  const kept = new Set<number>()
  /** Drawings and reads running, by page. */
  const busy = new Map<number, number>()

  /** Frees page `pageIndex` unless it is kept or in use (its last use frees it when it ends). */
  const release = (pageIndex: number) => {
    if (kept.has(pageIndex) || busy.has(pageIndex)) return
    void getPage(pageIndex).then(
      (proxy) => {
        // Drawn or read again meanwhile: that use frees it when it ends.
        if (!kept.has(pageIndex) && !busy.has(pageIndex)) proxy.cleanup()
      },
      () => {},
    )
  }

  /** Marks `pageIndex` drawn as a tile: kept parsed, the least recently drawn beyond the limit freed. */
  const keep = (pageIndex: number) => {
    kept.delete(pageIndex)
    kept.add(pageIndex)
    while (kept.size > keptPages) {
      const oldest = kept.values().next().value as number
      kept.delete(oldest)
      release(oldest)
    }
  }

  /**
   * Runs `use` on page `pageIndex`; a drawing (`drawn`) keeps the page parsed, a read leaves it
   * kept only when it already was. When the last use ends, a page not kept is freed.
   */
  const usePage = async <R>(pageIndex: number, drawn: boolean, use: () => Promise<R>) => {
    busy.set(pageIndex, (busy.get(pageIndex) ?? 0) + 1)
    if (drawn) keep(pageIndex)
    try {
      return await use()
    } finally {
      const left = (busy.get(pageIndex) ?? 1) - 1
      if (left > 0) busy.set(pageIndex, left)
      else {
        busy.delete(pageIndex)
        release(pageIndex)
      }
    }
  }

  const pageInfo = (
    proxy: PDFPageProxy,
    pageIndex: number,
    labels: readonly string[] | null,
  ): PdfPageInfo => {
    const frame = { view: [...proxy.view], userUnit: proxy.userUnit || 1 }
    return {
      pageIndex,
      label: pageLabel(labels, pageIndex),
      ...pageSizeMm(frame),
      rotation: normalizeRotation(proxy.rotate),
      frame,
    }
  }

  let labelsPromise: Promise<readonly string[] | null> | undefined
  const labels = () => {
    labelsPromise ??= document.getPageLabels().catch(() => null)
    return labelsPromise
  }
  /** Pages read one at a time (`page`), kept until the whole list is read. */
  const singlePages = new Map<number, Promise<PdfPageInfo>>()

  const pages = () => {
    pagesPromise ??= (async () => {
      const pageLabels = await labels()
      const list: PdfPageInfo[] = []
      // A few pages at a time, in order.
      for (let first = 0; first < document.numPages; first += PDF_PAGE_INFO_BATCH) {
        const batch: Promise<PdfPageInfo>[] = []
        const end = Math.min(document.numPages, first + PDF_PAGE_INFO_BATCH)
        for (let i = first; i < end; i++)
          batch.push(
            singlePages.get(i) ?? getPage(i).then((proxy) => pageInfo(proxy, i, pageLabels)),
          )
        list.push(...(await Promise.all(batch)))
      }
      singlePages.clear()
      return list
    })().catch((error: unknown) => {
      pagesPromise = undefined
      throw error
    })
    return pagesPromise
  }

  const page = (pageIndex: number): Promise<PdfPageInfo> => {
    if (pagesPromise)
      return pagesPromise.then((list) => {
        const info = list[pageIndex]
        if (!info) throw new RangeError(`No page ${pageIndex} in this PDF.`)
        return info
      })
    let info = singlePages.get(pageIndex)
    if (!info) {
      info = Promise.all([getPage(pageIndex), labels()]).then(([proxy, pageLabels]) =>
        pageInfo(proxy, pageIndex, pageLabels),
      )
      singlePages.set(pageIndex, info)
      info.catch(() => singlePages.delete(pageIndex))
    }
    return info
  }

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

  const drawTile = async (request: PdfTileRequest): Promise<HTMLCanvasElement> => {
    const { signal } = request
    if (signal?.aborted) throw abortError()
    let proxy: PDFPageProxy
    try {
      proxy = await getPage(request.pageIndex)
    } catch {
      throw new Error(PDF_RENDER_REASON)
    }
    // The form values of the page's widgets in the pdf.js storage (nothing to read without any).
    await forms.prepare(request.pageIndex)
    if (signal?.aborted) throw abortError()
    const rotation = normalizeRotation(
      normalizeRotation(proxy.rotate) + (request.viewRotation ?? 0),
    )
    const info = pageInfo(proxy, request.pageIndex, null)
    const pxPerMm = request.longEdgePx ? previewPxPerMm(info, request.longEdgePx) : request.pxPerMm
    if (!(pxPerMm > 0) || !Number.isFinite(pxPerMm)) throw new Error(PDF_RENDER_REASON)
    const region = clipRegion(request.regionPx, pagePixelSize(info, rotation, pxPerMm))
    if (!region || region.width * region.height > PDF_MAX_CANVAS_PIXELS)
      throw new Error(PDF_RENDER_REASON)
    const canvas = globalThis.document.createElement('canvas')
    canvas.width = region.width
    canvas.height = region.height
    const background = request.background === undefined ? '#ffffff' : request.background
    // pdf.js asks for an opaque context and fills its background (white for a null one): a context
    // made first with alpha is the one it gets, and a clear fill paints nothing.
    if (background === null) canvas.getContext('2d', { alpha: true })
    // The viewport's scale is per PDF point; pdf.js applies the page's `UserUnit` itself.
    const viewport = proxy.getViewport({
      scale: pxPerMm * MM_PER_POINT,
      rotation,
      offsetX: -region.x,
      offsetY: -region.y,
    })
    let task: ReturnType<PDFPageProxy['render']> | undefined
    const draw = (operationsFilter?: HiddenOpFilter['keep']) => {
      task = proxy.render({
        canvas,
        viewport,
        background: background ?? 'rgba(0, 0, 0, 0)',
        annotationMode: PDF_ANNOTATION_MODE_ENABLE_STORAGE,
        optionalContentConfigPromise: layerConfig(request.layerVisibility),
        ...(operationsFilter ? { operationsFilter } : {}),
      })
      return task.promise
    }
    const onAbort = () => task?.cancel()
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      await drawWithHidden(request, draw, () => {
        canvas.width = region.width
      })
      return canvas
    } catch {
      canvas.width = 0
      canvas.height = 0
      if (signal?.aborted) throw abortError()
      throw new Error(PDF_RENDER_REASON)
    } finally {
      signal?.removeEventListener('abort', onAbort)
    }
  }

  /** A tile: the page kept parsed for the next tiles. */
  const renderTile = (request: PdfTileRequest) =>
    Number.isInteger(request.pageIndex) &&
    request.pageIndex >= 0 &&
    request.pageIndex < document.numPages
      ? usePage(request.pageIndex, !request.transient, () => drawTile(request))
      : drawTile(request)

  return {
    pageCount: document.numPages,
    pages,
    page,
    setFormValues: (values) => forms.setFormValues(values),
    setEditingField: (name) => forms.setEditingField(name),
    renderTile,
    async renderTileBitmap(request) {
      const canvas = await renderTile(request)
      try {
        if (request.signal?.aborted) throw abortError()
        return await createImageBitmap(canvas)
      } finally {
        canvas.width = 0
        canvas.height = 0
      }
    },
    async renderPreview({ longEdgePx, ...request }) {
      const info = await page(request.pageIndex).catch(() => undefined)
      if (!info) throw new Error(PDF_RENDER_REASON)
      // pdf.js decodes the page's images whole however small the preview: a page not among the
      // pages drawn is freed right after, and the pages drawn stay parsed.
      return usePage(request.pageIndex, false, () =>
        drawTile({ ...request, pxPerMm: previewPxPerMm(info, longEdgePx) }),
      )
    },
    async bookmarks() {
      const outline = (await document.getOutline().catch(() => null)) as PdfOutlineNode[] | null
      const rows = flattenOutline(outline)
      if (rows.length === 0) return []
      const list = await pages()
      const out: PdfBookmark[] = []
      for (const row of rows) {
        const bookmark: PdfBookmark = { title: row.title, depth: row.depth, pageIndex: null }
        try {
          const dest =
            typeof row.dest === 'string' ? await document.getDestination(row.dest) : row.dest
          const target = destinationTarget(dest)
          if (target) {
            const index =
              typeof target.page === 'number'
                ? target.page
                : target.page && typeof target.page === 'object'
                  ? await document.getPageIndex(
                      target.page as Parameters<PDFDocumentProxy['getPageIndex']>[0],
                    )
                  : null
            const info = index === null ? undefined : list[index]
            if (info) {
              bookmark.pageIndex = info.pageIndex
              if (target.x !== null || target.y !== null) {
                const [x0, y0, x1, y1] = info.frame.view
                const left = Math.min(x0, x1)
                const top = Math.max(y0, y1)
                bookmark.pointMm = userSpaceToPageMm(info.frame, {
                  x: target.x ?? left,
                  y: target.y ?? top,
                })
              }
            }
          }
        } catch {
          // A destination that cannot be resolved leaves the bookmark without a page.
        }
        out.push(bookmark)
      }
      return out
    },
    async layers() {
      const config = await document.getOptionalContentConfig().catch(() => null)
      if (!config) return []
      const groups: [string, PdfLayerGroup][] = []
      for (const [id, group] of config as Iterable<
        [string, { name: string | null; visible: boolean }]
      >) {
        groups.push([id, { name: group.name, visible: group.visible }])
      }
      return layerList(config.getOrder() as PdfLayerOrderEntry[] | null, groups)
    },
    async pageText(pageIndex) {
      const proxy = await getPage(pageIndex)
      return usePage(pageIndex, false, async () => {
        const content = await span('pdf.text', () => proxy.getTextContent())
        const annotations = (await proxy.getAnnotations?.().catch(() => [])) ?? []
        const frame = { view: [...proxy.view], userUnit: proxy.userUnit || 1 }
        let runs = span('pdf.text.runs', () => {
          const native = textRunsFromItems(
            content.items as PdfTextItemLike[],
            frame,
            content.styles as PdfTextStylesLike | undefined,
          )
          const shx = shxRunsFromPdfJsAnnotations(annotations, frame)
          return mergeTextRuns(native, shx)
        })
        if (ocrRunsProvider) {
          const ocr = await ocrRunsProvider(pageIndex)
          if (ocr && ocr.length > 0) runs = mergeTextRuns(runs, ocr)
        }
        return { pageIndex, runs }
      })
    },
    setOcrRuns(provider) {
      ocrRunsProvider = provider
    },
    async pageAnnotations(pageIndex) {
      const proxy = await getPage(pageIndex)
      return usePage(pageIndex, false, async () => ({
        annotations: (await proxy.getAnnotations()) as unknown[],
        frame: { view: [...proxy.view], userUnit: proxy.userUnit || 1 },
      }))
    },
    async linework(pageIndex, signal, options) {
      const proxy = await getPage(pageIndex)
      // The operator list read is freed after (the index and the snapping cache keep the result).
      return usePage(pageIndex, false, () =>
        readLinework(proxy, {
          pageIndex,
          signal,
          ...(options?.paths ? { paths: true } : {}),
          ...(options?.annotations === false ? { annotations: false } : {}),
          ...(options?.ordinals ? { ordinals: true } : {}),
        }),
      )
    },
    async pageImages(pageIndex, signal) {
      const proxy = await getPage(pageIndex)
      // The operator list read is freed after (the caller keeps the result).
      return usePage(pageIndex, false, () => readPageImages(proxy, { signal }))
    },
    releasePage(pageIndex) {
      if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= document.numPages) return
      kept.delete(pageIndex)
      release(pageIndex)
    },
  }
}
