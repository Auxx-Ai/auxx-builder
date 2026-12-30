/**
 * The drawing seam of the page view (PDF rendering performance plan; `PRP-5` plugs its worker pool
 * in here): every pdf.js drawing of the page view's images (the low-resolution page images and the
 * regions cut into tiles, `page-textures.ts`) goes through the region drawer registered for its
 * reader. Without one, the reader draws on the main thread (`PdfReader.renderTile`, today's path).
 *
 * The contract of a `PdfRegionDrawer`:
 *
 * - **Request:** the reader's `PdfTileRequest`: `pageIndex` (from 0), `pxPerMm` (device pixels
 *   per mm of paper), `viewRotation` (the view's rotation, added to the file's own `/Rotate`),
 *   `regionPx` (the region of the page drawn whole at that scale and rotation, origin top-left;
 *   the whole page when absent; clipped to the page), `layerVisibility` (optional content groups
 *   by id), `hidden` (the drawing items left out, `onHiddenDrawn` told whether they were) and
 *   `signal`.
 * - **Result:** an image of exactly the clipped region's size, top row first (not flipped), drawn
 *   on white with the page's form values as the reader draws them (`ENABLE_STORAGE`). Either an
 *   `ImageBitmap` (a worker's, by transfer) or the `HTMLCanvasElement` the main thread drew into
 *   (no copy). The caller owns it once resolved and releases it (`releaseRegionImage`).
 * - **Cancellation:** aborting `signal` rejects with an `AbortError`; a cancelled request never
 *   needs to resolve with an image (if it does, the caller releases it).
 * - **Failure:** a page that cannot be drawn rejects with any other error.
 * - **Owned form fields** (form authoring, FA18; `PdfFormDrawing.ownedPageDraws`) are not the
 *   drawer's: `page-textures.ts` paints them on the main thread after the drawing, onto the
 *   canvas the main thread drew, or onto a canvas copy of a bitmap (only on pages that have
 *   owned fields), before the image is cut into tiles.
 *
 * The registry is per reader: `setRegionDrawer` before the page view draws (a drawer set later
 * draws what is asked from then on; images already drawn stay), `null` restores the main thread.
 *
 * **Drawing workers** (one pool for the app since `PS-3`, `withSharedDrawing`): the PDF session's
 * readers draw through the app's drawing pool (`appDrawingPool`,
 * `src/integrations/pdf/drawing-pool.ts`) by the key of the file they draw, taking a lease of it on
 * the first drawing asked of the reader, so a reader no page view draws (the agent's, a set-wide
 * command's) opens its file in no worker. Readers of the same file share what the workers have
 * open; closing the last of them closes the file there. The main thread (`mainThreadRegionDrawer`)
 * draws what the pool does not: no worker here (Safari), the file did not open in one, a job a
 * worker failed, and every page while the document has a form value or a field being edited (the
 * workers' documents have no form storage).
 */
import { PDF_PAGE_VIEW } from '../../config/pdf-policy'
import {
  type PdfDrawingFile,
  type PdfDrawingLease,
  type PdfDrawingPool,
  type PdfFormDrawValues,
  type PdfReader,
  type PdfTileRequest,
  appDrawingPool,
} from '../../integrations/pdf'
import { keepDrawnWholePage, storedWholePage } from './sheet-previews'
import { span } from '../../telemetry'

/** What a region drawer hands back: a worker's bitmap or the main thread's canvas. */
export type PdfRegionImage = ImageBitmap | HTMLCanvasElement

/** Draws one region of a page (see the module comment for the contract). */
export type PdfRegionDrawer = (request: PdfTileRequest) => Promise<PdfRegionImage>

/** Today's path: pdf.js draws on the main thread into a DOM canvas. */
export function mainThreadRegionDrawer(reader: PdfReader): PdfRegionDrawer {
  return (request) => span('pdf.page.raster.main', () => reader.renderTile(request))
}

const drawers = new WeakMap<PdfReader, PdfRegionDrawer>()

/** Draws `reader`'s page images with `drawer` from now on; `null` restores the main thread. */
export function setRegionDrawer(reader: PdfReader, drawer: PdfRegionDrawer | null): void {
  if (drawer) drawers.set(reader, drawer)
  else drawers.delete(reader)
}

/** The drawer of `reader`'s page images: the registered one, else the main thread. */
export function regionDrawerOf(reader: PdfReader): PdfRegionDrawer {
  return drawers.get(reader) ?? mainThreadRegionDrawer(reader)
}

/** Frees a drawn region image: a bitmap is closed, a canvas emptied. */
export function releaseRegionImage(image: PdfRegionImage): void {
  if ('close' in image) image.close()
  else {
    image.width = 0
    image.height = 0
  }
}

/**
 * Drawings of page images the page tile cache runs at once (`page-tile-cache.ts`): the app pool's
 * slots (`maxWorkers × jobsPerWorker`; its queue orders and places them), else
 * `PDF_PAGE_VIEW.tileConcurrency` on the main thread.
 */
export function regionDrawingConcurrency(pool: PdfDrawingPool = appDrawingPool()): number {
  return pool.available() ? pool.slots() : PDF_PAGE_VIEW.tileConcurrency
}

/** How `withSharedDrawing` draws a reader's file in the workers. */
export interface SharedDrawingOptions {
  /** The key of the file the reader draws (`PageContent.fileKey`, `pdfDrawingKey`). */
  fileKey: string
  /**
   * Reads the file when a worker opens it: the asset store's `Blob` (no copy), or bytes of the
   * caller's own (transferred to the worker). Null leaves the reader on the main thread.
   */
  file: PdfDrawingFile
  /** The file's size when known (a second copy may open at once; `PdfDrawingPool.open`). */
  byteLength?: number
  /** Default the app's (`appDrawingPool()`). */
  pool?: PdfDrawingPool
}

const isAbort = (error: unknown) => (error as { name?: unknown } | null)?.name === 'AbortError'

/**
 * `reader` (its own `close` kept) with its page images drawn by the app's drawing workers
 * (`fileKey`, read with `file` when a worker opens it), leased on the first drawing asked of it, so
 * a reader no page view draws opens its file in no worker. Pages the workers do not draw (see the
 * module comment) are drawn on the main thread. `close` releases the lease.
 */
export function withSharedDrawing<Reader extends PdfReader & { close(): void }>(
  reader: Reader,
  options: SharedDrawingOptions,
): Reader {
  const onMain = mainThreadRegionDrawer(reader)
  let lease: PdfDrawingLease | null = null
  let closed = false
  let formValues = false
  let editingField = false
  const handle: Reader = {
    ...reader,
    setFormValues(values: PdfFormDrawValues | undefined) {
      formValues = !!values && Object.keys(values).length > 0
      reader.setFormValues(values)
    },
    setEditingField(name: string | null) {
      editingField = name !== null
      reader.setEditingField(name)
    },
    close() {
      closed = true
      lease?.release()
      lease = null
      setRegionDrawer(handle, null)
      reader.close()
    },
  }
  // A project's sheet file (keyed by its SHA-256) has a stored picture of each page.
  const sheetFile = /^[0-9a-f]{64}$/.test(options.fileKey)
  setRegionDrawer(handle, async (request) => {
    const pool = options.pool ?? appDrawingPool()
    // A stored picture shows the whole page, so a drawing with items hidden neither comes from one
    // nor becomes one.
    const wholePicture = sheetFile && !request.regionPx && !request.hidden
    if (wholePicture && !closed && !formValues && !editingField) {
      const stored = await storedWholePage(options.fileKey, reader, request)
      if (stored) return stored
    }
    // One rule for the whole document while it has form values (per page: a follow-up).
    if (closed || formValues || editingField || !pool.available()) return onMain(request)
    lease ??= pool.open(options.fileKey, options.file, options.byteLength)
    try {
      const image = await lease.draw(request)
      if (wholePicture)
        void keepDrawnWholePage(options.fileKey, reader, request, image).catch(() => {})
      return image
    } catch (error) {
      if (isAbort(error) || request.signal?.aborted) throw error
      // No worker, the file did not open in one, or a worker failed the page: drawn here.
      return onMain(request)
    }
  })
  return handle
}
