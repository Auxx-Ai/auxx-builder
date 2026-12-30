/**
 * Whole pages drawn from a sheet file's stored picture (perf/sheet-parse-once) instead of by
 * pdf.js: the page view's low-resolution images, the thumbnails and the navigator ask the region
 * drawer for a whole page (`regionPx` absent) at a resolution far below the picture's
 * (`SHEET_PREVIEW_LONG_EDGE_PX`), so `withSharedDrawing` hands them the picture scaled to the exact
 * size pdf.js would draw (`createImageBitmap`, decoded off the main thread), and pdf.js parses
 * nothing. A request the picture does not show (another view rotation or layer visibility, a page
 * with form values, more pixels than it has) is drawn by pdf.js as before.
 */
import { PDF_VIEW } from '../../config/pdf-policy'
import {
  appDrawingPool,
  clipRegion,
  normalizeRotation,
  pageInfoOf,
  pagePixelSize,
  type PdfDrawingPool,
  type PdfReader,
  type PdfSheetPreview,
  type PdfTileRequest,
  previewPxPerMm,
} from '../../integrations/pdf'
import { sheetPreviewStore } from '../../persistence/sheet-preview-store'

/** Pictures read (or being read) from the store, by file and page; a miss is remembered too. */
const read = new Map<string, Promise<PdfSheetPreview | null>>()
/** The longer side (device pixels) of each picture read, 0 for none stored, by file and page. */
const known = new Map<string, number>()
const KEPT = 400
const listeners = new Set<() => void>()

const keyOf = (fileKey: string, pageIndex: number) => `${fileKey}|${pageIndex}`

const learn = (key: string, preview: PdfSheetPreview | null) => {
  const edge = preview ? Math.max(preview.width, preview.height) : 0
  if (known.get(key) === edge) return
  known.set(key, edge)
  while (known.size > KEPT * 4) known.delete(known.keys().next().value as string)
  for (const listener of [...listeners]) listener()
}

function previewOf(fileKey: string, pageIndex: number): Promise<PdfSheetPreview | null> {
  const key = keyOf(fileKey, pageIndex)
  let found = read.get(key)
  if (found) {
    read.delete(key)
    read.set(key, found)
    return found
  }
  found = sheetPreviewStore().get(fileKey, pageIndex)
  read.set(key, found)
  void found.then((preview) => {
    learn(key, preview)
    // A miss is asked again later (intake may still be drawing it).
    if (!preview) setTimeout(() => read.get(key) === found && read.delete(key), 5000)
  })
  while (read.size > KEPT) read.delete(read.keys().next().value as string)
  return found
}

/**
 * The longer side (device pixels) of sheet file `fileKey`'s stored picture of page `pageIndex`:
 * 0 when none is stored, null while unknown (the store is asked, `subscribeSheetPreviews` tells).
 */
export function storedPreviewEdge(fileKey: string, pageIndex: number): number | null {
  const edge = known.get(keyOf(fileKey, pageIndex))
  if (edge !== undefined) return edge
  void previewOf(fileKey, pageIndex)
  return null
}

/** Calls `listener` when a stored picture's size becomes known or changes. */
export function subscribeSheetPreviews(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

const shows = (preview: PdfSheetPreview, visibility: PdfTileRequest['layerVisibility']) =>
  !visibility ||
  Object.entries(visibility).every(([id, visible]) => (preview.layers[id] ?? true) === visible)

/**
 * The whole page `request` asks of sheet file `fileKey`, from its stored picture; null when it
 * has none that shows the request (see the file comment).
 */
export async function storedWholePage(
  fileKey: string,
  reader: Pick<PdfReader, 'pages' | 'page'>,
  request: PdfTileRequest & { longEdgePx?: number },
): Promise<ImageBitmap | null> {
  if (request.regionPx || normalizeRotation(request.viewRotation ?? 0) !== 0) return null
  if (typeof createImageBitmap !== 'function') return null
  const preview = await previewOf(fileKey, request.pageIndex)
  if (!preview || !shows(preview, request.layerVisibility)) return null
  // The page's size kept with the picture: no round trip to the reader's pdf.js (busy parsing).
  const info = preview.page ?? (await pageInfoOf(reader, request.pageIndex))
  if (!info) return null
  const pxPerMm = request.longEdgePx ? previewPxPerMm(info, request.longEdgePx) : request.pxPerMm
  return scaledPicture(preview, info, pxPerMm, request.signal)
}

/**
 * A thumbnail of page `pageIndex` of sheet file `fileKey` from its stored picture alone, with no
 * reader (the Sheets section's rows of sheets whose file is not open: only those near the page in
 * view are), `longEdgePx` on its longer side and turned by `rotation` (the page's total turn);
 * null when none is stored that shows it.
 */
export async function storedThumbnail(
  fileKey: string,
  pageIndex: number,
  rotation: number,
  longEdgePx: number,
  layerVisibility: PdfTileRequest['layerVisibility'],
  signal?: AbortSignal,
): Promise<ImageBitmap | null> {
  if (typeof createImageBitmap !== 'function') return null
  const preview = await previewOf(fileKey, pageIndex)
  const info = preview?.page
  if (!preview || !info || !shows(preview, layerVisibility)) return null
  if (normalizeRotation(rotation - info.rotation) !== 0) return null
  return scaledPicture(preview, info, previewPxPerMm(info, longEdgePx), signal)
}

/** `preview` at `pxPerMm` of page `info`; null when it has too few pixels for it. */
async function scaledPicture(
  preview: PdfSheetPreview,
  info: NonNullable<PdfSheetPreview['page']>,
  pxPerMm: number,
  signal?: AbortSignal,
): Promise<ImageBitmap | null> {
  if (!(pxPerMm > 0)) return null
  const size = clipRegion(undefined, pagePixelSize(info, info.rotation, pxPerMm))
  if (!size) return null
  // The picture must have the pixels asked (a little short is not seen).
  if (Math.max(size.width, size.height) > Math.max(preview.width, preview.height) * 1.05)
    return null
  signal?.throwIfAborted()
  try {
    const full = await createImageBitmap(preview.blob)
    signal?.throwIfAborted()
    return scaledKeepingLines(full, size.width, size.height)
  } catch {
    return null
  }
}

/**
 * `image` scaled to `width` × `height` (and closed) so thin dark lines stay dark, as pdf.js draws
 * them at a small size (a line is never thinner than a device pixel): halved while still twice the
 * size or more, each pixel the darkest of the four it replaces, then to the size, each pixel the
 * darkest of the samples across it. A plain resize from the picture would wash a one-pixel line
 * out to light grey.
 */
function scaledKeepingLines(image: ImageBitmap, width: number, height: number): ImageBitmap {
  let source: ImageBitmap | OffscreenCanvas = image
  let w = image.width
  let h = image.height
  while (w >= width * 2 && h >= height * 2) {
    const half = new OffscreenCanvas(Math.ceil(w / 2), Math.ceil(h / 2))
    const context = half.getContext('2d')!
    context.imageSmoothingEnabled = false
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, half.width, half.height)
    context.globalCompositeOperation = 'darken'
    // Drawn at half size four times, shifted by half a pixel: unsmoothed, each half pixel samples
    // each of the four pixels of its 2 × 2 block once, and darken keeps the darkest.
    for (const [dx, dy] of [
      [0, 0],
      [0.5, 0],
      [0, 0.5],
      [0.5, 0.5],
    ])
      context.drawImage(source, 0, 0, w, h, dx, dy, w / 2, h / 2)
    if (source !== image) (source as OffscreenCanvas).width = 0
    source = half
    w = half.width
    h = half.height
  }
  const out = new OffscreenCanvas(width, height)
  const context = out.getContext('2d')!
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, width, height)
  // The last step (less than half): each pixel the darkest of three samples across its footprint
  // each way, unsmoothed, so a line under a pixel wide stays a dark pixel wide.
  context.imageSmoothingEnabled = false
  context.globalCompositeOperation = 'darken'
  const shifts = w > width * 1.01 || h > height * 1.01 ? [0.5, 0, -0.49] : [0]
  for (const dx of shifts)
    for (const dy of shifts) context.drawImage(source, 0, 0, w, h, dx, dy, width, height)
  if (source !== image) (source as OffscreenCanvas).width = 0
  image.close()
  return out.transferToImageBitmap()
}

/** Pictures drawn for those who found none stored at once (`drawnSheetPreview`). */
const DRAWN_AT_ONCE = 2
let drawing = 0
const waiting: (() => void)[] = []

/**
 * Sheet file `fileKey`'s page `pageIndex` from the file, for what shows only stored pictures on a
 * device that has none (Revision links on a device that never ran intake): drawn in the drawing
 * workers, which read the file through `file` (which may download it), and kept as the sheet views
 * keep theirs (`keepDrawnWholePage`). Null when it cannot be drawn: no workers, no file, or a
 * failure. A few at once: rows scrolled past wait behind those in view.
 */
export async function drawnSheetPreview(
  fileKey: string,
  pageIndex: number,
  file: () => Promise<Blob | null>,
  pool: Pick<PdfDrawingPool, 'available' | 'open'> = appDrawingPool(),
): Promise<PdfSheetPreview | null> {
  if (!pool.available()) return null
  if (drawing >= DRAWN_AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve))
  drawing += 1
  const lease = pool.open(fileKey, file)
  let image: ImageBitmap | null = null
  try {
    const request: PdfTileRequest = {
      pageIndex,
      pxPerMm: 1,
      longEdgePx: PDF_VIEW.sheetPreviewLongEdgePx,
      transient: true,
    }
    image = await lease.draw(request)
    await keepDrawnWholePage(fileKey, { layers: async () => [] }, request, image)
    return await sheetPreviewStore().get(fileKey, pageIndex)
  } catch {
    return null
  } finally {
    image?.close()
    lease.release()
    drawing -= 1
    waiting.shift()?.()
  }
}

/** The smallest page image kept as a picture, longer side in device pixels. */
const MIN_KEPT_EDGE_PX = 400

/**
 * Keeps a whole page pdf.js drew for sheet file `fileKey` as its stored picture when it has none
 * (a sheet taken in before intake drew pictures, or stored on another device): drawn with the
 * file's default layers and no view rotation, it serves the whole pages it is large enough for. A copy is encoded in the background; `image` stays the caller's.
 */
export async function keepDrawnWholePage(
  fileKey: string,
  reader: Pick<PdfReader, 'layers'>,
  request: PdfTileRequest,
  image: ImageBitmap | HTMLCanvasElement,
): Promise<void> {
  if (request.regionPx || normalizeRotation(request.viewRotation ?? 0) !== 0) return
  // Any page image (a low-resolution one too): a picture of its size serves what it covers.
  if (Math.max(image.width, image.height) < MIN_KEPT_EDGE_PX) return
  if (typeof OffscreenCanvas !== 'function') return
  // Copied before anything is awaited: the caller may release `image` once this returns.
  const canvas = new OffscreenCanvas(image.width, image.height)
  canvas.getContext('2d')?.drawImage(image, 0, 0)
  const drop = () => {
    canvas.width = 0
    canvas.height = 0
  }
  if (await previewOf(fileKey, request.pageIndex)) return drop()
  const layers: Record<string, boolean> = {}
  for (const layer of await reader.layers().catch(() => []))
    layers[layer.id] = layer.visibleByDefault
  const visibility = request.layerVisibility ?? {}
  if (Object.entries(visibility).some(([id, visible]) => (layers[id] ?? true) !== visible))
    return drop()
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
  const preview: PdfSheetPreview = { blob, width: canvas.width, height: canvas.height, layers }
  drop()
  const key = keyOf(fileKey, request.pageIndex)
  read.set(key, Promise.resolve(preview))
  learn(key, preview)
  await sheetPreviewStore().put(fileKey, request.pageIndex, preview)
}
