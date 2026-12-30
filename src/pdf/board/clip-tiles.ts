/**
 * Clip drawing from the page tiles (detail boards render follow-up): a clip on the board's canvas
 * draws its page from the same tile cache the PDF tabs draw from (`pageTileCache`, one for every
 * file, keyed by file and page, Seam 2), so its images are drawn by the app's one drawing pool (the
 * reader's lease of its file, open in the same workers as for every open tab of that PDF), and kept
 * by the session's reader pool after the board closes.
 *
 * - **Readers:** one per PDF and drawn file (`pdfDrawingKey`, the file store's `fileKeyOf`, which
 *   keys each page's content, `PageContent`), the session's (`PdfSession.sharedReader`, held for
 *   the board until it closes or no clip names the PDF for `CLIP_TILES.idleReleaseMs`); without a
 *   session, the background reader's (main thread).
 * - **What is asked:** per clip the page's low-resolution image (`previewJob`, always, first) and
 *   the tiles of its visible part only (`pageTiles` over the clip's region within the view) at the
 *   level its size on screen needs (`clipTileLevel`, a power of two of device px per page mm); a
 *   clip small enough on screen draws from the low-resolution image alone.
 * - **Levels:** a finer level waits until the clip's zoom has rested `CLIP_TILES.settleMs`; while
 *   a new level is drawn, the tiles of the level shown before that are already drawn stay under
 *   it (held, never drawn anew), so a change of level never falls back to the blurred page.
 * - **Drawing:** the tile images (bitmaps decoded flipped, lower-left first) are put on the 2D
 *   canvas with one affine each: image px → stack mm of the page (`TileJob.rect`) → page mm →
 *   board → device. The clip's region clip path (its loops, even-odd, DB22) and its masks over
 *   the page and markups (DB23) are the caller's (`canvas/clip-path.ts`).
 * - **Markups** are painted over the tiles as vectors (`paintMarkups`), only those whose bounds
 *   meet the clip's region, at the canvas's resolution (sharp at any zoom).
 *
 * The off-screen pictures (export, thumbnails) stay `drawClipPicture` (`clip-pictures.ts`).
 */
import type { Texture } from 'three'
import { loadFontMetricsFor, TEXT_FAMILIES } from '../../geometry/text-fonts'
import {
  normalizeRotation,
  type PdfRotation,
  shownSizeMm,
} from '../../integrations/pdf/page-geometry'
import type { PdfReader } from '../../integrations/pdf/reader'
import { PDF_PAGE_VIEW } from '../../config/pdf-policy'
import type { BoardBox } from '../../board/model'
import { pdfDrawingKey } from '../import/drawing-copy'
import { markupBounds, markupsInDrawOrder } from '../markups/geometry/hits'
import { onCanvasFontLoaded } from '../markups/render/canvas-fonts'
import { paintMarkups } from '../markups/render/canvas-markups'
import type { MarkupBatchDrawer } from '../markups/render/markup-batch-drawing'
import { measurementDrawer } from '../markups/render/measurements'
import { type Affine2, invertAffine, multiplyAffine } from '../../geometry/affine2'
import { pageToStackAffine } from '../markups/render/page-transform'
import type { PdfDocument, PdfPage } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { findPdfPage } from '../model/page-versions'
import type { PageContent } from '../store/types'
import { pageBoxToStack, type PageSlot } from '../view/page-layout'
import type { PageTileCache, PageTileClient } from '../view/page-tile-cache'
import { pageTileCache } from '../view/page-textures'
import { storedPreviewEdge, subscribeSheetPreviews } from '../view/sheet-previews'
import {
  isSheetFile,
  PREVIEW_PX_PER_MM,
  pageTiles,
  previewJob,
  sheetPreviewPxPerMm,
  type TileJob,
} from '../view/tile-schedule'
import type { ClipSource } from './clip-pictures'

/** Adjustable values of clip drawing. */
export const CLIP_TILES = Object.freeze({
  /** A finer level waits until the clip's on-screen size has not changed for this long, ms. */
  settleMs: PDF_PAGE_VIEW.tileLevelSettleMs,
  /** A PDF no clip has drawn for this long lets go of its reader, ms. */
  idleReleaseMs: 30_000,
  /** The finest level, device px per page mm (as the page view's 6,400 % at ratio 2, rounded up). */
  maxLevel: 512,
})

/** No layers turned off: the file's own visibility, as a tab shows a PDF by default. */
const FILE_LAYERS: Readonly<Record<string, boolean>> = Object.freeze({})

/** The page alone in a stack of its own: lower-left corner at 0, 0, drawn turned by its rotation. */
export function clipSlot(page: PdfPage): PageSlot {
  const rotation = normalizeRotation(page.rotation) as PdfRotation
  const { widthMm, heightMm } = shownSizeMm(page, rotation)
  return {
    pageId: page.id,
    index: 0,
    sourceIndex: page.sourceIndex,
    rotation,
    pageSize: { widthMm: page.widthMm, heightMm: page.heightMm },
    widthMm,
    heightMm,
    left: 0,
    right: widthMm,
    top: heightMm,
    bottom: 0,
  }
}

/**
 * The tile level for a clip drawn at `devicePxPerMm` device pixels per page mm: the next power of
 * two (as the page view's `tileLevel`, so the tiles are the tabs' own), or null when the
 * low-resolution image suffices.
 */
export function clipTileLevel(devicePxPerMm: number): number | null {
  if (!(devicePxPerMm > PREVIEW_PX_PER_MM)) return null
  return Math.min(CLIP_TILES.maxLevel, 2 ** Math.ceil(Math.log2(devicePxPerMm) - 1e-9))
}

const intersect = (a: BoardBox, b: BoardBox): BoardBox | null => {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  const right = Math.min(a.x + a.width, b.x + b.width)
  const top = Math.min(a.y + a.height, b.y + b.height)
  return right > x && top > y ? { x, y, width: right - x, height: top - y } : null
}

/**
 * The tiles of `slot` (drawn from `content`) at `level` covering the part of `bounds` (page mm) in
 * `visible` (page mm).
 */
export function clipTileJobs(
  slot: PageSlot,
  content: PageContent,
  bounds: BoardBox,
  visible: BoardBox | null,
  level: number,
): TileJob[] {
  const part = visible ? intersect(bounds, visible) : null
  if (!part) return []
  const rect = pageBoxToStack(slot, {
    minX: part.x,
    minY: part.y,
    maxX: part.x + part.width,
    maxY: part.y + part.height,
  })
  return pageTiles(slot, content, rect, level, FILE_LAYERS)
}

/** Image px (row 0 the bottom: bitmaps are decoded flipped) → stack mm of `job`'s image. */
export function imageToStack(job: TileJob, width: number, height: number): Affine2 {
  const { rect } = job
  return [
    (rect.maxX - rect.minX) / width,
    0,
    0,
    (rect.maxY - rect.minY) / height,
    rect.minX,
    rect.minY,
  ]
}

/** A reader of a PDF's pages held for the board: the session's shared one, or the background's. */
export interface ClipReaderHandle {
  reader: Promise<PdfReader>
  release(): void
}

/** What the layer needs of its surroundings. */
export interface ClipTileLayerOptions {
  /** A PDF as read now (its document and reader), the reason it cannot be read, or null while read. */
  source(documentId: string): ClipSource | string | null
  /** The reader `document`'s pages are drawn from, held until `release`. */
  readerOf(document: PdfDocument, source: ClipSource): ClipReaderHandle
  /** The tile cache; `pageTileCache()` by default (a test passes its own). */
  cache?: PageTileCache<Texture>
  now?(): number
}

/** One clip to draw. */
export interface ClipTileRequest {
  clipId: string
  documentId: string
  pageId: string
  /** The clip's region bounds, page mm. */
  bounds: BoardBox
  /** What of the page is in view, page mm; null when none. */
  visible: BoardBox | null
  /** Page mm → device px of the canvas. */
  toDevice: Affine2
  /** Device px per page mm (the board's scale times the clip's zoom times the pixel ratio). */
  devicePxPerMm: number
  markups: boolean
}

/** What a clip drew: anything (`drawn`), all of its wanted level (`complete`), or why not (`error`). */
export interface ClipTileResult {
  drawn: boolean
  complete: boolean
  error: string | null
}

/** The canvas calls the layer needs (a test passes a recording stand-in). */
export type ClipTileContext = Pick<CanvasRenderingContext2D, 'setTransform' | 'drawImage'> &
  Parameters<typeof paintMarkups>[0]

interface ReaderEntry {
  handle: ClipReaderHandle
  /** The drawn file the reader is opened for (`fileKeyOf` of the document then). */
  fileKey: string
  reader: PdfReader | null
  error: string | null
  cache: PageTileCache<Texture> | null
  client: PageTileClient | null
  unsubscribe: (() => void) | null
  previews: Map<string, TileJob>
  tiles: Map<string, TileJob>
  usedAt: number
}

interface ClipLevelState {
  /** The level the clip's size asks for and since when (its zoom resting). */
  wanted: number | null
  since: number
  /** The level last drawn whole. */
  shown: number | null
  documentKey: string
}

/** The markups of a page in draw order with their bounds, by document object. */
const pageMarkups = new WeakMap<PdfDocument, Map<string, { markup: PdfMarkup; box: BoardBox }[]>>()
const drawers = new WeakMap<PdfDocument, MarkupBatchDrawer>()

function markupsOf(document: PdfDocument, pageId: string) {
  let byPage = pageMarkups.get(document)
  if (!byPage) {
    byPage = new Map()
    pageMarkups.set(document, byPage)
  }
  let list = byPage.get(pageId)
  if (!list) {
    const hidden = new Set(document.layers.filter((layer) => !layer.visible).map((l) => l.id))
    list = markupsInDrawOrder({
      id: pageId,
      markups: document.records.markups,
      hiddenLayerIds: hidden,
    }).map((markup) => {
      const b = markupBounds(markup)
      return {
        markup,
        box: { x: b.minX, y: b.minY, width: b.maxX - b.minX, height: b.maxY - b.minY },
      }
    })
    byPage.set(pageId, list)
  }
  return list
}

function drawerOf(document: PdfDocument): MarkupBatchDrawer {
  let drawer = drawers.get(document)
  if (!drawer) {
    drawer = measurementDrawer(document)
    drawers.set(document, drawer)
  }
  return drawer
}

/** The page's markups that meet `bounds` (page mm), painted with `toDevice` onto `ctx`. */
export function paintClipMarkups(
  ctx: ClipTileContext,
  document: PdfDocument,
  pageId: string,
  bounds: BoardBox,
  toDevice: Affine2,
): number {
  const shown = markupsOf(document, pageId)
    .filter(({ box }) => intersectsOrTouches(box, bounds))
    .map(({ markup }) => markup)
  if (!shown.length) return 0
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  paintMarkups(ctx, shown, toDevice, drawerOf(document))
  return shown.length
}

const intersectsOrTouches = (a: BoardBox, b: BoardBox) =>
  a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height

/** Telemetry of the last frame (the benchmark and the browser spec read it from the canvas). */
export interface ClipTileStats {
  /** Images wanted and drawn. */
  wanted: number
  ready: number
  /** Images put on the canvas. */
  images: number
}

/**
 * The board's clip drawing over the shared page tiles (see the module comment). Each frame:
 * `beginFrame`, `drawClip` per visible clip (inside the clip's clip path), `endFrame` (holds what
 * the frame wanted, lets go of the rest).
 */
export class ClipTileLayer {
  private readonly readers = new Map<string, ReaderEntry>()
  private readonly clips = new Map<string, ClipLevelState>()
  private frameAt = 0
  private settleTimer: ReturnType<typeof setTimeout> | null = null
  private stats: ClipTileStats = { wanted: 0, ready: 0, images: 0 }
  private disposed = false
  private readonly now: () => number
  private readonly listeners = new Set<() => void>()
  private unsubscribePreviews: () => void

  constructor(private readonly options: ClipTileLayerOptions) {
    this.now = options.now ?? (() => performance.now())
    // Markup text lays out with the font metrics: draw again once they are read.
    void loadFontMetricsFor(TEXT_FAMILIES)
      .catch(() => [])
      .then(() => this.changed())
    // A sheet's stored picture's size learned: its low-resolution image is asked at it.
    this.unsubscribePreviews = this.subscribeRedraws()
  }

  /** Sheet previews and canvas faces (registered on first paint) arriving draw again. */
  private subscribeRedraws(): () => void {
    const previews = subscribeSheetPreviews(() => this.changed())
    const fonts = onCanvasFontLoaded(() => this.changed())
    return () => {
      previews()
      fonts()
    }
  }

  /**
   * Calls `listener` when the canvas should draw again (an image arrived, a reader opened, a level
   * settled); no React render is involved.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private changed() {
    if (this.disposed) return
    for (const listener of this.listeners) listener()
  }

  /** The source of a clip's PDF, as the canvas reads it for messages. */
  source(documentId: string) {
    return this.options.source(documentId)
  }

  beginFrame() {
    this.frameAt = this.now()
    this.stats = { wanted: 0, ready: 0, images: 0 }
    for (const entry of this.readers.values()) {
      entry.previews.clear()
      entry.tiles.clear()
    }
  }

  /** Draws one clip's page (and markups) onto `ctx`, whose clip path is the clip's region. */
  drawClip(ctx: ClipTileContext, request: ClipTileRequest): ClipTileResult {
    const none = (error: string | null): ClipTileResult => ({
      drawn: false,
      complete: false,
      error,
    })
    const source = this.options.source(request.documentId)
    if (source === null) return none(null)
    if (typeof source === 'string') return none(source)
    const page = findPdfPage(source.document, request.pageId)
    if (!page) return none('This page is no longer in its PDF.')
    const entry = this.entryOf(source)
    entry.usedAt = this.frameAt
    if (entry.error) return none(entry.error)
    let drawn = false
    let complete = false
    if (entry.cache && entry.reader) {
      const slot = clipSlot(page)
      const content: PageContent = {
        reader: entry.reader,
        sourceIndex: page.sourceIndex,
        fileKey: entry.fileKey,
      }
      const stackToPage = invertAffine(pageToStackAffine(slot))
      const toDevice = multiplyAffine(request.toDevice, stackToPage)
      const put = (job: TileJob): boolean => {
        const state = entry.cache!.state(job.key)
        if (state.status !== 'ready') return false
        const image = state.texture.image as ImageBitmap | HTMLCanvasElement | null
        if (!image || !image.width || !image.height) return false
        ctx.setTransform(...multiplyAffine(toDevice, imageToStack(job, image.width, image.height)))
        ctx.drawImage(image, 0, 0)
        this.stats.images += 1
        return true
      }
      const want = (into: Map<string, TileJob>, job: TileJob, ready: boolean) => {
        if (into.has(job.key)) return
        into.set(job.key, job)
        this.stats.wanted += 1
        if (ready) this.stats.ready += 1
      }
      // A project sheet's stored picture at the clip's size on screen, as the PDF tabs ask it
      // (`sheetPreviewPxPerMm`): the default low resolution would shrink it and blow it up again.
      const previewPx = isSheetFile(content)
        ? sheetPreviewPxPerMm(
            slot.pageSize,
            storedPreviewEdge(content.fileKey, content.sourceIndex),
            request.devicePxPerMm,
          )
        : PREVIEW_PX_PER_MM
      const preview = previewJob(slot, content, FILE_LAYERS, undefined, previewPx)
      const previewReady = put(preview)
      want(entry.previews, preview, previewReady)
      drawn ||= previewReady
      const level = this.levelOf(request, source.document)
      const jobs =
        level === null ? [] : clipTileJobs(slot, content, request.bounds, request.visible, level)
      const state = this.clips.get(request.clipId)!
      // The level shown before, under the new one while it is drawn: only its images still here,
      // and not from far finer levels (a zoom out would list many of them for little).
      if (
        level !== null &&
        state.shown !== null &&
        state.shown !== level &&
        state.shown <= level * 2
      ) {
        for (const job of clipTileJobs(slot, content, request.bounds, request.visible, state.shown))
          if (put(job)) {
            drawn = true
            want(entry.tiles, job, true)
          }
      }
      let all = true
      for (const job of jobs) {
        const ready = put(job)
        drawn ||= ready
        all &&= ready
        want(entry.tiles, job, ready)
      }
      complete = level === null ? previewReady : all
      if (complete) state.shown = level
    }
    if (request.markups) {
      paintClipMarkups(ctx, source.document, page.id, request.bounds, request.toDevice)
    }
    return { drawn, complete, error: null }
  }

  /** Holds what the frame asked for (previews first) and lets go of idle readers. */
  endFrame() {
    for (const [key, entry] of this.readers) {
      if (this.frameAt - entry.usedAt > CLIP_TILES.idleReleaseMs) {
        this.close(entry)
        this.readers.delete(key)
        continue
      }
      entry.client?.hold([...entry.previews.values(), ...entry.tiles.values()])
    }
  }

  /** The last frame's images: wanted, drawn and put on the canvas. */
  frameStats(): ClipTileStats {
    return this.stats
  }

  /**
   * Draws again after `dispose` (its readers are opened again as clips ask): StrictMode (dev) runs
   * an effect's cleanup on a kept instance, and a disposed layer never asks for a frame when an
   * image arrives (a blank board until something else draws it).
   */
  resume() {
    if (!this.disposed) return
    this.disposed = false
    this.unsubscribePreviews = this.subscribeRedraws()
    this.changed()
  }

  dispose() {
    this.disposed = true
    this.unsubscribePreviews()
    if (this.settleTimer) clearTimeout(this.settleTimer)
    for (const entry of this.readers.values()) this.close(entry)
    this.readers.clear()
    this.clips.clear()
    this.listeners.clear()
  }

  /** The level the clip draws now: a finer one only after its size rested (`settleMs`). */
  private levelOf(request: ClipTileRequest, document: PdfDocument): number | null {
    const wanted = clipTileLevel(request.devicePxPerMm)
    const documentKey = `${request.documentId}|${request.pageId}|${document.revisionId}`
    let state = this.clips.get(request.clipId)
    if (!state || state.documentKey !== documentKey) {
      // A new clip, or its page changed: what it shows now at once.
      state = { wanted, since: this.frameAt - CLIP_TILES.settleMs, shown: null, documentKey }
      this.clips.set(request.clipId, state)
    }
    if (state.wanted !== wanted) {
      state.wanted = wanted
      state.since = this.frameAt
    }
    const finer = (wanted ?? 0) > (state.shown ?? 0)
    const waited = this.frameAt - state.since
    if (finer && state.shown !== null && waited < CLIP_TILES.settleMs) {
      this.settleAfter(CLIP_TILES.settleMs - waited)
      return state.shown
    }
    return wanted
  }

  private settleAfter(ms: number) {
    if (this.settleTimer) return
    this.settleTimer = setTimeout(() => {
      this.settleTimer = null
      this.changed()
    }, Math.max(0, ms) + 1)
  }

  private entryOf(source: ClipSource): ReaderEntry {
    // The file store's `fileKeyOf`: the key the session opens the document's reader for.
    const fileKey = pdfDrawingKey(source.document)
    const key = `${source.document.documentId}|${fileKey}`
    let entry = this.readers.get(key)
    if (entry) return entry
    const handle = this.options.readerOf(source.document, source)
    const created: ReaderEntry = {
      handle,
      fileKey,
      reader: null,
      error: null,
      cache: null,
      client: null,
      unsubscribe: null,
      previews: new Map(),
      tiles: new Map(),
      usedAt: this.frameAt,
    }
    entry = created
    this.readers.set(key, created)
    handle.reader.then(
      (reader) => {
        if (this.readers.get(key) !== created) return
        const cache = this.options.cache ?? pageTileCache()
        created.reader = reader
        created.cache = cache
        created.client = cache.client()
        created.unsubscribe = cache.subscribe(() => this.changed())
        this.changed()
      },
      (error: unknown) => {
        if (this.readers.get(key) !== created) return
        created.error = error instanceof Error && error.message ? error.message : 'Not drawn.'
        this.changed()
      },
    )
    return created
  }

  private close(entry: ReaderEntry) {
    entry.unsubscribe?.()
    entry.client?.dispose()
    entry.handle.release()
  }
}
