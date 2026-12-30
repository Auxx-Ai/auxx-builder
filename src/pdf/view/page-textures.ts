/**
 * Page images as textures (PDF-1 brief, P1-i): one tile cache for every open file (Seam 2: keys
 * carry the file, one budget), each image drawn by its page's reader through that reader's region
 * drawer (`region-drawer.ts`; by default pdf.js on the page's thread, `PdfReader.renderTile`, its
 * worker only parsing the file) and uploaded as sRGB textures. The wanted tiles of one page and
 * level are drawn as one region and cut into tiles (`createImageBitmap` with a source rectangle;
 * PDF rendering performance plan), so a view replays a page once instead of once per tile. Bitmaps
 * are decoded flipped, so the image's lower-left corner is at uv 0, 0 (as the underlay textures).
 * After an import the reader is opened on the derived drawing copy (`source.drawingAssetId`), so
 * imported annotations are drawn once, as markups. An owned form's fields (form authoring, FA18)
 * are painted into each drawn region of their page before it is cut
 * (`PdfFormDrawing.ownedPageDraws`), on the main thread: onto the drawer's canvas, or a canvas copy
 * of its bitmap. The reader of such a document draws no widgets.
 */
import { LinearFilter, LinearMipmapLinearFilter, SRGBColorSpace, Texture } from 'three'
import {
  normalizeRotation,
  pageInfoOf,
  type PdfReader,
  registerPerfProbe,
} from '../../integrations/pdf'
import { PDF_VIEW } from '../../config/pdf-policy'
import { paintFormDraws } from '../forms/appearance-paint'
import { formDrawingOf } from '../forms/form-drawing'
import { noteHiddenDrawn } from './hidden-draw-state'
import { pageToCanvasAffine } from '../markups/render/canvas-markups'
import {
  createPageTileCache,
  type PageTileCache,
  pageTileCacheBookkeeping,
} from './page-tile-cache'
import {
  type PdfRegionImage,
  regionDrawerOf,
  regionDrawingConcurrency,
  releaseRegionImage,
} from './region-drawer'
import { storedPreviewEdge } from './sheet-previews'
import { isSheetFile, type TileJob, tileCapacity, tileRegions } from './tile-schedule'
import { count, span } from '../../telemetry'

interface DrawCounter {
  drawMs: number
  images: number
  tiles: number
}

type Px = NonNullable<TileJob['regionPx']>

/** The region covering every job's region (the whole page when one has none). */
function regionOf(jobs: readonly TileJob[]): Px | undefined {
  const parts = jobs.map((job) => job.regionPx)
  if (parts.some((part) => !part)) return undefined
  const all = parts as Px[]
  const x = Math.min(...all.map((p) => p.x))
  const y = Math.min(...all.map((p) => p.y))
  return {
    x,
    y,
    width: Math.max(...all.map((p) => p.x + p.width)) - x,
    height: Math.max(...all.map((p) => p.y + p.height)) - y,
  }
}

/** The image with the owned form fields of the job's page painted in, or the image itself. */
function withOwnedFields(
  reader: PdfReader,
  image: PdfRegionImage,
  job: TileJob,
  info: Awaited<ReturnType<PdfReader['pages']>>[number] | undefined,
  region: Px | undefined,
): PdfRegionImage {
  const drawing = formDrawingOf(reader)
  const owned = info ? drawing.ownedPageDraws(job.pageId) : null
  if (!info || !owned?.length) return image
  let canvas: HTMLCanvasElement
  if ('getContext' in image) canvas = image
  else {
    canvas = globalThis.document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    canvas.getContext('2d')?.drawImage(image, 0, 0)
  }
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const toPx = pageToCanvasAffine(info, job.rotation, job.pxPerMm)
    paintFormDraws(
      ctx,
      owned,
      [toPx[0], toPx[1], toPx[2], toPx[3], toPx[4] - (region?.x ?? 0), toPx[5] - (region?.y ?? 0)],
      drawing.buttonImage,
    )
  }
  return canvas
}

function textureOf(bitmap: ImageBitmap, job: TileJob): Texture {
  const texture = new Texture(bitmap)
  texture.flipY = false
  texture.colorSpace = SRGBColorSpace
  // Tiles are drawn at their screen size; the preview is shown smaller and larger.
  texture.generateMipmaps = job.kind === 'preview'
  texture.minFilter = job.kind === 'preview' ? LinearMipmapLinearFilter : LinearFilter
  texture.magFilter = LinearFilter
  texture.needsUpdate = true
  return texture
}

const BITMAP_OPTIONS: ImageBitmapOptions = {
  imageOrientation: 'flipY',
  premultiplyAlpha: 'none',
  colorSpaceConversion: 'none',
}

/**
 * Draws `jobs` (one page, level, rotation, layers, form revision and hidden mask: a `tileRegions`
 * region, or one preview) as one region and cuts one texture per job, in order.
 */
async function renderTextures(
  reader: PdfReader,
  jobs: readonly TileJob[],
  signal: AbortSignal,
  drawn: DrawCounter,
): Promise<Texture[]> {
  const first = jobs[0]
  // That page only, not every page of the file first.
  const info = await pageInfoOf(reader, first.sourceIndex)
  // The reader adds the file's own `/Rotate`; the job's rotation is the page's total.
  const viewRotation = normalizeRotation(first.rotation - (info?.rotation ?? 0))
  const region = regionOf(jobs)
  const started = performance.now()
  const image = await span('pdf.page.raster', () =>
    regionDrawerOf(reader)({
      pageIndex: first.sourceIndex,
      pxPerMm: first.pxPerMm,
      viewRotation,
      regionPx: region,
      layerVisibility: first.layerVisibility,
      ...(first.hidden
        ? {
            hidden: first.hidden,
            onHiddenDrawn: (applied: boolean) =>
              noteHiddenDrawn(first.fileKey, first.sourceIndex, applied),
          }
        : {}),
      signal,
    }),
  )
  // With drawing workers this is the wait for the image: the job's time in the pool's queue and the
  // worker plus the transfer, not main-thread drawing time (`data-tile-draw`).
  drawn.drawMs += performance.now() - started
  drawn.images += 1
  let source = image
  const cut: ImageBitmap[] = []
  try {
    source = withOwnedFields(reader, image, first, info, region)
    for (const job of jobs) {
      if (signal.aborted) throw new DOMException('The tile is no longer needed.', 'AbortError')
      const px = job.regionPx
      cut.push(
        await (px && region
          ? createImageBitmap(
              source,
              px.x - region.x,
              px.y - region.y,
              px.width,
              px.height,
              BITMAP_OPTIONS,
            )
          : createImageBitmap(source, BITMAP_OPTIONS)),
      )
    }
    drawn.tiles += jobs.length
    count('pdf.page.tiles', jobs.length)
    return span('pdf.page.texture', () =>
      cut.map((bitmap, index) => textureOf(bitmap, jobs[index])),
    )
  } catch (error) {
    for (const bitmap of cut) bitmap.close()
    throw error
  } finally {
    if (source !== image) releaseRegionImage(source)
    releaseRegionImage(image)
  }
}

/**
 * What the page images of each file hold now, bytes: the decoded bitmaps and one GPU copy of each
 * (`pageTextureBytes`), by `fileKey` (telemetry for the budget, P1-z).
 */
const fileBytes = new Map<string, number>()
/** The file of each live texture, for its bytes when it is disposed. */
const textureFiles = new WeakMap<Texture, string>()
/** The drawings of each reader so far (telemetry). */
const drawStats = new WeakMap<PdfReader, DrawCounter>()

const drawCounterOf = (reader: PdfReader): DrawCounter => {
  let counter = drawStats.get(reader)
  if (!counter) {
    counter = { drawMs: 0, images: 0, tiles: 0 }
    drawStats.set(reader, counter)
  }
  return counter
}

/**
 * What one page image costs, bytes: its decoded RGBA bitmap (`texture.image`) and its GPU copy,
 * with the mip chain (a third more) for a preview. The bitmap is kept, not closed after the upload:
 * every page view is its own WebGL context (split panes, other tabs of the file, live overlays) and
 * uploads the texture again, a lost context restores from it, and the board's clips draw it on a 2D
 * canvas (`clip-tiles.ts`). One GPU copy is counted: the usual case of one view drawing an image.
 */
export function pageTextureBytes(texture: Texture): number {
  const image = texture.image as { width?: number; height?: number } | null
  const pixels = (image?.width ?? 0) * (image?.height ?? 0) * 4
  return pixels + (texture.generateMipmaps ? Math.ceil((pixels * 4) / 3) : pixels)
}

/**
 * Bytes the page images of the files `fileKeys` hold now (every file's when absent: what the one
 * budget counts): the decoded bitmaps and one GPU copy of each, with the previews' mip chains
 * (`pageTextureBytes`).
 */
export function pageTileBytes(fileKeys?: Iterable<string>): number {
  if (!fileKeys) return [...fileBytes.values()].reduce((sum, bytes) => sum + bytes, 0)
  let sum = 0
  for (const key of new Set(fileKeys)) sum += fileBytes.get(key) ?? 0
  return sum
}

function disposeTexture(texture: Texture) {
  texture.dispose()
  ;(texture.image as Partial<ImageBitmap> | null)?.close?.()
}

/**
 * The drawings of the page images of `readers` so far (pdf.js draws: one per region or preview),
 * the time pdf.js took for them, from the request to the drawn image, ms, and the images cut from
 * them (telemetry for the budgets, PDF rendering performance plan).
 */
export function pageTileDrawStats(readers: Iterable<PdfReader>): {
  drawMs: number
  images: number
  tiles: number
} {
  const stats = { drawMs: 0, images: 0, tiles: 0 }
  for (const reader of new Set(readers)) {
    const counter = drawStats.get(reader)
    if (!counter) continue
    stats.drawMs += counter.drawMs
    stats.images += counter.images
    stats.tiles += counter.tiles
  }
  return stats
}

let cache: PageTileCache<Texture> | null = null

/**
 * The tile cache of every page view, board clip and live overlay, made on first use (Seam 2): keyed
 * by file and page (`TileJob.fileKey`, `sourceIndex`), within one budget
 * (`PDF_VIEW.tileCacheBytes`) for every open file, each job drawn by its own reader
 * (`TileJob.reader`), at most `regionDrawingConcurrency()` drawings at once over every file (the
 * app drawing pool's slots).
 */
export function pageTileCache(): PageTileCache<Texture> {
  if (!cache) {
    const render = async (jobs: readonly TileJob[], signal: AbortSignal) => {
      const { reader, fileKey } = jobs[0]
      const textures = await renderTextures(reader, jobs, signal, drawCounterOf(reader))
      for (const texture of textures) {
        textureFiles.set(texture, fileKey)
        fileBytes.set(fileKey, (fileBytes.get(fileKey) ?? 0) + pageTextureBytes(texture))
      }
      return textures
    }
    cache = createPageTileCache<Texture>({
      render: async (job, signal) => (await render([job], signal))[0],
      regions: { split: (jobs) => tileRegions(jobs), render },
      dispose: (texture) => {
        const fileKey = textureFiles.get(texture)
        if (fileKey !== undefined) {
          const bytes = (fileBytes.get(fileKey) ?? 0) - pageTextureBytes(texture)
          if (bytes > 0) fileBytes.set(fileKey, bytes)
          else fileBytes.delete(fileKey)
        }
        disposeTexture(texture)
      },
      capacity: tileCapacity(),
      budgetBytes: PDF_VIEW.tileCacheBytes,
      bytes: pageTextureBytes,
      // The app drawing pool's slots; its queue places the drawings.
      concurrency: regionDrawingConcurrency,
      // A sheet's picture known to be stored: a decode, never behind tiles being drawn.
      immediate: (job) =>
        job.kind === 'preview' &&
        !job.hidden &&
        isSheetFile(job) &&
        !!storedPreviewEdge(job.fileKey, job.sourceIndex),
    })
    registerPerfProbe('pageTiles', () => {
      const kept = cache ? pageTileCacheBookkeeping(cache) : null
      return {
        bytes: pageTileBytes(),
        files: fileBytes.size,
        images: kept?.images ?? 0,
        drawnTiles: kept?.drawnTiles ?? 0,
      }
    })
  }
  return cache
}

/** Frees every texture `reader` drew, held or not; call before closing the reader. */
export function releasePageTiles(reader: PdfReader): void {
  cache?.drop((job) => job.reader === reader)
}

/**
 * Drops the drawn page tiles of `reader` that no page view holds, keeping its low-resolution page
 * images: a hidden PDF app after a while, a reader nobody uses.
 */
export function trimPageTiles(reader: PdfReader): number {
  return cache?.dropTiles((job) => job.reader === reader) ?? 0
}
